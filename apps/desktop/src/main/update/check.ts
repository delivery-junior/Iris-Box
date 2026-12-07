// "새 버전 있음" 확인. GitHub Releases 의 목록을 한 번 읽어 이 앱보다 높은 app-v… 판이 있는지만 본다.
//
// 받지도 설치하지도 않는다. 서명하지 않은 빌드는 자동 갱신을 켜지 않는다는 결정(docs/ARCHITECTURE.md "내려받는 것과 갱신의 무결성")에
// 따라, 앱은 새 판의 릴리스 페이지 주소만 알려 주고 사용자가 브라우저에서 직접 받는다. 그래서 이 파일은 설치 파일 주소를
// 다루지 않는다.
//
// 응답은 믿지 않는다: 크기를 제한하고, 필요한 칸만 형을 확인해 읽고, 열 주소는 응답의 html_url 이 아니라
// 판 번호로 우리가 만든다 (다른 곳으로 보내지 않게).
import {
  compareVersions,
  formatVersion,
  parseVersion,
  type Version,
} from './version.ts';

export const REPOSITORY = 'delivery-junior/Iris-Box';
/** 앱 릴리스 태그의 앞머리. 같은 저장소의 Iris-EX 릴리스(ex-v…)는 앱 판이 아니다 */
export const TAG_PREFIX = 'app-v';
/** 최신 30개. GitHub 은 만든 순서로 준다 — 앱 릴리스 사이에 다른 릴리스가 30개 넘게 끼면 놓칠 수 있다 */
export const RELEASES_URL = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=30`;
export const RELEASE_PAGE = `https://github.com/${REPOSITORY}/releases/tag/`;
/** 이보다 큰 응답은 읽지 않는다 (릴리스 30개는 보통 수백 KB) */
export const MAX_RESPONSE_BYTES = 2_000_000;
export const CHECK_TIMEOUT_MS = 15_000;

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}
export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<FetchResponseLike>;

export interface AvailableRelease {
  version: string;
  /** 사용자가 열 릴리스 페이지 (https://github.com/delivery-junior/Iris-Box/releases/tag/app-v…) */
  url: string;
}

export type UpdateCheck =
  | { status: 'available'; current: string; latest: AvailableRelease }
  | { status: 'current'; current: string }
  | {
      status: 'error';
      current: string;
      /** network: 닿지 못함·시간 초과, http: 200 이 아님, format: 모르는 응답 */
      reason: 'network' | 'http' | 'format';
    };

export interface CheckOptions {
  /** 이 앱의 판 (app.getVersion()) */
  currentVersion: string;
  fetch: FetchLike;
  url?: string;
  timeoutMs?: number;
}

/**
 * 본문을 max 바이트까지만 읽는다. 넘으면 그 자리에서 받기를 멈추고(cancel) undefined — 다 받은 뒤에 크기를 재지 않는다.
 */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  max: number
): Promise<string | undefined> {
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

const releasePage = (version: Version): AvailableRelease => {
  const text = formatVersion(version);
  return { version: text, url: `${RELEASE_PAGE}${TAG_PREFIX}${text}` };
};

/**
 * 릴리스 목록(JSON 글)에서 이 앱의 다음 판을 고른다. 초안은 보지 않고, 지금 판이 정식판이면 시험판도 보지 않는다
 * (시험판을 쓰는 사람에게만 다음 시험판을 알린다). 모양이 다르면 undefined.
 */
export function pickNewerRelease(
  body: string,
  current: Version
): AvailableRelease | null | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const wantPrerelease = current.pre.length > 0;
  let best: Version | undefined;
  for (const item of parsed as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const {
      tag_name: tag,
      draft,
      prerelease,
    } = item as Record<string, unknown>;
    if (typeof tag !== 'string' || !tag.startsWith(TAG_PREFIX)) continue;
    if (draft !== false) continue;
    const version = parseVersion(tag.slice(TAG_PREFIX.length));
    if (!version) continue;
    const isPre = prerelease !== false || version.pre.length > 0;
    if (isPre && !wantPrerelease) continue;
    if (compareVersions(version, current) <= 0) continue;
    if (!best || compareVersions(version, best) > 0) best = version;
  }
  return best ? releasePage(best) : null;
}

export async function checkForUpdate(
  options: CheckOptions
): Promise<UpdateCheck> {
  const current = options.currentVersion;
  const parsedCurrent = parseVersion(current);
  // 개발 중 판처럼 모양이 다르면 비교할 수 없다
  if (!parsedCurrent) return { status: 'error', current, reason: 'format' };

  let response: FetchResponseLike;
  let body: string | undefined;
  try {
    response = await options.fetch(options.url ?? RELEASES_URL, {
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': `Iris-Box/${current}`,
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? CHECK_TIMEOUT_MS),
    });
    if (!response.ok) return { status: 'error', current, reason: 'http' };
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > MAX_RESPONSE_BYTES) {
      return { status: 'error', current, reason: 'format' };
    }
    body = await readLimited(response.body, MAX_RESPONSE_BYTES);
  } catch {
    return { status: 'error', current, reason: 'network' };
  }
  if (body === undefined) return { status: 'error', current, reason: 'format' };
  const latest = pickNewerRelease(body, parsedCurrent);
  if (latest === undefined)
    return { status: 'error', current, reason: 'format' };
  return latest
    ? { status: 'available', current, latest }
    : { status: 'current', current };
}
