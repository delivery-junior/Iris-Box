// docs/STUDIO.md 2.6 — HTTP 단계의 허용 주소. 검증기와 런타임이 같이 쓰는 판정.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALLOWED_PORTS,
  WIDEST_RANGE,
  allowRules,
  allowsAddress,
  allowsAddressOnOtherPort,
  isAllowablePrivate,
  isIrisHost,
  parseAllowedHost,
  parseIp,
  ruleKey,
  urlHost,
  urlPort,
  urlProblem,
  REASONS,
  type AllowRule,
  type HostRule,
} from '@iris-box/studio-core/validate';

const ip = (text: string) => {
  const parsed = parseIp(text);
  if (parsed === null) throw new Error(text);
  return parsed;
};

describe('parseIp', () => {
  it.each([
    ['192.168.0.1', { family: 4, value: 0xc0a80001 }],
    ['0.0.0.0', { family: 4, value: 0 }],
    ['255.255.255.255', { family: 4, value: 0xffffffff }],
    ['fd00::10', { family: 6, groups: [0xfd00, 0, 0, 0, 0, 0, 0, 0x10] }],
    ['[fd00::10]', { family: 6, groups: [0xfd00, 0, 0, 0, 0, 0, 0, 0x10] }],
    ['::1', { family: 6, groups: [0, 0, 0, 0, 0, 0, 0, 1] }],
    ['::', { family: 6, groups: [0, 0, 0, 0, 0, 0, 0, 0] }],
    ['fd00::', { family: 6, groups: [0xfd00, 0, 0, 0, 0, 0, 0, 0] }],
    ['1:2:3:4:5:6:7:8', { family: 6, groups: [1, 2, 3, 4, 5, 6, 7, 8] }],
    ['FD00::A', { family: 6, groups: [0xfd00, 0, 0, 0, 0, 0, 0, 0xa] }],
    [
      '::ffff:192.168.0.1',
      { family: 6, groups: [0, 0, 0, 0, 0, 0xffff, 0xc0a8, 1] },
    ],
  ])('%s', (text, expected) => {
    expect(parseIp(text)).toEqual(expected);
  });

  it.each([
    '192.168.0',
    '192.168.0.256',
    '192.168.00.1',
    '0x7f.0.0.1',
    '2130706433',
    'nas.local',
    'fd00::1%eth0',
    'fd00:::1',
    '1:2:3:4:5:6:7:8:9',
    'g::1',
    '',
  ])('IP 가 아님: %s', (text) => {
    expect(parseIp(text)).toBeNull();
  });
});

describe('isAllowablePrivate — 허용 목록으로 열 수 있는 대역', () => {
  it.each([
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '100.64.0.1',
    '100.127.255.255',
    'fc00::1',
    'fdff:ffff::1',
  ])('열 수 있음: %s', (text) => {
    expect(isAllowablePrivate(ip(text))).toBe(true);
  });

  it.each([
    '127.0.0.1',
    '0.0.0.0',
    '169.254.169.254',
    '172.32.0.1',
    '100.128.0.1',
    '8.8.8.8',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'ff02::1',
    '::ffff:192.168.0.1',
    '64:ff9b::c0a8:1',
    '2002:c0a8:1::1',
    'fe00::1',
  ])('열 수 없음: %s', (text) => {
    expect(isAllowablePrivate(ip(text))).toBe(false);
  });
});

