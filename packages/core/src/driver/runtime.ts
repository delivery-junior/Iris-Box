// direct · vm 드라이버를 RuntimeDriver(api/driver.ts) 로. 데스크톱 백엔드가 쓰는 모양이다.
// 시제품은 메서드마다 설정(.env)을 받고, 켜졌는지를 boolean 으로, 상태를 게스트의 문자열로 돌려준다 — 그 차이를 여기서 맞춘다.
// 설정은 부를 때마다 ~/.iris-box/.env 에서 새로 읽는다 (CLI 와 같은 파일).
import { existsSync, readFileSync } from 'node:fs';
import {
  ACCELERATORS,
  type Accelerator,
  type LogSource,
  type ProgressListener,
  type RuntimeDriver,
  type RuntimePhase,
  type RuntimeStatus,
} from '../api/driver.ts';
import type { HostSystem } from '../api/system.ts';
import { irisEndpoint } from '../host/paths.ts';
import { fail, loadConfig, peekConfig } from './config.ts';
import { createDirectDriver, type DirectDriverOptions } from './direct.ts';
import { irisInfo } from './iris-info.ts';
import { createDriverSelector, toProbe } from './select.ts';
import {
  createVmDriver,
  vmUnsupported,
  type VmDriverOptions,
} from './vm/driver.ts';
import { sh } from './vm/flows.ts';

const NO_ADB =
  'adb 를 이 컴퓨터로 여는 기능은 아직 없습니다. 지금은 어느 드라이버도 adb 를 호스트로 넘기지 않습니다.';
const IRIS_LOG_TAIL = 'tail -n 200 /data/iris-ex/iris.log';
const ANDROID_LOG = 'logcat -d -t 300';
const CONSOLE_TAIL_LINES = 200;

const endpoints = async (home: string) => {
  const { host, port } = irisEndpoint(peekConfig(home));
  return { irisUrl: `http://${host}:${port}` };
};

async function* linesOf(
  text: string,
  signal: AbortSignal
): AsyncGenerator<string> {
  for (const line of text.split('\n')) {
    if (signal.aborted) return;
    yield line;
  }
}

const stopped = (driver: RuntimeStatus['driver']): RuntimeStatus => ({
  driver,
  phase: 'stopped',
  android: { booted: false },
  kakaoTalk: { installed: false, loggedIn: 'unknown' },
  irisEx: { reachable: false },
});

function kakaoTalk(kakao: string, loggedIn: boolean) {
  return kakao
    ? { installed: true, version: kakao, loggedIn }
    : { installed: false, loggedIn };
}

function irisEx(info: Awaited<ReturnType<typeof irisInfo>>) {
  const out: RuntimeStatus['irisEx'] = { reachable: info.reachable };
  if (info.version) out.version = info.version;
  if (info.realtimeMode) out.realtimeMode = info.realtimeMode;
  return out;
}

export function createDirectRuntime(
  sys: HostSystem,
  home: string,
  options: DirectDriverOptions = {}
): RuntimeDriver {
  const d = createDirectDriver(sys, home, options);
  return {
    id: 'direct',
    probe: async () => toProbe('direct', d.detect(peekConfig(home))),
    async prepare(onProgress?: ProgressListener) {
      const config = loadConfig(home);
      onProgress?.({
        step: 'build-image',
        message: 'Iris-EX 를 얹은 안드로이드 이미지를 만드는 중',
      });
      const code = await d.build(config);
      if (code !== 0)
        fail(`이미지를 만들지 못했습니다 (docker build 종료 코드 ${code}).`);
    },
    async up(onProgress?: ProgressListener) {
      const config = loadConfig(home);
      if (d.isRunning(config)) return;
      onProgress?.({
        step: 'start-container',
        message: '안드로이드 컨테이너를 켜는 중',
      });
      if ((await d.up(config)) !== 0)
        fail('안드로이드 컨테이너를 켜지 못했습니다 (docker compose up).');
    },
    async down() {
      const code = d.stopCleanly(loadConfig(home));
      if (code !== 0)
        fail(`끄지 못했습니다 (docker compose stop 종료 코드 ${code}).`);
    },
    async status() {
      const config = loadConfig(home);
      const s = d.status(config);
      if (!s.running) return stopped('direct');
      const booted = s.booted as boolean;
      return {
        driver: 'direct',
        phase: booted ? 'ready' : 'booting',
        android: { booted },
        kakaoTalk: kakaoTalk(s.kakao as string, s.loggedIn as boolean),
        irisEx: irisEx(await irisInfo(sys, config)),
      };
    },
    endpoints: async () => endpoints(home),
    android: async (shellCommand) => d.android(loadConfig(home), shellCommand),
    installApk: (files) => d.installKakao(loadConfig(home), files),
    async *logs(source: LogSource, signal: AbortSignal) {
      if (source === 'vm')
        fail('direct 드라이버에는 VM 로그가 없습니다.', 'input');
      const r = d.logText(loadConfig(home), source === 'android');
      yield* linesOf(r.out, signal);
    },
    async backup(file) {
      d.backup(loadConfig(home), file);
    },
    async restore(file) {
      loadConfig(home);
      // 데스크톱은 화면에서 한 번 더 묻고 부른다 (CLI 의 --yes)
      d.restore(file, true);
    },
    openAdb: async () => fail(NO_ADB),
  };
}

