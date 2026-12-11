// vm 드라이버가 내려받는 것: QEMU 와 게스트 이미지. 둘 다 이 저장소의 CI(.github/workflows/qemu.yml)가 만들어
// 이 저장소의 GitHub 릴리스 하나(qemu-v<판>)에 함께 올린다 — 사용자는 QEMU 를 직접 설치하지 않는다 (소유자 결정, docs/DESIGN.md).
// 게스트 이미지용 릴리스를 따로 두지 않는다 (소유자 결정 2026-12-07: 게스트와 그 GPL 소스는 QEMU 와 같은 릴리스에).
//
// QEMU 는 공식 소스 묶음(vm/qemu/qemu.env 의 SHA-256)을 고치지 않고 vm/qemu/build.sh 로 빌드한 것이다. GPL-2.0 이라
// 같은 릴리스에 정확히 그 소스 묶음, 빌드 스크립트, 함께 넣은 라이브러리의 소스, 게스트에 든 Alpine 패키지의 소스를
// 함께 올린다 (vm/qemu/README.md).
//
// 아래 SHA-256 과 크기는 공개된 릴리스 qemu-v11.1.4-irisbox.3
// (https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.3)에서 가져왔다 (2026-12-11):
//   - SHA-256: 릴리스의 SHA256SUMS 와 GitHub 이 보여 주는 자산 digest 가 같다 (일곱 묶음 모두)
//   - 크기: GitHub 릴리스 API 의 자산 크기
// 판을 올리면 새 릴리스의 값으로 모두 바꾼다 (test/artifacts/vm.test.ts 가 "미정"이 남지 않았는지 확인한다).
import type { ArtifactEntry } from './manifest.ts';

/** 빌드에 쓴 QEMU 공식 판 (vm/qemu/qemu.env 의 QEMU_VERSION 과 같아야 한다 — 테스트가 확인) */
export const QEMU_VERSION = '11.1.4';
/** 같은 QEMU 판을 우리 빌드 방법만 바꿔 다시 낸 횟수 (qemu.env 의 IRISBOX_REVISION) */
export const QEMU_REVISION = 3;
/** 받은 묶음의 판 이름. 설치 폴더 이름에도 쓴다 */
export const QEMU_BUILD = `${QEMU_VERSION}-irisbox.${QEMU_REVISION}`;
export const QEMU_TAG = `qemu-v${QEMU_BUILD}`;

/** 게스트 이미지(vm/guest/build.sh 로 만든 Alpine + linux-lts)의 판. 묶음 이름에 쓴다 — 릴리스는 QEMU 와 같은 QEMU_TAG */
export const GUEST_VERSION = '3';

const RELEASES = 'https://github.com/delivery-junior/Iris-Box/releases';
/** QEMU 와 게스트 이미지, 그 소스가 모두 있는 릴리스 페이지 (두 항목의 sourceUrl) */
export const VM_SOURCE_URL = `${RELEASES}/tag/${QEMU_TAG}`;

const QEMU_NOTICE =
  `QEMU ${QEMU_VERSION}(GPL-2.0) 공식 소스를 수정 없이 Iris-Box의 CI가 빌드한 것입니다. ` +
  `소스 묶음과 빌드 스크립트, 함께 넣은 라이브러리(glib 등)의 소스: ${VM_SOURCE_URL}`;
const GUEST_NOTICE =
  'Alpine Linux 패키지로 만든 게스트 이미지로, GPL 패키지(linux-lts 커널 GPL-2.0, busybox GPL-2.0 등)가 들어 있습니다. ' +
  `패키지 목록(manifest.txt)과 그 소스: ${VM_SOURCE_URL}`;

/** QEMU 묶음 이름 (vm/qemu/build.sh 의 NAME 과 같은 규칙) */
export function qemuBundleName(platform: string, arch: string): string {
  return `qemu-${QEMU_BUILD}-${platform}-${arch}`;
}

