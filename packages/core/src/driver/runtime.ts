// direct · vm 드라이버를 RuntimeDriver(api/driver.ts) 로. 데스크톱 백엔드가 쓰는 모양이다.
// 시제품은 메서드마다 설정(.env)을 받고, 켜졌는지를 boolean 으로, 상태를 게스트의 문자열로 돌려준다 — 그 차이를 여기서 맞춘다.
// 설정은 부를 때마다 ~/.iris-box/.env 에서 새로 읽는다 (CLI 와 같은 파일).
import { existsSync, readFileSync } from 'node:fs';
import {
  ACCELERATORS,
  type Accelerator,
  type AcceleratorStatus,
  type AdbLease,
  type ControlChannelStatus,
  type EnableAcceleratorResult,
  type InstallApkOptions,
  type LogOptions,
  type LogSource,
  type Progress,
  type ProgressListener,
  type RuntimeDriver,
  type RuntimePhase,
  type RuntimeStatus,
} from '../api/driver.ts';
import { IrisBoxError } from '../api/errors.ts';
import type { HostSystem, ProcessHost } from '../api/system.ts';
import { processCapture } from '../host/capture.ts';
import { irisEndpoint } from '../host/paths.ts';
import { fail, loadConfig, peekConfig } from './config.ts';
import {
  createDirectDriver,
  type DirectDriverOptions,
  type LongRunner,
} from './direct.ts';
import { irisInfo } from './iris-info.ts';
import { withDriverLock } from './lock.ts';
import { LOOPBACK } from './loopback.ts';
import { createDriverSelector, toProbe } from './select.ts';
import { createVmDriver, type VmDriverOptions } from './vm/driver.ts';
import {
  followHostFile,
  followIrisLog,
  followLogcat,
  irisLogTail,
  type AndroidShell,
} from './logs.ts';
import { sh, vmKakaoTarget } from './vm/flows.ts';
import {
  inspectKakao,
  installKakaoApks,
  type KakaoInstallOptions,
} from './kakao/install.ts';

const ANDROID_LOG = 'logcat -d -t 300';
const CONSOLE_TAIL_LINES = 200;
/**
 * vm 의 "VM 로그"에 콘솔 뒤로 붙이는 게스트 안의 기록. 안드로이드 컨테이너를 띄우는 스크립트(android-up)의 진행 기록과
 * 커널 메시지 — 안드로이드 init 과 끝난 서비스의 까닭(예: binder 를 열지 못함)은 logcat 이 아니라 여기에 남는다.
 * 부팅에 실패해 컨테이너가 꺼져 있으면 logcat 을 읽을 수 없으므로 이것이 유일한 단서다
 */
const GUEST_LOG = [
  "echo '=== 게스트: 안드로이드 컨테이너 진행 기록 (/var/log/iris-box.log) ==='",
  'tail -n 20 /var/log/iris-box.log',
  "echo '=== 게스트: 커널 메시지 (dmesg) ==='",
  'dmesg | tail -n 80',
].join('; ');

/** 카카오톡 설치의 진행을 RuntimeDriver 의 진행 알림으로 */
function kakaoOptions(
  onProgress: ProgressListener | undefined,
  options: InstallApkOptions = {}
): KakaoInstallOptions {
  return {
    reinstall: options.reinstall === true,
    onStep: (message) => onProgress?.({ step: 'install-kakao', message }),
  };
}

/** 접속 토큰을 어디서 읽는지. 주면 설정 파일의 IRIS_TOKEN 대신 이것을 쓴다 (데스크톱: SecretStore) */
export type TokenSource = () => Promise<string>;

/** 설정 파일을 읽고, 토큰 출처가 있으면 그 값을 IRIS_TOKEN 자리에 넣는다 (파일에는 쓰지 않는다) */
function configReader(home: string, token?: TokenSource) {
  return async () => {
    const config = loadConfig(home);
    if (token) config.IRIS_TOKEN = await token();
    return config;
  };
}

/**
 * ProcessHost 로 오래 걸리는 명령을 실행한다 — 끝날 때까지 이벤트 루프를 막지 않고, 출력은 줄마다 onLine 으로.
 * 시작하지 못하면(명령 없음) sys.run 과 같이 IrisBoxError('host').
 */
