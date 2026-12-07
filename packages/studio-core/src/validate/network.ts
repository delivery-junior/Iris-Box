// HTTP 단계의 허용 주소(project.network.allowedHosts) — docs/STUDIO.md 2.6.
// 검증기(F012 · P001)와 실행 중인 봇(studio-runtime)이 같은 판정을 쓰도록 여기 한 곳에 둔다.
// Node 내장 모듈을 쓰지 않는다(화면에서도 돈다). IPv6 는 WHATWG URL 로 읽어 모양을 하나로 맞춘다.
import type { ProjectNetwork } from '../api/model.ts';

export type IpAddress =
  { family: 4; value: number } | { family: 6; groups: readonly number[] };

/** 허용 한 줄을 읽은 것. 주소 하나는 /32 · /128 범위로 다룬다 */
export type HostRule =
  | { kind: 'name'; name: string }
  | { kind: 'range'; base: IpAddress; bits: number };

export interface AllowRule {
  rule: HostRule;
  ports: readonly number[];
}

/** 포트를 적지 않은 줄이 여는 포트 */
export const DEFAULT_ALLOWED_PORTS: readonly number[] = [80, 443];
/** 범위로 적을 수 있는 가장 넓은 크기 */
export const WIDEST_RANGE = { 4: 24, 6: 64 } as const;

const NAME_LABEL = /^[a-z0-9-]{1,63}$/;

/** 점 넷의 10진수 IPv4 만 (URL 이 받아 주는 `0x7f.1` · `2130706433` 같은 모양은 받지 않는다) */
export function parseIPv4(text: string): number | null {
  const parts = text.split('.');
  if (
    parts.length !== 4 ||
    !parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part))
  )
    return null;
  const numbers = parts.map(Number);
  if (numbers.some((n) => n > 255)) return null;
  return numbers.reduce((n, part) => n * 256 + part, 0);
}

/** 대괄호 없는 IPv6. 영역 표시(`%eth0`)는 받지 않는다 */
export function parseIPv6(text: string): number[] | null {
  if (!/^[0-9a-f:.]+$/i.test(text) || !text.includes(':')) return null;
  let host: string;
  try {
    host = new URL(`http://[${text}]/`).hostname;
  } catch {
    return null;
  }
  // URL 은 항상 16진수 칸으로 쓴다(점 표기 없음): [a:b::c]
  const [head, tail] = host.slice(1, -1).split('::') as [
    string,
    string | undefined,
  ];
  const parse = (part: string) =>
    part === '' ? [] : part.split(':').map((g) => parseInt(g, 16));
  const left = parse(head);
  if (tail === undefined) return left;
  const right = parse(tail);
  return [
    ...left,
    ...Array<number>(8 - left.length - right.length).fill(0),
    ...right,
  ];
}

/** IP 글자(IPv6 는 대괄호가 있어도 된다) → 주소. IP 가 아니면 null */
export function parseIp(text: string): IpAddress | null {
  const bare = text.replace(/^\[(.*)\]$/, '$1');
  const v4 = parseIPv4(bare);
  if (v4 !== null) return { family: 4, value: v4 };
  const v6 = parseIPv6(bare);
  return v6 === null ? null : { family: 6, groups: v6 };
}

/** 주소의 앞 `bits` 비트가 base 와 같은지 */
function inRange(address: IpAddress, base: IpAddress, bits: number): boolean {
  if (address.family !== base.family) return false;
  if (address.family === 4) {
    const size = 2 ** (32 - bits);
    return (
      Math.floor(address.value / size) ===
      Math.floor((base as { value: number }).value / size)
    );
  }
  const other = (base as { groups: readonly number[] }).groups;
  return address.groups.every((group, i) => {
    const left = Math.max(0, Math.min(16, bits - i * 16));
    const mask = (0xffff << (16 - left)) & 0xffff;
    return (group & mask) === ((other[i] as number) & mask);
  });
}

