// ArtifactStore 구현: 앱에 든 목록대로 받고, 해시를 확인한 뒤에만 풀고, 다 된 것만 설치 위치로 옮긴다.
//
// 폴더 모양 (dir = 예: ~/.iris-box/artifacts):
//   .downloads/<id>-<version>.part   받는 중 (해시 확인 전). 실패하면 지운다
//   .staging/<id>-XXXXXX/            해시를 확인한 묶음을 푸는 곳. 실패하면 지운다
//   <id>/<version>/                  설치된 것. .staging 에서 rename 으로 한 번에 옮긴다
//   <id>/current.json                { version, sha256 } — 임시 파일 → fsync → rename 으로 쓴다
//
// 설치 위치에는 해시를 확인하고 끝까지 푼 것만 생긴다. 실행 권한도 그 뒤에만 준다.
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ArtifactId,
  ArtifactSpec,
  ArtifactState,
  ArtifactStore,
} from '../api/artifacts.ts';
import { IrisBoxError } from '../api/errors.ts';
import { download } from './download.ts';
import { extractArchive } from './extract.ts';
import { type ArtifactEntry, DEFAULT_MANIFEST, isPending } from './manifest.ts';

export interface ArtifactStoreOptions {
  /** 설치 폴더의 뿌리 */
  dir: string;
  platform: NodeJS.Platform;
  arch: string;
  fetch: typeof globalThis.fetch;
  /** 기본: DEFAULT_MANIFEST (앱에 든 목록) */
  manifest?: readonly ArtifactEntry[];
  /** 연결이 끊겼을 때 이어받기 시도 횟수 (처음 포함) */
  maxAttempts?: number;
  maxRedirects?: number;
}

export interface LocalArtifactStore extends ArtifactStore {
  /** 이 컴퓨터에 맞는 목록 항목 (압축 형식·실행 파일 이름 포함) */
  entry(id: ArtifactId): ArtifactEntry | undefined;
}

const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;

function sameSpec(a: ArtifactSpec, b: ArtifactSpec): boolean {
  return (
    a.id === b.id &&
    a.version === b.version &&
    a.platform === b.platform &&
    a.arch === b.arch &&
    a.url === b.url &&
    a.sha256 === b.sha256 &&
    a.bytes === b.bytes
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function createArtifactStore(
  options: ArtifactStoreOptions
): LocalArtifactStore {
  const { dir, platform, arch } = options;
  const manifest = options.manifest ?? DEFAULT_MANIFEST;
  const busy = new Set<ArtifactId>();

  async function syncDir(path: string): Promise<void> {
    // Windows 에서는 폴더를 열어 fsync 할 수 없다
    if (platform === 'win32') return;
    const handle = await open(path, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async function writeAtomic(path: string, text: string): Promise<void> {
    const temp = `${path}.tmp`;
    const handle = await open(temp, 'w', 0o644);
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, path);
  }

  function required(): ArtifactEntry[] {
    return manifest.filter(
      (entry) =>
        (entry.platform === 'any' || entry.platform === platform) &&
        (entry.arch === 'any' || entry.arch === arch)
    );
  }

  function entry(id: ArtifactId): ArtifactEntry | undefined {
    return required().find((candidate) => candidate.id === id);
  }

  function installedPath(item: ArtifactEntry, version: string): string {
    const base = join(dir, item.id, version);
    return item.format === 'file' ? join(base, item.stripPrefix) : base;
  }

  async function state(id: ArtifactId): Promise<ArtifactState> {
    const item = entry(id);
    let version: unknown;
    try {
      version = (
        JSON.parse(await readFile(join(dir, id, 'current.json'), 'utf8')) as {
          version?: unknown;
        }
      ).version;
    } catch {
      return { id, installed: false };
    }
    if (typeof version !== 'string' || !SAFE_VERSION.test(version) || !item)
      return { id, installed: false };
    const path = installedPath(item, version);
    const installed = version === item.version && (await exists(path));
    return { id, installed, version, path };
  }

  async function install(
    spec: ArtifactSpec,
    onProgress?: (receivedBytes: number, totalBytes: number) => void,
    signal?: AbortSignal
  ): Promise<ArtifactState> {
    // 화면이나 호출하는 쪽이 넘긴 값이 아니라 앱에 든 목록의 값으로만 받는다
    const item = required().find((candidate) => sameSpec(candidate, spec));
    if (!item)
      throw new IrisBoxError(
        'denied',
        `앱의 목록에 없는 파일은 받지 않습니다: ${spec.id} ${spec.version}`
      );
    if (isPending(item))
      throw new IrisBoxError(
        'download',
        `${item.id} 은(는) 아직 받을 곳과 해시가 정해지지 않았습니다. ${item.notice}`
      );
    if (busy.has(item.id))
      throw new IrisBoxError('input', `${item.id} 을(를) 이미 받는 중입니다`);
    busy.add(item.id);
    const downloads = join(dir, '.downloads');
    const part = join(downloads, `${item.id}-${item.version}.part`);
    let staging: string | undefined;
    try {
      await mkdir(downloads, { recursive: true });
      await download({
        url: item.url,
        sha256: item.sha256,
        bytes: item.bytes,
        partPath: part,
        fetch: options.fetch,
        signal,
        onProgress,
        maxAttempts: options.maxAttempts,
        maxRedirects: options.maxRedirects,
      });
      // 여기부터는 해시를 확인한 파일만 다룬다
      await mkdir(join(dir, '.staging'), { recursive: true });
      staging = await mkdtemp(join(dir, '.staging', `${item.id}-`));
      if (item.format === 'file') {
        const target = join(staging, item.stripPrefix);
        await rename(part, target);
        if (item.executables.includes(item.stripPrefix))
          await chmod(target, 0o755);
      } else {
        await extractArchive(item.format, part, staging, {
          stripPrefix: item.stripPrefix,
          maxBytes: item.maxUnpackedBytes,
          maxEntries: item.maxEntries,
          executables: item.executables,
        });
      }
      const home = join(dir, item.id);
      const target = join(home, item.version);
      await mkdir(home, { recursive: true });
      await rm(target, { recursive: true, force: true });
      await rename(staging, target);
      staging = undefined;
      await syncDir(home);
      await writeAtomic(
        join(home, 'current.json'),
        `${JSON.stringify({ version: item.version, sha256: item.sha256 })}\n`
      );
      await syncDir(home);
      // 예전 버전은 지운다
      for (const name of await readdir(home)) {
        if (name !== item.version && name !== 'current.json')
          await rm(join(home, name), { recursive: true, force: true });
      }
      return {
        id: item.id,
        installed: true,
        version: item.version,
        path: installedPath(item, item.version),
      };
    } finally {
      await rm(part, { force: true });
      if (staging) await rm(staging, { recursive: true, force: true });
      busy.delete(item.id);
    }
  }

  async function remove(id: ArtifactId): Promise<void> {
    if (busy.has(id))
      throw new IrisBoxError(
        'input',
        `${id} 을(를) 받는 중이라 지울 수 없습니다`
      );
    await rm(join(dir, id), { recursive: true, force: true });
    const downloads = join(dir, '.downloads');
    for (const name of await readdir(downloads).catch(() => [])) {
      if (name.startsWith(`${id}-`))
        await rm(join(downloads, name), { force: true });
    }
  }

  return { required, state, install, remove, entry };
}
