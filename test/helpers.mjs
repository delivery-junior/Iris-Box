// 테스트용 가짜 실행 환경. 실제 docker 를 부르지 않고, 내려받지 않고, 진짜 홈 폴더를 건드리지 않는다.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ok = (out = '') => ({ ok: true, out, err: '', missing: false });
export const bad = (err = '', out = '') => ({ ok: false, out, err, missing: false });

/** binder 가 있는 Ubuntu arm64 호스트처럼 보이는 가짜 /proc·/dev */
export function fakeHostFs(files = { '/proc/filesystems': 'nodev\tbinder\n', '/proc/version': 'Linux version 6.8.0' }, existing = ['/dev/dma_heap/system']) {
  return {
    existsSync: (p) => existing.includes(p),
    readFileSync(p) {
      if (!Object.hasOwn(files, p)) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return files[p];
    },
  };
}

/** docker info / compose / getconf 에 정상 응답하는 기본 capture */
export function hostCapture(cmd, args) {
  if (cmd === 'getconf') return ok('4096');
  if (args[0] === 'info') return ok('Ubuntu 24.04|6.8.0|aarch64');
  if (args[0] === 'compose') return ok('Docker Compose version v2');
  // 설치 뒤 확인: 카카오톡 패키지가 있다고 답한다
  if (args[0] === 'exec' && args.at(-1).startsWith('pm list packages')) return ok('package:com.kakao.talk');
  return null;
}

/**
 * 임시 폴더 두 개(설정 폴더, 패키지 루트)와 호출 기록을 가진 가짜 sys.
 * capture/run/pipeFile/fetch 는 over 로 바꿀 수 있고, 바꾸지 않으면 "모두 성공"으로 답한다.
 */
export function fakeSys(t, over = {}) {
  const base = mkdtempSync(join(tmpdir(), 'iris-box-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home');
  const root = join(base, 'root');
  mkdirSync(join(root, 'image'), { recursive: true });
  const calls = [];
  const lines = { out: [], err: [] };
  const capture = over.capture ?? (() => null);
  const sys = {
    base,
    home,
    calls,
    lines,
    env: { IRIS_BOX_HOME: home },
    platform: 'linux',
    arch: 'arm64',
    root,
    fs: fakeHostFs(),
    isTTY: true,
    owner: '1000:1000',
    async sleep(ms) {
      calls.push({ kind: 'sleep', ms });
    },
    out: (s) => lines.out.push(s),
    err: (s) => lines.err.push(s),
    run(cmd, args, opts) {
      calls.push({ kind: 'run', cmd, args, opts });
      return over.run ? over.run(cmd, args, opts) : 0;
    },
    capture(cmd, args, opts) {
      calls.push({ kind: 'capture', cmd, args, opts });
      return capture(cmd, args, opts) ?? hostCapture(cmd, args) ?? ok('true');
    },
    async pipeFile(file, cmd, args) {
      calls.push({ kind: 'pipe', file, cmd, args });
      return over.pipeFile ? over.pipeFile(file, cmd, args) : 0;
    },
    async fetch(url, init) {
      calls.push({ kind: 'fetch', url, init });
      if (!over.fetch) throw new Error('fetch 가 준비되지 않았습니다');
      return over.fetch(url, init);
    },
    ...over.props,
  };
  return sys;
}

/** 설정 파일을 미리 만들어 둔다 (init 을 거치지 않고) */
export function writeConfig(sys, text = 'IRIS_BOX_IMAGE=iris-box:local\nIRIS_BOX_NAME=box1\nIRIS_BOX_BIND=127.0.0.1\nIRIS_BOX_PORT=3000\nIRIS_TOKEN=secret-token\n') {
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(join(sys.home, '.env'), text);
}

/** 기록된 호출 중 docker 인자 목록만 */
export const dockerArgs = (sys, kind) => sys.calls.filter((c) => c.cmd === 'docker' && (!kind || c.kind === kind)).map((c) => c.args);