const v4 = (a: number, b: number, c: number, d: number) =>
  ((a * 256 + b) * 256 + c) * 256 + d;

/**
 * 주소의 종류. 런타임(studio-runtime 의 address.ts)이 막는 것과 같은 대역표다.
 * - `local`: 이 컴퓨터 (127/8, 0/8, ::1, ::, 그리고 그것을 IPv6 안에 넣은 모양)
 * - `private`: 허용 목록으로 열 수 있는 사설 대역 — 사설(RFC 1918) · 통신사 NAT(RFC 6598) · IPv6 고유 로컬(RFC 4193)
 * - `reserved`: 허용 목록으로도 열 수 없는 특수 용도 — 링크 로컬(169.254 메타데이터 포함), 멀티캐스트, 예약, 문서용,
 *   벤치마크, Teredo, 그리고 사설 주소를 IPv6 안에 넣은 모양(IPv4 로 적어야 한다)
 * - `public`: 그 밖의 공개 주소
 */
export type AddressKind = 'local' | 'private' | 'reserved' | 'public';

const V4_KINDS: readonly (readonly [number, number, AddressKind])[] = [
  [v4(0, 0, 0, 0), 8, 'local'],
  [v4(127, 0, 0, 0), 8, 'local'],
  [v4(10, 0, 0, 0), 8, 'private'],
  [v4(172, 16, 0, 0), 12, 'private'],
  [v4(192, 168, 0, 0), 16, 'private'],
  [v4(100, 64, 0, 0), 10, 'private'],
  [v4(169, 254, 0, 0), 16, 'reserved'],
  [v4(192, 0, 0, 0), 24, 'reserved'],
  [v4(192, 0, 2, 0), 24, 'reserved'],
  [v4(198, 18, 0, 0), 15, 'reserved'],
  [v4(198, 51, 100, 0), 24, 'reserved'],
  [v4(203, 0, 113, 0), 24, 'reserved'],
  [v4(224, 0, 0, 0), 4, 'reserved'],
  [v4(240, 0, 0, 0), 4, 'reserved'],
];

function v4Kind(value: number): AddressKind {
  const found = V4_KINDS.find(
    ([base, bits]) =>
      Math.floor(value / 2 ** (32 - bits)) ===
      Math.floor(base / 2 ** (32 - bits))
  );
  return found === undefined ? 'public' : found[2];
}

/** IPv6 안에 넣은 IPv4 의 종류: 공개·이 컴퓨터는 그대로, 사설은 특수 용도(IPv6 모양으로는 열지 않는다) */
function embeddedKind(value: number): AddressKind {
  const kind = v4Kind(value);
  return kind === 'private' ? 'reserved' : kind;
}

export function classifyAddress(address: IpAddress): AddressKind {
  if (address.family === 4) return v4Kind(address.value);
  const g = address.groups;
  const low = (g[6] as number) * 0x10000 + (g[7] as number);
  const zeros = (from: number, to: number) =>
    g.slice(from, to).every((n) => n === 0);
  // ::/96 (IPv4 호환, ::1 · :: 포함)와 ::ffff:0:0/96 (IPv4 대응)
  if (zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff))
    return g[5] === 0 && low <= 1 ? 'local' : embeddedKind(low);
  // 64:ff9b::/96 (NAT64)
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return embeddedKind(low);
  // 2002::/16 (6to4) — 둘째·셋째 칸이 IPv4
  if (g[0] === 0x2002)
    return embeddedKind((g[1] as number) * 0x10000 + (g[2] as number));
  const first = g[0] as number;
  if ((first & 0xfe00) === 0xfc00) return 'private'; // fc00::/7
  if (
    (first === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) || // Teredo, 문서용
    (first & 0xffc0) === 0xfe80 || // fe80::/10 링크 로컬
    (first & 0xff00) === 0xff00 // ff00::/8 멀티캐스트
  )
    return 'reserved';
  return 'public';
}

