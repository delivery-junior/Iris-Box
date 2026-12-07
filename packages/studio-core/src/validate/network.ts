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

const V4_PART = '(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])';
const V4_TEXT = new RegExp(`^${V4_PART}(\\.${V4_PART}){3}$`);
const NAME_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** 점 넷의 10진수 IPv4 만 (URL 이 받아 주는 `0x7f.1` · `2130706433` 같은 모양은 받지 않는다) */
export function parseIPv4(text: string): number | null {
  if (!V4_TEXT.test(text)) return null;
  return text.split('.').reduce((n, part) => n * 256 + Number(part), 0);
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

const v4 = (a: number, b: number, c: number, d: number): IpAddress => ({
  family: 4,
  value: ((a * 256 + b) * 256 + c) * 256 + d,
});

/** 허용 목록으로 열 수 있는 대역: 사설(RFC 1918) · 통신사 NAT(RFC 6598) · IPv6 고유 로컬(RFC 4193) */
const ALLOWABLE: readonly (readonly [IpAddress, number])[] = [
  [v4(10, 0, 0, 0), 8],
  [v4(172, 16, 0, 0), 12],
  [v4(192, 168, 0, 0), 16],
  [v4(100, 64, 0, 0), 10],
  [{ family: 6, groups: [0xfc00, 0, 0, 0, 0, 0, 0, 0] }, 7],
];

/**
 * 공개 주소로 보지 않는 대역(이 컴퓨터, 링크 로컬, 멀티캐스트, 예약, 문서용, 벤치마크, IPv4 를 넣은 IPv6 모양 등).
 * 허용 목록에 적은 주소가 "공개 주소라 적지 않아도 됨"인지 가리는 데만 쓴다 — 실제로 막는 판정은 런타임의 몫이다.
 */
const NOT_PUBLIC: readonly (readonly [IpAddress, number])[] = [
  [v4(0, 0, 0, 0), 8],
  [v4(127, 0, 0, 0), 8],
  [v4(169, 254, 0, 0), 16],
  [v4(192, 0, 0, 0), 24],
  [v4(192, 0, 2, 0), 24],
  [v4(198, 18, 0, 0), 15],
  [v4(198, 51, 100, 0), 24],
  [v4(203, 0, 113, 0), 24],
  [v4(224, 0, 0, 0), 4],
  [v4(240, 0, 0, 0), 4],
  [{ family: 6, groups: [0, 0, 0, 0, 0, 0, 0, 0] }, 80],
  [{ family: 6, groups: [0, 0, 0, 0, 0, 0xffff, 0, 0] }, 96],
  [{ family: 6, groups: [0x64, 0xff9b, 0, 0, 0, 0, 0, 0] }, 96],
  [{ family: 6, groups: [0x2001, 0, 0, 0, 0, 0, 0, 0] }, 32],
  [{ family: 6, groups: [0x2001, 0xdb8, 0, 0, 0, 0, 0, 0] }, 32],
  [{ family: 6, groups: [0x2002, 0, 0, 0, 0, 0, 0, 0] }, 16],
  [{ family: 6, groups: [0xfe80, 0, 0, 0, 0, 0, 0, 0] }, 10],
  [{ family: 6, groups: [0xff00, 0, 0, 0, 0, 0, 0, 0] }, 8],
];

/** 허용 목록으로 열 수 있는 사설 주소인지 (그 밖의 막힌 주소는 어떻게 적어도 열리지 않는다) */
export function isAllowablePrivate(address: IpAddress): boolean {
  return ALLOWABLE.some(([base, bits]) => inRange(address, base, bits));
}

function isPublic(address: IpAddress): boolean {
  return (
    !isAllowablePrivate(address) &&
    !NOT_PUBLIC.some(([base, bits]) => inRange(address, base, bits))
  );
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
      !labels.every((label) => NAME_LABEL.test(label)) ||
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
  if (isAllowablePrivate(start)) return { rule, problem: null };
  if (isPublic(start)) return { rule, problem: { kind: 'public' } };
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
