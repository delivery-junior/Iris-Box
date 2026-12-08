// iris-box 명령 (드라이버와 상관없는 것 + direct 드라이버). lib/cli.mjs 의 commands 를 옮겼다.
// 하는 일은 core 의 드라이버가 맡고, 여기서는 인자를 받아 넘기고 끝난 뒤의 안내를 적는다.
import {
  IrisBoxError,
  type ArtifactSpec,
  type HostSystem,
  type ProcessHost,
  type ScreenViewer,
} from '@iris-box/core';
import {
  createProcessHost,
  ensureNpmCache,
  formatChecks,
  irisEndpoint,
  withAppNpm,
} from '@iris-box/core/host';
import {
  createScreenViewer,
  type ScreenViewerOptions,
} from '@iris-box/core/screen';
import {
  chooseDriver,
  createAcceleratorControl,
  createDirectDriver,
  createIrisUpdater,
  createDirectRuntime,
  createVmDriver,
  createVmRuntime,
  checkedShell,
  followIrisLog,
  followLogcat,
  initConfig,
  irisInfo,
  isAutoPort,
  setUserPort,
  loadConfig,
  peekConfig,
  recommendDriver,
  withDriverLock,
  type PortProbe,
} from '@iris-box/core/driver';
import type { CliCommands, CliContext } from './index.ts';
import { runMcp } from './mcp.ts';

function fail(message: string): never {
  throw new IrisBoxError('input', message);
}

const load = ({ home }: CliContext) => loadConfig(home);

const KAKAO_DONE = [
  '카카오톡을 설치했습니다. 화면에서 로그인하세요. 반드시 "서브로 사용하기"(보조 기기)를 선택하세요.',
  '그 선택지가 보이지 않으면 로그인하지 말고 멈추세요. 휴대폰의 카카오톡이 로그아웃될 수 있습니다.',
];

/** logs 의 인자: --android (logcat), -f / --follow (새 줄을 이어서) */
export function logFlags(flags: readonly string[]): {
  android: boolean;
  follow: boolean;
} {
  return {
    android: flags.includes('--android'),
    follow: flags.includes('-f') || flags.includes('--follow'),
  };
}

/**
 * 로그를 흘려 읽어 화면에 내보낸다. 명령줄에서는 Ctrl+C(프로세스 종료)로 끝낼 때까지 돌아오지 않는다.
 * signal 이 멈추면 종료 코드 0 으로 돌아온다.
 */
export async function printFollow(
  sys: HostSystem,
  android: boolean,
  shell: (script: string) => Promise<string>,
  signal: AbortSignal = new AbortController().signal
): Promise<number> {
  const follow = android ? followLogcat : followIrisLog;
  for await (const line of follow(shell, {
    signal,
    sleep: (ms) => sys.sleep(ms),
  }))
    sys.out(line);
  return 0;
}

/** Ctrl+C(SIGINT)·SIGTERM 을 받으면 handler 를 부른다. 돌려준 함수로 그만 듣는다 */
export type InterruptHook = (handler: () => void) => () => void;

/** 명령줄의 Ctrl+C: 받는 동안은 프로세스를 바로 끝내지 않고 handler 에 맡긴다 */
export const processInterrupts: InterruptHook = (handler) => {
  process.on('SIGINT', handler);
  process.on('SIGTERM', handler);
  return () => {
    process.off('SIGINT', handler);
    process.off('SIGTERM', handler);
  };
};

/** 드라이버·화면 보기에 넘길 것 (테스트에서 Iris-EX APK 의 고정 값, 자식 프로세스, 신호를 바꾼다) */
export interface CommandDeps {
  irisApk?: ArtifactSpec;
  /** 켜기 전 포트 확인 (기본: 잠깐 열어 본다) */
  ports?: PortProbe;
  /** scrcpy 를 띄울 곳 (기본: createProcessHost) */
  processes?: ProcessHost;
  /** 화면 보기 (기본: createScreenViewer) */
  screenViewer?: (options: ScreenViewerOptions) => ScreenViewer;
  /** Ctrl+C 받기 (기본: processInterrupts) */
  interrupts?: InterruptHook;
}

/** 손으로 할 때 어디서 실행하는지 (명령은 그 아래 줄에 그대로) */
export const ACCEL_WHERE = {
  'powershell-admin':
    '직접 하려면: 시작 → "PowerShell" 검색 → "관리자 권한으로 실행" → 아래 줄을 붙여 넣고 Enter → 완료되면 컴퓨터 다시 시작',
  terminal: '직접 하려면 터미널에서 아래 줄을 실행하세요:',
} as const;