/** 허용 목록으로 열 수 있는 사설 주소인지 (그 밖의 막힌 주소는 어떻게 적어도 열리지 않는다) */
export function isAllowablePrivate(address: IpAddress): boolean {
  return classifyAddress(address) === 'private';
}

function ipText(address: IpAddress): string {
  if (address.family === 4) {
    const n = address.value;
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  return new URL(
    `http://[${address.groups.map((g) => g.toString(16)).join(':')}]/`
  ).hostname.slice(1, -1);
}

/** 범위의 시작 주소 */
function rangeStart(address: IpAddress, bits: number): IpAddress {
  if (address.family === 4) {
    const size = 2 ** (32 - bits);
    return { family: 4, value: Math.floor(address.value / size) * size };
  }
  return {
    family: 6,
    groups: address.groups.map((group, i) => {
      const left = Math.max(0, Math.min(16, bits - i * 16));
      return group & ((0xffff << (16 - left)) & 0xffff);
    }),
  };
}

/** 허용 한 줄의 문제 (P001 의 {이유}) */
export type HostProblem =
  | { kind: 'unreadable' }
  | { kind: 'tooWide' }
  | { kind: 'notStart'; start: string }
  | { kind: 'notAllowable' }
  | { kind: 'public' };

/** 같은 호스트인지 가리는 글자 (이름 또는 `시작주소/비트`) */
export function ruleKey(rule: HostRule): string {
  return rule.kind === 'name' ? rule.name : `${ipText(rule.base)}/${rule.bits}`;
}

/**
 * 허용 한 줄의 `host` 를 읽는다. `public` 은 경고(적지 않아도 된다), 나머지 문제는 오류다.
 * 오류가 있는 줄은 아무것도 열지 않는다.
 */
export function parseAllowedHost(
  host: string
): { rule: HostRule; problem: HostProblem | null } | { problem: HostProblem } {
  const unreadable = { problem: { kind: 'unreadable' } } as const;
  const [text, bitsText, extra] = host.split('/') as [
    string,
    string | undefined,
    string | undefined,
  ];
  if (extra !== undefined) return unreadable;
  const address = parseIp(text);
  if (address === null) {
    if (bitsText !== undefined) return unreadable;
    const labels = text.split('.');
    if (
      text.length > 253 ||
      !labels.every(
        (label) =>
          NAME_LABEL.test(label) &&
          !label.startsWith('-') &&
          !label.endsWith('-')
      ) ||
      // 끝 칸이 숫자면 URL 이 IPv4 로 읽는다(`1.2.3` → 1.2.0.3)
      /^(0x[0-9a-f]*|[0-9]+)$/.test(labels[labels.length - 1] as string)
    )
      return unreadable;
    if (text === 'localhost' || text.endsWith('.localhost'))
      return { problem: { kind: 'notAllowable' } };
    return { rule: { kind: 'name', name: text }, problem: null };
  }
  const full = address.family === 4 ? 32 : 128;
  if (bitsText !== undefined && !/^[0-9]{1,3}$/.test(bitsText))
    return unreadable;
  const bits = bitsText === undefined ? full : Number(bitsText);
  if (bits > full) return unreadable;
  if (bits < WIDEST_RANGE[address.family])
    return { problem: { kind: 'tooWide' } };
  const start = rangeStart(address, bits);
  if (ipText(start) !== ipText(address))
    return { problem: { kind: 'notStart', start: `${ipText(start)}/${bits}` } };
  const rule: HostRule = { kind: 'range', base: start, bits };
  // 범위는 /24 · /64 보다 좁고, 위의 대역 표는 모두 그보다 넓거나(IPv4) 자기 /64 의 시작에 있어(IPv6)
  // 범위 하나가 두 종류에 걸치지 않는다 — 시작 주소만 보면 된다
  const kind = classifyAddress(start);
  if (kind === 'private') return { rule, problem: null };
  if (kind === 'public') return { rule, problem: { kind: 'public' } };
  return { problem: { kind: 'notAllowable' } };
}

/** 프로젝트의 허용 목록 → 실제로 여는 줄만 (오류가 있거나 공개 주소인 줄은 뺀다) */
export function allowRules(network: ProjectNetwork | undefined): AllowRule[] {
  const rules: AllowRule[] = [];
  for (const entry of network?.allowedHosts ?? []) {
    const parsed = parseAllowedHost(entry.host);
    if (!('rule' in parsed) || parsed.problem !== null) continue;
    rules.push({
      rule: parsed.rule,
      ports: entry.ports ?? DEFAULT_ALLOWED_PORTS,
    });
  }
  return rules;
}

/** URL 의 호스트(소문자, 끝의 점·IPv6 대괄호 없이) */
export function urlHost(url: URL): string {
  return url.hostname
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^\[(.*)\]$/, '$1');
}