export function processRunner(processes: ProcessHost): LongRunner {
  return async (cmd, args, onLine) => {
    const child = processes.spawn({ cmd, args });
    child.onLine((_stream, line) => onLine?.(line));
    const exit = await child.exited;
    if (exit.code === null && exit.signal === null)
      throw new IrisBoxError('host', `${cmd}를 실행하지 못했습니다.`);
    return exit.code ?? 1;
  };
}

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

const lease = (f: {
  port: number;
  keyFile: string;
  close(): Promise<void>;
}): AdbLease => ({
  host: LOOPBACK,
  port: f.port,
  keyFile: f.keyFile,
  close: () => f.close(),
});

/** iris-ex 는 Iris-EX 로그, android 는 logcat 을 흘려 읽는다 (logs.ts) */
const follow = (
  source: 'iris-ex' | 'android',
  shell: AndroidShell,
  signal: AbortSignal,
  sys: Pick<HostSystem, 'sleep'>
) =>
  (source === 'android' ? followLogcat : followIrisLog)(shell, {
    signal,
    sleep: (ms) => sys.sleep(ms),
  });

/** 흘려 읽는 동안 안드로이드에 묻지 못하면(꺼짐, 끊김) 빈 결과로 넘기지 않고 멈춘다 */
export function checkedShell(
  run: (script: string) => Promise<{ ok: boolean; out: string; err: string }>
): AndroidShell {
  return async (script) => {
    const r = await run(script);
    if (!r.ok)
      fail(
        `로그를 읽지 못했습니다${r.err ? `: ${r.err.split('\n')[0]}` : '.'}`
      );
    return r.out;
  };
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

export interface RuntimeExtras {
  /** 주면 설정 파일의 IRIS_TOKEN 대신 쓴다 */
  token?: TokenSource;
}

export function createDirectRuntime(
  sys: HostSystem,
  home: string,
  options: DirectDriverOptions & RuntimeExtras = {}
): RuntimeDriver {
  const d = createDirectDriver(sys, home, options);
  const load = configReader(home, options.token);
  return {
    id: 'direct',
    probe: async () => toProbe('direct', await d.detect(peekConfig(home))),
    prepare: (onProgress?: ProgressListener) =>
      withDriverLock(home, 'prepare', async () => {
        const config = await load();
        const building = {
          step: 'build-image',
          message: 'Iris-EX를 포함한 안드로이드 이미지를 만드는 중',
        };
        onProgress?.(building);
        // docker 의 출력 줄은 화면에 싣지 않는다 (진행 중이라는 것만 다시 알린다)
        const code = await d.build(config, undefined, () =>
          onProgress?.(building)
        );
        if (code !== 0)
          fail(`이미지를 만들지 못했습니다 (docker build 종료 코드 ${code}).`);
      }),
    up: (onProgress?: ProgressListener) =>
      withDriverLock(home, 'up', async () => {
        const config = await load();
        if (d.isRunning(config)) return;
        const starting = {
          step: 'start-container',
          message: '안드로이드 컨테이너를 시작하는 중',
        };
        onProgress?.(starting);
        if ((await d.up(config, () => onProgress?.(starting))) !== 0)
          fail(
            '안드로이드 컨테이너를 시작하지 못했습니다 (docker compose up).'
          );
      }),
    down: () =>
      withDriverLock(home, 'down', async () => {
        // 끄기에는 토큰이 필요 없다 — 토큰 출처(SecretStore)를 쓸 수 없어도 끌 수 있게 설정 파일만 읽는다
        const code = await d.stopCleanlyLong(loadConfig(home));
        if (code !== 0)
          fail(`중지하지 못했습니다 (docker compose stop 종료 코드 ${code}).`);
      }),
    async status() {
      // 켜져 있는지는 토큰 없이 본다 — 상태를 묻는 것만으로 설정 파일·토큰을 만들지 않게.
      // 켜져 있으면(이미 켠 적이 있으면) 토큰도 이미 있다. Iris-EX 에 물을 때만 읽는다
      const s = await d.status(peekConfig(home));
      if (!s.running) return stopped('direct');
      const config = await load();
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
    android: async (shellCommand) => d.android(await load(), shellCommand),
    inspectApk: async (files) =>
      inspectKakao(d.kakaoTarget(await load()), files),
    installApk: (files, onProgress, options) =>
      withDriverLock(home, 'install-kakao', async () =>
        installKakaoApks(
          d.kakaoTarget(await load()),
          files,
          kakaoOptions(onProgress, options)
        )
      ),
    async *logs(
      source: LogSource,
      signal: AbortSignal,
      options: LogOptions = {}
    ) {
      if (source === 'vm') fail('direct 방식에는 VM 로그가 없습니다.', 'input');
      const config = await load();
      if (options.follow) {
        d.requireRunning(config);
        yield* follow(
          source,
          checkedShell(async (script) => d.android(config, script)),
          signal,
          sys
        );
        return;
      }
      const r = d.logText(config, source === 'android');
      yield* linesOf(r.out, signal);
    },
    backup: (file, onProgress) =>
      withDriverLock(home, 'backup', async () => {
        onProgress?.({ step: 'backup', message: '데이터를 백업하는 중' });
        await d.backup(await load(), file);
      }),
    restore: (file, onProgress) =>
      withDriverLock(home, 'restore', async () => {
        const config = await load();
        onProgress?.({ step: 'restore', message: '백업을 복원하는 중' });
        // 데스크톱은 화면에서 한 번 더 묻고 부른다 (CLI 의 --yes)
        await d.restore(config, file, true);
      }),
    openAdb: async () => lease(await d.openAdb(loadConfig(home))),
  };
}

/** 게스트가 /run/iris-box/state 에 적는 진행 상태 → phase (#13 본문의 표) */
export function vmPhase(state: string): RuntimePhase {
  if (state.startsWith('error: ')) return 'error';
  if (state === 'starting') return 'booting';
  if (state === 'stopping') return 'stopping';
  return 'starting';
}

/**
 * VM 이 켜진 뒤 안드로이드가 뜰 때까지 기다리는 간격과 횟수. 처음에는 안드로이드 이미지(약 0.87GB)를 VM 안에서 받으므로
 * 인터넷이 느리면 오래 걸린다 — 넉넉히 40분
 */
export const ANDROID_WAIT = { tries: 1200, intervalMs: 2000 };

/** 게스트가 안드로이드 부팅을 마치지 못하고 컨테이너를 다시 띄웠을 때 (untilAndroid) */
const BOOT_FAILED =
  '안드로이드가 부팅을 완료하지 못하고 다시 시작되었습니다. 로그 보기에서 VM 로그의 마지막 부분을 확인하세요.';

/** 안드로이드 이미지의 크기 (표에 보이는 것과 같은 어림값. VM 안의 podman 이 받는 양을 호스트는 알 수 없다) */
const ANDROID_IMAGE_SIZE = '약 0.87GB';

/**
 * 게스트의 진행 상태 → 켜기 진행 한 줄. 몇 분째인지 붙여 멈추지 않았음을 보인다. 얼마나 남았는지는 알 수 없어 fraction 이 없다
 * (화면은 숫자 없이 움직이는 막대로 그린다)
 */
export function vmBootProgress(state: string, elapsedMs: number): Progress {
  const minutes = Math.floor(elapsedMs / 60_000);
  const since = minutes > 0 ? ` · ${minutes}분째` : '';
  if (state.startsWith('pulling '))
    return {
      step: 'pull-android',
      message: `안드로이드 이미지를 다운로드하는 중 (처음 한 번, ${ANDROID_IMAGE_SIZE}, 인터넷 속도에 따라 수 분~수십 분${since})`,
    };
  if (state === 'building')
    return {
      step: 'build-android',
      message: `안드로이드 이미지에 Iris-EX를 추가하는 중${since}`,
    };
  if (state === 'starting' || state === 'restarting')
    return { step: 'boot-android', message: `안드로이드 시작 중${since}` };
  return { step: 'boot-guest', message: `게스트 부팅 중${since}` };
}

export interface VmRuntimeOptions extends VmDriverOptions, RuntimeExtras {
  /** 안드로이드가 뜰 때까지 기다리는 간격과 횟수 (기본 ANDROID_WAIT) */
  androidWait?: { tries: number; intervalMs: number };
}

export function createVmRuntime(
  sys: HostSystem,
  home: string,
  options: VmRuntimeOptions = {}
): RuntimeDriver {
  const v = createVmDriver(sys, home, options);
  const load = configReader(home, options.token);
  const wait = options.androidWait ?? ANDROID_WAIT;
  /**
   * 이번 켜기에서 안드로이드가 부팅을 마치지 못했다고 판단했을 때 보인 글. 게스트는 그 뒤에도 컨테이너(또는 VM)를 다시 띄우며
   * 진행 상태를 다시 적으므로, 상태 묻기가 그것을 "시작 중"으로 보이지 않게 기억해 둔다. 안드로이드가 끝내 뜨면(running) 그대로 보이고,
   * 다시 켜거나 끄면 지운다
   */
  let bootFailure: string | undefined;

  /**
   * 켠 VM 안에서 안드로이드가 뜰 때까지(게스트 상태 running) 상태를 읽어 진행을 알린다. 같은 글은 다시 알리지 않는다.
   * 게스트가 오류를 적거나 VM 이 꺼지거나 너무 오래 걸리면 IrisBoxError.
   * 게스트(android-up)는 부팅이 5분 안에 끝나지 않으면 error 를 적고 같은 초에 restarting 으로 덮어쓴 뒤 컨테이너를 다시 띄운다
   * (게스트 이미지 iris-box-guest-1). 그래서 다른 상태를 본 뒤에 restarting 이 보이면 부팅 실패로 본다 — 부팅을 마친 뒤의
   * 다시 시작(안드로이드가 스스로 재부팅)은 running 을 먼저 보고 여기서 돌아가므로 걸리지 않는다.
   * 안드로이드 init 은 재부팅이 늦으면 /proc/sysrq-trigger 로 커널을 멈추게 하는데, 컨테이너가 privileged 라 게스트 커널이 패닉하고
   * VM 이 통째로 다시 부팅한다. 그러면 restarting 없이 preparing 부터 다시 적히므로, starting 을 본 뒤의 preparing 도 부팅 실패로 본다
   */
  async function untilAndroid(
    config: Awaited<ReturnType<typeof load>>,
    onProgress?: ProgressListener
  ): Promise<void> {
    let last = '';
    let before = '';
    let started = false;
    for (let i = 0; i < wait.tries; i++) {
      const s = await v.status(config);
      if (!s.running)
        fail(
          '안드로이드를 시작하는 중에 VM이 종료되었습니다. 로그 보기에서 VM 콘솔 로그를 확인하세요.'
        );
      const state = s.state as string;
      if (state === 'running') return;
      if (state.startsWith('error: '))
        fail(
          `안드로이드를 시작하지 못했습니다: ${state.slice('error: '.length)}`
        );
      if (
        (state === 'restarting' && before !== '' && before !== 'restarting') ||
        (state === 'preparing' && started)
      ) {
        bootFailure = BOOT_FAILED;
        fail(BOOT_FAILED);
      }
      before = state;
      started ||= state === 'starting';
      const progress = vmBootProgress(state, i * wait.intervalMs);
      if (progress.message !== last) onProgress?.(progress);
      last = progress.message;
      await sys.sleep(wait.intervalMs);
    }
    fail(
      `${Math.round((wait.tries * wait.intervalMs) / 60_000)}분 동안 기다렸지만 안드로이드가 시작되지 않았습니다. 로그 보기에서 VM 콘솔 로그를 확인하세요.`
    );
  }

  return {
    id: 'vm',
    async probe() {
      const config = peekConfig(home);
      const accel = v.accelerator(config);
      return toProbe(
        'vm',
        await v.detect(config),
        (ACCELERATORS as readonly string[]).includes(accel as string)
          ? (accel as Accelerator)
          : undefined
      );
    },
    prepare: (onProgress?: ProgressListener) =>
      withDriverLock(home, 'prepare', async () => {
        onProgress?.({
          step: 'prepare-vm',
          message: 'VM 디스크와 전달할 파일을 준비하는 중',
        });
        await v.prepare(await load(), onProgress);
      }),
    async up(onProgress?: ProgressListener) {
      // 단계: 게스트 부팅(게스트 에이전트가 답할 때까지) → 안드로이드 이미지 받기(처음 한 번) → 안드로이드 켜기
      bootFailure = undefined;
      const config = await withDriverLock(home, 'up', async () => {
        onProgress?.({ step: 'boot-guest', message: '게스트 부팅 중' });
        const loaded = await load();
        await v.up(loaded);
        return loaded;
      });
      // 안드로이드를 기다리는 동안(처음에는 수십 분일 수 있다)은 작업 잠금을 풀어 둔다 — 그사이 `iris-box down` 등으로 끌 수 있고,
      // 끄면 기다리기는 "VM 이 꺼졌습니다" 로 바로 끝난다. 기다리기는 상태를 읽기만 한다
      await untilAndroid(config, onProgress);
    },
    down: () =>
      withDriverLock(home, 'down', async () => {
        bootFailure = undefined;
        // 끄기에는 토큰이 필요 없다 (위와 같은 이유)
        await v.stop(loadConfig(home));
      }),
    async status() {
      // direct 와 같이: 켜져 있는지는 토큰 없이 본다
      const s = await v.status(peekConfig(home));
      if (!s.running) return stopped('vm');
      const state = s.state as string;
      // 안드로이드가 끝내 뜨면 잊는다 — 그 뒤의 정상적인 재부팅(restarting)이 지난 오류로 보이지 않게
      if (state === 'running') bootFailure = undefined;
      if (bootFailure !== undefined)
        return { ...stopped('vm'), phase: 'error', message: bootFailure };
      if (state !== 'running') {
        const phase = vmPhase(state);
        const out: RuntimeStatus = {
          ...stopped('vm'),
          phase,
        };
        if (phase === 'error') out.message = state.slice('error: '.length);
        return out;
      }
      const config = await load();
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
      const r = await v.exec(await load(), sh(shellCommand));
      return { ok: r.ok, out: r.out, err: r.err, missing: false };
    },
    inspectApk: async (files) =>
      inspectKakao(vmKakaoTarget(sys, v, await load()), files),
    installApk: (files, onProgress, options) =>
      withDriverLock(home, 'install-kakao', async () =>
        installKakaoApks(
          vmKakaoTarget(sys, v, await load()),
          files,
          kakaoOptions(onProgress, options)
        )
      ),
    async *logs(
      source: LogSource,
      signal: AbortSignal,
      options: LogOptions = {}
    ) {
      if (source === 'vm' && options.follow) {
        yield* followHostFile(v.paths.console, CONSOLE_TAIL_LINES, {
          signal,
          sleep: (ms) => sys.sleep(ms),
        });
        return;
      }
      if (source === 'vm') {
        const file = v.paths.console;
        const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
        yield* linesOf(
          text.trimEnd().split('\n').slice(-CONSOLE_TAIL_LINES).join('\n'),
          signal
        );
        // VM 이 켜져 있으면 게스트 안의 기록을 뒤에 붙인다. 꺼져 있거나 답이 없으면 콘솔만
        const guest = await v
          .guestExec(peekConfig(home), '/bin/sh', ['-c', GUEST_LOG], {
            timeoutMs: 15_000,
          })
          .catch(() => undefined);
        if (guest?.out) yield* linesOf(guest.out, signal);
        return;
      }
      const config = await load();
      if (options.follow) {
        yield* follow(
          source,
          checkedShell((script) => v.exec(config, sh(script))),
          signal,
          sys
        );
        return;
      }
      const r = await v.exec(
        config,
        sh(source === 'android' ? ANDROID_LOG : irisLogTail())
      );
      yield* linesOf(r.out, signal);
    },
    backup: (file, onProgress) =>
      withDriverLock(home, 'backup', async () => {
        onProgress?.({
          step: 'backup',
          message: 'VM 데이터 디스크를 백업하는 중',
        });
        await v.backup(await load(), file);
      }),
    restore: (file, onProgress) =>
      withDriverLock(home, 'restore', async () => {
        onProgress?.({ step: 'restore', message: '백업을 복원하는 중' });
        // 데스크톱은 화면에서 한 번 더 묻고 부른다 (CLI 의 --yes)
        await v.restore(await load(), file, true);
      }),
    openAdb: async () => lease(await v.openAdb(loadConfig(home))),
  };
}

/** UAC 창(관리자 권한 묻기)에 사용자가 답할 때까지 기다리는 최대 시간 (데스크톱 백엔드) */
export const ELEVATE_TIMEOUT_MS = 10 * 60_000;

/** vm 드라이버의 가상화 가속 — 상태를 묻고, Windows 에서는 켠다 (데스크톱의 runtime.accelerator · runtime.enableAccelerator) */
export interface AcceleratorControl {
  status(): Promise<AcceleratorStatus>;
  /** 사용자가 화면에서 누른 뒤에만 부른다 (Windows 는 UAC 창이 뜬다) */
  enable(): Promise<EnableAcceleratorResult>;
}

/** 설정은 부를 때마다 새로 읽는다 (다시 시작한 뒤에도 앱을 다시 띄우지 않고 다시 묻기만 하면 된다) */
export function createAcceleratorControl(
  sys: HostSystem,
  home: string,
  options: VmDriverOptions = {}
): AcceleratorControl {
  const v = createVmDriver(sys, home, options);
  return {
    status: () => v.acceleratorStatus(peekConfig(home)),
    enable: () => v.enableAccelerator(peekConfig(home)),
  };
}

/** vm 드라이버의 제어 채널 허용 (데스크톱의 runtime.controlChannel · runtime.setControlChannel) */
export interface ControlChannelControl {
  status(): Promise<ControlChannelStatus>;
  /** 사용자가 화면에서 고른 뒤에만 부른다. 설정 파일에 남긴다 */
  set(allowed: boolean): Promise<ControlChannelStatus>;
}

/** 설정은 부를 때마다 새로 읽는다 */
export function createControlChannelControl(
  sys: HostSystem,
  home: string,
  options: VmDriverOptions = {}
): ControlChannelControl {
  const v = createVmDriver(sys, home, options);
  return {
    status: async () => v.controlChannel(peekConfig(home)),
    set: (allowed) => v.setControlChannel(allowed),
  };
}

export interface RuntimeDriversOptions extends RuntimeExtras {
  direct?: DirectDriverOptions;
  vm?: VmDriverOptions;
  /**
   * 주면 오래 걸리는 docker 명령과 점검·상태의 짧은 명령(docker, qemu --version, PowerShell)을 이것으로 띄운다
   * (이벤트 루프를 막지 않음 — 데스크톱 백엔드). 기본은 sys.run · sys.capture
   */
  processes?: ProcessHost;
}

/** 두 드라이버와 자동 선택기, 가속 상태·켜기, 제어 채널 허용 (데스크톱 백엔드의 진입점) */
export function createRuntimeDrivers(
  sys: HostSystem,
  home: string,
  options: RuntimeDriversOptions = {}
) {
  const { token, processes } = options;
  const capture = processes ? processCapture(processes) : undefined;
  const direct = createDirectRuntime(sys, home, {
    // 데스크톱의 안내 글은 앱의 화면을 가리킨다
    surface: 'app',
    ...(processes ? { runLong: processRunner(processes), capture } : {}),
    ...options.direct,
    token,
  });
  // 데스크톱의 안내 글은 앱의 화면을 가리킨다 (설정 폴더가 ~/.iris-box 가 아니다)
  const vmOptions: VmDriverOptions = { surface: 'app', ...options.vm };
  const vm = createVmRuntime(sys, home, {
    ...(capture ? { capture } : {}),
    ...vmOptions,
    token,
  });
  const accelerator = createAcceleratorControl(sys, home, {
    ...(processes
      ? {
          capture,
          elevatedCapture: processCapture(processes, ELEVATE_TIMEOUT_MS),
        }
      : {}),
    ...vmOptions,
  });
  const selector = createDriverSelector({ direct, vm });
  const control = createControlChannelControl(sys, home, {
    ...(capture ? { capture } : {}),
    ...vmOptions,
  });
  return {
    direct,
    vm,
    selector,
    accelerator,
    controlChannel: {
      status: () => control.status(),
      // 허용을 바꾸면 vm 의 "제어 채널" 점검 결과가 바뀐다 — 기억한 점검을 버려 다음 runtime.probe 가 새로 묻게
      async set(allowed: boolean) {
        const result = await control.set(allowed);
        selector.forget();
        return result;
      },
    } satisfies ControlChannelControl,
  };
}