describe('parseAllowedHost', () => {
  it.each([
    ['nas.home.arpa', { kind: 'name', name: 'nas.home.arpa' }, 'nas.home.arpa'],
    ['nas', { kind: 'name', name: 'nas' }, 'nas'],
    [
      'xn--9n2bp8q.example',
      { kind: 'name', name: 'xn--9n2bp8q.example' },
      'xn--9n2bp8q.example',
    ],
    [
      '192.168.0.10',
      { kind: 'range', base: ip('192.168.0.10'), bits: 32 },
      '192.168.0.10/32',
    ],
    [
      '192.168.0.0/24',
      { kind: 'range', base: ip('192.168.0.0'), bits: 24 },
      '192.168.0.0/24',
    ],
    [
      '10.1.2.128/25',
      { kind: 'range', base: ip('10.1.2.128'), bits: 25 },
      '10.1.2.128/25',
    ],
    [
      'fd00::10',
      { kind: 'range', base: ip('fd00::10'), bits: 128 },
      'fd00::10/128',
    ],
    [
      'fd00:1::/64',
      { kind: 'range', base: ip('fd00:1::'), bits: 64 },
      'fd00:1::/64',
    ],
    [
      'fd00:0:0:0::/64',
      { kind: 'range', base: ip('fd00::'), bits: 64 },
      'fd00::/64',
    ],
  ])('열 수 있음: %s', (host, rule, key) => {
    const parsed = parseAllowedHost(host);
    expect(parsed).toEqual({ rule, problem: null });
    expect(ruleKey((parsed as { rule: HostRule }).rule)).toBe(key);
  });

  it('공개 주소는 읽되 경고 (아무것도 열지 않는다)', () => {
    expect(parseAllowedHost('8.8.8.8')).toEqual({
      rule: { kind: 'range', base: ip('8.8.8.8'), bits: 32 },
      problem: { kind: 'public' },
    });
    expect(parseAllowedHost('2600:1f18::/64').problem).toEqual({
      kind: 'public',
    });
  });

  it.each([
    'nas.home.arpa/24',
    '192.168.0.0/24/1',
    '192.168.0.0/',
    '192.168.0.0/x',
    '192.168.0.0/33',
    'fd00::/129',
    '1.2.3',
    'nas.123',
    'nas.0x1f',
    '-nas.local',
    'nas-.local',
    'nas..local',
    '*.home.arpa',
    'NAS.local',
    `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}`,
    `${'a'.repeat(64)}.local`,
    'fd00::1%eth0',
    'nas:5000',
  ])('읽을 수 없음: %s', (host) => {
    expect(parseAllowedHost(host)).toEqual({ problem: { kind: 'unreadable' } });
  });

  it.each(['10.0.0.0/8', '192.168.0.0/16', '192.168.0.0/23', 'fd00::/48'])(
    '너무 넓음: %s',
    (host) => {
      expect(parseAllowedHost(host)).toEqual({ problem: { kind: 'tooWide' } });
    }
  );

  it('범위의 시작 주소가 아님', () => {
    expect(parseAllowedHost('192.168.0.10/24')).toEqual({
      problem: { kind: 'notStart', start: '192.168.0.0/24' },
    });
    expect(parseAllowedHost('fd00::1/64')).toEqual({
      problem: { kind: 'notStart', start: 'fd00::/64' },
    });
  });

  it.each([
    'localhost',
    'iris.localhost',
    '127.0.0.1',
    '127.0.0.0/24',
    '0.0.0.0',
    '169.254.169.254',
    '224.0.0.1',
    '255.255.255.255',
    '192.0.2.0/24',
    '198.18.0.1',
    '::1',
    '::',
    'fe80::1',
    'ff02::1',
    '::ffff:192.168.0.1',
    '64:ff9b::c0a8:1',
    '2001:db8::/64',
    '2002:c0a8:1::/64',
    '2001:0:1::/64',
  ])('이 컴퓨터·특수 용도: %s', (host) => {
    expect(parseAllowedHost(host)).toEqual({
      problem: { kind: 'notAllowable' },
    });
  });

  it('범위 크기의 한계', () => {
    expect(WIDEST_RANGE).toEqual({ 4: 24, 6: 64 });
    expect(DEFAULT_ALLOWED_PORTS).toEqual([80, 443]);
  });
});

describe('allowRules', () => {
  it('오류가 있거나 공개 주소인 줄은 빼고, 포트가 없으면 80·443', () => {
    expect(allowRules(undefined)).toEqual([]);
    expect(
      allowRules({
        allowedHosts: [
          { host: 'nas.home.arpa', ports: [5000] },
          { host: '8.8.8.8' },
          { host: '127.0.0.1' },
          { host: '192.168.0.10', note: '프린터' },
        ],
      })
    ).toEqual([
      { rule: { kind: 'name', name: 'nas.home.arpa' }, ports: [5000] },
      {
        rule: { kind: 'range', base: ip('192.168.0.10'), bits: 32 },
        ports: [80, 443],
      },
    ]);
  });
});

describe('urlHost · urlPort', () => {
  it('URL 의 호스트와 실제 포트', () => {
    expect(urlHost(new URL('http://NAS.Home.Arpa./x'))).toBe('nas.home.arpa');
    expect(urlHost(new URL('http://[FD00::1]/'))).toBe('fd00::1');
    expect(urlPort(new URL('http://a/'))).toBe(80);
    expect(urlPort(new URL('https://a/'))).toBe(443);
    expect(urlPort(new URL('https://a:8443/'))).toBe(8443);
    expect(urlPort(new URL('http://a:443/'))).toBe(443);
  });
});

