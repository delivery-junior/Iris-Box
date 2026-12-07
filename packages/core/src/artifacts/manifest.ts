// 앱에 들어 있는 내려받기 목록. 원격에서 받아 오지 않는다 — 바꾸려면 앱을 새로 낸다 (docs/ARCHITECTURE.md 6장).
//
// scrcpy 의 값은 공식 릴리스(https://github.com/Genymobile/scrcpy/releases/tag/v5.0.1)에서 가져왔다:
//   - 주소·크기: GitHub 릴리스 API 의 자산 목록
//   - SHA-256: 릴리스의 SHA256SUMS.txt (Romain Vimont 의 키 E39E2DE6A55F5AA6D8EFB79ACA01F46F18683B3D 로 서명된 것을 gpg 로 확인)
//     와 GitHub 이 보여 주는 자산 digest 가 같고, 실제로 받아 sha256sum 으로 다시 계산해도 같았다 (2026-12-07).
//   - 묶음 폴더·실행 파일 이름: 받은 묶음의 목록을 직접 열어 본 것
//
// Iris-EX APK 의 값은 Iris-EX 릴리스 ex-v0.1.0(https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.1.0)에서
// 가져왔다: 주소·크기는 릴리스 자산 목록, SHA-256 은 릴리스의 Iris-EX.apk.SHA256 과 같고, 실제로 받아 sha256sum 으로
// 다시 계산해도 같았다. GitHub 빌드 출처 증명(release.yml, 커밋 8cd4c76)의 subject digest 도 같은 값이다 (2026-12-07).
//
// 정해지지 않은 것(QEMU, 게스트 이미지)은 비워 두지 않고 PENDING 으로 둔다. 설치하려 하면 실패한다
// (검증된 값이 생길 때까지 내려받기가 실수로 돌지 않게 — docs/WORK-BREAKDOWN.md WP-03).
import type { ArtifactSpec } from '../api/artifacts.ts';
import type { ArchiveFormat } from './extract.ts';

/** 아직 정하지 않은 주소·해시 자리. 이 값이 있는 항목은 설치하지 않는다 */
export const PENDING = '미정';

export interface ArtifactEntry extends ArtifactSpec {
  /** 받은 파일의 형식. 'file' 은 풀지 않고 그대로 둔다 */
  format: ArchiveFormat;
  /** 압축 안의 맨 위 폴더 (떼고 푼다). 'file' 이면 설치 폴더 안의 파일 이름 */
  stripPrefix: string;
  /** 실행 권한을 줄 파일 (설치 폴더 기준). 묶음에 없으면 설치가 실패한다 */
  executables: readonly string[];
  /** 푼 크기 합의 한도 — 압축 폭탄 막기 */
  maxUnpackedBytes: number;
  /** 항목 수 한도 */
  maxEntries: number;
  /** 사용자에게 보일 라이선스 고지 한 줄 */
  notice: string;
}

export const SCRCPY_VERSION = '5.0.1';
const SCRCPY_RELEASE = `https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_VERSION}`;
// 묶음 안의 고지문은 scrcpy 의 LICENSE(Apache-2.0) 하나뿐이다. 함께 든 adb·FFmpeg·SDL·libusb 의 고지를 어떻게
// 보여 줄지는 아직 정하지 않았다 (소유자 확인 항목).
const SCRCPY_NOTICE =
  'scrcpy(Apache-2.0) 공식 릴리스를 고치지 않고 그대로 씁니다. ' +
  '묶음에 adb(Android SDK platform-tools)와 FFmpeg·SDL·libusb 가 함께 들어 있습니다.';

function scrcpy(
  platform: NodeJS.Platform,
  arch: string,
  folder: string,
  format: 'tar.gz' | 'zip',
  bytes: number,
  sha256: string
): ArtifactEntry {
  const exe = platform === 'win32' ? '.exe' : '';
  const name = `${folder}-v${SCRCPY_VERSION}`;
  return Object.freeze({
    id: 'scrcpy',
    version: SCRCPY_VERSION,
    platform,
    arch,
    url: `${SCRCPY_RELEASE}/${name}.${format}`,
    sha256,
    bytes,
    license: 'Apache-2.0',
    sourceUrl: `https://github.com/Genymobile/scrcpy/tree/v${SCRCPY_VERSION}`,
    format,
    stripPrefix: name,
    executables: Object.freeze([`scrcpy${exe}`, `adb${exe}`]),
    // 실제로 푼 크기: linux-x86_64 약 45.7MB, win64 약 26.2MB. 넉넉히 128MiB
    maxUnpackedBytes: 128 * 1024 * 1024,
    maxEntries: 64,
    notice: SCRCPY_NOTICE,
  });
}

