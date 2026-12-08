// Iris-EX 새 버전 확인과 업데이트.
//
// - 확인: GitHub 릴리스 목록(api.github.com)에서 초안·시험판이 아닌 ex-vX.Y.Z 중 지금 쓰는 판보다 높은 가장 새 판을 고른다.
// - 받기 전 확인: 그 릴리스의 Iris-EX.apk.SHA256 파일과 GitHub 이 보여 주는 자산 digest 가 같아야 하고(둘 중 하나라도 없거나
//   다르면 받지 않는다), 받은 파일의 크기·SHA-256 이 그 값과 같아야 쓴다. 주소는 응답의 것이 아니라 판 번호로 우리가 만든다.
//   두 값은 모두 같은 GitHub 릴리스에서 온다 — 받다가 깨지거나 바뀐 파일은 막지만, 릴리스 자체가 뚫리면 막지 못한다(앱에 고정한
//   해시만큼의 독립된 근거가 아니다, docs/ARCHITECTURE.md "내려받는 것과 갱신의 무결성").
// - 고른 판은 <home>/iris-ex-update.json 에 남긴다. 앱에 든 고정 판(artifacts/manifest.ts)은 "확인된 가장 낮은 판"이다:
//   남긴 판이 고정 판보다 높을 때만 그 판을 쓰고, 앱을 업데이트해 고정 판이 같거나 높아지면 고정 판으로 돌아간다.
// - 사용자가 직접 고른 APK(설정의 IRIS_BOX_IRIS_APK, `iris-box build <파일>` 의 표시)를 쓰는 동안은 업데이트하지 않는다.
// - 적용은 안드로이드를 다시 시작할 때 한다 (드라이버의 prepare 가 이 판을 이미지·VM 에 넣는다). 실행 중인 컨테이너 안의
//   APK 만 바꾸지 않는 까닭은 docs/ARCHITECTURE.md "갱신" 에 있다.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactSpec } from '../api/artifacts.ts';
import type { System } from '../api/system.ts';
import { IRIS_EX_REPOSITORY, irisExArtifact } from '../artifacts/manifest.ts';
import { fail, peekConfig, setConfigValue, type EnvValues } from './config.ts';
import { fetchIrisApk, irisApkSpec } from './iris-apk.ts';
import { withDriverLock } from './lock.ts';

export const IRIS_EX_RELEASES_URL = `https://api.github.com/repos/${IRIS_EX_REPOSITORY}/releases?per_page=30`;
/** 사용자에게 보여 줄 릴리스 페이지 (판 번호를 붙인다) */
export const IRIS_EX_RELEASE_PAGE = `https://github.com/${IRIS_EX_REPOSITORY}/releases/tag/ex-v`;
/** 사용자가 업데이트한 판 (고정 판보다 높을 때만 쓴다) */
export const IRIS_CHOICE_FILE = 'iris-ex-update.json';
/** 업데이트 방식의 설정 키. auto 면 안드로이드를 시작할 때 큰 변경이 아닌 새 판을 받아 바로 쓴다. 그 밖은 알림만 */
export const IRIS_UPDATE_KEY = 'IRIS_BOX_IRIS_EX_UPDATE';
export const IRIS_UPDATE_MODES = ['notify', 'auto'] as const;
export type IrisUpdateMode = (typeof IRIS_UPDATE_MODES)[number];

/** 릴리스 목록 응답의 한도 (30개는 보통 수십 KB) */
const MAX_LIST_BYTES = 2_000_000;
/** Iris-EX.apk.SHA256 은 한 줄 (78바이트) */
const MAX_SUM_BYTES = 1024;
/** 이보다 큰 APK 는 받지 않는다 (지금 약 20MB) */
const MAX_APK_BYTES = 200 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const SHA256 = /^[0-9a-f]{64}$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

type Triple = [number, number, number];

