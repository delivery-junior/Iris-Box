// iris/features.ts: 연결한 Iris-EX 의 버전으로 기능을 판단한다.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { IRIS_EX_FEATURES, IRIS_EX_FEATURE_SINCE } from '@iris-box/core';
import {
  IRIS_EX_NAME,
  irisExAtLeast,
  irisExFeatures,
  parseIrisExVersion,
} from '@iris-box/core/iris';

test('버전 읽기: 주.부.수만 보고, 앞의 v 와 뒤에 붙은 것은 무시한다', () => {
  assert.deepEqual(parseIrisExVersion('0.3.0'), [0, 3, 0]);
  assert.deepEqual(parseIrisExVersion(' v1.12.3 '), [1, 12, 3]);
  assert.deepEqual(parseIrisExVersion('0.3.0-rc.1'), [0, 3, 0]);
  assert.deepEqual(parseIrisExVersion('0.3.0+abc.1'), [0, 3, 0]);
  for (const bad of ['', '0.3', 'dev', '0.3.0.1', '1.2.x', '0.3.0 beta']) {
    assert.equal(parseIrisExVersion(bad), null, bad);
  }
});

test('이상인가: 앞자리부터 비교하고, 읽지 못하면 false', () => {
  assert.equal(irisExAtLeast('0.3.0', '0.3.0'), true);
  assert.equal(irisExAtLeast('0.3.1', '0.3.0'), true);
  assert.equal(irisExAtLeast('0.10.0', '0.3.0'), true);
  assert.equal(irisExAtLeast('1.0.0', '0.3.0'), true);
  assert.equal(irisExAtLeast('0.2.9', '0.3.0'), false);
  assert.equal(irisExAtLeast('0.3.0', '0.3.1'), false);
  assert.equal(irisExAtLeast('0.3.0-rc.1', '0.3.0'), true);
  assert.equal(irisExAtLeast('모름', '0.3.0'), false);
  assert.equal(irisExAtLeast('0.3.0', '모름'), false);
});

test('기능: 0.1 은 없음, 0.2 는 보낸 결과·보내는 길, 0.3 은 전부. 이름이 Iris-EX 가 아니면 없음', () => {
  const at = (version: string, name = IRIS_EX_NAME) =>
    irisExFeatures({ name, version });
  assert.deepEqual(at('0.1.0'), []);
  assert.deepEqual(at('0.2.0'), ['replyStatus', 'sendHealth']);
  assert.deepEqual(at('0.3.0'), [...IRIS_EX_FEATURES]);
  assert.deepEqual(at('0.4.2'), [...IRIS_EX_FEATURES]);
  assert.deepEqual(at('0.3.0', 'Iris'), []);
  assert.deepEqual(at(''), []);
  assert.deepEqual(irisExFeatures(null), []);
  assert.deepEqual(irisExFeatures(undefined), []);
  // 모든 기능에 처음 들어간 버전이 있다
  for (const feature of IRIS_EX_FEATURES) {
    assert.ok(parseIrisExVersion(IRIS_EX_FEATURE_SINCE[feature]), feature);
  }
});
