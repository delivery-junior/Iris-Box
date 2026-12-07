// vm 드라이버가 내려받는 것: QEMU 와 게스트 이미지. 둘 다 이 저장소의 CI(.github/workflows/qemu.yml)가 만들어
// 이 저장소의 GitHub 릴리스에 올린다 — 사용자는 QEMU 를 직접 설치하지 않는다 (소유자 결정, docs/DESIGN.md).
//
// QEMU 는 공식 소스 묶음(vm/qemu/qemu.env 의 SHA-256)을 고치지 않고 vm/qemu/build.sh 로 빌드한 것이다. GPL-2.0 이라
// 같은 릴리스에 정확히 그 소스 묶음, 빌드 스크립트, 함께 넣은 라이브러리의 소스를 함께 올린다 (vm/qemu/README.md).
//
// 릴리스를 아직 공개하지 않았으므로 SHA-256 과 크기는 "미정"이다 — 설치하려 하면 실패한다 (WP-03 의 규칙).
// 릴리스를 공개한 뒤 그 SHA256SUMS 의 값과 파일 크기를 아래 qemu()·guest() 의 sha256·bytes 자리에 옮긴다.
import type { ArtifactEntry } from './manifest.ts';
import { PENDING } from './pending.ts';

/** 빌드에 쓴 QEMU 공식 판 (vm/qemu/qemu.env 의 QEMU_VERSION 과 같아야 한다 — 테스트가 확인) */
export const QEMU_VERSION = '11.1.4';
/** 같은 QEMU 판을 우리 빌드 방법만 바꿔 다시 낸 횟수 (qemu.env 의 IRISBOX_REVISION) */
export const QEMU_REVISION = 1;
/** 받은 묶음의 판 이름. 설치 폴더 이름에도 쓴다 */
export const QEMU_BUILD = `${QEMU_VERSION}-irisbox.${QEMU_REVISION}`;
export const QEMU_TAG = `qemu-v${QEMU_BUILD}`;

/** 게스트 이미지(vm/guest/build.sh 로 만든 Alpine + linux-lts)의 판. 릴리스 태그는 guest-v<판> */
export const GUEST_VERSION = '1';
export const GUEST_TAG = `guest-v${GUEST_VERSION}`;

const RELEASES = 'https://github.com/delivery-junior/Iris-Box/releases';

const QEMU_NOTICE =
  `QEMU ${QEMU_VERSION}(GPL-2.0) 공식 소스를 고치지 않고 Iris-Box 의 CI 가 빌드한 것입니다. ` +
  '소스 묶음과 빌드 스크립트, 함께 넣은 라이브러리(glib 등)의 소스는 같은 릴리스에 있습니다.';
const GUEST_NOTICE =
  'Alpine Linux 패키지(linux-lts 커널 GPL-2.0, busybox GPL-2.0, podman Apache-2.0 등)로 만든 게스트 이미지입니다. ' +
  '패키지 목록(manifest.txt)과 소스 안내는 같은 릴리스에 있습니다.';

/** QEMU 묶음 이름 (vm/qemu/build.sh 의 NAME 과 같은 규칙) */
export function qemuBundleName(platform: string, arch: string): string {
  return `qemu-${QEMU_BUILD}-${platform}-${arch}`;
}

function qemu(platform: NodeJS.Platform, arch: 'x64' | 'arm64'): ArtifactEntry {
  const target = arch === 'x64' ? 'x86_64' : 'aarch64';
  const exe = platform === 'win32' ? '.exe' : '';
  const name = qemuBundleName(platform, arch);
  return Object.freeze({
    id: 'qemu',
    version: QEMU_BUILD,
    platform,
    arch,
    url: `${RELEASES}/download/${QEMU_TAG}/${name}.tar.gz`,
    // 릴리스 공개 전 — "미정"
    sha256: PENDING,
    bytes: 0,
    license: 'GPL-2.0-only',
    sourceUrl: `${RELEASES}/tag/${QEMU_TAG}`,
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

function guest(arch: 'x64' | 'arm64'): ArtifactEntry {
  const name = guestBundleName(arch === 'x64' ? 'x86_64' : 'aarch64');
  return Object.freeze({
    id: 'guest-image',
    version: GUEST_VERSION,
    platform: 'any',
    arch,
    url: `${RELEASES}/download/${GUEST_TAG}/${name}.tar.gz`,
    // 릴리스 공개 전 — "미정"
    sha256: PENDING,
    bytes: 0,
    license: 'GPL-2.0-only',
    sourceUrl: `${RELEASES}/tag/${GUEST_TAG}`,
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
  qemu('darwin', 'arm64'),
  qemu('darwin', 'x64'),
  qemu('win32', 'x64'),
  qemu('linux', 'x64'),
  qemu('linux', 'arm64'),
]);

/** 호스트 CPU 구조마다 하나 (x64 → x86_64 게스트, arm64 → aarch64 게스트). 운영체제와는 상관없다 */
export const GUEST_ARTIFACTS: readonly ArtifactEntry[] = Object.freeze([
  guest('x64'),
  guest('arm64'),
]);
