// direct 드라이버: 호스트 Linux 커널에 binder 가 있을 때 호스트의 docker 로 안드로이드 컨테이너를 바로 띄운다.
// lib/cli.mjs 의 명령 몸통을 옮겼다 (명령줄 해석과 마지막 안내 줄은 packages/cli 에 남는다).
// 바깥은 주입받은 HostSystem 으로만 건드린다. 실패는 사용자에게 보여 줄 한 줄(IrisBoxError)로 던진다.
import {
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { ArtifactSpec } from '../api/artifacts.ts';
import type { CaptureResult, HostSystem } from '../api/system.ts';
import { syncCapture, type AsyncCapture } from '../host/capture.ts';
import { checkHost, formatChecks, type Check } from '../host/doctor.ts';
import { bindWarning, envFileOf, fail, type EnvValues } from './config.ts';
import {
  directBackupMeta,
  readDirectBackup,
  sealDirectBackup,
  startDirectBackup,
} from './direct-backup.ts';
import { ensureIrisApk } from './iris-apk.ts';
import { irisApkCache, irisApkSpecFor } from './iris-update.ts';
import { redroidBuildArgs, redroidImage } from './redroid.ts';
import { backupMismatches, META_NAME } from './vm/backup.ts';
import {
  adbSessionOff,
  adbSessionOn,
  ensureAdbKey,
  sessionId,
} from './adb-key.ts';
import { irisLogTail } from './logs.ts';
import { forwardLoopback, LOOPBACK } from './loopback.ts';
import {
  ensureHostPorts,
  portChangeText,
  portDetail,
  portStates,
  realPortProbe,
  type HostPort,
  type PortProbe,
} from './host-ports.ts';
import { irisEndpoint } from '../host/paths.ts';

const VOLUME = 'iris-box_android-data';
// backup/restore 의 도우미 컨테이너. 태그가 아니라 digest(여러 CPU 구조를 담은 목록의 digest)로 고정한다.
// Dependabot 은 코드 안의 문자열을 따라가지 못하므로 손으로 올린다 — 방법은 docs/DESIGN.md 의 "5. 데이터는 named volume 하나".
export const HELPER_IMAGE =
  'busybox:1.38.0@sha256:a46257e06c82ad85242d0d38077d0a52d9896389ca60a1a59d3463db586e5fa4';
// 안드로이드 init 은 docker 의 종료 신호(SIGTERM)를 무시한다. 그래서 끄기 전에 안드로이드에게 직접 종료를 요청하고,
// docker stop 이 먼저 시작되도록(그래야 restart 정책이 다시 켜지 않는다) 컨테이너 안에서 잠깐 기다렸다가 요청한다.
const SHUTDOWN_REQUEST = 'sleep 2; setprop sys.powerctl shutdown';
// 정상 종료를 기다리는 최대 시간(초). 넘으면 docker 가 강제로 끝낸다.
const SHUTDOWN_TIMEOUT_S = '30';
export const KAKAO_PACKAGE = 'com.kakao.talk';
// `up` 직후 토큰을 넣을 때: 0.5초 간격으로 최대 30초.
const TOKEN_PUT_ATTEMPTS = 60;
const TOKEN_PUT_INTERVAL_MS = 500;

// Iris-EX 는 카카오톡 DB 가 생긴 뒤에야 뜨므로, 그 전에는 로그 파일이 없다 (irisLogTail 이 안내를 찍는다).
const logCommand = (android: boolean) =>
  android ? 'logcat -d -t 300' : irisLogTail();

// 컨테이너 안의 adbd 가 듣는 포트. 호스트로 내보내지 않고(compose.yaml), adbd 는 화면 보기 동안만 켜며
// 그동안만 127.0.0.1 중계로 잇는다. 이 설치의 키로만 붙는다(ro.adb.secure=1, adb-key.ts).
export const ADB_PORT = 5555;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const NO_TOKEN =
  '설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init`을 다시 실행하세요.';

/**
 * 오래 걸리는 docker 명령(이미지 만들기, compose up·stop)을 실행하고 종료 코드를 돌려준다. onLine 은 출력 한 줄마다.
 * 기본은 sys.run (끝날 때까지 기다리며 화면에 그대로 — CLI). 데스크톱은 이벤트 루프를 막지 않는 것(processRunner)을 넣는다.
 */
export type LongRunner = (
  cmd: string,
  args: readonly string[],
  onLine?: (line: string) => void
) => Promise<number>;

export interface DirectDriverOptions {
  /** 내려받을 Iris-EX APK (기본: artifacts 목록의 고정 값) */
  irisApk?: ArtifactSpec;
  /** 기본: sys.run */
  runLong?: LongRunner;
  /**
   * 점검(detect)·상태(status)가 짧은 docker 명령을 기다리는 방법. 기본: sys.capture (이벤트 루프를 막는다 — CLI).
   * 데스크톱 백엔드는 막지 않는 것(processCapture)을 넣는다
   */
  capture?: AsyncCapture;
  /** openAdb 의 127.0.0.1 중계 (테스트에서 바꾼다) */
  forward?: typeof forwardLoopback;
  /** 켜기 전 포트 확인 — 열 수 있는가, 빈 포트 받기 (테스트에서 바꾼다. 기본: 잠깐 열어 본다) */
  ports?: PortProbe;
  /** 안내 글이 가리킬 곳. cli(기본): `iris-box init` · app: 데스크톱 앱 */
  surface?: 'cli' | 'app';
}

/** 안드로이드 쪽에서 본 상태 (켜져 있을 때만 채운다) */
/** 화면 보기 동안만 열린 adb (127.0.0.1 중계 + 이 설치의 키) */
export interface DirectAdbLease {
  readonly port: number;
  readonly keyFile: string;
  /** 중계를 닫고 안드로이드의 adbd 를 끈다. 여러 번 불러도 된다 */
  close(): Promise<void>;
}

export interface DirectStatus {
  running: boolean;
  booted?: boolean;
  /** 카카오톡 versionName. 설치 안 됐으면 빈 문자열 */
  kakao?: string;
  /** 카카오톡 DB 가 있는가 (로그인했는가) */
  loggedIn?: boolean;
}

export type DirectDriver = ReturnType<typeof createDirectDriver>;

export function createDirectDriver(
  sys: HostSystem,
  home: string,
  options: DirectDriverOptions = {}
) {
  const envFile = envFileOf(home);
  const composeFile = join(sys.root, 'compose.yaml');
  const imageDir = join(sys.root, 'image');

  const runLong: LongRunner =
    options.runLong ?? (async (cmd, args) => sys.run(cmd, args));
  const capture = options.capture ?? syncCapture(sys);
  const ports = options.ports ?? realPortProbe;
  const surface = options.surface ?? 'cli';
  /** 컨테이너가 이 컴퓨터에 여는 포트 (compose.yaml 의 ports) */
  const hostPorts = (config: Readonly<EnvValues>): HostPort[] => [
    {
      key: 'IRIS_BOX_PORT',
      label: 'Iris-EX',
      bind: config.IRIS_BOX_BIND || LOOPBACK,
      fallback: Number(irisEndpoint({}).port),
    },
  ];
  const composeArgs = (args: readonly string[]) => [
    'compose',
    '-f',
    composeFile,
    '--env-file',
    envFile,
    ...args,
  ];
  const compose = (args: readonly string[]) =>
    sys.run('docker', composeArgs(args));
  const composeLong = (
    args: readonly string[],
    onLine?: (line: string) => void
  ) => runLong('docker', composeArgs(args), onLine);
  const containerName = (config: Readonly<EnvValues>) =>
    config.IRIS_BOX_NAME || 'iris-box';
  const execArgs = (config: Readonly<EnvValues>, shellCommand: string) => [
    'exec',
    containerName(config),
    '/system/bin/sh',
    '-c',
    shellCommand,
  ];
  const android = (
    config: Readonly<EnvValues>,
    shellCommand: string
  ): CaptureResult => sys.capture('docker', execArgs(config, shellCommand));
  const inspectArgs = (config: Readonly<EnvValues>) => [
    'inspect',
    '-f',
    '{{.State.Running}}',
    containerName(config),
  ];
  const running = (r: CaptureResult) => r.ok && r.out === 'true';
  const isRunning = (config: Readonly<EnvValues>) =>
    running(sys.capture('docker', inspectArgs(config)));
  const requireRunning = (config: Readonly<EnvValues>) => {
    if (!isRunning(config))
      fail('컨테이너가 중지되어 있습니다. `iris-box up`으로 시작하세요.');
  };

  /**
   * 안드로이드를 정상 종료(/data 를 정리하고 내림)시키며 끈다. 요청을 넣지 못하면 그냥 docker 로 끈다.
   * 켜져 있지 않으면 compose stop 만 한다 (없는 컨테이너도 오류가 아님).
   */
  function stopCleanly(config: Readonly<EnvValues>): number {
    return compose(stopPlan(config));
  }

  /** stopCleanly 와 같은 일. 기다리는 동안 이벤트 루프를 막지 않는다 (runLong) */
  function stopCleanlyLong(config: Readonly<EnvValues>): Promise<number> {
    return composeLong(stopPlan(config));
  }

  /** 끄기 전에 안드로이드에 종료를 요청하고, compose 에 넘길 인자를 돌려준다 */
  function stopPlan(config: Readonly<EnvValues>): string[] {
    if (!isRunning(config)) return ['stop'];
    const req = sys.capture('docker', [
      'exec',
      '-d',
      containerName(config),
      '/system/bin/sh',
      '-c',
      SHUTDOWN_REQUEST,
    ]);
    if (!req.ok) {
      sys.err(
        '안드로이드에 종료를 요청하지 못해 docker로 중지합니다 (약 10초).'
      );
      return ['stop'];
    }
    sys.out(`안드로이드를 정상 종료합니다 (최대 ${SHUTDOWN_TIMEOUT_S}초).`);
    return ['stop', '-t', SHUTDOWN_TIMEOUT_S];
  }

  /** 안드로이드 이미지의 CPU 구조 (amd64 · arm64). 이미지가 없으면 백업·되돌리기를 시작하지 않는다 */
  function imageArch(config: Readonly<EnvValues>): string {
    const image = config.IRIS_BOX_IMAGE || 'iris-box:local';
    const r = sys.capture('docker', [
      'image',
      'inspect',
      '-f',
      '{{.Architecture}}',
      image,
    ]);
    if (!r.ok || !r.out)
      fail(
        `안드로이드 이미지(${image})가 없습니다. \`iris-box build\`를 먼저 실행하세요. 데이터는 그대로입니다.`
      );
    return r.out;
  }

  /** image/Dockerfile 의 내용. 없으면 빈 문자열 */
  function dockerfileText(): string {
    const dockerfile = join(imageDir, 'Dockerfile');
    return existsSync(dockerfile) ? readFileSync(dockerfile, 'utf8') : '';
  }

  /** 이 데이터를 쓰는 안드로이드 바탕 이미지: image/Dockerfile 의 고정 값 중 이 CPU 구조의 것 (vm 드라이버와 같은 규칙, redroid.ts). 읽지 못하면 빈 문자열 */
  function androidImage(): string {
    return redroidImage(dockerfileText(), sys.arch);
  }

  return {
    name: 'direct' as const,
    paths: { envFile, composeFile, imageDir },
    compose,
    containerName,
    android,
    isRunning,
    requireRunning,
    stopCleanly,
    stopCleanlyLong,

    /** 이 컴퓨터에서 쓸 수 있는가. 설정은 바깥으로 열린 주소 경고에만 쓴다 */
    async detect(config: Readonly<EnvValues>): Promise<Check[]> {
      const checks = await checkHost(sys, capture);
      const warning = bindWarning(config);
      if (warning)
        checks.push({ level: 'warn', title: '열린 주소', detail: warning });
      // 포트: 쓰고 있는 것이 우리 컨테이너면 괜찮다 (켜져 있는지는 쓰고 있을 때만 묻는다)
      const states = await portStates(config, hostPorts(config), ports);
      const ours =
        states.every((p) => p.free) ||
        running(await capture('docker', inspectArgs(config)));
      for (const state of states) {
        const line = portDetail(state, ours, envFile, surface);
        checks.push({
          level: line.level,
          title: `포트 (${state.spec.label})`,
          detail: line.detail,
        });
      }
      return checks;
    },

    /** Iris-EX 를 얹은 이미지를 만든다. APK 를 주지 않으면 고정 판을 쓴다 (둔 것이 고정 해시와 같지 않으면 확인하며 받는다). docker build 의 종료 코드 */
    async build(
      config: Readonly<EnvValues>,
      apkArg?: string,
      onLine?: (line: string) => void
    ): Promise<number> {
      const target = join(imageDir, 'Iris-EX.apk');
      if (apkArg) {
        if (!existsSync(apkArg)) fail(`파일이 없습니다: ${apkArg}`, 'input');
        writeFileSync(target, readFileSync(apkArg));
      } else {
        // 쓸 판: 고정 판, 또는 사용자가 업데이트한 더 새 판. 업데이트가 받아 둔 파일이 같으면 다시 받지 않고 복사한다
        await ensureIrisApk(
          sys,
          options.irisApk ?? irisApkSpecFor(home),
          target,
          irisApkCache(home)
        );
      }
      // ARM64 는 64비트 전용 바탕 이미지로 만든다 (redroid.ts). x86_64 는 Dockerfile 의 기본값 그대로
      return runLong(
        'docker',
        [
          'build',
          ...redroidBuildArgs(dockerfileText(), sys.arch),
          '-t',
          config.IRIS_BOX_IMAGE || 'iris-box:local',
          imageDir,
        ],
        onLine
      );
    },

    /** 켜고 토큰을 넣는다. compose 가 실패하면 1 */
    async up(
      config: Readonly<EnvValues>,
      onLine?: (line: string) => void
    ): Promise<number> {
      if (!config.IRIS_TOKEN) fail(NO_TOKEN, 'config');
      const checks = await checkHost(sys, capture);
      if (checks.some((c) => c.level === 'fail')) {
        sys.out(formatChecks(checks));
        fail(
          '이 컴퓨터에서는 아직 실행할 수 없습니다. 위 항목을 해결하세요.',
          'host'
        );
      }
      const warning = bindWarning(config);
      if (warning) sys.err(`주의: ${warning}`);
      // 꺼져 있으면 열 포트를 먼저 확인한다 (켜져 있으면 그 포트는 우리 컨테이너가 쓰고 있다). compose 는 설정 파일에서 읽는다
      if (!isRunning(config)) {
        const checked = await ensureHostPorts(
          home,
          config,
          hostPorts(config),
          ports,
          surface
        );
        for (const change of checked.changes) sys.out(portChangeText(change));
        // 그 뒤로는 바뀐 포트를 넣은 설정을 쓴다 (지금은 토큰 넣기만 쓰지만, 포트를 쓰는 단계가 생겨도 맞게)
        config = checked.config;
      }
      if ((await composeLong(['up', '-d'], onLine)) !== 0) return 1;
      // Iris-EX 가 읽을 환경 파일을 넣는다 (토큰). 컨테이너 안의 /data 는 볼륨이라 남는다.
      // 컨테이너가 막 켜진 직후에는 안드로이드가 /system/bin/sh 를 실행할 준비(apex 마운트)를 마치지 않아
      // `exec … no such file or directory` 로 실패한다 (redroid 14 에서 약 0.3초). 될 때까지 잠깐씩 다시 해 본다.
      let put: CaptureResult | undefined;
      for (let attempt = 0; attempt < TOKEN_PUT_ATTEMPTS; attempt++) {
        if (attempt > 0) await sys.sleep(TOKEN_PUT_INTERVAL_MS);
        put = sys.capture(
          'docker',
          [
            'exec',
            '-i',
            containerName(config),
            '/system/bin/sh',
            '-c',
            'mkdir -p /data/iris-ex && chmod 700 /data/iris-ex && cat > /data/iris-ex/env && chmod 600 /data/iris-ex/env',
          ],
          { input: `IRIS_TOKEN=${config.IRIS_TOKEN}\n` }
        );
        if (put.ok) break;
      }
      const last = put as CaptureResult;
      if (!last.ok)
        fail(
          `토큰을 컨테이너에 전달하지 못했습니다${last.err ? `: ${last.err.split('\n')[0]}` : '.'}`
        );
      return 0;
    },

    restart(config: Readonly<EnvValues>): number {
      const code = stopCleanly(config);
      return code === 0 ? compose(['start']) : code;
    },

    /** 켜져 있는가, 켜져 있으면 안드로이드 쪽 상태. 명령은 capture 로 기다린다 (데스크톱에서 이벤트 루프를 막지 않게) */
    async status(config: Readonly<EnvValues>): Promise<DirectStatus> {
      if (!running(await capture('docker', inspectArgs(config))))
        return { running: false };
      const inAndroid = (shellCommand: string) =>
        capture('docker', execArgs(config, shellCommand));
      // 세 가지는 서로 기다릴 까닭이 없다
      const [boot, version, databases] = await Promise.all([
        inAndroid('getprop sys.boot_completed'),
        inAndroid('dumpsys package com.kakao.talk | grep -m1 versionName'),
        // grep -c 는 개수를 찍는다. 명령이 실패해 출력이 비었을 때 "있음"으로 잘못 읽지 않도록 숫자로 판단한다.
        inAndroid(
          'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db'
        ),
      ]);
      return {
        running: true,
        booted: boot.out === '1',
        kakao: version.out.replace(/^\s*versionName=/, ''),
        loggedIn: Number(databases.out) > 0,
      };
    },

    /** 카카오톡 APK 를 설치하고, 설치된 것이 카카오톡인지 확인한다 */
    async installKakao(
      config: Readonly<EnvValues>,
      files: readonly string[]
    ): Promise<void> {
      if (files.length === 0)
        fail(
          '카카오톡 APK 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk',
          'input'
        );
      for (const f of files)
        if (!existsSync(f)) fail(`파일이 없습니다: ${f}`, 'input');
      requireRunning(config);
      const pipeInto = (file: string, shellCommand: string) =>
        sys.pipeFile(file, 'docker', [
          'exec',
          '-i',
          containerName(config),
          '/system/bin/sh',
          '-c',
          shellCommand,
        ]);

      if (files.length === 1) {
        const [only] = files as [string];
        const code = await pipeInto(
          only,
          `pm install -r -S ${statSync(only).size}`
        );
        if (code !== 0) fail('설치에 실패했습니다.');
      } else {
        const total = files.reduce((n, f) => n + statSync(f).size, 0);
        const created = android(config, `pm install-create -r -S ${total}`);
        const session = /\[(\d+)\]/.exec(created.out)?.[1];
        if (!session)
          fail(`설치 세션을 만들지 못했습니다: ${created.out || created.err}`);
        for (const [i, f] of files.entries()) {
          const code = await pipeInto(
            f,
            `pm install-write -S ${statSync(f).size} ${session} part${i}.apk -`
          );
          if (code !== 0) fail(`${f}를 올리지 못했습니다.`);
        }
        const commit = android(config, `pm install-commit ${session}`);
        if (!commit.ok)
          fail(`설치에 실패했습니다: ${commit.out || commit.err}`);
      }
      // 설치는 성공했어도 다른 앱의 APK 였을 수 있다.
      if (
        !android(config, `pm list packages ${KAKAO_PACKAGE}`)
          .out.split('\n')
          .includes(`package:${KAKAO_PACKAGE}`)
      ) {
        fail(
          `APK는 설치됐지만 카카오톡(${KAKAO_PACKAGE})이 아닙니다. 파일을 확인하세요.`,
          'input'
        );
      }
    },

    /** 로그를 화면에 그대로 내보낸다 (docker exec 의 종료 코드). android: logcat */
    logs(config: Readonly<EnvValues>, android_: boolean): number {
      requireRunning(config);
      return sys.run('docker', [
        'exec',
        containerName(config),
        '/system/bin/sh',
        '-c',
        logCommand(android_),
      ]);
    },

    /** 같은 로그를 글로 받아 온다 (데스크톱) */
    logText(config: Readonly<EnvValues>, android_: boolean): CaptureResult {
      requireRunning(config);
      return android(config, logCommand(android_));
    },

    shell(config: Readonly<EnvValues>): number {
      requireRunning(config);
      // 터미널이 아닐 때(파이프, ssh 명령)는 -t 를 빼야 docker 가 "the input device is not a TTY" 로 거절하지 않는다.
      return sys.run('docker', [
        'exec',
        sys.isTTY ? '-it' : '-i',
        containerName(config),
        '/system/bin/sh',
      ]);
    },

    irisRestart(config: Readonly<EnvValues>): void {
      requireRunning(config);
      const r = android(config, 'setprop ctl.restart iris-ex');
      if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    },

    /**
     * 컨테이너의 adbd 를 켜고, 그리로 이어지는 중계를 127.0.0.1 의 빈 포트에 연다 (화면 보기 동안만). close 하면 둘 다 닫는다.
     * adbd 는 이 설치의 키로만 붙게 한다 (adb_keys 를 이 키 한 줄로 덮어쓴다 — adb-key.ts).
     * 포트를 docker 로 내보내지 않는 이유: 켜진 컨테이너에는 포트를 더할 수 없고, 늘 열어 두면 화면을 보지 않을 때도
     * 열려 있게 된다. 중계는 이 프로세스 안에 있어 프로세스가 끝나면 함께 사라진다.
     */
    async openAdb(config: Readonly<EnvValues>): Promise<DirectAdbLease> {
      requireRunning(config);
      const key = ensureAdbKey(home);
      const id = sessionId();
      const r = sys.capture('docker', [
        'inspect',
        '-f',
        '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}',
        containerName(config),
      ]);
      const ip = r.out.split(/\s+/).find((a) => IPV4.test(a));
      if (!ip) fail('컨테이너의 내부 주소를 찾지 못해 adb를 열 수 없습니다.');
      const on = sys.capture(
        'docker',
        [
          'exec',
          '-i',
          containerName(config),
          '/system/bin/sh',
          '-c',
          adbSessionOn(id),
        ],
        { input: `${key.publicKey}\n` }
      );
      // 키를 넣다 실패했어도 adbd 가 켜졌을 수 있으니 끄고 멈춘다
      const adbdOff = () => android(config, adbSessionOff(id));
      if (!on.ok) {
        adbdOff();
        fail(
          `안드로이드의 adb를 활성화하지 못했습니다${on.err ? `: ${on.err.split('\n')[0]}` : '.'}`
        );
      }
      let forward;
      try {
        forward = await (options.forward ?? forwardLoopback)({
          host: ip,
          port: ADB_PORT,
        });
      } catch (error) {
        adbdOff();
        throw error;
      }
      const relay = forward;
      let closed: Promise<void> | undefined;
      return {
        port: relay.port,
        keyFile: key.keyFile,
        close: () =>
          // 중계를 닫다 실패해도 adbd 는 끈다. 그 사이 컨테이너를 껐으면 adbd 도 이미 없다 (다음 부팅은 꺼진 채로 뜬다)
          (closed ??= relay.close().finally(() => {
            adbdOff();
          })),
      };
    },

    /**
     * 로그인 상태 포함 전체 백업. 만든 파일의 절대 경로. 맨 앞에 메타데이터(CPU 구조 · 바탕 이미지 · 기기 속성 · SHA-256)를 담는다
     * (direct-backup.ts).
     */
    async backup(
      config: Readonly<EnvValues>,
      file: string | undefined
    ): Promise<string> {
      if (!file)
        fail(
          '백업 파일 이름을 지정하세요. 예: iris-box backup iris-box-backup.tar',
          'input'
        );
      const out = resolve(file);
      if (existsSync(out)) fail(`이미 있는 파일입니다: ${out}`, 'input');
      // 볼륨이 없을 때 docker run -v 는 빈 볼륨을 새로 만든다. 빈 백업을 만들고, Compose 가 만들지 않은 볼륨을 남기지 않게 먼저 확인한다.
      if (!sys.capture('docker', ['volume', 'inspect', VOLUME]).ok) {
        fail(
          `백업할 데이터 볼륨(${VOLUME})이 없습니다. \`iris-box up\`으로 한 번 시작한 뒤에 백업하세요.`
        );
      }
      const meta = directBackupMeta(imageArch(config), androidImage());
      // 백업에는 로그인 정보가 들어 있다. 이 프로세스가 만든 사람만 읽는(600) 파일로 메타데이터를 먼저 쓰고,
      // 도우미 컨테이너는 그 뒤에 볼륨 내용을 덧붙이기만 한다 (파일의 주인·권한은 그대로). 파일 이름은 인자($1)로 넘긴다.
      // 컨테이너를 끄기 전에 만든다 — 만들 수 없는 자리면 아무것도 끄지 않고 멈춘다.
      let layout;
      try {
        layout = startDirectBackup(out, meta);
      } catch (error) {
        fail(
          `백업 파일을 만들지 못했습니다 (${(error as Error).message}).`,
          'input'
        );
      }
      const wasRunning = isRunning(config);
      if (wasRunning) {
        sys.out('데이터가 바뀌지 않게 컨테이너를 잠시 중지합니다.');
        stopCleanly(config);
        // 끄지 못한 채 묶으면 안드로이드가 쓰고 있는 /data 를 담게 된다(깨진 백업). 묶지 않고 멈춘다 — 컨테이너는 켜진 그대로.
        if (isRunning(config)) {
          rmSync(out, { force: true });
          fail(
            '컨테이너를 중지하지 못해 백업하지 않았습니다 (실행 중에 백업하면 백업이 손상됩니다). `iris-box down`으로 중지한 뒤 다시 시도하세요.'
          );
        }
      }
      const code = sys.run('docker', [
        'run',
        '--rm',
        '-v',
        `${VOLUME}:/data:ro`,
        '-v',
        `${dirname(out)}:/backup`,
        HELPER_IMAGE,
        'sh',
        '-c',
        'tar -cpf - --numeric-owner -C /data . >> "/backup/$1"',
        'sh',
        basename(out),
      ]);
      if (wasRunning) compose(['start']);
      if (code !== 0) {
        rmSync(out, { force: true });
        fail('백업에 실패했습니다.');
      }
      await sealDirectBackup(out, layout);
      return out;
    },

    /**
     * 지금 데이터를 지우고 백업으로 바꾼다. yes 가 아니면 아무것도 하지 않고 멈춘다.
     * 지우기 전에 백업의 SHA-256 과 환경(CPU 구조 · 바탕 이미지 · 기기 속성)을 확인하고, 다르면 아무것도 바꾸지 않는다.
     */
    async restore(
      config: Readonly<EnvValues>,
      file: string | undefined,
      yes: boolean
    ): Promise<void> {
      if (!file || !existsSync(file))
        fail('복원할 백업 파일을 지정하세요.', 'input');
      if (!yes) {
        fail(
          '현재 안드로이드 데이터(로그인 포함)를 모두 삭제하고 백업으로 교체합니다. 계속하려면 --yes를 붙이세요.',
          'input'
        );
      }
      // 심볼릭 링크는 따라간 실제 파일로 — 도우미 컨테이너에는 그 폴더만 보이므로 링크 그대로는 풀 수 없다
      const src = realpathSync(resolve(file));
      if (!statSync(src).isFile())
        fail(`일반 파일이 아닙니다: ${src}`, 'input');
      const meta = await readDirectBackup(src);
      if (meta) {
        const problems = backupMismatches(
          meta,
          imageArch(config),
          androidImage()
        );
        if (problems.length > 0)
          fail(
            `이 백업은 현재 환경과 맞지 않아 복원하지 않습니다: ${problems.join('; ')}. 데이터는 그대로입니다.`,
            'input'
          );
      } else {
        sys.err(
          '주의: 메타데이터가 없는 이전 형식의 백업이라 CPU 구조·안드로이드 이미지가 같은지 확인하지 못했습니다.'
        );
      }
      // 켜진 채 지우면 안드로이드가 쓰는 /data 를 지우게 된다. 꺼진 것을 확인한 뒤에만 지운다.
      if (compose(['stop']) !== 0 || isRunning(config))
        fail(
          '컨테이너를 중지하지 못해 복원하지 않았습니다. `iris-box down`으로 중지한 뒤 다시 시도하세요. 데이터는 그대로입니다.'
        );
      // 볼륨이 없으면(지운 뒤, 새 컴퓨터) 아래 docker run -v 가 라벨 없는 볼륨을 만들고, 그 뒤로 Compose 가 켤 때마다
      // "volume … already exists but was not created by Docker Compose" 경고를 낸다. Compose 로 먼저 만들어 둔다
      // (이미 있으면 아무것도 바꾸지 않는다). 이미지가 없으면 여기서 실패하므로 데이터를 지우기 전에 멈춘다.
      if (compose(['create']) !== 0) {
        fail(
          '컨테이너와 볼륨을 만들지 못했습니다. 이미지가 없으면 `iris-box build`를 먼저 실행하세요. 데이터는 그대로입니다.'
        );
      }
      // 파일 이름은 셸 문자열에 끼워 넣지 않고 인자($1)로 넘긴다 (이름에 따옴표·$ 가 있어도 명령으로 해석되지 않게).
      // 메타데이터 항목도 함께 풀리므로 바로 지운다.
      const code = sys.run('docker', [
        'run',
        '--rm',
        '-v',
        `${VOLUME}:/data`,
        '-v',
        `${dirname(src)}:/backup:ro`,
        HELPER_IMAGE,
        'sh',
        '-c',
        `find /data -mindepth 1 -delete && tar -xpf "/backup/$1" --numeric-owner -C /data${meta ? ` && rm -f /data/${META_NAME}` : ''}`,
        'sh',
        basename(src),
      ]);
      if (code !== 0)
        fail('복원하지 못했습니다. 컨테이너는 중지된 상태입니다.');
      // 컨테이너를 지운 뒤(새 컴퓨터, 볼륨만 남은 경우)에도 되돌릴 수 있게 start 가 아니라 up 으로 켠다.
      if (compose(['up', '-d']) !== 0)
        fail(
          '데이터는 복원했지만 컨테이너를 시작하지 못했습니다. `iris-box up`을 실행해 보세요.'
        );
    },
  };
}