/** 정식 판 번호(X.Y.Z)만. 시험판 꼬리표·앞의 0 은 받지 않는다 */
export function parseIrisVersion(text: string): Triple | undefined {
  const m = VERSION.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

/** a 가 낮으면 음수, 같으면 0, 높으면 양수. 둘 다 parseIrisVersion 으로 읽을 수 있어야 한다 */
export function compareIrisVersions(a: string, b: string): number {
  const x = parseIrisVersion(a) as Triple;
  const y = parseIrisVersion(b) as Triple;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/**
 * 큰 변경인가 — 자동으로 올리지 않고 사용자에게 묻는다. SemVer 대로 major 가 다르면, 0.x 에서는 minor 가 달라도 큰 변경이다.
 * from 을 읽을 수 없으면(사용자가 고른 APK 등) 큰 변경으로 본다
 */
export function isMajorUpdate(from: string, to: string): boolean {
  const a = parseIrisVersion(from);
  const b = parseIrisVersion(to) as Triple;
  if (!a) return true;
  return a[0] !== b[0] || (a[0] === 0 && a[1] !== b[1]);
}

export function irisUpdateMode(config: Readonly<EnvValues>): IrisUpdateMode {
  return config[IRIS_UPDATE_KEY] === 'auto' ? 'auto' : 'notify';
}

/** 릴리스 목록에서 고른 판. digest 는 GitHub 이 보여 주는 Iris-EX.apk 의 SHA-256 */
export interface IrisRelease {
  version: string;
  bytes: number;
  digest: string;
}

type Fetch = System['fetch'];

/** 본문을 max 바이트까지만 읽는다. 넘으면 받기를 멈추고 undefined */
async function readLimited(
  response: Response,
  max: number
): Promise<string | undefined> {
  if (Number(response.headers.get('content-length') ?? '0') > max) {
    await response.body?.cancel();
    return undefined;
  }
  const body = response.body;
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** GET 한 번. 닿지 못하거나 200 이 아니거나 너무 크면 IrisBoxError('download') */
async function getText(
  fetch: Fetch,
  url: string,
  max: number,
  headers: Record<string, string> = {}
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    fail(
      'Iris-EX 릴리스 정보를 가져오지 못했습니다. 인터넷 연결을 확인해 주세요.',
      'download'
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    fail(
      `Iris-EX 릴리스 정보를 가져오지 못했습니다 (HTTP ${response.status}).`,
      'download'
    );
  }
  const text = await readLimited(response, max);
  if (text === undefined)
    fail('Iris-EX 릴리스 정보의 형식이 올바르지 않습니다.', 'download');
  return text;
}

const formatError = (): never =>
  fail('Iris-EX 릴리스 정보의 형식이 올바르지 않습니다.', 'download');

/** 자산 하나의 이름·크기·digest. 모양이 다르면 undefined */
function assetOf(
  assets: unknown,
  name: string
): { size: number; digest: unknown } | undefined {
  if (!Array.isArray(assets)) return undefined;
  for (const asset of assets as unknown[]) {
    const a = (asset ?? {}) as Record<string, unknown>;
    if (a.name === name && typeof a.size === 'number')
      return { size: a.size, digest: a.digest };
  }
  return undefined;
}

/**
 * 릴리스 목록(JSON 글)에서 쓸 수 있는 정식 판 전부. 초안·시험판·ex-v<X.Y.Z> 가 아닌 태그·APK 가 없거나 너무 큰 릴리스는 뺀다.
 * 모양이 다르면 IrisBoxError('download')
 */
export function irisReleases(body: string): IrisRelease[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return formatError();
  }
  if (!Array.isArray(parsed)) return formatError();
  const out: IrisRelease[] = [];
  for (const item of parsed as unknown[]) {
    const r = (item ?? {}) as Record<string, unknown>;
    if (r.draft !== false || r.prerelease !== false) continue;
    if (typeof r.tag_name !== 'string' || !r.tag_name.startsWith('ex-v'))
      continue;
    const version = r.tag_name.slice('ex-v'.length);
    if (!parseIrisVersion(version)) continue;
    const apk = assetOf(r.assets, 'Iris-EX.apk');
    if (!apk || !Number.isSafeInteger(apk.size) || apk.size <= 0) continue;
    if (apk.size > MAX_APK_BYTES) continue;
    const digest =
      typeof apk.digest === 'string' && apk.digest.startsWith('sha256:')
        ? apk.digest.slice('sha256:'.length)
        : '';
    out.push({ version, bytes: apk.size, digest });
  }
  return out;
}

/** after 보다 높은 가장 새 정식 판 (after 를 주지 않으면 가장 새 판). 없으면 null */
export function pickIrisRelease(
  body: string,
  after?: string
): IrisRelease | null {
  let best: IrisRelease | null = null;
  for (const release of irisReleases(body)) {
    if (after !== undefined && compareIrisVersions(release.version, after) <= 0)
      continue;
    if (best && compareIrisVersions(release.version, best.version) <= 0)
      continue;
    best = release;
  }
  return best;
}

const API_HEADERS = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'Iris-Box',
};

/** after 보다 높은 가장 새 정식 판 (없으면 null). 닿지 못하거나 모양이 다르면 IrisBoxError('download') */
export async function latestIrisRelease(
  fetch: Fetch,
  after?: string,
  url: string = IRIS_EX_RELEASES_URL
): Promise<IrisRelease | null> {
  return pickIrisRelease(
    await getText(fetch, url, MAX_LIST_BYTES, API_HEADERS),
    after
  );
}

/**
 * 받을 목록 항목을 만든다. 릴리스의 Iris-EX.apk.SHA256 을 읽어 GitHub 의 digest 와 같은지 본다 —
 * 어느 한쪽이 없거나 다르면 IrisBoxError('download') 로 거절한다
 */
export async function irisReleaseSpec(
  fetch: Fetch,
  release: IrisRelease
): Promise<ArtifactSpec> {
  const sumUrl = `https://github.com/${IRIS_EX_REPOSITORY}/releases/download/ex-v${release.version}/Iris-EX.apk.SHA256`;
  const text = await getText(fetch, sumUrl, MAX_SUM_BYTES);
  const m = /^([0-9a-f]{64})[ \t]+\*?Iris-EX\.apk\s*$/.exec(text.trim());
  if (!m)
    fail(
      `Iris-EX ${release.version} 릴리스에 SHA-256 값이 없어 업데이트하지 않습니다.`,
      'download'
    );
  const sha256 = m[1] as string;
  if (!SHA256.test(release.digest) || release.digest !== sha256)
    fail(
      `Iris-EX ${release.version} 릴리스의 SHA-256 값이 서로 달라 업데이트하지 않습니다.`,
      'download'
    );
  return irisExArtifact(release.version, sha256, release.bytes);
}

interface Choice {
  version: string;
  sha256: string;
  bytes: number;
}

/** 남긴 판. 없거나 모양이 다르면 undefined */
export function readIrisChoice(home: string): Choice | undefined {
  try {
    const parsed = JSON.parse(
      readFileSync(join(home, IRIS_CHOICE_FILE), 'utf8')
    ) as Partial<Choice> | null;
    const { version, sha256, bytes } = parsed ?? {};
    if (
      typeof version === 'string' &&
      parseIrisVersion(version) &&
      typeof sha256 === 'string' &&
      SHA256.test(sha256) &&
      typeof bytes === 'number' &&
      Number.isSafeInteger(bytes) &&
      bytes > 0
    )
      return { version, sha256, bytes };
  } catch {
    // 없거나 읽지 못하면 고정 판을 쓴다
  }
  return undefined;
}

/**
 * 다음 시작에 쓸 Iris-EX. 남긴 판이 고정 판보다 높으면 그 판, 아니면 고정 판
 * (고정 판이 "미정"이거나 판 번호를 읽을 수 없으면 고정 판 그대로)
 */
export function irisApkSpecFor(
  home: string,
  pin: ArtifactSpec = irisApkSpec()
): ArtifactSpec {
  const choice = readIrisChoice(home);
  if (
    choice &&
    parseIrisVersion(pin.version) &&
    compareIrisVersions(choice.version, pin.version) > 0
  )
    return irisExArtifact(choice.version, choice.sha256, choice.bytes);
  return pin;
}

/** 업데이트가 받아 두는 곳 (vm 드라이버가 게스트에 넘기는 파일과 같다. direct 는 이것을 이미지 폴더로 복사한다) */
export const irisApkCache = (home: string): string => join(home, 'Iris-EX.apk');
/** 있으면 <home>/Iris-EX.apk 는 사용자가 `iris-box build <파일>` 로 넣은 것 */
export const irisApkMine = (home: string): string =>
  join(home, 'Iris-EX.apk.mine');

/** 사용자가 직접 고른 APK 를 쓰는가 — 그동안은 업데이트하지 않는다 */
export function usesOwnIrisApk(
  home: string,
  config: Readonly<EnvValues> = peekConfig(home)
): boolean {
  return Boolean(config.IRIS_BOX_IRIS_APK) || existsSync(irisApkMine(home));
}

/** 새 판 알림 한 건 */
export interface IrisUpdateOffer {
  version: string;
  /** 큰 변경 — 자동으로 올리지 않는다 (isMajorUpdate) */
  major: boolean;
  /** 릴리스 페이지 */
  url: string;
}

export interface IrisUpdater {
  /** 다음 시작에 쓸 판. own 이면 사용자가 고른 APK (version 은 모름) */
  installed(): { version: string | null; own: boolean };
  mode(): IrisUpdateMode;
  setMode(mode: IrisUpdateMode): IrisUpdateMode;
  /** installed 보다 새 정식 판. 없거나 사용자가 고른 APK 를 쓰면 null. 닿지 못하면 IrisBoxError('download') */
  check(): Promise<IrisUpdateOffer | null>;
  /**
   * 그 판을 받아 확인해 두고 다음 시작부터 쓴다. 지금 판보다 높아야 하고, 사용자가 고른 APK 를 쓰는 중이면 'input' 오류.
   * 받기·확인이 실패하면 아무것도 바꾸지 않는다
   */
  install(version: string): Promise<ArtifactSpec>;
}

export interface IrisUpdaterOptions {
  /** 시험용. 기본은 GitHub 의 릴리스 목록 */
  releasesUrl?: string;
  /** 시험용. 기본은 앱에 든 고정 판 */
  pin?: ArtifactSpec;
}

export function createIrisUpdater(
  sys: Pick<System, 'out' | 'fetch'>,
  home: string,
  options: IrisUpdaterOptions = {}
): IrisUpdater {
  const pin = () => options.pin ?? irisApkSpec();
  const current = () => irisApkSpecFor(home, pin()).version;
  const installed = () =>
    usesOwnIrisApk(home)
      ? { version: null, own: true }
      : { version: current(), own: false };
  return {
    installed,
    mode: () => irisUpdateMode(peekConfig(home)),
    setMode: (mode) =>
      irisUpdateMode(
        setConfigValue(
          home,
          IRIS_UPDATE_KEY,
          mode === 'auto' ? 'auto' : undefined
        )
      ),
    async check() {
      const { version } = installed();
      if (version === null || !parseIrisVersion(version)) return null;
      const release = await latestIrisRelease(
        sys.fetch,
        version,
        options.releasesUrl
      );
      if (!release) return null;
      return {
        version: release.version,
        major: isMajorUpdate(version, release.version),
        url: `${IRIS_EX_RELEASE_PAGE}${release.version}`,
      };
    },
    async install(version) {
      const now = installed();
      if (now.own)
        fail(
          '직접 지정한 Iris-EX APK를 사용 중이라 업데이트하지 않습니다.',
          'input'
        );
      if (
        !parseIrisVersion(version) ||
        compareIrisVersions(version, now.version as string) <= 0
      )
        fail(`Iris-EX ${version} 버전은 현재 버전보다 높지 않습니다.`, 'input');
      const list = await getText(
        sys.fetch,
        options.releasesUrl ?? IRIS_EX_RELEASES_URL,
        MAX_LIST_BYTES,
        API_HEADERS
      );
      const release = irisReleases(list).find((r) => r.version === version);
      if (!release)
        fail(`Iris-EX ${version} 릴리스를 찾지 못했습니다.`, 'download');
      const spec = await irisReleaseSpec(sys.fetch, release);
      // prepare·build 가 같은 APK 를 읽는 동안 바꾸지 않게 드라이버 잠금 안에서 받는다 (CLI·앱 공통)
      return withDriverLock(home, 'update-iris', async () => {
        await fetchIrisApk(sys, spec, irisApkCache(home));
        const file = join(home, IRIS_CHOICE_FILE);
        const choice: Choice = {
          version: spec.version,
          sha256: spec.sha256,
          bytes: spec.bytes,
        };
        writeFileSync(`${file}.tmp`, `${JSON.stringify(choice)}\n`);
        renameSync(`${file}.tmp`, file);
        return spec;
      });
    },
  };
}