describe('allowsAddress — 막혀 있던 사설 주소를 여는지', () => {
  const rules: AllowRule[] = allowRules({
    allowedHosts: [
      { host: 'nas.home.arpa', ports: [5000] },
      { host: '192.168.0.0/24', ports: [8080] },
      { host: 'fd00::10' },
      { host: '10.0.0.5' },
    ],
  });
  const allows = (url: string, address: string) =>
    allowsAddress(rules, new URL(url), address);

  it('이름으로 적은 줄: 그 이름이 풀린 사설 주소, 적은 포트만', () => {
    expect(allows('http://nas.home.arpa:5000/a', '192.168.7.7')).toBe(true);
    expect(allows('http://NAS.home.arpa.:5000/a', 'fd12::1')).toBe(true);
    expect(allows('http://nas.home.arpa/a', '192.168.7.7')).toBe(false);
    expect(allows('http://other.home.arpa:5000/a', '192.168.7.7')).toBe(false);
  });

  it('이름으로 적은 줄도 이 컴퓨터·링크 로컬로 풀리면 열지 않는다', () => {
    for (const address of ['127.0.0.1', '::1', '169.254.169.254', 'fe80::1'])
      expect(allows('http://nas.home.arpa:5000/', address)).toBe(false);
  });

  it('IP·범위로 적은 줄: URL 에 IP 를 직접 적었을 때만', () => {
    expect(allows('http://192.168.0.77:8080/', '192.168.0.77')).toBe(true);
    expect(allows('http://[fd00::10]/', 'fd00::10')).toBe(true);
    expect(allows('https://[fd00::10]/', 'fd00:0::10')).toBe(true);
    expect(allows('http://10.0.0.5/', '10.0.0.5')).toBe(true);
    expect(allows('http://192.168.1.1:8080/', '192.168.1.1')).toBe(false);
    expect(allows('http://192.168.0.77/', '192.168.0.77')).toBe(false);
    // 공개 이름이 허용한 사설 주소로 풀려도(DNS 바꿔치기) 열지 않는다
    expect(allows('http://evil.example:8080/', '192.168.0.77')).toBe(false);
    expect(allows('http://evil.example/', '10.0.0.5')).toBe(false);
    // 다른 IP 를 적은 URL 의 연결 주소로 들어와도 열지 않는다
    expect(allows('http://192.168.0.78:8080/', '192.168.0.77')).toBe(false);
    expect(allows('http://[fd00::10]/', '10.0.0.5')).toBe(false);
  });

  it('주소가 아니거나 허용할 수 없는 대역이면 아니다', () => {
    expect(allows('http://nas.home.arpa:5000/', 'nas.home.arpa')).toBe(false);
    expect(allows('http://8.8.8.8/', '8.8.8.8')).toBe(false);
  });

  it('포트만 다른지', () => {
    const other = (url: string, address: string) =>
      allowsAddressOnOtherPort(rules, new URL(url), address);
    expect(other('http://192.168.0.77/', '192.168.0.77')).toBe(true);
    expect(other('http://192.168.1.1/', '192.168.1.1')).toBe(false);
    expect(other('http://192.168.1.1/', 'x')).toBe(false);
  });
});

describe('isIrisHost', () => {
  it('이름(대소문자·끝의 점 무시)과 IP(모양이 달라도 같은 주소)', () => {
    const iris = ['Phone.Home.Arpa.', '192.168.0.5', '[fd00::5]'];
    expect(isIrisHost(iris, 'phone.home.arpa')).toBe(true);
    expect(isIrisHost(iris, '192.168.0.5')).toBe(true);
    expect(isIrisHost(iris, '[fd00:0::5]')).toBe(true);
    expect(isIrisHost(iris, 'fd00::5')).toBe(true);
    expect(isIrisHost(iris, '192.168.0.6')).toBe(false);
    expect(isIrisHost(iris, 'nas.home.arpa')).toBe(false);
    expect(isIrisHost([], '192.168.0.5')).toBe(false);
  });
});

describe('urlProblem 과 허용 목록 (F012)', () => {
  const policy = {
    rules: allowRules({
      allowedHosts: [
        { host: '192.168.0.0/24', ports: [8080] },
        { host: 'fd00::10' },
        { host: '127.0.0.1' },
      ],
    }),
    irisHosts: ['192.168.0.5', 'phone.home.arpa'],
  };
  const problem = (url: string) => urlProblem(url, {}, policy);

  it.each([
    ['http://192.168.0.9:8080/', null],
    ['http://[fd00::10]/', null],
    ['https://[fd00::10]/', null],
    ['http://192.168.0.9/', REASONS.urlPortNotAllowed(80)],
    ['https://[fd00::10]:8443/', REASONS.urlPortNotAllowed(8443)],
    ['http://192.168.1.9:8080/', REASONS.urlPrivate],
    ['http://[fd00::11]/', REASONS.urlPrivate],
    ['http://127.0.0.1/', REASONS.urlLocal],
    ['http://[::ffff:127.0.0.1]/', REASONS.urlLocal],
    ['http://[::ffff:192.168.0.9]:8080/', REASONS.urlReserved],
    ['http://[::ffff:8.8.8.8]/', null],
    ['http://192.168.0.5:8080/', REASONS.urlIris],
    ['http://phone.home.arpa:3000/aot', REASONS.urlIris],
    ['http://nas.home.arpa/', null],
  ])('%s', (url, reason) => {
    expect(problem(url)).toBe(reason);
  });
});
