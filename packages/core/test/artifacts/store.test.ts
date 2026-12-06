import { createHash } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import {
  createArtifactStore,
  type ArtifactEntry,
  type ArtifactStoreOptions,
} from '@iris-box/core/artifacts';
import { fakeServer, tar, tempDir, zip } from './fixtures.ts';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const TAR = gzipSync(
  tar([
    { name: 'tool-1/', type: '5' },
    { name: 'tool-1/tool', data: '#!/bin/sh\necho tool\n' },
    { name: 'tool-1/README', data: 'readme' },
  ])
);
const ZIP = zip([
  { name: 'tool-1/', external: (0o040755 << 16) >>> 0 },
  { name: 'tool-1/tool.exe', data: 'MZ' },
]);
const APK = Buffer.from('apk bytes');
const EVIL = gzipSync(tar([{ name: 'tool-1/../../escape', data: 'x' }]));

function entry(
  over: Partial<ArtifactEntry> & Pick<ArtifactEntry, 'url'>,
  body: Buffer
): ArtifactEntry {
  return {
    id: 'scrcpy',
    version: '1',
    platform: 'linux',
    arch: 'x64',
    sha256: sha(body),
    bytes: body.length,
    license: 'Apache-2.0',
    sourceUrl: 'https://example.org/src',
    format: 'tar.gz',
    stripPrefix: 'tool-1',
    executables: ['tool'],
    maxUnpackedBytes: 1024 * 1024,
    maxEntries: 16,
    notice: '',
    ...over,
  };
}

const TOOL = entry({ url: 'https://artifacts.test/tool.tar.gz' }, TAR);
const TOOL_WIN = entry(
  {
    url: 'https://artifacts.test/tool.zip',
    platform: 'win32',
    format: 'zip',
    executables: ['tool.exe'],
  },
  ZIP
);
const TOOL_ARM = { ...TOOL, arch: 'arm64', url: 'https://artifacts.test/arm' };
const APK_ENTRY = entry(
  {
    id: 'iris-ex-apk',
    url: 'https://artifacts.test/app.apk',
    platform: 'any',
    arch: 'any',
    format: 'file',
    stripPrefix: 'Iris-EX.apk',
    executables: [],
  },
  APK
);
const QEMU_BIN = entry(
  {
    id: 'qemu',
    url: 'https://artifacts.test/qemu',
    format: 'file',
    stripPrefix: 'qemu-system-x86_64',
    executables: ['qemu-system-x86_64'],
  },
  APK
);
const EVIL_ENTRY = entry(
  { id: 'guest-image', url: 'https://artifacts.test/evil.tar.gz' },
  EVIL
);

const FILES: Record<string, Buffer> = {
  '/tool.tar.gz': TAR,
  '/tool.zip': ZIP,
  '/app.apk': APK,
  '/qemu': APK,
  '/evil.tar.gz': EVIL,
  '/tampered': Buffer.from(
    TAR.map((byte, i) => (i === 100 ? byte ^ 0xff : byte))
  ),
};

async function setup(over: Partial<ArtifactStoreOptions> = {}) {
  const server = await fakeServer((request, response) => {
    const body = FILES[request.url ?? ''];
    if (!body) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-length': body.length }).end(body);
  });
  const dir = join(await tempDir(), 'artifacts');
  const store = createArtifactStore({
    dir,
    platform: 'linux',
    arch: 'x64',
    fetch: server.fetch,
    manifest: [TOOL, TOOL_WIN, TOOL_ARM, APK_ENTRY, QEMU_BIN, EVIL_ENTRY],
    ...over,
  });
  return { server, dir, store };
}

async function list(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => []);
}

async function failure(promise: Promise<unknown>): Promise<IrisBoxError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(IrisBoxError);
  return error as IrisBoxError;
}

