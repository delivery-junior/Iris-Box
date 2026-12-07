// 어떤 드라이버를 쓸지. 명령줄의 --driver, 권장 판정(doctor), 자동 선택(데스크톱). lib/driver.mjs 를 옮겼다.
import {
  DRIVER_IDS,
  type DriverId,
  type DriverProbe,
  type DriverSelector,
  type HostCheck,
  type RuntimeDriver,
} from '../api/driver.ts';
import { fail } from './config.ts';

function assertDriverName(name: string): asserts name is DriverId {
  if (!(DRIVER_IDS as readonly string[]).includes(name))
    fail(
      `알 수 없는 실행 방식입니다: ${name || '(빈 값)'}. 사용할 수 있는 값: ${DRIVER_IDS.join(', ')}`,
      'input'
    );
}

/** 명령줄에서 `--driver <이름>` / `--driver=<이름>` 을 떼어 낸다. */
export function takeDriverFlag(argv: readonly string[]): {
  driver: DriverId | null;
  rest: string[];
} {
  const rest: string[] = [];
  let driver: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--driver') driver = argv[++i] ?? '';
    else if (arg.startsWith('--driver='))
      driver = arg.slice('--driver='.length);
    else rest.push(arg);
  }
  if (driver !== null) assertDriverName(driver);
  return { driver, rest };
}

/** 어떤 드라이버를 쓸지: 명령줄 > 환경변수 IRIS_BOX_DRIVER > 설정 파일 > direct */
export function chooseDriver(
  flag: string | null,
  env: Readonly<Record<string, string | undefined>>,
  config: Readonly<Record<string, string | undefined>>
): DriverId {
  const name =
    flag || env.IRIS_BOX_DRIVER || config.IRIS_BOX_DRIVER || 'direct';
  assertDriverName(name);
  return name;
}

const usable = (checks: readonly HostCheck[]) =>
  !checks.some((c) => c.level === 'fail');

/**
 * 점검 결과로 어떤 드라이버를 권할지 정한다.
 * 호스트 커널에 binder 가 있으면 direct(VM 을 거치지 않아 가장 가볍다), 아니면 vm, 둘 다 안 되면 null.
 */
export function recommendDriver({
  direct,
  vm,
}: {
  direct: readonly HostCheck[];
  vm: readonly HostCheck[];
}): { driver: DriverId | null; reason: string } {
  if (usable(direct))
    return {
      driver: 'direct',
      reason:
        '호스트 커널에 binder가 있어 안드로이드 컨테이너를 바로 실행할 수 있습니다 (가장 가볍습니다).',
    };
  if (usable(vm))
    return {
      driver: 'vm',
      reason:
        '호스트에서 바로 실행할 수는 없지만, 작은 Linux VM을 시작해 그 안에서 실행할 수 있습니다.',
    };
  return {
    driver: null,
    reason:
      '호스트에서 바로 실행할 수도, VM을 시작할 수도 없습니다. 위의 [실패] 항목 중 한쪽을 해결하세요.',
  };
}

/** 점검 결과로 DriverProbe 를 만든다 */
export function toProbe(
  driver: DriverId,
  checks: HostCheck[],
  accelerator?: DriverProbe['accelerator']
): DriverProbe {
  const probe: DriverProbe = { driver, usable: usable(checks), checks };
  if (accelerator) probe.accelerator = accelerator;
  return probe;
}

/** 점검 결과를 다시 쓰는 시간. 화면을 옮길 때마다(홈·설정이 각각 묻는다) 바깥 명령을 다시 띄우지 않게 */
export const PROBE_CACHE_MS = 10_000;

export interface DriverSelectorOptions {
  /** 기본 PROBE_CACHE_MS. 0 이면 겹친 호출만 함께 기다리고 결과는 다시 쓰지 않는다 */
  cacheMs?: number;
  /** 테스트에서 바꾼다 */
  now?: () => number;
}

/**
 * direct 가 되면 direct, 아니면 vm, 둘 다 안 되면 null. prefer 를 주면 그 드라이버만(쓸 수 없으면 null). 두 드라이버를 모두 점검한다 (doctor 가 둘 다 보여 준다).
 * 점검은 바깥 명령(docker, qemu --version, Windows 의 PowerShell)을 띄워 몇 초가 걸릴 수 있다 — 두 드라이버를 함께 점검하고,
 * 겹친 호출(홈의 runtime.status 와 runtime.probe)은 같은 점검을 기다리며, 끝난 결과는 cacheMs 동안 다시 쓴다.
 */
export function createDriverSelector(
  drivers: {
    direct: RuntimeDriver;
    vm: RuntimeDriver;
  },
  { cacheMs = PROBE_CACHE_MS, now = Date.now }: DriverSelectorOptions = {}
): DriverSelector & { forget(): void } {
  let pending: Promise<[DriverProbe, DriverProbe]> | undefined;
  let last: { at: number; probes: [DriverProbe, DriverProbe] } | undefined;
  /** forget 할 때마다 늘린다 — 그 전에 시작한 점검의 결과는 기억하지 않는다 */
  let generation = 0;

  function probeAll(): Promise<[DriverProbe, DriverProbe]> {
    if (last && now() - last.at < cacheMs) return Promise.resolve(last.probes);
    if (!pending) {
      const started = generation;
      pending = Promise.all([drivers.direct.probe(), drivers.vm.probe()])
        .then((probes) => {
          if (started === generation) last = { at: now(), probes };
          return probes;
        })
        .finally(() => {
          if (started === generation) pending = undefined;
        });
    }
    return pending;
  }

  return {
    /** 기억한 점검 결과를 버린다 — 설정을 바꾼 뒤(예: 제어 채널 허용) 다음 점검이 새로 묻게 */
    forget() {
      generation += 1;
      last = undefined;
      pending = undefined;
    },
    async select(prefer) {
      const [direct, vm] = await probeAll();
      // 부른 쪽이 고쳐도 기억한 결과가 바뀌지 않게 새 배열로
      const probes = [direct, vm];
      if (prefer) {
        const wanted = prefer === 'direct' ? direct : vm;
        return { driver: wanted.usable ? drivers[prefer] : null, probes };
      }
      const pick = recommendDriver({ direct: direct.checks, vm: vm.checks });
      return {
        driver: pick.driver === null ? null : drivers[pick.driver],
        probes,
      };
    },
  };
}
