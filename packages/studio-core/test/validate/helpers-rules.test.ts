// F008 · F009 · F012 의 {이유} 를 정하는 작은 검사들. 정규식은 실행하지 않고 모양만 본다.
import { describe, expect, it } from 'vitest';
import {
  MAX_REGEX_LENGTH,
  REASONS,
  cronProblem,
  hasNestedRepetition,
  isTimeZone,
  regexProblem,
  urlProblem,
} from '@iris-box/studio-core/validate';

describe('hasNestedRepetition (F008 겹친 반복)', () => {
  it.each([
    '(a+)+',
    '(\\w*)*',
    '(a|b+){2,}',
    '((a)+)*',
    '(a?)+',
    '(a+){2}',
    '(?:a+)+',
    '(?<name>a+)+',
    '(x(a+)y)+',
    '^(\\d+\\s?)+$',
    '((ab)*c)+',
    // 갈래가 같은 글자로 시작할 수 있는 묶음의 반복
    '^(a|aa)+$',
    '(a|a)*',
    '(?:a|ab)+',
    '(.|x)+',
    '(A|a)+',
    '([ab]|[ab])+',
    '(\\d|\\d){2,}',
    '((a)|b)+',
  ])('걸린다: %s', (pattern) => {
    expect(hasNestedRepetition(pattern)).toBe(true);
  });

  it.each([
    '(\\d{3})+', // 안쪽 횟수가 정해짐
    '(a{1,1})+',
    '(ab)+',
    '(a)(b+)',
    '((a+))',
    '(a+)?', // 바깥이 두 번 이상 반복하지 않음
    '(a+){1}',
    'a+b*',
    '[(a+)+]', // 글자 묶음 안은 글자
    '\\(a+\\)+', // \( 는 글자
    '[\\]](a+)', // 묶음 안의 \] 는 묶음을 닫지 않음
    '(?=a+)b', // 앞보기 머리의 = 는 수량자가 아님
    '(?<=a)b+',
    '(?<!a)b+',
    '(?!a)b',
    '안녕|ㅎㅇ',
    'a|a', // 묶음 밖의 갈래는 반복되지 않음
    '(a|b)+',
    '(\\d|x)+',
    '(안녕|하이)+',
    '([ab]|c)+',
    '(x|[\\]a])+',
    '(a|b|)+',
    '(a|aa){2}', // 횟수가 정해진 반복
    '(a|aa)?',
    '^(a|b)$',
  ])('걸리지 않는다: %s', (pattern) => {
    expect(hasNestedRepetition(pattern)).toBe(false);
  });
});

describe('regexProblem', () => {
  it('문제가 없으면 null', () => {
    expect(regexProblem('^(안녕|하이)\\s*$')).toBeNull();
    expect(regexProblem('😀'.repeat(MAX_REGEX_LENGTH))).toBeNull();
  });
  it('200자를 넘으면 (글자 수는 코드 포인트)', () => {
    expect(MAX_REGEX_LENGTH).toBe(200);
    expect(regexProblem('a'.repeat(201))).toBe('200자를 넘습니다.');
  });
  it('문법이 틀리면 (u 플래그로 만든다)', () => {
    expect(regexProblem('(')).toBe('정규식 문법이 올바르지 않습니다.');
    expect(regexProblem('a{')).toBe(REASONS.regexSyntax);
    expect(regexProblem('\\p{Hangul}')).toBe(REASONS.regexSyntax);
    expect(regexProblem('\\p{Script=Hangul}+')).toBeNull();
  });
  it('겹친 반복', () => {
    expect(regexProblem('(a+)+$')).toBe(
      '반복 안에 반복이 있어 아주 느려질 수 있습니다.'
    );
  });
});

describe('cronProblem (F009)', () => {
  it.each([
    '0 9 * * 1-5',
    '*/15 * * * *',
    '0 0 1,15 * 0,7',
    '1-30/5 * * * *',
    '  59 23 31 12 7  ',
    '0 0 * * *',
  ])('읽을 수 있다: %s', (expression) => {
    expect(cronProblem(expression)).toBeNull();
  });

  it.each([
    ['0 9 * *', '칸이 5개여야 합니다(현재 4개).'],
    ['0 9 * * * *', '칸이 5개여야 합니다(현재 6개).'],
    ['', '칸이 5개여야 합니다(현재 1개).'],
    ['60 * * * *', '분 칸은 0부터 59까지입니다.'],
    ['0 24 * * *', '시 칸은 0부터 23까지입니다.'],
    ['0 0 0 * *', '일 칸은 1부터 31까지입니다.'],
    ['0 0 1 13 *', '월 칸은 1부터 12까지입니다.'],
    ['0 0 * * 8', '요일 칸은 0부터 7까지입니다.'],
    ['0 0 * * 1-9', '요일 칸은 0부터 7까지입니다.'],
    ['a * * * *', '분 칸의 `a`를 읽을 수 없습니다.'],
    ['*/0 * * * *', '분 칸의 `*/0`를 읽을 수 없습니다.'],
    ['5-1 * * * *', '분 칸의 `5-1`를 읽을 수 없습니다.'],
    ['0 0 * * MON', '요일 칸의 `MON`를 읽을 수 없습니다.'],
    ['0 9,, * * *', '시 칸의 ``를 읽을 수 없습니다.'],
  ])('%s → %s', (expression, reason) => {
    expect(cronProblem(expression)).toBe(reason);
  });
});

