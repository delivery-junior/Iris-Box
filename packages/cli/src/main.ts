// iris-box 명령줄 해석과 명령 고르기. lib/cli.mjs 의 main 을 옮겼다.
// 바깥(자식 프로세스·네트워크·표준 출력)은 주입받은 HostSystem 으로만 건드린다.
import { isIrisBoxError, type HostSystem } from '@iris-box/core';
import { redact, resolveHome } from '@iris-box/core/host';
import {
  chooseDriver,
  createVmDriver,
  loadConfig,
  peekConfig,
  takeDriverFlag,
  withDriverLock,
} from '@iris-box/core/driver';
import { commands, createCommands, type CommandDeps } from './commands.ts';
import type { CliContext } from './index.ts';
import { vmCommands } from './vm-commands.ts';

export const HELP = `Iris-Box — 카카오톡 봇 환경(안드로이드 + Iris-EX)을 명령 하나로
시제품: 아래 명령은 binder가 있는 Linux 호스트용입니다. 확인된 범위는 docs/VERIFICATION.md에 있습니다.

  iris-box doctor                이 컴퓨터에서 실행할 수 있는지 확인
  iris-box accel [enable]        가상화 가속(KVM·WHPX·HVF) 상태 / Windows에서 켜기 (관리자 권한 창이 뜹니다)
  iris-box init                  설정과 접속 토큰 만들기 (~/.iris-box)
  iris-box init --tcp-control    Windows의 vm 제어 채널(127.0.0.1 TCP, 인증 없음) 허용 — 혼자 사용하는 PC에서만 (해제: --no-tcp-control)
  iris-box init --port <번호|auto>  Iris-EX 포트를 직접 지정 / auto: 시작할 때 빈 포트 자동 선택 (기본)
  iris-box build [Iris-EX.apk]   이미지 만들기 (APK를 지정하지 않으면 고정 버전을 다운로드해 SHA-256 확인)
  iris-box up | down | restart   안드로이드 컨테이너 시작 / 중지 / 다시 시작
  iris-box status                부팅·카카오톡·Iris-EX 상태
  iris-box install-kakao <파일…> 카카오톡 설치·버전 변경 (APK, 분할 APK 여러 개, 묶음 파일 APKM·XAPK·APKS)
                                 낮은 버전은 삭제한 뒤 다시 설치하므로 --yes가 필요합니다 (카카오톡 데이터가 삭제됩니다)
  iris-box open                  대시보드 주소 보기
  iris-box token                 접속 토큰 보기
  iris-box logs [--android] [-f] Iris-EX 로그 (--android는 logcat, -f는 새 줄을 이어서 — Ctrl+C로 종료)
  iris-box shell                 안드로이드 root 셸
  iris-box screen                안드로이드 화면 보기 (scrcpy 창 — 보는 동안만 adb를 127.0.0.1에, Ctrl+C로 종료)
  iris-box iris-restart          Iris-EX만 다시 시작
  iris-box update-iris [--check] Iris-EX 새 버전 확인(--check) / 다운로드해 SHA-256 확인 (다시 시작하면 적용)
  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너·VM을 잠시 중지합니다)
  iris-box restore <파일.tar>    백업 복원 (현재 데이터는 삭제됩니다)
  iris-box bot <폴더>            이 환경에 연결된 봇 프로젝트 만들기 (create-node-iris-app)
  iris-box mcp [옵션]            AI 도구용 MCP 서버 (stdio, 기본 읽기 전용 — iris-box mcp --help)

  --driver direct|vm             실행 방식. direct(기본): 이 컴퓨터의 Docker로 바로 · vm(시제품): 작은 Linux VM을 QEMU로 실행해 그 안에서.
                                 iris-box init --driver vm으로 지정해 두거나 환경변수 IRIS_BOX_DRIVER로 지정할 수 있습니다.
`;

/**
 * 안드로이드·VM 의 상태를 바꾸는 명령. 같은 설정 폴더에서는 데스크톱 앱까지 통틀어 한 번에 하나만 돈다
 * (driver/lock.ts — 다른 작업이 하고 있으면 기다리지 않고 거절).
 */
export const LOCKED_COMMANDS: ReadonlySet<string> = new Set([
  'build',
  'up',
  'down',
  'restart',
  'iris-restart',
  'install-kakao',
  'backup',
  'restore',
]);

/** 이 명령줄이 상태를 바꾸는 명령인가 (LOCKED_COMMANDS). 해석할 수 없으면 false */
export function changesState(argv: readonly string[]): boolean {
  try {
    const [name] = takeDriverFlag(argv.filter((a) => a !== '--yes')).rest;
    return name !== undefined && LOCKED_COMMANDS.has(name);
  } catch {
    return false;
  }
}

/** 명령을 실행하고 종료 코드를 돌려준다. argv 는 `process.argv.slice(2)` */
export async function main(
  argv: readonly string[],
  sys: HostSystem,
  deps: CommandDeps = {}
): Promise<number> {
  const yes = argv.includes('--yes');
  let name: string | undefined;
  let args: string[];
  let driverFlag: CliContext['driverFlag'];
  try {
    const rest = argv.filter((a) => a !== '--yes');
    // mcp 는 드라이버와 상관없는 명령이고 자기 옵션을 스스로 읽는다. 그 인자는 건드리지 않고 그대로 넘긴다.
    const taken =
      rest[0] === 'mcp' ? { driver: null, rest } : takeDriverFlag(rest);
    driverFlag = taken.driver;
    [name, ...args] = taken.rest;
  } catch (e) {
    sys.err(`오류: ${(e as Error).message}`);
    return 1;
  }
  if (!name || name === 'help' || name === '--help' || name === '-h') {
    sys.out(HELP);
    return 0;
  }
  if (!Object.hasOwn(commands, name)) {
    sys.err(`알 수 없는 명령입니다: ${name}\n`);
    sys.out(HELP);
    return 1;
  }
  try {
    const ctx: CliContext = {
      sys,
      home: resolveHome(sys.env),
      yes,
      driverFlag,
    };
    const command = name;
    const run = async (): Promise<number> => {
      // vm 드라이버를 골랐고 그 드라이버에 같은 이름의 명령이 있으면 그쪽으로 보낸다. 나머지(init, token, mcp …)는 공통이다.
      if (
        chooseDriver(driverFlag, sys.env, peekConfig(ctx.home)) === 'vm' &&
        Object.hasOwn(vmCommands, command)
      ) {
        const vm = vmCommands[command] as (typeof vmCommands)[string];
        return vm(
          {
            sys,
            home: ctx.home,
            driver: createVmDriver(sys, ctx.home, deps),
            loadEnv: () => loadConfig(ctx.home),
            yes,
          },
          ...args
        );
      }
      const direct = createCommands(deps)[command] as (typeof commands)[string];
      return direct(ctx, ...args);
    };
    return await (LOCKED_COMMANDS.has(command)
      ? withDriverLock(ctx.home, command, run)
      : run());
  } catch (e) {
    if (!isIrisBoxError(e)) throw e;
    // 오류 글에는 바깥(docker·게스트)이 돌려준 글이 섞인다. 접속 토큰이 거기 들어 있어도 화면에 남기지 않는다.
    const home = resolveHome(sys.env);
    sys.err(
      `오류: ${redact(e.message, [sys.env.IRIS_TOKEN, peekConfig(home).IRIS_TOKEN])}`
    );
    return 1;
  }
}
