// 설정 폴더·Iris-EX 주소 (옛 lib/cli.mjs 의 resolveHome · endpoint — 옛 테스트는 cli.test.mjs 를 거쳐 확인했다)와 로그 가림.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  REDACTED,
  irisEndpoint,
  redact,
  resolveHome,
} from '../../src/host/index.ts';

it('resolveHome: IRIS_BOX_HOME > HOME > USERPROFILE > 현재 폴더 아래 .iris-box', () => {
  assert.equal(resolveHome({ IRIS_BOX_HOME: '/x', HOME: '/h' }), '/x');
  assert.equal(resolveHome({ HOME: '/h' }), join('/h', '.iris-box'));
  assert.equal(
    resolveHome({ USERPROFILE: 'C:/Users/a' }),
    join('C:/Users/a', '.iris-box')
  );
  assert.equal(resolveHome({}), join('.', '.iris-box'));
});

it('irisEndpoint: 기본 127.0.0.1:3000, 0.0.0.0 에 열었어도 접속은 127.0.0.1 로 안내', () => {
  assert.deepEqual(irisEndpoint({}), { host: '127.0.0.1', port: '3000' });
  assert.deepEqual(
    irisEndpoint({ IRIS_BOX_BIND: '0.0.0.0', IRIS_BOX_PORT: '3100' }),
    { host: '127.0.0.1', port: '3100' }
  );
  assert.deepEqual(irisEndpoint({ IRIS_BOX_BIND: '10.0.0.2' }), {
    host: '10.0.0.2',
    port: '3000',
  });
});

it('redact: 비밀값을 모두 가리고, 긴 값부터 바꾼다', () => {
  const token = 'a1b2c3d4e5f6';
  assert.equal(
    redact(`token=${token} again ${token}`, [token]),
    `token=${REDACTED} again ${REDACTED}`
  );
  // 한 값이 다른 값의 일부여도 조각이 남지 않는다
  assert.equal(
    redact('xx-secret-long-yy', ['secret', 'secret-long']),
    `xx-${REDACTED}-yy`
  );
  // 빈 값·없는 값·너무 짧은 값은 건너뛴다 (흔한 글자까지 지우지 않게)
  assert.equal(redact('abc def', ['', undefined, 'abc']), 'abc def');
  assert.equal(redact('no secrets here', []), 'no secrets here');
  // 두 값이 서로 걸쳐 있어도 어느 쪽 조각도 남지 않는다 (긴 것부터 바꾸면 뒤쪽 값의 끝이 남는 경우)
  assert.equal(
    redact('xx abcdefghi yy', ['abcdef', 'defghi']),
    `xx ${REDACTED} yy`
  );
  // 맞닿은 두 값은 하나로, 떨어진 두 값은 따로
  assert.equal(redact('abcdwxyz', ['abcd', 'wxyz']), REDACTED);
  assert.equal(
    redact('abcd-wxyz', ['abcd', 'wxyz']),
    `${REDACTED}-${REDACTED}`
  );
  // 같은 값이 여러 번 와도 된다
  assert.equal(
    redact('pw=hunter22', new Set(['hunter22', 'hunter22'])),
    `pw=${REDACTED}`
  );
});