describe('isTimeZone', () => {
  it('IANA 이름만', () => {
    expect(isTimeZone('Asia/Seoul')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('urlProblem (F012)', () => {
  const config = {
    apiBase: 'https://api.example.com',
    local: 'http://10.0.0.5',
  };

  it.each([
    'https://api.example.com/score',
    'http://example.com',
    '{config.apiBase}/score',
    'https://api.example.com/{args}?q={nickname|mask}',
    'https://8.8.8.8/',
    'http://172.32.0.1/',
    'http://100.128.0.1/',
    'http://[2606:4700::1111]/',
    'http://[2002:808:808::1]/',
    'http://[::ffff:8.8.8.8]/',
    'https://localhost.example.com/',
    'http://198.20.0.1/',
    'http://223.255.255.255/',
  ])('막지 않는다: %s', (url) => {
    expect(urlProblem(url, config)).toBeNull();
  });

  it.each([
    ['{args}', REASONS.urlVariableHost],
    ['https:///{args}', REASONS.urlVariableHost],
    ['https:{args}', REASONS.urlVariableHost],
    ['https://example.com\\{args}', REASONS.urlVariableHost],
    ['https://{args}.example.com/', REASONS.urlVariableHost],
    ['{config.missing}/x', REASONS.urlVariableHost],
    ['{config.apiBase.x}/x', REASONS.urlVariableHost],
    ['{config.apiBase|default:"x"}/x', REASONS.urlVariableHost],
    ['주소 아님', REASONS.urlInvalid],
    ['ftp://example.com/', REASONS.urlScheme],
    ['javascript:alert(1)', REASONS.urlScheme],
    ['https://user:pw@example.com/', REASONS.urlCredentials],
    ['https://user@example.com/', REASONS.urlCredentials],
    ['http://localhost:3000/', REASONS.urlLocal],
    ['http://LOCALHOST./', REASONS.urlLocal],
    ['http://iris.localhost/', REASONS.urlLocal],
    ['http://127.0.0.1:3000/', REASONS.urlLocal],
    ['http://127.1.2.3/', REASONS.urlLocal],
    ['http://2130706433/', REASONS.urlLocal],
    ['http://0x7f000001/', REASONS.urlLocal],
    ['http://0.0.0.0/', REASONS.urlLocal],
    ['http://[::1]/', REASONS.urlLocal],
    ['http://[::]/', REASONS.urlLocal],
    ['http://[::ffff:127.0.0.1]/', REASONS.urlLocal],
    ['http://10.1.2.3/', REASONS.urlPrivate],
    ['http://172.16.0.1/', REASONS.urlPrivate],
    ['http://172.31.255.255/', REASONS.urlPrivate],
    ['http://192.168.0.10/', REASONS.urlPrivate],
    ['http://169.254.169.254/latest/meta-data', REASONS.urlReserved],
    ['http://100.64.0.1/', REASONS.urlPrivate],
    ['http://[fc00::1]/', REASONS.urlPrivate],
    ['http://[fd12:3456::1]/', REASONS.urlPrivate],
    ['http://[fe80::1]/', REASONS.urlReserved],
    ['http://[::ffff:10.0.0.1]/', REASONS.urlReserved],
    ['http://[64:ff9b::127.0.0.1]/', REASONS.urlLocal],
    ['http://[ff02::1]/', REASONS.urlReserved],
    ['http://198.18.0.1/', REASONS.urlReserved],
    ['http://198.19.255.255/', REASONS.urlReserved],
    ['http://224.0.0.1/', REASONS.urlReserved],
    ['http://255.255.255.255/', REASONS.urlReserved],
    ['{config.local}/x', REASONS.urlPrivate],
    // 런타임(address.ts)과 같은 대역표: 문서용·Teredo·6to4·IPv4 호환
    ['http://[2001:db8::1]/', REASONS.urlReserved],
    ['http://[2001:0:4136:e378::1]/', REASONS.urlReserved],
    ['http://[2002:c0a8:1::1]/', REASONS.urlReserved],
    ['http://[2002:7f00:1::1]/', REASONS.urlLocal],
    ['http://[::2]/', REASONS.urlLocal],
    ['http://192.0.2.1/', REASONS.urlReserved],
    ['http://203.0.113.9/', REASONS.urlReserved],
  ])('%s → 막는다', (url, reason) => {
    expect(urlProblem(url, config)).toBe(reason);
  });

  it('이유 문장', () => {
    expect([
      REASONS.urlVariableHost,
      REASONS.urlInvalid,
      REASONS.urlScheme,
      REASONS.urlCredentials,
      REASONS.urlLocal,
      REASONS.urlPrivate,
      REASONS.urlReserved,
      REASONS.urlPortNotAllowed(8080),
      REASONS.urlIris,
    ]).toEqual([
      '주소의 앞부분(어느 서버인지)은 변수로 정할 수 없습니다.',
      '주소를 읽을 수 없습니다.',
      'http://나 https://로 시작하는 주소여야 합니다.',
      '주소에 아이디·비밀번호를 포함할 수 없습니다.',
      '이 컴퓨터를 가리킵니다.',
      '사설망 주소입니다. 설정 → 프로젝트 → 허용 주소에 추가해야 사용할 수 있습니다.',
      '링크 로컬·멀티캐스트 같은 특수 용도 주소라 허용 주소에 추가해도 사용할 수 없습니다.',
      '허용 주소에 이 포트(8080)가 없습니다.',
      'Iris 주소입니다. 허용 주소에 추가해도 사용할 수 없습니다.',
    ]);
  });
});
