// iris-box 명령 (드라이버와 상관없는 것 + direct 드라이버). lib/cli.mjs 의 commands 를 옮겼다.
// 하는 일은 core 의 드라이버가 맡고, 여기서는 인자를 받아 넘기고 끝난 뒤의 안내를 적는다.
import {
  IrisBoxError,
  type ArtifactSpec,
  type HostSystem,
} from '@iris-box/core';
import { formatChecks, irisEndpoint } from '@iris-box/core/host';
import {
  createDirectDriver,
  createVmDriver,
  checkedShell,
  followIrisLog,
  followLogcat,
  initConfig,
  irisInfo,
  loadConfig,
  peekConfig,
  recommendDriver,
} from '@iris-box/core/driver';
import type { CliCommands, CliContext } from './index.ts';
import { runMcp } from './mcp.ts';

function fail(message: string): never {
  throw new IrisBoxError('input', message);
}

const load = ({ home }: CliContext) => loadConfig(home);

const KAKAO_DONE = [
  '카카오톡을 설치했습니다. 화면에서 로그인하세요 — 반드시 "서브로 사용하기"(보조 기기)를 고르세요.',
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

/** 드라이버에 넘길 것 (테스트에서 Iris-EX APK 의 고정 값을 바꾼다) */
export interface CommandDeps {
  irisApk?: ArtifactSpec;
}

export function createCommands(deps: CommandDeps = {}): CliCommands {
  const direct = ({ sys, home }: CliContext) =>
    createDirectDriver(sys, home, deps);
  return {
    /** 두 드라이버를 모두 점검하고 어느 쪽을 쓸 수 있는지 알려 준다. 둘 다 안 되면 1. */
    async doctor({ sys, home }) {
      const config = peekConfig(home);
      const host = await createDirectDriver(sys, home).detect(config);
      const viaVm = await createVmDriver(sys, home).detect(config);
      const pick = recommendDriver({ direct: host, vm: viaVm });
      sys.out(
        '■ direct 드라이버 — 이 컴퓨터의 Docker 로 안드로이드 컨테이너를 바로 실행'
      );
      sys.out(formatChecks(host));
      sys.out(
        '\n■ vm 드라이버 (시제품) — 작은 Linux VM 을 QEMU 로 띄워 그 안에서 실행'
      );
      sys.out(formatChecks(viaVm));
      sys.out(`\n권장: ${pick.driver ?? '없음'} — ${pick.reason}`);
      if (pick.driver === 'vm')
        sys.out(
          'vm 드라이버는 직접 골라야 켜집니다: `iris-box init --driver vm` 뒤 `iris-box up`'
        );
      return pick.driver ? 0 : 1;
    },

    async init({ sys, home, driverFlag }) {
      const { envFile, created } = initConfig(home, driverFlag);
      sys.out(`설정: ${envFile}`);
      sys.out(
        created
          ? '접속 토큰을 새로 만들었습니다 (`iris-box token` 으로 확인).'
          : '기존 접속 토큰을 유지했습니다.'
      );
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
        '켰습니다. 부팅에는 보통 10초에서 1분쯤 걸립니다. `iris-box status` 로 확인하세요.'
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
        sys.out('컨테이너: 꺼짐');
        return 0;
      }
      sys.out('컨테이너: 켜짐');
      sys.out(`안드로이드 부팅: ${s.booted ? '완료' : '진행 중'}`);
      sys.out(
        `카카오톡: ${s.kakao ? `설치됨 (${s.kakao})` : '설치 안 됨 — iris-box install-kakao <apk>'}`
      );
      sys.out(`카카오톡 DB: ${s.loggedIn ? '있음' : '없음 (로그인 전)'}`);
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
        '처음 열면 토큰을 묻습니다. `iris-box token` 의 값을 넣으세요.'
      );
      return 0;
    },

    async token(ctx) {
      const config = load(ctx);
      if (!config.IRIS_TOKEN)
        fail(
          '설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.'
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

    async 'iris-restart'(ctx) {
      direct(ctx).irisRestart(load(ctx));
      ctx.sys.out('Iris-EX 를 다시 시작했습니다.');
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
      ctx.sys.out('되돌렸습니다. `iris-box status` 로 확인하세요.');
      return 0;
    },

    async bot(ctx, dir) {
      const { sys } = ctx;
      const config = load(ctx);
      if (!dir)
        fail(
          '봇 프로젝트를 만들 폴더 이름을 지정하세요. 예: iris-box bot my-bot'
        );
      const code = sys.run(
        'npx',
        ['--yes', '@delivery-junior/create-node-iris-app@latest', dir],
        { shell: sys.platform === 'win32' }
      );
      if (code !== 0) return code;
      const { host, port } = irisEndpoint(config);
      sys.out(`\n이 환경의 Iris-EX 주소: ${host}:${port}`);
      sys.out(
        '봇의 .env 에 IRIS_URL 과 IRIS_TOKEN(`iris-box token`)을 넣으세요.'
      );
      return 0;
    },

    mcp: (ctx, ...args) => runMcp(ctx, args),
  };
}

/** 명령 이름 목록을 보는 데 쓴다 */
export const commands = createCommands();
