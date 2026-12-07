import { it } from 'vitest';
// test/driver.test.mjs 를 옮겼다 (단언 그대로).
import assert from 'node:assert/strict';
import {
  DRIVER_IDS as DRIVER_NAMES,
  IrisBoxError,
  type HostCheck,
} from '../../src/index.ts';
import {
  chooseDriver,
  recommendDriver,
  takeDriverFlag,
} from '../../src/driver/index.ts';

it('takeDriverFlag: --driver vm / --driver=vm을 떼어 내고 나머지는 그대로', () => {
  assert.deepEqual(takeDriverFlag(['up']), { driver: null, rest: ['up'] });
  assert.deepEqual(takeDriverFlag(['up', '--driver', 'vm']), {
    driver: 'vm',
    rest: ['up'],
  });
  assert.deepEqual(takeDriverFlag(['--driver=direct', 'logs', '--android']), {
    driver: 'direct',
    rest: ['logs', '--android'],
  });
});

it('takeDriverFlag: 알 수 없는 값·빈 값은 IrisBoxError', () => {
  assert.throws(
    () => takeDriverFlag(['up', '--driver', 'docker']),
    (e) =>
      e instanceof IrisBoxError &&
      /알 수 없는 실행 방식입니다: docker/.test(e.message)
  );
  assert.throws(
    () => takeDriverFlag(['up', '--driver']),
    /알 수 없는 실행 방식입니다: \(빈 값\)/
  );
  assert.throws(() => takeDriverFlag(['up', '--driver=']), /빈 값/);
});

it('chooseDriver: 명령줄 > 환경변수 > 설정 파일 > direct', () => {
  assert.equal(chooseDriver(null, {}, {}), 'direct');
  assert.equal(chooseDriver(null, {}, { IRIS_BOX_DRIVER: 'vm' }), 'vm');
  assert.equal(
    chooseDriver(
      null,
      { IRIS_BOX_DRIVER: 'direct' },
      { IRIS_BOX_DRIVER: 'vm' }
    ),
    'direct'
  );
  assert.equal(chooseDriver('vm', { IRIS_BOX_DRIVER: 'direct' }, {}), 'vm');
  assert.throws(
    () => chooseDriver(null, { IRIS_BOX_DRIVER: 'qemu' }, {}),
    /알 수 없는 실행 방식입니다: qemu/
  );
  assert.deepEqual(DRIVER_NAMES, ['direct', 'vm']);
});

it('recommendDriver: binder가 있으면 direct, 없고 VM을 띄울 수 있으면 vm, 둘 다 안 되면 없음', () => {
  const good: HostCheck[] = [
    { level: 'ok', title: 'a', detail: '' },
    { level: 'warn', title: 'b', detail: '' },
  ];
  const badChecks: HostCheck[] = [{ level: 'fail', title: 'c', detail: '' }];
  assert.equal(recommendDriver({ direct: good, vm: good }).driver, 'direct');
  assert.equal(recommendDriver({ direct: badChecks, vm: good }).driver, 'vm');
  const none = recommendDriver({ direct: badChecks, vm: badChecks });
  assert.equal(none.driver, null);
  assert.match(none.reason, /실패/);
});
