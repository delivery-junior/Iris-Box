// ArtifactStore 구현: 앱에 든 목록대로 받고, 해시를 확인한 뒤에만 풀고, 다 된 것만 설치 위치로 옮긴다.
//
// 폴더 모양 (dir = 예: ~/.iris-box/artifacts):
//   .downloads/<id>-XXXXXX/<version>.part  받는 중 (해시 확인 전). 설치 한 번마다 새 폴더라 두 프로세스가 같은
//                                          파일을 함께 쓰지 않는다. 끝나면(성공·실패 모두) 지운다
//   .staging/<id>-XXXXXX/                  해시를 확인한 묶음을 푸는 곳. 실패하면 지운다
//   <id>/<version>~<8자>/                  설치된 것. .staging 에서 rename 으로 한 번에 옮긴다. 늘 새 이름이라
//                                          같은 버전을 다시 설치하다 실패해도 쓰던 것은 그대로 있다
//   <id>/current.json                      { version, sha256, folder } — 임시 파일 → fsync → rename 으로 쓴다.
//                                          이 파일을 바꾸는 순간이 설치가 바뀌는 순간이다. 그 뒤에 예전 폴더를 지운다
//
// 설치 위치에는 해시를 확인하고 끝까지 푼 것만 생긴다. 실행 권한도 그 뒤에만 준다.
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
} from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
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
  /** state() 와 같은 판정을 동기로 (vm 드라이버의 점검이 쓴다) */
  stateSync(id: ArtifactId): ArtifactState;
}

/** 버전·파일 이름으로 쓸 수 있는 글자. 경로 구분자와 `..` 로 시작하는 것을 막는다 */
const SAFE_NAME = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;
const FOLDER_SUFFIX = /^~[0-9a-f]{8}$/;

/** 목록을 고쳐 쓸 수 없게 복사해 얼린다. 앱에 든 값만 믿고, 부르는 쪽이 넘긴 객체를 나중에 바꿔도 영향이 없게 */
function freezeEntry(item: ArtifactEntry): ArtifactEntry {
  if (
    !isPending(item) &&
    (!SAFE_NAME.test(item.version) ||
      (item.format === 'file' && !SAFE_NAME.test(item.stripPrefix)))
  )
    throw new IrisBoxError(
      'config',
      `목록의 버전·파일 이름이 올바르지 않습니다: ${item.id} ${JSON.stringify(item.version)}`
    );
  return Object.freeze({
    ...item,
    executables: Object.freeze([...item.executables]),
  });
}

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

export function createArtifactStore(
  options: ArtifactStoreOptions
): LocalArtifactStore {
  const { dir, platform, arch } = options;
  const manifest = Object.freeze(
    (options.manifest ?? DEFAULT_MANIFEST).map(freezeEntry)
  );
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

  function installedPath(item: ArtifactEntry, folder: string): string {
    const base = join(dir, item.id, folder);
    return item.format === 'file' ? join(base, item.stripPrefix) : base;
  }

  /** current.json 을 읽어 설치 상태를 판정한다. 동기 — 드라이버의 점검(doctor)이 동기라서 */
  function stateSync(id: ArtifactId): ArtifactState {
    const item = entry(id);
    let current: { version?: unknown; sha256?: unknown; folder?: unknown };
    try {
      current = JSON.parse(
        readFileSync(join(dir, id, 'current.json'), 'utf8')
      ) as typeof current;
    } catch {
      return { id, installed: false };
    }
    const { version, sha256, folder } = current;
    if (
      !item ||
      typeof version !== 'string' ||
      !SAFE_NAME.test(version) ||
      typeof folder !== 'string' ||
      !folder.startsWith(version) ||
      !FOLDER_SUFFIX.test(folder.slice(version.length))
    )
      return { id, installed: false };
    const path = installedPath(item, folder);
    const installed =
      version === item.version && sha256 === item.sha256 && existsSync(path);
    return { id, installed, version, path };
  }

  async function state(id: ArtifactId): Promise<ArtifactState> {
    return stateSync(id);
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
        `앱의 목록에 없는 파일은 다운로드하지 않습니다: ${spec.id} ${spec.version}`
      );
    if (isPending(item))
      throw new IrisBoxError(
        'download',
        `${item.id}은(는) 아직 다운로드 위치와 해시가 정해지지 않았습니다. ${item.notice}`
      );
    if (busy.has(item.id))
      throw new IrisBoxError(
        'input',
        `${item.id}을(를) 이미 다운로드하는 중입니다`
      );
    busy.add(item.id);
    const downloads = join(dir, '.downloads');
    let partDir: string | undefined;
    let staging: string | undefined;
    try {
      await mkdir(downloads, { recursive: true });
      partDir = await mkdtemp(join(downloads, `${item.id}-`));
      const part = join(partDir, `${item.version}.part`);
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
      const folder = `${item.version}~${randomBytes(4).toString('hex')}`;
      await mkdir(home, { recursive: true });
      // 새 이름이므로 이미 있는 것을 덮지 않는다. 쓰던 설치는 current.json 이 바뀔 때까지 그대로다
      await rename(staging, join(home, folder));
      staging = undefined;
      await syncDir(home);
      await writeAtomic(
        join(home, 'current.json'),
        `${JSON.stringify({ version: item.version, sha256: item.sha256, folder })}\n`
      );
      await syncDir(home);
      // 바뀐 뒤에 예전 것을 지운다
      for (const name of await readdir(home)) {
        if (name !== folder && name !== 'current.json')
          await rm(join(home, name), { recursive: true, force: true });
      }
      return {
        id: item.id,
        installed: true,
        version: item.version,
        path: installedPath(item, folder),
      };
    } finally {
      if (partDir) await rm(partDir, { recursive: true, force: true });
      if (staging) await rm(staging, { recursive: true, force: true });
      busy.delete(item.id);
    }
  }

  async function remove(id: ArtifactId): Promise<void> {
    if (busy.has(id))
      throw new IrisBoxError(
        'input',
        `${id}을(를) 다운로드하는 중이라 삭제할 수 없습니다`
      );
    await rm(join(dir, id), { recursive: true, force: true });
    const downloads = join(dir, '.downloads');
    for (const name of await readdir(downloads).catch(() => [])) {
      if (name.startsWith(`${id}-`))
        await rm(join(downloads, name), { recursive: true, force: true });
    }
  }

  return { required, state, stateSync, install, remove, entry };
}