function qemu(
  platform: NodeJS.Platform,
  arch: 'x64' | 'arm64',
  bytes: number,
  sha256: string
): ArtifactEntry {
  const target = arch === 'x64' ? 'x86_64' : 'aarch64';
  const exe = platform === 'win32' ? '.exe' : '';
  const name = qemuBundleName(platform, arch);
  return Object.freeze({
    id: 'qemu',
    version: QEMU_BUILD,
    platform,
    arch,
    url: `${RELEASES}/download/${QEMU_TAG}/${name}.tar.gz`,
    sha256,
    bytes,
    license: 'GPL-2.0-only',
    sourceUrl: VM_SOURCE_URL,
    format: 'tar.gz',
    stripPrefix: name,
    executables: Object.freeze([
      `bin/qemu-system-${target}${exe}`,
      `bin/qemu-img${exe}`,
    ]),
    // QEMU 두 실행 파일 + 라이브러리 + 펌웨어. 실제 크기는 수십 MB 다 (CI 빌드 기준). 넉넉히 256MiB
    maxUnpackedBytes: 256 * 1024 * 1024,
    // Windows 는 DLL 이 bin/ 에 30개 남짓 들어간다
    maxEntries: 128,
    notice: QEMU_NOTICE,
  });
}

/** 게스트 묶음 이름 (.github/workflows/qemu.yml 의 guest 작업과 같은 규칙) */
export function guestBundleName(guestArch: string): string {
  return `iris-box-guest-${GUEST_VERSION}-${guestArch}`;
}

function guest(
  arch: 'x64' | 'arm64',
  bytes: number,
  sha256: string
): ArtifactEntry {
  const name = guestBundleName(arch === 'x64' ? 'x86_64' : 'aarch64');
  return Object.freeze({
    id: 'guest-image',
    version: GUEST_VERSION,
    platform: 'any',
    arch,
    url: `${RELEASES}/download/${QEMU_TAG}/${name}.tar.gz`,
    sha256,
    bytes,
    license: 'GPL-2.0-only',
    sourceUrl: VM_SOURCE_URL,
    format: 'tar.gz',
    stripPrefix: name,
    executables: Object.freeze([]),
    // vmlinuz + initramfs + rootfs.qcow2 가 약 90MB (x86_64). 넉넉히 512MiB
    maxUnpackedBytes: 512 * 1024 * 1024,
    maxEntries: 16,
    notice: GUEST_NOTICE,
  });
}

/**
 * 운영체제·구조마다 하나. Linux 도 배포판 패키지 대신 이것을 먼저 쓴다(판을 고정하려고). 이것을 쓸 수 없을 때만
 * 이미 설치된 QEMU(최소 판 이상)를 쓴다 (driver/vm/driver.ts).
 */
export const QEMU_ARTIFACTS: readonly ArtifactEntry[] = Object.freeze([
  qemu(
    'darwin',
    'arm64',
    7_790_034,
    '698b6c97b0d48b72a97196b3ddd6d15c9d1310323fa2215fca47510305f77a6f'
  ),
  qemu(
    'darwin',
    'x64',
    6_320_507,
    '638ade687cee10fbd0fe3ec1c92e1f8d7e2bf7b757f3719354b9ac6673e37694'
  ),
  qemu(
    'win32',
    'x64',
    30_494_060,
    '015a57dded42521bd65741076aab07c06332665c8b76b08e132b49d75c393530'
  ),
  qemu(
    'linux',
    'x64',
    30_651_594,
    '8e700d4083f8ff989284a76b22ffdc8644d8460caf91edfa91b9a53b58e95d00'
  ),
  qemu(
    'linux',
    'arm64',
    43_996_758,
    'fa66b0fa4271483711e8bfad748a777c8474c3b9b74437b4678dcfa0c6f82a9e'
  ),
]);

/** 호스트 CPU 구조마다 하나 (x64 → x86_64 게스트, arm64 → aarch64 게스트). 운영체제와는 상관없다 */
export const GUEST_ARTIFACTS: readonly ArtifactEntry[] = Object.freeze([
  guest(
    'x64',
    76_515_677,
    '23eee86e18b8d17e52a6e541a4deae3f02fd3d450d2b418ec5905e1186def0f9'
  ),
  guest(
    'arm64',
    67_912_458,
    '680237cbaf75c151d09d76006a183585e6a04378a4705c428021232ab0962f01'
  ),
]);
