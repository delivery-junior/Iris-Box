// 이 컴퓨터에서 redroid 를 직접(direct 드라이버) 돌릴 수 있는지 확인한다. lib/doctor.mjs 를 옮겼다.
// 판정 로직(evaluateHost)은 순수 함수이고, 값 수집(probeHost)은 주입받은 System 으로만 바깥을 본다.
import { gunzipSync } from 'node:zlib';
import type { CheckLevel, HostCheck } from '../api/driver.ts';
import type { HostFs, System } from '../api/system.ts';
import { syncCapture, type AsyncCapture } from './capture.ts';

/** 점검이 쓰는 실행 환경의 부분 */
export interface ProbeSystem {
  platform: string;
  arch: string;
  capture: System['capture'];
  fs: HostFs;
}

/** 점검 결과 한 줄. 이 패키지의 점검은 늘 설명(detail)을 단다 */
export type Check = Required<HostCheck>;

/** 호스트에서 모은 사실. 모으지 못한 항목은 null (linux 가 아니면 linux 항목은 없다) */
export interface HostFacts {
  platform: string;
  arch: string;
  dockerInstalled: boolean;
  dockerReachable: boolean;
  dockerError?: string | null;
  dockerOs?: string;
  dockerKernel?: string;
  dockerArch?: string;
  composeAvailable: boolean;
  filesystems?: string | null;
  binderDevice?: boolean;
  pageSize?: number | null;
  kernelConfig?: string | null;
  isWsl?: boolean;
  dmaHeap?: boolean;
  moduleAutoloadOff?: boolean;
  natModuleLoaded?: boolean;
}

/**
 * 호스트에서 사실을 모은다. 실패한 항목은 null.
 * capture: 명령을 기다리는 방법 (기본: sys.capture. 데스크톱 백엔드는 이벤트 루프를 막지 않는 것을 준다 — capture.ts)
 */
export async function probeHost(
  sys: ProbeSystem,
  capture: AsyncCapture = syncCapture(sys)
): Promise<HostFacts> {
  // 서로 기다릴 까닭이 없는 두 docker 명령은 함께 띄운다
  const [docker, compose] = await Promise.all([
    capture('docker', [
      'info',
      '--format',
      '{{.OperatingSystem}}|{{.KernelVersion}}|{{.Architecture}}',
    ]),
    capture('docker', ['compose', 'version']),
  ]);
  const facts: HostFacts = {
    platform: sys.platform,
    arch: sys.arch,
    dockerInstalled: !docker.missing,
    dockerReachable: docker.ok,
    dockerError: docker.ok ? null : docker.err.split('\n')[0] || null,
    composeAvailable: compose.ok,
  };
  if (docker.ok)
    [facts.dockerOs, facts.dockerKernel, facts.dockerArch] =
      docker.out.split('|');

  if (sys.platform === 'linux') {
    const read = (p: string): string | null => {
      try {
        return sys.fs.readFileSync(p, 'utf8');
      } catch {
        return null;
      }
    };
    facts.filesystems = read('/proc/filesystems');
    facts.binderDevice =
      sys.fs.existsSync('/dev/binder') || sys.fs.existsSync('/dev/binderfs');
    const page = await capture('getconf', ['PAGESIZE']);
    facts.pageSize = page.ok ? Number(page.out) : null;
    try {
      facts.kernelConfig = gunzipSync(
        sys.fs.readFileSync('/proc/config.gz')
      ).toString('utf8');
    } catch {
      facts.kernelConfig = null;
    }
    facts.isWsl = /microsoft/i.test(read('/proc/version') || '');
    facts.dmaHeap = sys.fs.existsSync('/dev/dma_heap/system');
    // 안드로이드의 init 은 kernel.modprobe 를 비워 커널 모듈 자동 적재를 끈다. 특권 컨테이너라 호스트 값이 바뀐다.
    const modprobe = read('/proc/sys/kernel/modprobe');
    facts.moduleAutoloadOff = modprobe !== null && modprobe.trim() === '';
    facts.natModuleLoaded = /^xt_nat\s/m.test(read('/proc/modules') || '');
  }
  return facts;
}