/** 게스트가 /run/iris-box/state 에 적는 진행 상태 → phase (#13 본문의 표) */
export function vmPhase(state: string): RuntimePhase {
  if (state.startsWith('error: ')) return 'error';
  if (state === 'starting') return 'booting';
  if (state === 'stopping') return 'stopping';
  return 'starting';
}

export function createVmRuntime(
  sys: HostSystem,
  home: string,
  options: VmDriverOptions = {}
): RuntimeDriver {
  const v = createVmDriver(sys, home, options);
  return {
    id: 'vm',
    async probe() {
      const config = peekConfig(home);
      const accel = v.accelerator(config);
      return toProbe(
        'vm',
        v.detect(config),
        (ACCELERATORS as readonly string[]).includes(accel as string)
          ? (accel as Accelerator)
          : undefined
      );
    },
    async prepare(onProgress?: ProgressListener) {
      onProgress?.({
        step: 'prepare-vm',
        message: 'VM 디스크와 넘길 파일을 준비하는 중',
      });
      await v.prepare(loadConfig(home), onProgress);
    },
    async up(onProgress?: ProgressListener) {
      onProgress?.({ step: 'boot-vm', message: 'VM 을 켜는 중' });
      await v.up(loadConfig(home));
    },
    async down() {
      await v.stop(loadConfig(home));
    },
    async status() {
      const config = loadConfig(home);
      const s = await v.status(config);
      if (!s.running) return stopped('vm');
      const state = s.state as string;
      if (state !== 'running') {
        const phase = vmPhase(state);
        const out: RuntimeStatus = {
          ...stopped('vm'),
          phase,
        };
        if (phase === 'error') out.message = state.slice('error: '.length);
        return out;
      }
      const a = await v.androidStatus(config);
      return {
        driver: 'vm',
        phase: a.booted ? 'ready' : 'booting',
        android: { booted: a.booted },
        kakaoTalk: kakaoTalk(a.kakao, a.loggedIn),
        irisEx: irisEx(await irisInfo(sys, config)),
      };
    },
    endpoints: async () => endpoints(home),
    async android(shellCommand) {
      const r = await v.exec(loadConfig(home), sh(shellCommand));
      return { ok: r.ok, out: r.out, err: r.err, missing: false };
    },
    installApk: (files) => v.installKakao(loadConfig(home), files),
    async *logs(source: LogSource, signal: AbortSignal) {
      if (source === 'vm') {
        const file = v.paths.console;
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        yield* linesOf(
          text.trimEnd().split('\n').slice(-CONSOLE_TAIL_LINES).join('\n'),
          signal
        );
        return;
      }
      const r = await v.exec(
        loadConfig(home),
        sh(source === 'android' ? ANDROID_LOG : IRIS_LOG_TAIL)
      );
      yield* linesOf(r.out, signal);
    },
    backup: async () => vmUnsupported('backup'),
    restore: async () => vmUnsupported('restore'),
    openAdb: async () => fail(NO_ADB),
  };
}

export interface RuntimeDriversOptions {
  direct?: DirectDriverOptions;
  vm?: VmDriverOptions;
}

/** 두 드라이버와 자동 선택기 (데스크톱 백엔드의 진입점) */
export function createRuntimeDrivers(
  sys: HostSystem,
  home: string,
  options: RuntimeDriversOptions = {}
) {
  const direct = createDirectRuntime(sys, home, options.direct);
  const vm = createVmRuntime(sys, home, options.vm);
  return { direct, vm, selector: createDriverSelector({ direct, vm }) };
}
