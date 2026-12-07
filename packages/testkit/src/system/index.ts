// 가짜 실행 환경(HostSystem). test/helpers.mjs 의 fakeSys 를 옮겼다.
// 실제 docker 를 부르지 않고, 내려받지 않고, 진짜 홈 폴더를 건드리지 않는다 — 임시 폴더 하나 안에서만 쓴다.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { CaptureResult, HostSystem, SpawnOptions } from '@iris-box/core';
import type { FakeSystem, FakeSystemOptions, RecordedCall } from '../index.ts';

export const ok = (out = ''): CaptureResult => ({
  ok: true,
  out,
  err: '',
  missing: false,
});
export const bad = (err = '', out = ''): CaptureResult => ({
  ok: false,
  out,
  err,
  missing: false,
});
export const missing = (): CaptureResult => ({
  ok: false,
  out: '',
  err: '',
  missing: true,
});

/** binder 가 있는 Ubuntu arm64 호스트처럼 보이는 가짜 /proc·/dev */
export function fakeHostFs(
  files: Record<string, string | Uint8Array> = {
    '/proc/filesystems': 'nodev\tbinder\n',
    '/proc/version': 'Linux version 6.8.0',
  },
  existing: readonly string[] = ['/dev/dma_heap/system']
): HostSystem['fs'] {
  return {
    existsSync: (p: string) => existing.includes(p),
    readFileSync(p: string) {
      if (!Object.hasOwn(files, p))
        throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return files[p];
    },
    accessSync() {},
  } as HostSystem['fs'];
}

/** docker info / compose / getconf 에 정상 응답하는 기본 capture */
export function hostCapture(
  cmd: string,
  args: readonly string[]
): CaptureResult | null {
  if (cmd === 'getconf') return ok('4096');
  if (args[0] === 'info') return ok('Ubuntu 24.04|6.8.0|aarch64');
  if (args[0] === 'compose') return ok('Docker Compose version v2');
  // 설치 뒤 확인: 카카오톡 패키지가 있다고 답한다
  if (args[0] === 'exec' && String(args.at(-1)).startsWith('pm list packages'))
    return ok('package:com.kakao.talk');
  return null;
}

/**
 * 임시 폴더 두 개(설정 폴더, 패키지 루트)와 호출 기록을 가진 가짜 System.
 * capture/run/pipeFile/fetch 는 options 로 바꿀 수 있고, 바꾸지 않으면 "모두 성공"으로 답한다 (fetch 는 실패).
 * 다 쓰면 cleanup() 으로 임시 폴더를 지운다.
 */
export function createFakeSystem(options: FakeSystemOptions = {}): FakeSystem {
  const base = mkdtempSync(join(tmpdir(), 'iris-box-test-'));
  const home = join(base, 'home');
  const root = join(base, 'root');
  mkdirSync(join(root, 'image'), { recursive: true });
  const calls: RecordedCall[] = [];
  const lines = { out: [] as string[], err: [] as string[] };
  const capture = options.capture ?? (() => null);
  const sys: FakeSystem = {
    base,
    home,
    calls,
    lines,
    cleanup: () => rmSync(base, { recursive: true, force: true }),
    env: { IRIS_BOX_HOME: home, ...options.env },
    platform: options.platform ?? 'linux',
    arch: options.arch ?? 'arm64',
    root,
    fs: fakeHostFs(),
    isTTY: true,
    owner: '1000:1000',
    stdin: Readable.from([]),
    WebSocket: globalThis.WebSocket,
    async sleep(ms) {
      calls.push({ kind: 'sleep', ms });
    },
    out: (s) => void lines.out.push(s),
    err: (s) => void lines.err.push(s),
    run(cmd, args, opts?: SpawnOptions) {
      calls.push({ kind: 'run', cmd, args, options: opts });
      return options.run ? options.run(cmd, args, opts) : 0;
    },
    capture(cmd, args, opts?: SpawnOptions) {
      calls.push({ kind: 'capture', cmd, args, options: opts });
      return capture(cmd, args, opts) ?? hostCapture(cmd, args) ?? ok('true');
    },
    async pipeFile(file, cmd, args) {
      calls.push({ kind: 'pipe', file, cmd, args });
      return options.pipeFile ? options.pipeFile(file, cmd, args) : 0;
    },
    async fetch(input, init) {
      const url = String(input);
      calls.push({ kind: 'fetch', url, init });
      if (!options.fetch) throw new Error('fetch 가 준비되지 않았습니다');
      return (await options.fetch(url, init)) as Response;
    },
    async spawnDetached(cmd, args, logFile) {
      calls.push({ kind: 'spawn', cmd, args, logFile });
      throw new Error('spawnDetached 가 준비되지 않았습니다');
    },
    async connect(target) {
      calls.push({ kind: 'connect', target });
      throw new Error('connect 가 준비되지 않았습니다');
    },
    isAlive: () => false,
    kill() {},
    ...options.props,
  };
  return sys;
}

/** 설정 파일을 미리 만들어 둔다 (init 을 거치지 않고) */
export function writeConfig(
  sys: Pick<FakeSystem, 'home'>,
  text = 'IRIS_BOX_IMAGE=iris-box:local\nIRIS_BOX_NAME=box1\nIRIS_BOX_BIND=127.0.0.1\nIRIS_BOX_PORT=3000\nIRIS_TOKEN=secret-token\n'
): void {
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(join(sys.home, '.env'), text);
}

/** 기록된 호출 중 docker 인자 목록만 */
export const dockerArgs = (
  sys: Pick<FakeSystem, 'calls'>,
  kind?: RecordedCall['kind']
): (readonly string[] | undefined)[] =>
  sys.calls
    .filter((c) => c.cmd === 'docker' && (!kind || c.kind === kind))
    .map((c) => c.args);

export * from './ports.ts';
export * from './vm.ts';