describe('ArtifactStore', () => {
  it('required() 는 이 운영체제·CPU 에 맞는 것과 "any" 만 준다', async () => {
    const { store } = await setup();
    expect(store.required().map((e) => e.url)).toEqual([
      TOOL.url,
      APK_ENTRY.url,
      QEMU_BIN.url,
      EVIL_ENTRY.url,
    ]);
    expect(store.entry('scrcpy')).toEqual(TOOL);
    const win = await setup({ platform: 'win32' });
    expect(win.store.entry('scrcpy')).toEqual(TOOL_WIN);
    const mac = await setup({ platform: 'darwin', arch: 'arm64' });
    expect(mac.store.entry('scrcpy')).toBeUndefined();
  });

  it('받아서 해시를 확인하고 풀어 설치한다. 임시 폴더는 남지 않는다', async () => {
    const { store, dir } = await setup();
    expect(await store.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
    });
    const progress = vi.fn();
    const state = await store.install(TOOL, progress);
    const [folder] = await list(join(dir, 'scrcpy'));
    expect(folder).toMatch(/^1~[0-9a-f]{8}$/);
    const path = join(dir, 'scrcpy', folder as string);
    expect(state).toEqual({
      id: 'scrcpy',
      installed: true,
      version: '1',
      path,
    });
    expect(await store.state('scrcpy')).toEqual(state);
    expect(progress).toHaveBeenLastCalledWith(TAR.length, TAR.length);
    expect((await stat(join(path, 'tool'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(path, 'README'))).mode & 0o777).toBe(0o644);
    expect(
      JSON.parse(await readFile(join(dir, 'scrcpy', 'current.json'), 'utf8'))
    ).toEqual({ version: '1', sha256: TOOL.sha256, folder });
    expect(await list(join(dir, '.downloads'))).toEqual([]);
    expect(await list(join(dir, '.staging'))).toEqual([]);
    expect((await list(join(dir, 'scrcpy'))).sort()).toEqual([
      folder,
      'current.json',
    ]);
  });

  it('zip 묶음도 설치한다 (Windows 에서는 폴더 fsync 를 하지 않는다)', async () => {
    const { store, dir } = await setup({ platform: 'win32' });
    const state = await store.install(TOOL_WIN);
    expect(state.path?.startsWith(join(dir, 'scrcpy', '1~'))).toBe(true);
    expect(await readFile(join(state.path as string, 'tool.exe'), 'utf8')).toBe(
      'MZ'
    );
    expect(state.installed).toBe(true);
  });

  it('풀지 않는 파일(file)은 그대로 두고, 실행 파일 목록에 있을 때만 실행 권한을 준다', async () => {
    const { store, dir } = await setup();
    const apk = await store.install(APK_ENTRY);
    expect(apk.path).toMatch(
      /[/\\]iris-ex-apk[/\\]1~[0-9a-f]{8}[/\\]Iris-EX\.apk$/
    );
    expect(apk.path?.startsWith(join(dir, 'iris-ex-apk'))).toBe(true);
    expect((await stat(apk.path as string)).mode & 0o111).toBe(0);
    expect(await store.state('iris-ex-apk')).toEqual(apk);
    const qemu = await store.install(QEMU_BIN);
    expect((await stat(qemu.path as string)).mode & 0o777).toBe(0o755);
  });

  it('SHA-256 이 다르면 설치 위치에 아무것도 남지 않는다', async () => {
    const { store, dir } = await setup({
      manifest: [{ ...TOOL, url: 'https://artifacts.test/tampered' }],
    });
    const error = await failure(
      store.install({ ...TOOL, url: 'https://artifacts.test/tampered' })
    );
    expect(error.code).toBe('download');
    expect(error.message).toMatch(/SHA-256/);
    expect((await list(dir)).sort()).toEqual(['.downloads']);
    expect(await list(join(dir, '.downloads'))).toEqual([]);
    expect(await store.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
    });
  });

  it('해시는 맞지만 풀 수 없는 묶음(경로 벗어남)이면 설치하지 않고 임시 폴더를 지운다', async () => {
    const { store, dir } = await setup();
    const error = await failure(store.install(EVIL_ENTRY));
    expect(error.message).toMatch(/경로 조각/);
    expect(await list(join(dir, 'guest-image'))).toEqual([]);
    expect(await list(join(dir, '.staging'))).toEqual([]);
    expect(await list(join(dir, '.downloads'))).toEqual([]);
    expect(await list(join(dir, '..'))).toEqual(['artifacts']);
  });

  it('앱의 목록과 한 글자라도 다른 spec 은 받지 않는다', async () => {
    const { store, server } = await setup();
    for (const spec of [
      { ...TOOL, url: 'https://evil.test/tool.tar.gz' },
      { ...TOOL, sha256: 'a'.repeat(64) },
      { ...TOOL, bytes: TOOL.bytes + 1 },
      { ...TOOL, version: '2' },
      { ...TOOL, platform: 'darwin' as const },
      { ...TOOL, arch: 'ia32' },
      { ...TOOL, id: 'qemu' as const },
      TOOL_WIN, // 다른 운영체제의 항목
    ]) {
      const error = await failure(store.install(spec));
      expect(error.code).toBe('denied');
    }
    expect(server.requests).toEqual([]);
  });

  it('"미정" 항목은 받지 않는다', async () => {
    const pending: ArtifactEntry = {
      ...TOOL,
      id: 'qemu',
      url: '미정',
      sha256: '미정',
      notice: '소유자 결정',
    };
    const { store, server } = await setup({ manifest: [pending] });
    const error = await failure(store.install(pending));
    expect(error.code).toBe('download');
    expect(error.message).toMatch(/정해지지 않았습니다\. 소유자 결정$/);
    expect(server.requests).toEqual([]);
  });

  it('같은 것을 동시에 두 번 받거나, 받는 중에 지우지 않는다', async () => {
    const { store } = await setup();
    const first = store.install(TOOL);
    expect((await failure(store.install(TOOL))).code).toBe('input');
    expect((await failure(store.remove('scrcpy'))).code).toBe('input');
    await first;
    // 끝난 뒤에는 다시 받을 수 있다 (같은 버전 덮어쓰기)
    expect((await store.install(TOOL)).installed).toBe(true);
  });

  it('목록의 버전이 바뀌면 설치 안 됨으로 보이고, 새 버전을 설치하면 예전 것을 지운다', async () => {
    const { store, dir, server } = await setup();
    const v1 = await store.install(TOOL);
    const v2 = { ...TOOL, version: '2' };
    const next = createArtifactStore({
      dir,
      platform: 'linux',
      arch: 'x64',
      fetch: server.fetch,
      manifest: [v2],
    });
    expect(await next.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
      version: '1',
      path: v1.path,
    });
    await mkdir(join(dir, 'scrcpy', 'leftover'));
    const installed = await next.install(v2);
    expect((await list(join(dir, 'scrcpy'))).sort()).toEqual([
      basename(installed.path as string),
      'current.json',
    ]);
  });

  it('같은 버전을 다시 설치하다 실패해도 쓰던 설치는 그대로 쓸 수 있다', async () => {
    const { store, dir, server } = await setup();
    const before = await store.install(TOOL);
    // 같은 버전·같은 해시인데 이번에는 서버가 다른 내용을 준다 (중간에 바뀐 파일)
    const broken = createArtifactStore({
      dir,
      platform: 'linux',
      arch: 'x64',
      fetch: (input, init) =>
        server.fetch(String(input).replace('/tool.tar.gz', '/tampered'), init),
      manifest: [TOOL],
    });
    expect((await failure(broken.install(TOOL))).message).toMatch(/SHA-256/);
    expect(await store.state('scrcpy')).toEqual(before);
    expect(await readFile(join(before.path as string, 'tool'), 'utf8')).toMatch(
      /echo tool/
    );
  });

  it('받을 폴더를 만들지 못해도 "받는 중" 표시는 풀린다', async () => {
    const { store, dir } = await setup();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '.downloads'), 'not a folder');
    await expect(store.install(TOOL)).rejects.toThrow(/EEXIST|ENOTDIR/);
    await rm(join(dir, '.downloads'));
    expect((await store.install(TOOL)).installed).toBe(true);
  });

  it('상태 파일의 해시가 목록과 다르면 설치 안 됨으로 본다', async () => {
    const { store, dir } = await setup();
    const installed = await store.install(TOOL);
    const current = join(dir, 'scrcpy', 'current.json');
    const saved = JSON.parse(await readFile(current, 'utf8')) as object;
    await writeFile(
      current,
      JSON.stringify({ ...saved, sha256: 'b'.repeat(64) })
    );
    expect(await store.state('scrcpy')).toEqual({
      ...installed,
      installed: false,
    });
  });

  it('목록은 얼려 두고 복사해 쓴다 — 넘긴 객체를 나중에 바꿔도 받는 주소가 바뀌지 않는다', async () => {
    const mutable = { ...TOOL, executables: [...TOOL.executables] };
    const { store, server } = await setup({ manifest: [mutable] });
    mutable.url = 'https://evil.test/tool.tar.gz';
    mutable.executables.push('README');
    const item = store.entry('scrcpy') as ArtifactEntry;
    expect(item.url).toBe(TOOL.url);
    expect(item.executables).toEqual(['tool']);
    expect(Object.isFrozen(item)).toBe(true);
    expect(Object.isFrozen(item.executables)).toBe(true);
    store.required().pop(); // 돌려준 배열은 복사본이다
    expect(store.required()).toHaveLength(1);
    expect((await failure(store.install(mutable))).code).toBe('denied');
    expect(server.requests).toEqual([]);
  });

  it('목록의 버전·파일 이름에 경로가 들어 있으면 만들 때 거절한다', () => {
    for (const bad of [
      { ...TOOL, version: '../1' },
      { ...TOOL, version: '1/2' },
      { ...APK_ENTRY, stripPrefix: '../Iris-EX.apk' },
      { ...APK_ENTRY, stripPrefix: 'a/b.apk' },
    ]) {
      expect(() =>
        createArtifactStore({
          dir: '/nowhere',
          platform: 'linux',
          arch: 'x64',
          fetch: vi.fn(),
          manifest: [bad],
        })
      ).toThrow(IrisBoxError);
    }
    // 미정 항목은 검사하지 않는다 (받지 않으므로)
    expect(
      createArtifactStore({
        dir: '/nowhere',
        platform: 'linux',
        arch: 'x64',
        fetch: vi.fn(),
        manifest: [{ ...TOOL, version: '미정', url: '미정', sha256: '미정' }],
      }).required()
    ).toHaveLength(1);
  });

  it('상태 파일이 망가졌거나 이상한 버전이면 설치 안 됨으로 본다', async () => {
    const { store, dir } = await setup();
    await mkdir(join(dir, 'scrcpy'), { recursive: true });
    const current = join(dir, 'scrcpy', 'current.json');
    for (const text of [
      '{not json',
      '{"version": 1}',
      '{"version": "../../etc"}',
      '{}',
      '{"version": "1"}',
      '{"version": "1", "folder": 7}',
      '{"version": "1", "folder": "2~0123abcd"}',
      '{"version": "1", "folder": "1~../../x"}',
      '{"version": "1", "folder": "1"}',
    ]) {
      await writeFile(current, text);
      expect(await store.state('scrcpy')).toEqual({
        id: 'scrcpy',
        installed: false,
      });
    }
    // 상태 파일은 있지만 폴더가 없음
    await writeFile(
      current,
      JSON.stringify({
        version: '1',
        sha256: TOOL.sha256,
        folder: '1~0123abcd',
      })
    );
    expect(await store.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
      version: '1',
      path: join(dir, 'scrcpy', '1~0123abcd'),
    });
    // 이 컴퓨터의 목록에 없는 것
    const mac = createArtifactStore({
      dir,
      platform: 'darwin',
      arch: 'arm64',
      fetch: vi.fn(),
      manifest: [TOOL],
    });
    expect(await mac.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
    });
  });

  it('remove 는 그 항목의 설치 폴더와 받다 만 파일만 지운다', async () => {
    const { store, dir } = await setup();
    await store.remove('scrcpy'); // 아무것도 없어도 된다
    await store.install(TOOL);
    await store.install(APK_ENTRY);
    // 다른 프로세스가 받다 만 것 (설치 한 번마다 폴더 하나)
    for (const name of ['scrcpy-abc123', 'qemu-abc123']) {
      await mkdir(join(dir, '.downloads', name));
      await writeFile(join(dir, '.downloads', name, '1.part'), 'x');
    }
    await store.remove('scrcpy');
    expect(await store.state('scrcpy')).toEqual({
      id: 'scrcpy',
      installed: false,
    });
    expect((await store.state('iris-ex-apk')).installed).toBe(true);
    expect(await list(join(dir, '.downloads'))).toEqual(['qemu-abc123']);
  });
});