const ACCEL_MARK = { true: '[정상]', false: '[실패]' } as const;

const NO_SCRCPY =
  'scrcpy를 찾지 못했습니다. 설치하세요 (예: sudo apt install scrcpy · brew install scrcpy · https://github.com/Genymobile/scrcpy).';

export interface InitOptions {
  /** --tcp-control 이면 true, --no-tcp-control 이면 false, 없으면 undefined */
  tcp?: boolean;
  /** --port <번호>: 직접 정한 Iris-EX 포트. --port auto: 앱이 빈 포트를 고르게 (설정에서 지운다) */
  port?: number | 'auto';
}

const INIT_USAGE =
  '사용할 수 있는 옵션: --driver, --tcp-control, --no-tcp-control, --port <번호|auto>';

/** init 의 인자. 그 밖의 것·서로 맞지 않는 것은 거절 */
export function initOptions(args: readonly string[]): InitOptions {
  const out: InitOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === '--port') {
      const value = args[++i];
      if (value === 'auto') {
        out.port = 'auto';
        continue;
      }
      const port = Number(value);
      if (!value || !Number.isInteger(port) || port < 1 || port > 65535)
        fail('--port 뒤에는 1~65535 사이의 번호나 auto를 지정하세요.');
      out.port = port;
      continue;
    }
    if (arg !== '--tcp-control' && arg !== '--no-tcp-control')
      fail(`알 수 없는 init 옵션입니다: ${arg} (${INIT_USAGE})`);
    const next = arg === '--tcp-control';
    if (out.tcp !== undefined && out.tcp !== next)
      fail('--tcp-control과 --no-tcp-control은 함께 사용할 수 없습니다.');
    out.tcp = next;
  }
  return out;
}

/** 설정의 Iris-EX 주소 한 줄 (아직 고르지 않았으면 그렇다고) */
export function irisAddressLine(config: Readonly<Record<string, string>>) {
  if (!config.IRIS_BOX_PORT)
    return 'Iris-EX 주소: 아직 없음 (처음 시작할 때 빈 포트를 선택해 설정에 저장합니다)';
  const { host, port } = irisEndpoint(config);
  return `Iris-EX 주소: http://${host}:${port}${isAutoPort(config, 'IRIS_BOX_PORT') ? ' (자동 선택된 포트)' : ''}`;
}

