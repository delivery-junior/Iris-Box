// 사용자가 고른 카카오톡 설치 파일을 "설치할 APK 목록"으로 바꾼다.
//   - APK 하나, 또는 분할 APK 여러 개 (base.apk + split_config.*.apk …)
//   - 묶음 파일 하나: APKM(APKMirror) · XAPK · APKS · zip — 안에 base.apk 와 분할 APK 가 든 zip. 확장자가 아니라 내용으로 알아본다.
// 묶음은 임시 폴더에 우리가 정한 이름(part-N.apk)으로 풀고, 이 기기에 맞는 분할만 고른다(chooseSplits).
// 묶음 안의 이름은 경로로 쓰지 않는다(zip-slip 없음). 다 쓰면 cleanup 으로 임시 폴더를 지운다.
import { open as openFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import type { ApkFormat } from '../../api/driver.ts';
import { IrisBoxError } from '../../api/errors.ts';
import { parseManifest, type ApkManifest } from './axml.ts';
import { looksLikeZip, ZipEncrypted, type ZipError, ZipFile } from './zip.ts';

export const KAKAO_PACKAGE = 'com.kakao.talk';

const BUNDLE_FORMATS: readonly string[] = ['apkm', 'xapk', 'apks', 'zip'];

export const ENCRYPTED_MESSAGE =
  '이 파일은 암호화되어 있어 설치할 수 없습니다. APK 또는 암호화되지 않은 묶음 파일을 사용하세요.';

/** 크기·개수 한도 (압축 폭탄, 잘못 고른 큰 파일) */
export interface BundleLimits {
  /** 묶음 하나에서 꺼내는 APK 의 풀린 크기 합 */
  maxTotalBytes: number;
  /** 묶음 안의 APK 개수 */
  maxApks: number;
  /** 묶음 zip 의 항목 수 */
  maxBundleEntries: number;
}

export const DEFAULT_LIMITS: BundleLimits = {
  maxTotalBytes: 2 * 1024 ** 3,
  maxApks: 100,
  maxBundleEntries: 1000,
};

/** APK 하나의 항목 수 한도 (zip64 가 아닌 zip 의 최대) · AndroidManifest.xml 크기 한도 */
const APK_MAX_ENTRIES = 0xffff;
const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;

/** 분할을 고를 기준이 되는 기기 값. 모르면 빈 값 — 그 종류는 고르지 않고 모두 넣는다 */
export interface DeviceProfile {
  /** ro.product.cpu.abilist 순서 (예: ['arm64-v8a']) */
  abis: string[];
  /** ro.sf.lcd_density. 모르면 0 */
  density: number;
  /** 언어 코드 (예: ['ko']) */
  languages: string[];
}

export interface ApkPart {
  /** 설치할 파일 (사용자가 고른 파일이거나 임시 폴더에 푼 파일) */
  path: string;
  /** 안내에 쓰는 이름 (고른 파일 이름 또는 묶음 안의 이름) */
  label: string;
  size: number;
  manifest: ApkManifest;
}

export interface PreparedApks {
  format: ApkFormat;
  /** 기본 APK 의 값 (패키지·버전) */
  base: ApkManifest;
  /** 설치할 것. 기본 APK 가 맨 앞 */
  parts: ApkPart[];
  /** 이 기기에 필요 없어 뺀 분할 이름 */
  skipped: string[];
  cleanup(): Promise<void>;
}

const input = (message: string): never => {
  throw new IrisBoxError('input', message);
};

const unreadable = (file: string, why: string): never =>
  input(`설치 파일을 읽을 수 없습니다 (${basename(file)}): ${why}`);

async function head(file: string): Promise<Buffer> {
  const handle = await openFile(file, 'r');
  try {
    const buffer = Buffer.alloc(4);
    const { bytesRead } = await handle.read(buffer, 0, 4, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** zip 을 연다. 암호화·zip 아님은 사용자에게 알맞은 말로 바꾼다 */
async function openZip(
  file: string,
  label: string,
  maxEntries: number,
  encryptedIfNotZip: boolean
): Promise<ZipFile> {
  if (!looksLikeZip(await head(file))) {
    if (encryptedIfNotZip) input(ENCRYPTED_MESSAGE);
    input(`APK나 묶음 파일(APKM·XAPK·APKS·zip)이 아닙니다: ${basename(label)}`);
  }
  try {
    return await ZipFile.open(file, maxEntries);
  } catch (error) {
    if (error instanceof ZipEncrypted) input(ENCRYPTED_MESSAGE);
    return unreadable(label, (error as ZipError).message);
  }
}

/** 열린 APK 의 AndroidManifest.xml */
async function manifestOf(zip: ZipFile, label: string): Promise<ApkManifest> {
  const entry = zip.find('AndroidManifest.xml');
  if (!entry) return input(`APK 파일이 아닙니다: ${basename(label)}`);
  try {
    return parseManifest(await zip.read(entry, MANIFEST_MAX_BYTES));
  } catch (error) {
    // zip.read 는 ZipError, parseManifest 는 ManifestError 만 던진다 (파일 읽기 오류도 사용자에게는 같은 뜻)
    return unreadable(label, (error as Error).message);
  }
}

async function readApk(
  path: string,
  label: string,
  size: number,
  encryptedIfNotZip: boolean
): Promise<ApkPart> {
  const zip = await openZip(path, label, APK_MAX_ENTRIES, encryptedIfNotZip);
  try {
    return { path, label, size, manifest: await manifestOf(zip, label) };
  } finally {
    await zip.close();
  }
}

function bundleFormat(file: string): ApkFormat {
  const ext = extname(file).slice(1).toLowerCase();
  return BUNDLE_FORMATS.includes(ext) ? (ext as ApkFormat) : 'zip';
}

/** 묶음 안의 APK 를 임시 폴더에 푼다 */
async function extractBundle(
  zip: ZipFile,
  file: string,
  dir: string,
  limits: BundleLimits
): Promise<ApkPart[]> {
  // XAPK 의 OBB(Android/obb/…)·아이콘·manifest.json 은 꺼내지 않는다
  const apks = zip.entries.filter((e) => e.name.toLowerCase().endsWith('.apk'));
  if (apks.length === 0) input(`묶음 안에 APK가 없습니다: ${basename(file)}`);
  if (apks.length > limits.maxApks)
    input(`묶음 안의 APK가 너무 많습니다 (한도 ${limits.maxApks}개)`);
  const total = apks.reduce((n, e) => n + e.size, 0);
  if (total > limits.maxTotalBytes)
    input(
      `묶음이 너무 큽니다 (한도 ${Math.floor(limits.maxTotalBytes / 1024 ** 2)}MB)`
    );
  const encrypted = bundleFormat(file) === 'apkm';
  const parts: ApkPart[] = [];
  for (const [i, entry] of apks.entries()) {
    const path = join(dir, `part-${i}.apk`);
    try {
      await zip.extract(entry, path, limits.maxTotalBytes);
    } catch (error) {
      unreadable(file, (error as ZipError).message);
    }
    // 암호화된 APKM 은 겉은 zip 이고 안의 APK 가 암호문이다
    parts.push(await readApk(path, entry.name, entry.size, encrypted));
  }
  return parts;
}

/**
 * 고른 파일을 읽어 설치할 APK 를 정한다. 패키지가 expectPackage 가 아니면 설치하기 전에 거절한다.
 * 실패하면 임시 폴더를 지우고 IrisBoxError('input').
 */
export async function prepareApks(
  files: readonly string[],
  device: DeviceProfile,
  expectPackage: string = KAKAO_PACKAGE,
  limits: BundleLimits = DEFAULT_LIMITS
): Promise<PreparedApks> {
  let dir: string | undefined;
  const cleanup = async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  };
  try {
    let format: ApkFormat = files.length === 1 ? 'apk' : 'split';
    let parts: ApkPart[] = [];
    for (const file of files) {
      const zip = await openZip(
        file,
        file,
        Math.max(APK_MAX_ENTRIES, limits.maxBundleEntries),
        bundleFormat(file) === 'apkm'
      );
      try {
        if (zip.find('AndroidManifest.xml')) {
          parts.push({
            path: file,
            label: basename(file),
            size: (await stat(file)).size,
            manifest: await manifestOf(zip, file),
          });
          continue;
        }
        if (files.length !== 1)
          input(
            '묶음 파일(APKM·XAPK·APKS·zip)은 다른 파일 없이 하나만 선택하세요.'
          );
        if (zip.entries.length > limits.maxBundleEntries)
          input(
            `묶음의 항목이 너무 많습니다 (한도 ${limits.maxBundleEntries}개)`
          );
        format = bundleFormat(file);
        dir = await mkdtemp(join(tmpdir(), 'iris-box-kakao-'));
        parts = await extractBundle(zip, file, dir, limits);
      } finally {
        await zip.close();
      }
    }
    const chosen = chooseSplits(parts, device, expectPackage);
    return { format, ...chosen, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// ── 분할 고르기 ───────────────────────────────────────────────────────────────

const ABIS = new Set([
  'armeabi',
  'armeabi_v7a',
  'arm64_v8a',
  'x86',
  'x86_64',
  'mips',
  'mips64',
]);
const DENSITIES: Readonly<Record<string, number>> = {
  ldpi: 120,
  mdpi: 160,
  tvdpi: 213,
  hdpi: 240,
  xhdpi: 320,
  xxhdpi: 480,
  xxxhdpi: 640,
};
/** 기기 언어와 함께 늘 넣는 언어 (카카오톡은 한국어, 없으면 영어로 뜬다) */
const ALWAYS_LANGUAGES = ['ko', 'en'];

type Kind = 'abi' | 'density' | 'language' | 'other';

/** "config.arm64_v8a", "feature.config.xxhdpi" 의 설정 값과 종류. 설정 분할이 아니면 undefined */
export function configOf(
  split: string
): { kind: Kind; value: string } | undefined {
  const m = /(?:^|\.)config\.([^.]+)$/.exec(split);
  if (!m) return undefined;
  const value = m[1] as string;
  if (ABIS.has(value)) return { kind: 'abi', value };
  if (Object.hasOwn(DENSITIES, value)) return { kind: 'density', value };
  // ko, en, pt_BR, b+sr+Latn
  const pieces = value.replace(/^b\+/, '').split(/[_+-]/);
  const isLanguage = pieces.every((piece, i) =>
    (i === 0 ? /^[a-z]{2,3}$/ : /^[A-Za-z0-9]+$/).test(piece)
  );
  return isLanguage
    ? { kind: 'language', value: pieces[0] as string }
    : { kind: 'other', value };
}

/** 묶음에 있는 화면 밀도 가운데 이 기기에 쓸 것: 기기 값 이상인 가장 작은 것, 없으면 가장 큰 것 */
function pickDensity(present: readonly string[], density: number): string {
  const sorted = [...present].sort(
    (a, b) => (DENSITIES[a] as number) - (DENSITIES[b] as number)
  );
  return (
    sorted.find((d) => (DENSITIES[d] as number) >= density) ??
    (sorted.at(-1) as string)
  );
}

/**
 * 기본 APK 하나와 이 기기에 맞는 분할을 고른다.
 * - 기능 분할(설정 분할이 아닌 것)과 모르는 설정 분할은 모두 넣는다.
 * - CPU(ABI): 기기 목록 순서로 묶음에 있는 첫 ABI 만. 묶음에 ABI 분할이 있는데 맞는 것이 없으면 거절한다.
 * - 화면 밀도: pickDensity 하나. 언어: 기기 언어 + 한국어 + 영어.
 * - 기기 값을 모르면 그 종류는 모두 넣는다 (PackageManager 는 남는 설정 분할이 있어도 설치한다).
 */
export function chooseSplits(
  parts: readonly ApkPart[],
  device: DeviceProfile,
  expectPackage: string
): { base: ApkManifest; parts: ApkPart[]; skipped: string[] } {
  const bases = parts.filter((p) => p.manifest.split === '');
  if (bases.length === 0)
    input(
      '기본 APK(base.apk)가 없습니다. 분할 APK라면 기본 APK도 함께 선택하세요.'
    );
  if (bases.length > 1)
    input('기본 APK가 둘 이상입니다. 한 앱의 설치 파일만 선택하세요.');
  const base = bases[0] as ApkPart;
  if (base.manifest.package !== expectPackage)
    input(
      `카카오톡(${expectPackage}) 설치 파일이 아닙니다 (이 파일: ${base.manifest.package}). 파일을 확인하세요.`
    );
  const seen = new Set<string>();
  for (const p of parts) {
    if (p.manifest.package !== expectPackage)
      input(`다른 앱의 APK가 섞여 있습니다: ${p.label}`);
    if (seen.has(p.manifest.split))
      input(`같은 분할 APK가 두 번 있습니다: ${p.label}`);
    seen.add(p.manifest.split);
  }

  const splits = parts.filter((p) => p !== base);
  const present = (kind: Kind) => [
    ...new Set(
      splits
        .map((p) => configOf(p.manifest.split))
        .filter((c) => c?.kind === kind)
        .map((c) => (c as { value: string }).value)
    ),
  ];
  const abis = present('abi');
  let abi: string | undefined;
  if (abis.length > 0 && device.abis.length > 0) {
    abi = device.abis
      .map((a) => a.replaceAll('-', '_'))
      .find((a) => abis.includes(a));
    if (!abi)
      input(
        `이 설치 파일에는 이 기기(${device.abis[0]})에 맞는 분할 APK가 없습니다. ${device.abis[0]}용 설치 파일을 다운로드해 주세요.`
      );
  }
  const densities = present('density');
  const density =
    densities.length > 0 && device.density > 0
      ? pickDensity(densities, device.density)
      : undefined;
  const languages = new Set([
    ...device.languages.map((l) => l.toLowerCase()),
    ...ALWAYS_LANGUAGES,
  ]);

  const keep = (p: ApkPart): boolean => {
    const c = configOf(p.manifest.split);
    if (!c) return true;
    if (c.kind === 'abi') return abi === undefined || c.value === abi;
    if (c.kind === 'density')
      return density === undefined || c.value === density;
    if (c.kind === 'language') return languages.has(c.value);
    return true;
  };
  return {
    base: base.manifest,
    parts: [base, ...splits.filter(keep)],
    skipped: splits.filter((p) => !keep(p)).map((p) => p.manifest.split),
  };
}
