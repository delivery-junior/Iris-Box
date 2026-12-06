// F012: http 단계의 주소. 저장할 때 막을 수 있는 것만 막는다 — 실행할 때(이름 풀이 뒤)의 사설망 차단은 런타임이 한 번 더 한다.
// 주소에 쓴 `{config.이름}` 은 프로젝트 상수로 바꿔 본다. 그 밖의 변수가 서버 이름 자리까지 들어가면 막는다.
import { lookup } from '../template/engine.ts';
import { parseTemplate } from '../template/parse.ts';
import { REASONS } from './messages.ts';

/** 이 컴퓨터 */
const LOCAL_V4 = [[127, 0, 0, 0, 8] as const, [0, 0, 0, 0, 8] as const];
/** 사설·링크 로컬·공유(CGNAT)·벤치마크·멀티캐스트·예약(브로드캐스트 포함) 대역 */
const PRIVATE_V4 = [
  [10, 0, 0, 0, 8],
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16],
  [169, 254, 0, 0, 16],
  [100, 64, 0, 0, 10],
  [198, 18, 0, 0, 15],
  [224, 0, 0, 0, 4],
  [240, 0, 0, 0, 4],
] as const;

function inRange(
  address: readonly number[],
  range: readonly number[]
): boolean {
  const toInt = (parts: readonly number[]) =>
    parts.slice(0, 4).reduce((sum, part) => sum * 256 + part, 0);
  const bits = range[4] as number;
  const size = 2 ** (32 - bits);
  return Math.floor(toInt(address) / size) === Math.floor(toInt(range) / size);
}

/** URL 이 정규화한 IPv4 (예: http://2130706433/ → 127.0.0.1) */
function ipv4(host: string): number[] | null {
  const match = /^([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(host);
  return match === null ? null : match.slice(1).map(Number);
}

/**
 * IPv6 → 그 안의 IPv4. URL 은 ::ffff:a.b.c.d 를 ::ffff:xxxx:xxxx 로 쓴다.
 * IPv4 매핑(::ffff:0:0/96)과 NAT64(64:ff9b::/96) 둘 다.
 */
function mappedV4(host: string): number[] | null {
  const match = /^(?:::ffff|64:ff9b:):([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(
    host
  );
  if (match === null) return null;
  const [high, low] = [
    parseInt(match[1] as string, 16),
    parseInt(match[2] as string, 16),
  ];
  return [high >> 8, high & 255, low >> 8, low & 255];
}

function hostProblem(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost'))
    return REASONS.urlLocal;
  if (host.startsWith('[')) {
    const v6 = host.slice(1, -1);
    if (v6 === '::1' || v6 === '::') return REASONS.urlLocal;
    // fc00::/7 사설, fe80::/10 링크 로컬, ff00::/8 멀티캐스트
    if (/^(f[cdf]|fe[89ab])/.test(v6)) return REASONS.urlPrivate;
    const v4 = mappedV4(v6);
    return v4 === null ? null : v4Problem(v4);
  }
  const v4 = ipv4(host);
  return v4 === null ? null : v4Problem(v4);
}

function v4Problem(address: number[]): string | null {
  if (LOCAL_V4.some((range) => inRange(address, range)))
    return REASONS.urlLocal;
  if (PRIVATE_V4.some((range) => inRange(address, range)))
    return REASONS.urlPrivate;
  return null;
}

/**
 * 주소를 쓸 수 없는 이유. 문제가 없으면 null.
 * @param url 단계에 적힌 주소(변수 포함)
 * @param config 프로젝트 상수 (`{config.이름}` 을 바꿔 본다)
 */
export function urlProblem(
  url: string,
  config: Readonly<Record<string, string>>
): string | null {
  // config 변수는 값으로 바꾸고, 다른 변수는 표시로 남긴다
  const MARK = '\u0000';
  let text = '';
  for (const part of parseTemplate(url).parts) {
    if (part.kind === 'text') text += part.text;
    else if (part.path[0] === 'config' && part.filters.length === 0)
      text += String(lookup(config, part.path.slice(1)) ?? MARK);
    else text += MARK;
  }
  const authorityEnd = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(text);
  const head = authorityEnd === null ? text : authorityEnd[0];
  if (head.includes(MARK)) return REASONS.urlVariableHost;
  let parsed: URL;
  let other: URL;
  try {
    parsed = new URL(text.replaceAll(MARK, 'x'));
    other = new URL(text.replaceAll(MARK, 'y'));
  } catch {
    return REASONS.urlInvalid;
  }
  // 실제 요청과 같은 규칙(WHATWG URL)으로 읽어, 변수 자리의 값에 따라 서버가 달라지면 막는다.
  // 예: https:///{args} 는 서버 자리가 비어 있어 변수 값이 서버 이름이 된다
  if (parsed.host !== other.host) return REASONS.urlVariableHost;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    return REASONS.urlScheme;
  if (parsed.username !== '' || parsed.password !== '')
    return REASONS.urlCredentials;
  return hostProblem(parsed.hostname);
}
