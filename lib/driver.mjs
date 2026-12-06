// 드라이버: "같은 안드로이드 컨테이너를 어디서 돌리느냐"를 감춘 작은 인터페이스.
//   direct — 호스트 Linux 커널에 binder 가 있을 때 호스트의 docker 로 바로 실행 (지금은 lib/cli.mjs 에 직접 구현되어 있다)
//   vm     — CLI 가 띄운 작은 Linux VM(QEMU) 안에서 실행 (lib/vm/driver.mjs)
//
// 드라이버는 명령줄 해석이나 화면 출력을 모른다. 바깥은 주입받은 sys 로만 건드리고, 결과는 값으로 돌려준다.
// 그래서 CLI 말고 다른 껍데기(데스크톱 앱 등)가 그대로 가져다 쓸 수 있다.
import { CliError } from './errors.mjs';

/**
 * 점검 결과 한 줄. lib/doctor.mjs 의 것과 같다.
 * @typedef {{ level: 'ok' | 'warn' | 'fail', title: string, detail: string }} Check
 */
/**
 * @typedef {object} DriverStatus
 * @property {boolean} running      안드로이드를 담은 것(VM·컨테이너)이 켜져 있는가
 * @property {string} [state]       켜져 있을 때의 진행 상태. 예: 'pulling …', 'starting', 'running', 'error: …'
 */
/**
 * @typedef {object} ExecResult
 * @property {boolean} ok
 * @property {number} code
 * @property {string} out
 * @property {string} err
 */
/**
 * 설정은 ~/.iris-box/.env 를 읽은 `Record<string, string>` 이다.
 * @typedef {object} Driver
 * @property {'direct' | 'vm'} name
 * @property {(config: Record<string, string>) => Check[]} detect  이 컴퓨터에서 이 드라이버를 쓸 수 있는가
 * @property {(config: Record<string, string>) => Promise<void>} prepare  켜기 전에 필요한 파일을 준비한다 (여러 번 불러도 된다)
 * @property {(config: Record<string, string>) => Promise<boolean>} start  켠다. 이미 켜져 있었으면 false
 * @property {(config: Record<string, string>) => Promise<boolean>} stop   끈다. 이미 꺼져 있었으면 false
 * @property {(config: Record<string, string>) => Promise<DriverStatus>} status
 * @property {(config: Record<string, string>, argv: string[], opts?: { input?: string | Buffer, timeoutMs?: number }) => Promise<ExecResult>} exec
 *   안드로이드 안에서 root 로 명령을 실행한다 (셸을 거치지 않는 인자 배열)
 * @property {(config: Record<string, string>) => { host: string, port: string }} forward  이 컴퓨터에서 Iris-EX 에 접속할 주소
 */

export const DRIVER_NAMES = ['direct', 'vm'];

/**
 * 명령줄에서 `--driver <이름>` / `--driver=<이름>` 을 떼어 낸다.
 * @param {string[]} argv
 * @returns {{ driver: string | null, rest: string[] }}
 */
export function takeDriverFlag(argv) {
  const rest = [];
  let driver = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--driver') driver = argv[++i] ?? '';
    else if (arg.startsWith('--driver=')) driver = arg.slice('--driver='.length);
    else rest.push(arg);
  }
  if (driver !== null) assertDriverName(driver);
  return { driver, rest };
}

/** 어떤 드라이버를 쓸지: 명령줄 > 환경변수 IRIS_BOX_DRIVER > 설정 파일 > direct */
export function chooseDriver(flag, env, config) {
  const name = flag || env.IRIS_BOX_DRIVER || config.IRIS_BOX_DRIVER || 'direct';
  assertDriverName(name);
  return name;
}

function assertDriverName(name) {
  if (!DRIVER_NAMES.includes(name)) throw new CliError(`모르는 드라이버입니다: ${name || '(빈 값)'}. 쓸 수 있는 값: ${DRIVER_NAMES.join(', ')}`);
}

const usable = (checks) => !checks.some((c) => c.level === 'fail');

/**
 * 점검 결과로 어떤 드라이버를 권할지 정한다.
 * 호스트 커널에 binder 가 있으면 direct(VM 을 거치지 않아 가장 가볍다), 아니면 vm, 둘 다 안 되면 null.
 * @param {{ direct: Check[], vm: Check[] }} checks
 * @returns {{ driver: 'direct' | 'vm' | null, reason: string }}
 */
export function recommendDriver({ direct, vm }) {
  if (usable(direct)) return { driver: 'direct', reason: '호스트 커널에 binder 가 있어 안드로이드 컨테이너를 바로 띄울 수 있습니다 (가장 가볍습니다).' };
  if (usable(vm)) return { driver: 'vm', reason: '호스트에서 바로 띄울 수는 없지만, 작은 Linux VM 을 띄워 그 안에서 실행할 수 있습니다.' };
  return { driver: null, reason: '호스트에서 바로 띄울 수도, VM 을 띄울 수도 없습니다. 위의 [불가] 항목 중 한쪽을 해결하세요.' };
}