export function createCommands(deps: CommandDeps = {}): CliCommands {
  const direct = ({ sys, home }: CliContext) =>
    createDirectDriver(sys, home, deps);
  return {
    /** 두 드라이버를 모두 점검하고 어느 쪽을 쓸 수 있는지 알려 준다. 둘 다 안 되면 1. */
    async doctor({ sys, home }) {
      const config = peekConfig(home);
      const host = await createDirectDriver(sys, home, deps).detect(config);
      const viaVm = await createVmDriver(sys, home, deps).detect(config);
      const pick = recommendDriver({ direct: host, vm: viaVm });
      sys.out(
        '■ direct 방식 — 이 컴퓨터의 Docker로 안드로이드 컨테이너를 바로 실행'
      );
      sys.out(formatChecks(host));
      sys.out(
        '\n■ vm 방식 (시제품) — 작은 Linux VM을 QEMU로 실행해 그 안에서 실행'
      );
      sys.out(formatChecks(viaVm));
      sys.out(`\n${irisAddressLine(config)}`);
      sys.out(`권장: ${pick.driver ?? '없음'} — ${pick.reason}`);
      if (pick.driver === 'vm')
        sys.out(
          'vm 방식은 직접 선택해야 사용됩니다: `iris-box init --driver vm` 뒤 `iris-box up`'
        );
      return pick.driver ? 0 : 1;
    },

    /**
     * vm 드라이버의 가상화 가속. 인자 없이: 상태와 까닭, 할 일 (쓸 수 있으면 0, 아니면 1).
     * enable: Windows 하이퍼바이저 플랫폼을 켠다 — UAC 창(관리자 권한)이 뜨고, 켠 뒤에는 다시 시작해야 한다.
     */
    async accel({ sys, home }, sub) {
      const accel = createAcceleratorControl(sys, home);
      if (sub === 'enable') {
        if (sys.platform === 'win32')
          sys.out('관리자 권한 창(UAC)이 뜨면 "예"를 누르세요.');
        const { rebootRequired } = await accel.enable();
        sys.out(
          rebootRequired
            ? '가속을 켰습니다. 컴퓨터를 다시 시작해야 가속을 사용할 수 있습니다. 다시 시작한 뒤 `iris-box accel`로 확인하세요.'
            : '이미 사용할 수 있습니다. 따로 할 일이 없습니다.'
        );
        return 0;
      }
      if (sub !== undefined)
        fail(
          `알 수 없는 accel 명령입니다: ${sub} (사용할 수 있는 옵션: enable)`
        );
      const s = await accel.status();
      const mark =
        s.reason === 'override' ? '[주의]' : ACCEL_MARK[`${s.available}`];
      sys.out(
        `${mark} 가상화 가속: ${s.label}${s.slow ? ' (가속 없음, 매우 느림)' : ''}`
      );
      if (s.detail !== s.label) sys.out(s.detail);
      if (s.canEnable)
        sys.out(
          '켜기: `iris-box accel enable` (관리자 권한 창이 뜹니다. 켠 뒤 컴퓨터를 다시 시작)'
        );
      if (s.manual) {
        sys.out(ACCEL_WHERE[s.manual.shell]);
        sys.out(`  ${s.manual.command}`);
      }
      return s.available ? 0 : 1;
    },

    /**
     * 설정과 접속 토큰을 만든다. --tcp-control · --no-tcp-control: vm 드라이버의 인증 없는 TCP 제어 채널(Windows)을
     * 허용하거나 거둔다 (설정 파일의 IRIS_BOX_VM_TCP_CONTROL). 그 밖의 인자는 거절한다
     */
    async init({ sys, home, driverFlag }, ...args) {
      const { tcp, port } = initOptions(args);
      // 제어 채널을 먼저 바꾼다: 거절되면(필요 없는 운영체제, VM 이 켜져 있음) 설정 파일을 하나도 건드리지 않고 끝난다
      const control =
        tcp === undefined
          ? undefined
          : await createVmDriver(sys, home, deps).setControlChannel(tcp);
      const { envFile, created } = initConfig(home, driverFlag);
      if (port !== undefined)
        setUserPort(home, 'IRIS_BOX_PORT', port === 'auto' ? undefined : port);
      sys.out(`설정: ${envFile}`);
      sys.out(
        created
          ? '접속 토큰을 새로 만들었습니다 (`iris-box token`으로 확인).'
          : '기존 접속 토큰을 유지했습니다.'
      );
      if (control)
        sys.out(
          control.allowed
            ? 'vm 제어 채널(127.0.0.1 TCP, 인증 없음)을 허용했습니다. 이 컴퓨터를 다른 사람과 함께 사용하게 되면 `iris-box init --no-tcp-control`로 해제하세요.'
            : 'vm 제어 채널 허용을 해제했습니다. Windows에서는 다시 허용하기 전까지 vm 방식을 사용할 수 없습니다.'
        );
      if (port !== undefined)
        sys.out(
          port === 'auto'
            ? 'Iris-EX 포트는 시작할 때 빈 포트를 자동으로 선택합니다.'
            : `Iris-EX 포트를 ${port}로 지정했습니다. 다른 프로그램이 사용 중이면 시작하지 않고 알려 줍니다.`
        );
      sys.out(irisAddressLine(peekConfig(home)));
      sys.out('다음: `iris-box doctor` → `iris-box build` → `iris-box up`');
      return 0;
    },

    async build(ctx, apkArg) {
      const config = load(ctx);
      return direct(ctx).build(config, apkArg);
    },

    async up(ctx) {
      const config = load(ctx);
      const code = await direct(ctx).up(config);
      if (code !== 0) return code;
      ctx.sys.out(
        '시작했습니다. 부팅에는 보통 10초에서 1분쯤 걸립니다. `iris-box status`로 확인하세요.'
      );
      return 0;
    },

    async down(ctx) {
      return direct(ctx).stopCleanly(load(ctx));
    },

    async restart(ctx) {
      return direct(ctx).restart(load(ctx));
    },

    async status(ctx) {
      const { sys } = ctx;
      const config = load(ctx);
      const s = await direct(ctx).status(config);
      if (!s.running) {
        sys.out('컨테이너: 중지됨');
        sys.out(irisAddressLine(config));
        return 0;
      }
      sys.out('컨테이너: 실행 중');
      sys.out(irisAddressLine(config));
      sys.out(`안드로이드 부팅: ${s.booted ? '완료' : '진행 중'}`);
      sys.out(
        `카카오톡: ${s.kakao ? `설치됨 (${s.kakao})` : '미설치 (iris-box install-kakao <apk>로 설치)'}`
      );
      sys.out(`카카오톡 DB: ${s.loggedIn ? '있음' : '없음 (로그인 필요)'}`);
      sys.out(`Iris-EX: ${(await irisInfo(sys, config)).text}`);
      return 0;
    },

    async 'install-kakao'(ctx, ...files) {
      await direct(ctx).installKakao(load(ctx), files);
      for (const line of KAKAO_DONE) ctx.sys.out(line);
      return 0;
    },

    async open(ctx) {
      const { host, port } = irisEndpoint(load(ctx));
      ctx.sys.out(`대시보드: http://${host}:${port}/dashboard`);
      ctx.sys.out(
        '처음 열면 토큰을 묻습니다. `iris-box token`의 값을 입력하세요.'
      );
      return 0;
    },

    async token(ctx) {
      const config = load(ctx);
      if (!config.IRIS_TOKEN)
        fail(
          '설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init`을 다시 실행하세요.'
        );
      ctx.sys.out(config.IRIS_TOKEN);
      return 0;
    },

    async logs(ctx, ...flags) {
      const { android, follow } = logFlags(flags);
      const config = load(ctx);
      const d = direct(ctx);
      if (!follow) return d.logs(config, android);
      d.requireRunning(config);
      return printFollow(
        ctx.sys,
        android,
        checkedShell(async (script) => d.android(config, script))
      );
    },

    async shell(ctx) {
      return direct(ctx).shell(load(ctx));
    },

    /**
     * 안드로이드 화면을 scrcpy 창으로 연다 (로그인처럼 사람이 직접 해야 하는 일). 창을 닫거나 Ctrl+C 로 끝난다.
     * adb 는 보는 동안만 127.0.0.1 에, 이 설치의 키로만 연다 — 드라이버의 openAdb 와 화면 보기(core/screen)가 맡는다.
     */
    async screen(ctx) {
      const { sys, home } = ctx;
      load(ctx);
      const driver =
        chooseDriver(ctx.driverFlag, sys.env, peekConfig(home)) === 'vm'
          ? createVmRuntime(sys, home, deps)
          : createDirectRuntime(sys, home, deps);
      const viewer = (deps.screenViewer ?? createScreenViewer)({
        system: sys,
        processes: deps.processes ?? createProcessHost(),
      });
      if (!(await viewer.available())) fail(NO_SCRCPY);
      // Ctrl+C: 바로 끝나지 않고 scrcpy 를 닫은 뒤 adb 까지 닫고 끝난다 (그래야 adbd 가 꺼진다).
      // 여는 중에 받아도 열린 뒤 바로 닫는다. 닫다 실패하면 기다리지 않고 알린다 (멈춘 채 남지 않게).
      let session: Awaited<ReturnType<typeof viewer.open>> | undefined;
      let interrupted = false;
      let closeFailed!: (error: unknown) => void;
      const closeError = new Promise<never>((_, reject) => {
        closeFailed = reject;
      }).catch((error: unknown) =>
        fail(
          `화면 보기를 닫지 못했습니다: ${(error as Error).message}. adb가 켜진 채 남아 있을 수 있습니다. 화면을 한 번 더 열었다 닫으면 꺼집니다.`
        )
      );
      // 화면이 먼저 닫힌 뒤의 실패는 기다리는 쪽이 없다
      closeError.catch(() => undefined);
      const closeNow = (open: NonNullable<typeof session>) => {
        open.close().catch(closeFailed);
      };
      const stop = (deps.interrupts ?? processInterrupts)(() => {
        interrupted = true;
        if (session) closeNow(session);
      });
      try {
        session = await viewer.open(driver);
        if (interrupted) closeNow(session);
        else
          sys.out('화면을 열었습니다. 창을 닫거나 Ctrl+C를 누르면 종료합니다.');
        await Promise.race([session.closed, closeError]);
      } finally {
        stop();
      }
      sys.out('화면 보기를 닫았습니다.');
      return 0;
    },

    /**
     * Iris-EX 새 버전 확인(--check)과 업데이트. 받은 판은 SHA-256 을 확인한 뒤 설정 폴더에 두고, 안드로이드를 다시 시작할 때 쓴다.
     * 큰 변경(0.x 의 minor, 그 밖의 major)은 --yes 를 붙여야 받는다.
     */
    async 'update-iris'(ctx, ...flags) {
      const { sys, home } = ctx;
      const unknown = flags.filter((flag) => flag !== '--check');
      if (unknown.length > 0)
        fail(
          `알 수 없는 옵션입니다: ${unknown.join(' ')} (사용법: iris-box update-iris [--check])`
        );
      const updater = createIrisUpdater(
        sys,
        home,
        deps.irisApk ? { pin: deps.irisApk } : {}
      );
      const now = updater.installed();
      if (now.own) {
        sys.out(
          '직접 지정한 Iris-EX APK(설정의 IRIS_BOX_IRIS_APK 또는 `iris-box build <파일>`)를 사용 중이라 업데이트하지 않습니다.'
        );
        return 0;
      }
      sys.out(`사용할 Iris-EX: ${now.version}`);
      const offer = await updater.check();
      if (!offer) {
        sys.out('최신 버전입니다.');
        return 0;
      }
      sys.out(
        `새 버전: ${offer.version}${offer.major ? ' (큰 변경)' : ''}. 릴리스 노트: ${offer.url}`
      );
      if (flags.includes('--check')) return 0;
      if (offer.major && !ctx.yes) {
        sys.out(
          '큰 변경이 포함된 버전입니다. 릴리스 노트를 확인한 뒤 --yes를 붙여 다시 실행하세요.'
        );
        return 1;
      }
      await withDriverLock(home, 'update-iris', () =>
        updater.install(offer.version)
      );
      const vm =
        chooseDriver(ctx.driverFlag, sys.env, peekConfig(home)) === 'vm';
      sys.out(
        `Iris-EX ${offer.version} 버전을 다운로드하고 SHA-256을 확인했습니다. 안드로이드를 다시 시작하면 적용됩니다: ${
          vm
            ? '`iris-box restart`'
            : '`iris-box build`, `iris-box down`, `iris-box up`'
        }. 그동안 봇이 잠시 중지됩니다.`
      );
      return 0;
    },

    async 'iris-restart'(ctx) {
      direct(ctx).irisRestart(load(ctx));
      ctx.sys.out('Iris-EX를 다시 시작했습니다.');
      return 0;
    },

    async backup(ctx, file) {
      const out = await direct(ctx).backup(load(ctx), file);
      ctx.sys.out(`백업: ${out}`);
      ctx.sys.out(
        '이 파일에는 카카오톡 로그인 정보가 그대로 들어 있습니다. 안전한 곳에 두세요.'
      );
      return 0;
    },

    async restore(ctx, file) {
      await direct(ctx).restore(load(ctx), file, ctx.yes);
      ctx.sys.out('복원했습니다. `iris-box status`로 확인하세요.');
      return 0;
    },

    async bot(ctx, dir) {
      const { sys } = ctx;
      const config = load(ctx);
      if (!dir)
        fail(
          '봇 프로젝트를 만들 폴더 이름을 지정하세요. 예: iris-box bot my-bot'
        );
      // npm 캐시는 사용자의 ~/.npm 이 아니라 설정 폴더의 npm-cache/ (그쪽 권한이 틀어져 있어도 되게. core/host/npm.ts)
      ensureNpmCache(ctx.home);
      const code = sys.run(
        'npx',
        ['--yes', '@delivery-junior/create-node-iris-app@latest', dir],
        {
          shell: sys.platform === 'win32',
          env: withAppNpm(sys.env, ctx.home),
        }
      );
      if (code !== 0) {
        sys.err(
          `봇 프로젝트를 만들지 못했습니다(종료 코드 ${String(code)}). 위에 표시된 npm 오류를 확인해 주세요: 인터넷 연결과 프록시 설정, 디스크 공간, 폴더 권한(EACCES)이 흔한 원인입니다.`
        );
        return code;
      }
      const { host, port } = irisEndpoint(config);
      sys.out(`\n이 환경의 Iris-EX 주소: ${host}:${port}`);
      sys.out(
        '봇의 .env에 IRIS_URL과 IRIS_TOKEN(`iris-box token`)을 입력하세요.'
      );
      return 0;
    },

    mcp: (ctx, ...args) => runMcp(ctx, args),
  };
}

/** 명령 이름 목록을 보는 데 쓴다 */
export const commands = createCommands();