/**
 * scrcpy 공식 릴리스 v5.0.1.
 * Linux arm64 는 공식 미리 빌드한 파일이 없다 → 목록에 없고, 화면 보기는 PATH 의 scrcpy(배포판 패키지나 직접 빌드)를 쓴다.
 * Windows 32비트(win32)와 Windows on ARM(winarm64)은 공식 파일이 있지만 앱의 대상(docs/ARCHITECTURE.md 7장)이 아니라 넣지 않았다.
 */
export const SCRCPY_ARTIFACTS: readonly ArtifactEntry[] = Object.freeze([
  scrcpy(
    'linux',
    'x64',
    'scrcpy-linux-x86_64',
    'tar.gz',
    17_883_742,
    '9f969d30cc574816077edecda65719c1c70b0aee1df1ba5fa00779ac07b8fd6e'
  ),
  scrcpy(
    'darwin',
    'arm64',
    'scrcpy-macos-aarch64',
    'tar.gz',
    12_565_912,
    '33611e51977a8289e2e124b220f727895181ef2eb9060e0987a4dc2db9cf0d6b'
  ),
  scrcpy(
    'darwin',
    'x64',
    'scrcpy-macos-x86_64',
    'tar.gz',
    13_478_118,
    '31a5467a9e907f162b093267cbbab1276b15c6e709c2ea8159566a8d165beb50'
  ),
  scrcpy(
    'win32',
    'x64',
    'scrcpy-win64',
    'zip',
    11_264_634,
    'b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5'
  ),
]);

export const IRIS_EX_VERSION = '0.1.0';
const IRIS_EX_TAG = `ex-v${IRIS_EX_VERSION}`;

/**
 * Iris-EX 릴리스 0.1.0 (미리 보기). 안드로이드 안에서 app_process 로 도는 APK 하나라 운영체제·CPU 와 상관없다.
 * 이 APK 는 root 로 돌므로 고정한 SHA-256 과 같을 때만 쓴다.
 */
export const IRIS_EX_ARTIFACT: ArtifactEntry = Object.freeze({
  id: 'iris-ex-apk',
  version: IRIS_EX_VERSION,
  platform: 'any',
  arch: 'any',
  url: `https://github.com/delivery-junior/Iris-EX/releases/download/${IRIS_EX_TAG}/Iris-EX.apk`,
  sha256: 'e9ab1c5efcc79cd010780d9bb2b5eecd2307858bb1795c8fc3ffaafb502e8d70',
  bytes: 20_336_713,
  license: 'MIT',
  sourceUrl: `https://github.com/delivery-junior/Iris-EX/tree/${IRIS_EX_TAG}`,
  format: 'file',
  stripPrefix: 'Iris-EX.apk',
  executables: Object.freeze([]),
  // 'file' 형식은 풀지 않으므로 쓰지 않는 값
  maxUnpackedBytes: 0,
  maxEntries: 0,
  notice:
    'Iris-EX(MIT) 공식 릴리스를 고치지 않고 그대로 씁니다. 원본 Iris(dolidolih/Iris, MIT)를 바탕으로 합니다.',
});

function pending(
  id: ArtifactSpec['id'],
  license: string,
  notice: string
): ArtifactEntry {
  return Object.freeze({
    id,
    version: PENDING,
    platform: 'any',
    arch: 'any',
    url: PENDING,
    sha256: PENDING,
    bytes: 0,
    license,
    sourceUrl: PENDING,
    format: 'file',
    stripPrefix: PENDING,
    executables: Object.freeze([]),
    maxUnpackedBytes: 0,
    maxEntries: 0,
    notice,
  });
}

/** 받을 곳을 소유자가 아직 정하지 않은 것 (docs/ARCHITECTURE.md 7장 "묶는 것과 내려받는 것") */
export const PENDING_ARTIFACTS: readonly ArtifactEntry[] = Object.freeze([
  pending(
    'qemu',
    'GPL-2.0-only',
    'QEMU 를 어디서 받을지 정하지 않았습니다 (소유자 결정).'
  ),
  pending(
    'guest-image',
    'GPL-2.0-only',
    '게스트 이미지를 어디서 받을지 정하지 않았습니다 (소유자 결정).'
  ),
]);

export const DEFAULT_MANIFEST: readonly ArtifactEntry[] = Object.freeze([
  ...SCRCPY_ARTIFACTS,
  ...PENDING_ARTIFACTS,
  IRIS_EX_ARTIFACT,
]);

export function isPending(entry: ArtifactSpec): boolean {
  return [entry.url, entry.sha256, entry.version].includes(PENDING);
}
