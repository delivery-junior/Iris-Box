// http 단계가 이 컴퓨터·사설망으로 요청하지 못하게 막는 주소 판정 (docs/STUDIO.md 2.4 의 F012 를 실행 중에도 지킨다).
// 이름을 풀어 나온 주소마다 본다. 검사는 연결 직전에 하므로 DNS 를 바꿔치기해도(재바인딩) 빠져나가지 못한다.
import { isIP } from 'node:net';

const V4_BLOCKED: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8], // 0.0.0.0/8 "이 네트워크"
  [0x0a000000, 8], // 10.0.0.0/8
  [0x64400000, 10], // 100.64.0.0/10 통신사 NAT
  [0x7f000000, 8], // 127.0.0.0/8
  [0xa9fe0000, 16], // 169.254.0.0/16 링크 로컬 (클라우드 메타데이터 포함)
  [0xac100000, 12], // 172.16.0.0/12
  [0xc0000000, 24], // 192.0.0.0/24
  [0xc0000200, 24], // 192.0.2.0/24 문서용
  [0xc6336400, 24], // 198.51.100.0/24 문서용
  [0xcb007100, 24], // 203.0.113.0/24 문서용
  [0xc0a80000, 16], // 192.168.0.0/16
  [0xc6120000, 15], // 198.18.0.0/15
  [0xe0000000, 4], // 224.0.0.0/4 멀티캐스트
  [0xf0000000, 4], // 240.0.0.0/4 예약 + 브로드캐스트
];

function blockedV4Number(value: number): boolean {
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) >>> 0 === base;
  });
}

function v4Number(address: string): number {
  return address.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

/** IPv6 를 16비트 여덟 칸으로 편다 (isIP 가 6 이라고 한 글자만 받는다) */
export function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase().split('%')[0] as string;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const v4 = v4Number(dotted[1] as string);
    text = `${text.slice(0, dotted.index)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const [head, tail] = text.split('::') as [string, string | undefined];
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

function blockedV6(address: string): boolean {
  const g = ipv6Groups(address);
  const embedded = (((g[6] as number) << 16) | (g[7] as number)) >>> 0;
  const zeros = (from: number, to: number) =>
    g.slice(from, to).every((n) => n === 0);
  // ::, ::1, IPv4 호환(::a.b.c.d)과 IPv4 대응(::ffff:a.b.c.d) — 안의 IPv4 로 판정
  if (zeros(0, 5) && (g[5] === 0 || g[5] === 0xffff)) {
    return zeros(5, 6) && embedded <= 1 ? true : blockedV4Number(embedded);
  }
  // 64:ff9b::/96 (NAT64) — 안의 IPv4 로 판정
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) {
    return blockedV4Number(embedded);
  }
  const first = g[0] as number;
  // 2002::/16 (6to4) — 둘째·셋째 칸에 든 IPv4 로 판정
  if (first === 0x2002) {
    return blockedV4Number((((g[1] as number) << 16) | (g[2] as number)) >>> 0);
  }
  // 2001::/32 (Teredo) — 안에 든 주소가 뒤섞여 있어 통째로 막는다 (공개 API 가 쓸 일이 없다)
  if (first === 0x2001 && g[1] === 0) return true;
  return (
    (first & 0xfe00) === 0xfc00 || // fc00::/7 고유 로컬
    (first & 0xffc0) === 0xfe80 || // fe80::/10 링크 로컬
    (first & 0xff00) === 0xff00 // ff00::/8 멀티캐스트
  );
}

export const ADDRESS_MESSAGES = {
  unreadable: '주소를 읽을 수 없습니다',
  private: '이 컴퓨터나 사설망 주소로는 요청할 수 없습니다',
} as const;

/** 막아야 하는 주소면 이유를, 아니면 null */
export function blockedReason(address: string): string | null {
  const family = isIP(address);
  if (family === 0) return ADDRESS_MESSAGES.unreadable;
  const blocked =
    family === 4 ? blockedV4Number(v4Number(address)) : blockedV6(address);
  return blocked ? ADDRESS_MESSAGES.private : null;
}