/** 사실 → 점검 결과 */
export function evaluateHost(f: HostFacts): Check[] {
  const checks: Check[] = [];
  const add = (level: CheckLevel, title: string, detail: string) =>
    checks.push({ level, title, detail });

  if (!f.dockerInstalled) {
    add(
      'fail',
      'Docker',
      'docker 명령이 없습니다. Docker Engine 을 설치하세요.'
    );
    return checks;
  }
  if (!f.dockerReachable) {
    add(
      'fail',
      'Docker',
      `docker 에 접속하지 못했습니다${f.dockerError ? ` (${f.dockerError})` : ''}. Docker 가 켜져 있는지, 내 계정이 docker 그룹에 있는지 확인하세요.`
    );
    return checks;
  }
  add(
    'ok',
    'Docker',
    `${f.dockerOs} · 커널 ${f.dockerKernel} · ${f.dockerArch}`
  );
  if (!f.composeAvailable)
    add(
      'fail',
      'Docker Compose',
      '`docker compose` 를 쓸 수 없습니다. compose 플러그인을 설치하세요.'
    );

  if (/docker desktop/i.test(f.dockerOs || '') && !f.isWsl) {
    add(
      'fail',
      '실행 환경',
      'Docker Desktop 의 기본 VM 에는 binder 가 없어 redroid 가 뜨지 않습니다. macOS 는 Lima 같은 Linux VM 을, Windows 는 binder 를 넣은 WSL2 커널을 쓰세요 (docs/HOSTS.md).'
    );
  }
  if (/orbstack/i.test(f.dockerOs || '')) {
    add(
      'fail',
      '실행 환경',
      'OrbStack 에서는 redroid 가 부팅되지 않는 것으로 보고되어 있습니다. Lima VM 을 쓰세요 (docs/HOSTS.md).'
    );
  }

  if (f.platform !== 'linux') {
    add(
      'warn',
      '운영체제',
      `${f.platform} 에서는 Docker 가 도는 Linux VM 쪽을 직접 확인할 수 없습니다. VM 안에서 \`iris-box doctor\` 를 실행하세요.`
    );
    return checks;
  }

  const binderfs = /\bbinder\b/.test(f.filesystems || '');
  if (binderfs || f.binderDevice) {
    add('ok', 'binder', binderfs ? 'binderfs 사용 가능' : '/dev/binder 있음');
  } else if (f.isWsl) {
    add(
      'fail',
      'binder',
      'WSL2 기본 커널에는 binder 가 없습니다. binder 를 켠 커널을 빌드해 .wslconfig 에 지정해야 합니다 (docs/HOSTS.md).'
    );
  } else {
    add(
      'fail',
      'binder',
      '커널에 binder 가 없습니다. Ubuntu: `sudo apt install linux-modules-extra-$(uname -r) && sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"`'
    );
  }

  if (typeof f.pageSize === 'number' && f.pageSize !== 4096) {
    add(
      'fail',
      '메모리 페이지',
      `페이지 크기가 ${f.pageSize} 입니다. redroid 는 4KB 페이지 커널이 필요합니다.`
    );
  } else if (f.pageSize === 4096) {
    add('ok', '메모리 페이지', '4KB');
  }

  if (
    f.kernelConfig &&
    /CONFIG_ANDROID_BINDER_IPC_RUST=y/.test(f.kernelConfig)
  ) {
    add(
      'warn',
      'binder 드라이버',
      '이 커널은 Rust binder 드라이버를 씁니다. redroid 에서 문제가 보고된 구성입니다.'
    );
  }
  if (f.moduleAutoloadOff && !f.natModuleLoaded) {
    add(
      'warn',
      '포트 연결',
      '커널 모듈 자동 적재가 꺼져 있고(kernel.modprobe 가 비어 있음 — 안드로이드 컨테이너를 한 번 켜면 재부팅 전까지 이렇게 됩니다) xt_nat 모듈이 없습니다. `iris-box up` 이 "Unable to enable DNAT rule" 로 실패하면 `sudo modprobe xt_nat` 뒤에 다시 실행하세요.'
    );
  }
  if (f.dmaHeap === false) {
    add(
      'warn',
      '화면 인코더',
      '/dev/dma_heap/system 이 없습니다. 화면 미러링(scrcpy 계열)이 동작하지 않을 수 있습니다. Iris-EX 와 봇에는 영향이 없습니다.'
    );
  }
  if (f.dockerArch && !/aarch64|arm64/.test(f.dockerArch)) {
    add(
      'warn',
      'CPU',
      'x86_64 에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.'
    );
  }
  return checks;
}

export async function checkHost(
  sys: ProbeSystem,
  capture?: AsyncCapture
): Promise<Check[]> {
  return evaluateHost(await probeHost(sys, capture));
}

const MARK: Record<CheckLevel, string> = {
  ok: '[확인]',
  warn: '[주의]',
  fail: '[불가]',
};

export function formatChecks(checks: readonly Check[]): string {
  const lines = checks.map((c) => `${MARK[c.level]} ${c.title}: ${c.detail}`);
  const fails = checks.filter((c) => c.level === 'fail').length;
  lines.push(
    '',
    fails ? `실행할 수 없는 항목이 ${fails}개 있습니다.` : '실행할 수 있습니다.'
  );
  return lines.join('\n');
}