/** URL 이 실제로 연결할 포트 */
export function urlPort(url: URL): number {
  if (url.port !== '') return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

function sameIp(a: IpAddress, b: IpAddress): boolean {
  return a.family === 4
    ? b.family === 4 && a.value === b.value
    : inRange(a, b, 128);
}

/** 허용 목록의 줄 가운데 이 URL·주소에 맞는 것 (포트는 보지 않는다) */
function matchingRules(
  rules: readonly AllowRule[],
  url: URL,
  address: IpAddress
): AllowRule[] {
  if (!isAllowablePrivate(address)) return [];
  const host = urlHost(url);
  const literal = parseIp(host);
  return rules.filter(({ rule }) =>
    rule.kind === 'name'
      ? // 이름으로 적은 줄: URL 의 이름이 같을 때 그 이름이 풀린 사설 주소
        literal === null && host === rule.name
      : // IP·범위로 적은 줄: URL 에 IP 를 직접 적었을 때만 (공개 이름이 사설 주소로 풀리는 것은 열지 않는다)
        literal !== null &&
        sameIp(literal, address) &&
        inRange(address, rule.base, rule.bits)
  );
}

/**
 * 막혀 있던 주소(사설 대역)를 허용 목록이 여는지. 이 URL 로 요청할 때 연결할 주소 `address` 를 넣는다
 * (URL 에 IP 를 적었으면 그 IP, 이름이면 이름이 풀린 주소 하나하나).
 */
export function allowsAddress(
  rules: readonly AllowRule[],
  url: URL,
  address: string
): boolean {
  const ip = parseIp(address);
  if (ip === null) return false;
  const port = urlPort(url);
  return matchingRules(rules, url, ip).some((r) => r.ports.includes(port));
}

/** 허용 목록에 이 주소의 줄은 있지만 포트가 없는지 (F012 의 이유를 고르는 데 쓴다) */
export function allowsAddressOnOtherPort(
  rules: readonly AllowRule[],
  url: URL,
  address: string
): boolean {
  const ip = parseIp(address);
  return ip !== null && matchingRules(rules, url, ip).length > 0;
}

/**
 * 이 호스트(URL 의 hostname 또는 이름이 풀린 IP)가 연결한 Iris 인지. 이름은 대소문자·끝의 점을 무시하고,
 * IP 는 같은 주소면(`::1` 과 `0:0::1` 처럼 모양이 달라도) 같다고 본다.
 */
export function isIrisHost(
  irisHosts: readonly string[],
  host: string
): boolean {
  const norm = (text: string) =>
    text
      .toLowerCase()
      .replace(/\.$/, '')
      .replace(/^\[(.*)\]$/, '$1');
  const target = norm(host);
  const targetIp = parseIp(target);
  return irisHosts.some((iris) => {
    const name = norm(iris);
    if (name === target) return true;
    const ip = parseIp(name);
    return ip !== null && targetIp !== null && sameIp(ip, targetIp);
  });
}
