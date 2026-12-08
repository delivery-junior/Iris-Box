import { describe, expect, it } from 'vitest';
import { IrisBoxError, type RuntimeStatus } from '@iris-box/core';
import {
  ApkGrantTable,
  MAX_LOG_LINE_CHARS,
  RUNTIME_MESSAGES,
  RuntimeModule,
  RuntimeService,
  noApkGrants,
  type RuntimeDeps,
} from '@iris-box/backend/runtime';
import { EventBus } from '../../src/events/event-bus.ts';
import { Lifecycle } from '../../src/lifecycle/lifecycle.ts';
import { Redactor } from '../../src/logging/redact.ts';
import type { SourceLogger } from '../../src/logging/logger.ts';
import {
  READY,
  fakeArtifacts,
  fakeDriver,
  fakeScreen,
  fakeSelector,
  spec,
  status,
  type FakeDriver,
} from './fakes.ts';
import { errorOf, resultOf, startArea } from './harness.ts';

function deps(
  driver: FakeDriver | null,
  over: Partial<RuntimeDeps> = {}
): RuntimeDeps {
  return {
    selector: fakeSelector(driver),
    artifacts: fakeArtifacts(),
    screen: fakeScreen(),
    ...over,
  };
}

function start(driver: FakeDriver | null, over: Partial<RuntimeDeps> = {}) {
  const value = deps(driver, over);
  return startArea({
    areas: { runtime: RuntimeModule.register(value) },
  }).then((harness) => ({ ...harness, deps: value }));
}

const quiet: SourceLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

describe('runtime 영역 — 조립', () => {
  it('꽂으면 runtime은 자리 표시가 아니고 계약의 이름이 모두 채워진다', async () => {
    const { backend } = await start(fakeDriver());
    expect(backend.placeholders).not.toContain('runtime');
    expect(backend.missing()).toEqual([]);
    await backend.close();
  });

  it('Iris-EX 업데이트·다시 시작은 아직 자리 표시 (not-implemented)', async () => {
    const h = await start(fakeDriver());
    for (const [method, params] of [
      ['runtime.restart', { confirm: true }],
      ['runtime.irisExUpdate', {}],
      ['runtime.setIrisExUpdateMode', { mode: 'auto' }],
      ['runtime.updateIrisEx', { confirm: true, version: '0.3.1' }],
    ] as const)
      expect(errorOf(await h.call(method, params)).code).toBe(
        'not-implemented'
      );
    const id = await h.subscribe('runtime.irisExUpdateChanged');
    expect(h.events(id)).toEqual([]);
    await h.backend.close();
  });
});

describe('runtime.controlChannel · runtime.setControlChannel', () => {
  it('제어 채널을 다루는 것이 꽂히지 않았으면 not-implemented — 설정을 건드리지 않는다', async () => {
    const { backend, call } = await start(fakeDriver());
    expect(errorOf(await call('runtime.controlChannel')).code).toBe(
      'not-implemented'
    );
    expect(
      errorOf(await call('runtime.setControlChannel', { allowed: true })).code
    ).toBe('not-implemented');
    // allowed 가 없거나 참·거짓이 아니면 처리기까지 가지 않는다
    expect(errorOf(await call('runtime.setControlChannel')).code).toBe(
      'invalid'
    );
    expect(
      errorOf(await call('runtime.setControlChannel', { allowed: 'yes' })).code
    ).toBe('invalid');
    await backend.close();
  });

  it('상태를 그대로 돌려주고, 바꾼 값을 넘긴 뒤 로그에 한 줄 남긴다. 드라이버의 거절은 그 오류 그대로', async () => {
    let allowed = false;
    const sets: boolean[] = [];
    const { backend, call, records } = await start(fakeDriver(), {
      controlChannel: {
        status: async () => ({ required: true, allowed }),
        set: async (next) => {
          sets.push(next);
          if (!next && allowed)
            throw new IrisBoxError(
              'runtime',
              '안드로이드를 중지한 뒤 다시 시도하세요.'
            );
          allowed = next;
          return { required: true, allowed };
        },
      },
    });
    expect(resultOf(await call('runtime.controlChannel'))).toEqual({
      required: true,
      allowed: false,
    });
    expect(
      resultOf(await call('runtime.setControlChannel', { allowed: true }))
    ).toEqual({ required: true, allowed: true });
    expect(resultOf(await call('runtime.controlChannel'))).toEqual({
      required: true,
      allowed: true,
    });
    expect(
      records.find((r) => r.message === 'vm 제어 채널 허용을 변경했습니다')
        ?.fields
    ).toEqual({ allowed: true });
    expect(
      errorOf(await call('runtime.setControlChannel', { allowed: false }))
    ).toEqual({
      code: 'runtime',
      message: '안드로이드를 중지한 뒤 다시 시도하세요.',
    });
    expect(sets).toEqual([true, false]);
    await backend.close();
  });

  it('켜기·끄기·설치가 진행 중이면 허용을 바꾸지 않는다 (한 번에 하나)', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    const sets: boolean[] = [];
    const h = await start(driver, {
      controlChannel: {
        status: async () => ({ required: true, allowed: true }),
        set: async (next) => {
          sets.push(next);
          return { required: true, allowed: next };
        },
      },
    });
    const first = h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    expect(
      errorOf(await h.call('runtime.setControlChannel', { allowed: false }))
    ).toEqual({ code: 'runtime', message: RUNTIME_MESSAGES.busy });
    expect(sets).toEqual([]);
    release();
    await first;
    await h.backend.close();
  });
});

describe('runtime.accelerator · runtime.enableAccelerator', () => {
  it('가속을 다루는 것(accelerator)이 꽂히지 않았으면 not-implemented — UAC 창을 띄우지 않는다', async () => {
    const { backend, call } = await start(fakeDriver());
    expect(errorOf(await call('runtime.accelerator')).code).toBe(
      'not-implemented'
    );
    expect(
      errorOf(await call('runtime.enableAccelerator', { confirm: true })).code
    ).toBe('not-implemented');
    // 확인(confirm: true) 없이는 처리기까지 가지 않는다
    expect(errorOf(await call('runtime.enableAccelerator')).code).toBe(
      'invalid'
    );
    await backend.close();
  });

  const OFF = {
    accelerator: 'whpx' as const,
    label: 'Windows 하이퍼바이저 플랫폼(WHPX)',
    available: false,
    reason: 'off' as const,
    detail: '꺼져 있습니다',
    canEnable: true,
    slow: false,
    manual: {
      command: 'Enable-WindowsOptionalFeature',
      shell: 'powershell-admin' as const,
    },
  };

  it('상태는 부를 때마다 새로 묻고, 켜기는 겹쳐 눌러도 한 번만 (UAC 창 하나)', async () => {
    let statusCalls = 0;
    let enables = 0;
    let release!: () => void;
    const { backend, call, records } = await start(fakeDriver(), {
      accelerator: {
        status: async () => {
          statusCalls += 1;
          return OFF;
        },
        enable: () => {
          enables += 1;
          return new Promise((resolve) => {
            release = () => resolve({ rebootRequired: true });
          });
        },
      },
    });
    expect(resultOf(await call('runtime.accelerator'))).toEqual(OFF);
    await call('runtime.accelerator');
    expect(statusCalls).toBe(2);

    const first = call('runtime.enableAccelerator', { confirm: true });
    const second = call('runtime.enableAccelerator', { confirm: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    expect(resultOf(await first)).toEqual({ rebootRequired: true });
    expect(resultOf(await second)).toEqual({ rebootRequired: true });
    expect(enables).toBe(1);
    // 끝난 뒤에는 다시 누를 수 있다
    const third = call('runtime.enableAccelerator', { confirm: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await third;
    expect(enables).toBe(2);
    expect(
      records.filter((r) => r.message === '가속 켜기가 끝났습니다')
    ).toHaveLength(2);
    await backend.close();
  });

  it('켜지 못하면 그 오류(코드·한국어 한 줄)를 그대로 화면에 보내고 로그에 남긴다', async () => {
    const { backend, call, records } = await start(fakeDriver(), {
      accelerator: {
        status: async () => OFF,
        enable: async () => {
          throw new IrisBoxError(
            'host',
            '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.'
          );
        },
      },
    });
    expect(
      errorOf(await call('runtime.enableAccelerator', { confirm: true }))
    ).toEqual({
      code: 'host',
      message: '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.',
    });
    expect(
      records.find((r) => r.message === '가속을 켜지 못했습니다')?.fields
    ).toEqual({
      error: '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.',
    });
    await backend.close();

    // 예상하지 못한 오류는 화면에 internal 로, 로그에는 원래 글로
    const odd = await start(fakeDriver(), {
      accelerator: {
        status: async () => OFF,
        enable: async () => {
          throw new Error('boom');
        },
      },
    });
    expect(
      errorOf(await odd.call('runtime.enableAccelerator', { confirm: true }))
        .code
    ).toBe('internal');
    expect(
      odd.records.find((r) => r.message === '가속을 켜지 못했습니다')?.fields
    ).toEqual({ error: 'Error: boom' });
    await odd.backend.close();
  });
});

describe('runtime.probe · runtime.status', () => {
  it('고른 드라이버와 점검 결과를 그대로 돌려준다', async () => {
    const { backend, call } = await start(fakeDriver());
    const result = resultOf(await call('runtime.probe')) as {
      selected: string | null;
      probes: unknown[];
    };
    expect(result.selected).toBe('direct');
    expect(result.probes).toHaveLength(2);
    await backend.close();
  });

  it('사용할 수 있는 드라이버가 없으면 selected는 null, status는 host 오류', async () => {
    const { backend, call } = await start(null);
    expect(resultOf(await call('runtime.probe'))).toMatchObject({
      selected: null,
    });
    expect(errorOf(await call('runtime.status'))).toEqual({
      code: 'host',
      message: RUNTIME_MESSAGES.noDriver,
    });
    await backend.close();
  });

  it('드라이버는 한 번만 고른다 (probe 뒤 status는 다시 고르지 않는다)', async () => {
    const { backend, call, deps: value } = await start(fakeDriver());
    await call('runtime.probe');
    await call('runtime.status');
    await call('runtime.status');
    expect((value.selector as ReturnType<typeof fakeSelector>).selects).toBe(1);
    await backend.close();
  });

  it('status가 바뀌면 statusChanged를 내고, 늦게 구독해도 마지막 상태를 받는다', async () => {
    const driver = fakeDriver();
    const h = await start(driver);
    expect(resultOf(await h.call('runtime.status'))).toEqual(status());
    await h.call('runtime.status'); // 같은 상태는 다시 내지 않는다
    const id = await h.subscribe('runtime.statusChanged');
    await h.until(() => h.events(id).length === 1);
    driver.current = READY;
    await h.call('runtime.status');
    await h.until(() => h.events(id).length === 2);
    expect(h.events(id)).toEqual([status(), READY]);
    await h.backend.close();
  });
});

describe('runtime.up — 방식 고르기 (driver)', () => {
  /** direct · vm 둘 다 있는 선택기: prefer 를 그대로 따르고, unusable 에 든 것은 쓸 수 없다 */
  function twoDrivers(unusable: string[] = []) {
    const direct = fakeDriver();
    const vm = fakeDriver();
    (vm as { id: string }).id = 'vm';
    const prefers: (string | undefined)[] = [];
    const selector = {
      async select(prefer?: 'direct' | 'vm') {
        prefers.push(prefer);
        const id = prefer ?? 'direct';
        const driver = id === 'direct' ? direct : vm;
        return {
          driver: unusable.includes(id) ? null : driver,
          probes: [],
        };
      },
    };
    return { direct, vm, selector, prefers };
  }

  it('주지 않으면 자동, 주면 그 방식으로 켠다', async () => {
    const t = twoDrivers();
    const h = await start(null, { selector: t.selector });
    expect(resultOf(await h.call('runtime.up', { driver: 'vm' }))).toEqual(
      READY
    );
    expect(t.vm.calls).toContain('up');
    expect(t.direct.calls).not.toContain('up');
    // 다른 방식(direct)이 켜져 있지 않은지 먼저 본 뒤 vm 을 고른다
    expect(t.prefers).toEqual(['direct', 'vm']);
    // 같은 방식이면 다시 고르지 않는다
    await h.call('runtime.up', { driver: 'vm' });
    await h.call('runtime.up', {});
    expect(t.prefers).toEqual(['direct', 'vm']);
    await h.backend.close();
  });

  it('켜져 있는 동안 다른 방식으로는 바꾸지 않는다, 끈 뒤에는 바꾼다', async () => {
    const t = twoDrivers();
    const h = await start(null, { selector: t.selector });
    await h.call('runtime.up', { driver: 'vm' });
    const refused = errorOf(await h.call('runtime.up', { driver: 'direct' }));
    expect(refused.code).toBe('runtime');
    expect(refused.message).toBe(RUNTIME_MESSAGES.switchBusy('vm'));
    expect(t.direct.calls).not.toContain('up');
    await h.call('runtime.down');
    expect(resultOf(await h.call('runtime.up', { driver: 'direct' }))).toEqual(
      READY
    );
    expect(t.direct.calls).toContain('up');
    await h.backend.close();
  });

  it('고른 방식을 쓸 수 없으면 host 오류 (다른 방식으로 바꾸지 않는다)', async () => {
    const t = twoDrivers(['direct']);
    const h = await start(null, { selector: t.selector });
    const refused = errorOf(await h.call('runtime.up', { driver: 'direct' }));
    expect(refused).toEqual({
      code: 'host',
      message: RUNTIME_MESSAGES.driverUnusable('direct'),
    });
    expect(t.vm.calls).not.toContain('up');
    await h.backend.close();
  });

  it('백엔드가 다시 떠 기억이 없어도, 다른 방식이 켜져 있으면 바꾸지 않는다', async () => {
    const t = twoDrivers();
    t.vm.current = READY;
    const h = await start(null, { selector: t.selector });
    const refused = errorOf(await h.call('runtime.up', { driver: 'direct' }));
    expect(refused.message).toBe(RUNTIME_MESSAGES.switchBusy('vm'));
    expect(t.direct.calls).not.toContain('up');
    await h.backend.close();
  });

  it('다른 방식을 쓸 수 없으면(없으면) 그것은 볼 것이 없다', async () => {
    const t = twoDrivers(['vm']);
    const h = await start(null, { selector: t.selector });
    expect(resultOf(await h.call('runtime.up', { driver: 'direct' }))).toEqual(
      READY
    );
    await h.backend.close();
  });

  it('상태 읽기(자동 고르기)와 방식을 고른 켜기가 겹쳐도 고른 방식이 남는다', async () => {
    const t = twoDrivers();
    const h = await start(null, { selector: t.selector });
    const [, up] = await Promise.all([
      h.call('runtime.status'),
      h.call('runtime.up', { driver: 'vm' }),
    ]);
    expect(resultOf(up)).toEqual(READY);
    await h.call('runtime.down');
    expect(t.vm.calls).toContain('down');
    expect(t.direct.calls).not.toContain('down');
    await h.backend.close();
  });

  it('계약에 없는 방식 이름은 들어오지 못한다', async () => {
    const h = await start(fakeDriver());
    expect(errorOf(await h.call('runtime.up', { driver: 'docker' })).code).toBe(
      'invalid'
    );
    await h.backend.close();
  });
});

describe('runtime.up', () => {
  it('받기 → 준비 → 켜기 순서로 진행을 내고, 상태는 stopped → starting → ready', async () => {
    const driver = fakeDriver();
    const artifacts = fakeArtifacts(
      [spec('qemu'), spec('scrcpy', '3.0.0'), spec('guest-image')],
      {
        scrcpy: { id: 'scrcpy', installed: true, version: '3.0.0' },
        'guest-image': {
          id: 'guest-image',
          installed: true,
          version: '0.9.0',
        },
      }
    );
    const h = await start(driver, { artifacts });
    const progress = await h.subscribe('runtime.progress');
    const changes = await h.subscribe('runtime.statusChanged');
    const result = resultOf(await h.call('runtime.up'));
    expect(result).toEqual(READY);
    // scrcpy 는 이미 같은 판이 있어 받지 않고, guest-image 는 판이 달라 다시 받는다
    expect(artifacts.installs).toEqual(['qemu', 'guest-image']);
    expect(driver.calls.filter((c) => c !== 'status')).toEqual([
      'prepare',
      'up',
    ]);
    expect(h.events(progress)).toEqual([
      { step: 'download-qemu', message: 'qemu 다운로드 중', fraction: 0 },
      { step: 'download-qemu', message: 'qemu 다운로드 중', fraction: 0.5 },
      { step: 'download-qemu', message: 'qemu 다운로드 중', fraction: 1 },
      { step: 'download-qemu', message: 'qemu 다운로드 중', fraction: 0 },
      {
        step: 'download-guest-image',
        message: 'guest-image 다운로드 중',
        fraction: 0,
      },
      {
        step: 'download-guest-image',
        message: 'guest-image 다운로드 중',
        fraction: 0.5,
      },
      {
        step: 'download-guest-image',
        message: 'guest-image 다운로드 중',
        fraction: 1,
      },
      {
        step: 'download-guest-image',
        message: 'guest-image 다운로드 중',
        fraction: 0,
      },
      ...driver.steps.prepare,
      ...driver.steps.up,
    ]);
    expect((h.events(changes) as RuntimeStatus[]).map((s) => s.phase)).toEqual([
      'stopped',
      'starting',
      'ready',
    ]);
    await h.backend.close();
  });

  it('이미 켜져 있으면 바로 끝난다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver);
    expect(resultOf(await h.call('runtime.up'))).toEqual(READY);
    expect(driver.calls).toEqual(['status']);
    await h.backend.close();
  });

  it('IrisBoxError로 실패하면 그 단계에서 멈추고 error + 그 문구의 첫 줄', async () => {
    const driver = fakeDriver();
    driver.fail.prepare = new IrisBoxError(
      'runtime',
      'docker가 응답하지 않습니다.\n자세한 출력'
    );
    const h = await start(driver);
    const changes = await h.subscribe('runtime.statusChanged');
    const result = resultOf(await h.call('runtime.up')) as RuntimeStatus;
    expect(result).toEqual({
      ...status(),
      phase: 'error',
      message: 'docker가 응답하지 않습니다.',
    });
    expect(driver.calls).not.toContain('up');
    await h.until(() => h.events(changes).length === 3);
    expect((h.events(changes) as RuntimeStatus[]).map((s) => s.phase)).toEqual([
      'stopped',
      'starting',
      'error',
    ]);
    const logged = h.records.find((r) => r.source === 'runtime');
    expect(logged).toMatchObject({ level: 'error' });
    expect(logged?.fields).toMatchObject({ step: 'build-image' });
    await h.backend.close();
  });

  it('그 밖의 오류는 정해진 문구에 마지막 단계 이름만 (원래 글은 화면에 가지 않는다)', async () => {
    const driver = fakeDriver();
    driver.fail.up = new Error('/home/someone/.iris-box/secret path');
    const h = await start(driver);
    const result = resultOf(await h.call('runtime.up')) as RuntimeStatus;
    expect(result.phase).toBe('error');
    expect(result.message).toBe(RUNTIME_MESSAGES.upFailed('boot-android'));
    expect(JSON.stringify(h.client.sent)).not.toContain('/home/someone');
    await h.backend.close();
  });

  it('내려받기가 실패하면 준비·켜기를 부르지 않는다', async () => {
    const driver = fakeDriver();
    const artifacts = fakeArtifacts([spec('qemu')]);
    artifacts.fail = new Error('network');
    const h = await start(driver, { artifacts });
    const result = resultOf(await h.call('runtime.up')) as RuntimeStatus;
    expect(result.message).toBe(RUNTIME_MESSAGES.upFailed('download-qemu'));
    expect(driver.calls).toEqual(['status']);
    await h.backend.close();
  });

  it('진행 이벤트가 오기 전에 실패하면 단계는 그 일의 이름', async () => {
    const driver = fakeDriver();
    driver.steps.prepare = [];
    driver.fail.prepare = new Error('x');
    const h = await start(driver);
    const result = resultOf(await h.call('runtime.up')) as RuntimeStatus;
    expect(result.message).toBe(RUNTIME_MESSAGES.upFailed('prepare'));
    driver.fail.prepare = undefined;
    driver.steps.up = [];
    driver.fail.up = new Error('y');
    const again = resultOf(await h.call('runtime.up')) as RuntimeStatus;
    expect(again.message).toBe(RUNTIME_MESSAGES.upFailed('up'));
    await h.backend.close();
  });

  it('진행 중에 또 부르면 runtime 오류 (한 번에 하나)', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    const h = await start(driver);
    const first = h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    expect(errorOf(await h.call('runtime.down'))).toEqual({
      code: 'runtime',
      message: RUNTIME_MESSAGES.busy,
    });
    // 켜는 중의 상태는 이 서비스가 정한 starting 그대로 (드라이버의 중간 상태로 덮지 않는다)
    const reads = driver.calls.filter((c) => c === 'status').length;
    expect(resultOf(await h.call('runtime.status'))).toMatchObject({
      phase: 'starting',
    });
    expect(driver.calls.filter((c) => c === 'status').length).toBe(reads);
    release();
    expect(resultOf(await first)).toEqual(READY);
    await h.backend.close();
  });

  it('끝낼 때 안드로이드도 중지하라고 했으면 진행 중인 켜기(첫 부팅)를 기다리지 않고 끈다', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    const h = await start(driver, { stopOnShutdown: () => true });
    void h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    const closing = h.backend.close();
    await h.until(() => driver.calls.includes('down'));
    release();
    await closing;
  });

  it('드라이버가 진행 중인 일 때문에 거절하면 그 일이 끝난 뒤 한 번 더 끈다', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    driver.fail.down = new Error('다른 작업이 진행 중');
    const h = await start(driver, { stopOnShutdown: () => true });
    void h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    const closing = h.backend.close();
    await h.until(() => driver.calls.includes('down'));
    delete driver.fail.down;
    release();
    await closing;
    expect(driver.calls.filter((call) => call === 'down')).toHaveLength(2);
  });
});

describe('runtime.down', () => {
  it('켜져 있으면 stopping을 거쳐 끈다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver);
    const changes = await h.subscribe('runtime.statusChanged');
    expect(resultOf(await h.call('runtime.down'))).toEqual(status());
    expect((h.events(changes) as RuntimeStatus[]).map((s) => s.phase)).toEqual([
      'ready',
      'stopping',
      'stopped',
    ]);
    await h.backend.close();
  });

  it('이미 꺼져 있거나 준비 전이면 아무것도 하지 않는다', async () => {
    for (const phase of ['stopped', 'absent'] as const) {
      const driver = fakeDriver(status({ phase }));
      const h = await start(driver);
      expect(resultOf(await h.call('runtime.down'))).toMatchObject({ phase });
      expect(driver.calls).not.toContain('down');
      await h.backend.close();
    }
  });

  it('실패하면 error + 한 줄', async () => {
    const driver = fakeDriver(READY);
    driver.fail.down = new Error('stuck');
    const h = await start(driver);
    expect(resultOf(await h.call('runtime.down'))).toMatchObject({
      phase: 'error',
      message: RUNTIME_MESSAGES.downFailed,
    });
    driver.fail.down = new IrisBoxError('runtime', 'VM이 응답하지 않습니다.');
    expect(resultOf(await h.call('runtime.down'))).toMatchObject({
      phase: 'error',
      message: 'VM이 응답하지 않습니다.',
    });
    await h.backend.close();
  });

  it('화면이 열려 있으면 먼저 닫는다', async () => {
    const driver = fakeDriver(READY);
    const screen = fakeScreen();
    const h = await start(driver, { screen });
    expect(resultOf(await h.call('runtime.openScreen'))).toEqual({
      opened: true,
    });
    await h.call('runtime.down');
    expect(screen.closes).toBe(1);
    await h.backend.close();
    expect(screen.closes).toBe(1);
  });
});

describe('runtime.installKakaoTalk', () => {
  it('main이 알려 준 표의 경로만 설치하고, 쓴 표는 다시 쓰지 못한다', async () => {
    const driver = fakeDriver(READY);
    const apkGrants = new ApkGrantTable();
    const base = apkGrants.grant('/picked/base.apk');
    const split = apkGrants.grant('/picked/split_config.arm64.apk');
    const h = await start(driver, { apkGrants });
    const progress = await h.subscribe('runtime.progress');
    const outcome = resultOf(
      await h.call('runtime.installKakaoTalk', { files: [base, split] })
    ) as { status: RuntimeStatus; result: string };
    expect(outcome.result).toBe('installed');
    expect(driver.installOptions).toEqual([{ reinstall: false }]);
    const result = outcome.status;
    expect(result.kakaoTalk).toEqual({
      installed: true,
      version: '25.1.0',
      loggedIn: false,
    });
    expect(driver.installed).toEqual([
      ['/picked/base.apk', '/picked/split_config.arm64.apk'],
    ]);
    expect(h.events(progress)).toEqual(driver.steps.install);
    expect(
      errorOf(await h.call('runtime.installKakaoTalk', { files: [base] }))
    ).toEqual({ code: 'denied', message: RUNTIME_MESSAGES.denied });
    await h.backend.close();
  });

  it('표에 없는 값(경로를 직접 넘긴 것 포함)은 denied이고 드라이버를 부르지 않는다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver, { apkGrants: new ApkGrantTable() });
    expect(
      errorOf(
        await h.call('runtime.installKakaoTalk', {
          files: ['/etc/passwd'],
        })
      ).code
    ).toBe('denied');
    expect(driver.calls).not.toContain('installApk');
    await h.backend.close();
  });

  it('표를 받는 곳이 없으면 모두 denied', async () => {
    const h = await start(fakeDriver(READY));
    expect(
      errorOf(await h.call('runtime.installKakaoTalk', { files: ['g'] })).code
    ).toBe('denied');
    await h.backend.close();
  });

  it('안드로이드가 켜져 있지 않으면 표를 쓰지 않고 runtime 오류', async () => {
    const driver = fakeDriver();
    const apkGrants = new ApkGrantTable();
    const grant = apkGrants.grant('/picked/a.apk');
    const h = await start(driver, { apkGrants });
    expect(
      errorOf(await h.call('runtime.installKakaoTalk', { files: [grant] }))
    ).toEqual({ code: 'runtime', message: RUNTIME_MESSAGES.notReady });
    expect(apkGrants.take([grant])).toEqual(['/picked/a.apk']);
    await h.backend.close();
  });

  it('설치가 실패하면 오류 한 줄 (파일 문제는 input, IrisBoxError는 그 문구, 그 밖은 정해진 문구) — 쓴 표는 지운다', async () => {
    const driver = fakeDriver(READY);
    const apkGrants = new ApkGrantTable();
    const h = await start(driver, { apkGrants });
    driver.fail.install = new IrisBoxError(
      'input',
      'APK가 아닙니다.\n자세한 출력'
    );
    expect(
      errorOf(
        await h.call('runtime.installKakaoTalk', {
          files: [apkGrants.grant('/a.apk')],
        })
      )
    ).toEqual({ code: 'input', message: 'APK가 아닙니다.' });
    driver.fail.install = new IrisBoxError('runtime', '설치에 실패했습니다.');
    expect(
      errorOf(
        await h.call('runtime.installKakaoTalk', {
          files: [apkGrants.grant('/a.apk')],
        })
      )
    ).toEqual({ code: 'runtime', message: '설치에 실패했습니다.' });
    driver.fail.install = new Error('adb: /private/path');
    expect(
      errorOf(
        await h.call('runtime.installKakaoTalk', {
          files: [apkGrants.grant('/a.apk')],
        })
      )
    ).toEqual({ code: 'runtime', message: RUNTIME_MESSAGES.installFailed });
    await h.backend.close();
  });
  it('지우고 다시 설치해야 하면 표를 남겨 두고 needsReinstall, 확인한 뒤 같은 표로 reinstall', async () => {
    const driver = fakeDriver(READY);
    driver.needsReinstall = 'downgrade';
    const apkGrants = new ApkGrantTable();
    const grant = apkGrants.grant('/picked/old.apkm');
    const h = await start(driver, { apkGrants });
    const asked = resultOf(
      await h.call('runtime.installKakaoTalk', { files: [grant] })
    ) as { result: string; reason: string; status: RuntimeStatus };
    expect(asked.result).toBe('needsReinstall');
    expect(asked.reason).toBe('downgrade');
    expect(driver.installed).toEqual([]);
    const done = resultOf(
      await h.call('runtime.installKakaoTalk', {
        files: [grant],
        reinstall: true,
      })
    ) as { result: string; status: RuntimeStatus };
    expect(done.result).toBe('reinstalled');
    expect(done.status.kakaoTalk.installed).toBe(true);
    expect(driver.installOptions).toEqual([
      { reinstall: false },
      { reinstall: true },
    ]);
    expect(driver.installed).toEqual([['/picked/old.apkm']]);
    // 다 쓴 표는 지운다
    expect(
      errorOf(await h.call('runtime.installKakaoTalk', { files: [grant] })).code
    ).toBe('denied');
    await h.backend.close();
  });
});

describe('runtime.inspectKakaoTalk', () => {
  it('표를 지우지 않고 계획을 돌려준다, 꺼져 있거나 표가 없으면 거절', async () => {
    const driver = fakeDriver(READY);
    const apkGrants = new ApkGrantTable();
    const grant = apkGrants.grant('/picked/KakaoTalk.xapk');
    const h = await start(driver, { apkGrants });
    const plan = resultOf(
      await h.call('runtime.inspectKakaoTalk', { files: [grant] })
    );
    expect(plan).toEqual({ ...driver.plan, parts: ['KakaoTalk.xapk'] });
    expect(apkGrants.peek([grant])).toEqual(['/picked/KakaoTalk.xapk']);
    expect(
      errorOf(await h.call('runtime.inspectKakaoTalk', { files: ['nope'] }))
        .code
    ).toBe('denied');
    driver.fail.inspect = new IrisBoxError(
      'input',
      '이 파일은 암호화되어 있어 설치할 수 없습니다.'
    );
    expect(
      errorOf(await h.call('runtime.inspectKakaoTalk', { files: [grant] }))
    ).toEqual({
      code: 'input',
      message: '이 파일은 암호화되어 있어 설치할 수 없습니다.',
    });
    driver.fail.inspect = new Error('boom');
    expect(
      errorOf(await h.call('runtime.inspectKakaoTalk', { files: [grant] }))
    ).toEqual({ code: 'runtime', message: RUNTIME_MESSAGES.inspectFailed });
    driver.current = status();
    expect(
      errorOf(await h.call('runtime.inspectKakaoTalk', { files: [grant] })).code
    ).toBe('runtime');
    await h.backend.close();
  });
});

describe('ApkGrantTable', () => {
  it('같은 표가 두 번이거나 하나라도 모르면 아무것도 지우지 않는다', () => {
    let n = 0;
    const table = new ApkGrantTable(() => `g${++n}`);
    const a = table.grant('/a.apk');
    const b = table.grant('/b.apk');
    expect(table.take([a, a])).toBeUndefined();
    expect(table.take([a, 'nope'])).toBeUndefined();
    expect(table.take([b, a])).toEqual(['/b.apk', '/a.apk']);
    expect(table.take([a])).toBeUndefined();
    expect(noApkGrants.take([a])).toBeUndefined();
    expect(noApkGrants.peek([a])).toBeUndefined();
    const c = table.grant('/c.apk');
    expect(table.peek([c, c])).toBeUndefined();
    expect(table.peek([c])).toEqual(['/c.apk']);
    expect(table.peek([c])).toEqual(['/c.apk']);
  });

  it('기본 표 이름은 겹치지 않는 무작위 값이고 경로를 담지 않는다', () => {
    const table = new ApkGrantTable();
    const a = table.grant('/x/kakao.apk');
    const b = table.grant('/x/kakao.apk');
    expect(a).not.toBe(b);
    expect(a).not.toContain('kakao');
  });
});

describe('runtime.artifacts', () => {
  it('필요한 것과 크기·라이선스·출처·고지, 같은 판이 있는지', async () => {
    const artifacts = fakeArtifacts([spec('qemu'), spec('scrcpy')], {
      scrcpy: { id: 'scrcpy', installed: true, version: '1.0.0' },
    });
    const h = await start(fakeDriver(), { artifacts });
    expect(resultOf(await h.call('runtime.artifacts'))).toEqual({
      artifacts: [
        {
          id: 'qemu',
          version: '1.0.0',
          bytes: 1000,
          license: 'Apache-2.0',
          sourceUrl: 'https://example.invalid/qemu/source',
          notice: 'qemu 고지',
          installed: false,
        },
        {
          id: 'scrcpy',
          version: '1.0.0',
          bytes: 1000,
          license: 'Apache-2.0',
          sourceUrl: 'https://example.invalid/scrcpy/source',
          notice: 'scrcpy 고지',
          installed: true,
        },
      ],
    });
    await h.backend.close();
  });
});

describe('runtime.openScreen', () => {
  it('켜져 있을 때만 열고, 열려 있으면 다시 띄우지 않는다. 창을 닫으면 다시 열 수 있다', async () => {
    const driver = fakeDriver();
    const screen = fakeScreen();
    const h = await start(driver, { screen });
    expect(errorOf(await h.call('runtime.openScreen'))).toEqual({
      code: 'runtime',
      message: RUNTIME_MESSAGES.notReady,
    });
    driver.current = READY;
    expect(resultOf(await h.call('runtime.openScreen'))).toEqual({
      opened: true,
    });
    expect(resultOf(await h.call('runtime.openScreen'))).toEqual({
      opened: true,
    });
    expect(screen.opens).toBe(1);
    screen.closeWindow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await h.call('runtime.openScreen');
    expect(screen.opens).toBe(2);
    // scrcpy 가 비정상으로 끝나도 잊고 경고만 남긴다
    screen.closeWindow(new Error('scrcpy crashed'));
    await h.until(() =>
      h.records.some((r) => r.message === '화면 보기가 끝났습니다')
    );
    await h.call('runtime.openScreen');
    expect(screen.opens).toBe(3);
    await h.backend.close();
    expect(screen.closes).toBe(1);
  });

  it('겹친 열기는 하나만 띄우고, 여는 중에 끝내기가 시작되면 열린 것을 바로 닫는다', async () => {
    const driver = fakeDriver(READY);
    const screen = fakeScreen();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const open = screen.open.bind(screen);
    screen.open = async (d) => {
      await held;
      return open(d);
    };
    const h = await start(driver, { screen });
    const both = Promise.all([
      h.call('runtime.openScreen'),
      h.call('runtime.openScreen'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const closing = h.backend.close();
    release();
    await closing;
    expect(screen.opens).toBe(1);
    expect(screen.closes).toBe(1);
    void both;
  });

  it('scrcpy가 없으면 host 오류', async () => {
    const h = await start(fakeDriver(READY), { screen: fakeScreen(false) });
    expect(errorOf(await h.call('runtime.openScreen')).code).toBe('host');
    await h.backend.close();
  });
});

describe('runtime.log', () => {
  it('줄마다 보내고, Bearer 토큰 모양은 가리고, 길면 자른다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver);
    driver.logLines = [
      'Iris-EX started',
      'Authorization: Bearer abc.def',
      'x'.repeat(MAX_LOG_LINE_CHARS + 10),
    ];
    const id = await h.subscribe('runtime.log', { source: 'iris-ex' });
    await h.until(() => h.ended(id) !== undefined);
    expect(h.events(id)).toEqual([
      { line: 'Iris-EX started' },
      { line: 'Authorization: Bearer ***' },
      { line: 'x'.repeat(MAX_LOG_LINE_CHARS) },
    ]);
    expect(h.ended(id)).toEqual({ t: 'end', id });
    expect(driver.calls).toContain('logs:iris-ex');
    await h.backend.close();
  });

  it('구독을 끊으면 드라이버의 읽기도 멈춘다', async () => {
    const driver = fakeDriver(READY);
    let release!: () => void;
    driver.logsHold = new Promise<void>((resolve) => (release = resolve));
    driver.logLines = ['one', 'two'];
    const h = await start(driver);
    const id = await h.subscribe('runtime.log', { source: 'android' });
    await h.until(() => h.events(id).length === 1);
    h.unsubscribe(id);
    await h.until(() => driver.logSignal?.aborted === true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.events(id)).toEqual([{ line: 'one' }]);
    await h.backend.close();
  });

  it('해지한 뒤에 난 읽기 오류는 보내지 않는다', async () => {
    const driver = fakeDriver(READY);
    let release!: () => void;
    driver.logsHold = new Promise<void>((resolve) => (release = resolve));
    driver.logLines = ['one'];
    driver.failAfterHold = new Error('late');
    const h = await start(driver);
    const id = await h.subscribe('runtime.log', { source: 'android' });
    await h.until(() => h.events(id).length === 1);
    h.unsubscribe(id);
    await h.until(() => driver.logSignal?.aborted === true);
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.ended(id)).toBeUndefined();
    expect(h.records.some((r) => r.level === 'error')).toBe(false);
    await h.backend.close();
  });

  it('읽기가 실패하면 오류와 함께 끝난다', async () => {
    const driver = fakeDriver(READY);
    driver.fail.logs = new IrisBoxError('runtime', 'VM 로그를 열 수 없습니다.');
    const h = await start(driver);
    const id = await h.subscribe('runtime.log', { source: 'vm' });
    await h.until(() => h.ended(id) !== undefined);
    expect(h.ended(id)).toEqual({
      t: 'end',
      id,
      error: { code: 'runtime', message: 'VM 로그를 열 수 없습니다.' },
    });
    await h.backend.close();
  });

  it('드라이버가 없으면 host 오류로 끝난다', async () => {
    const h = await start(null);
    const id = await h.subscribe('runtime.log', { source: 'vm' });
    await h.until(() => h.ended(id) !== undefined);
    expect(h.ended(id)).toMatchObject({ error: { code: 'host' } });
    await h.backend.close();
  });
});

describe('끝낼 때', () => {
  it('stopOnShutdown이 true면 안드로이드를 끈다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver, { stopOnShutdown: async () => true });
    await h.call('runtime.status');
    await h.backend.close();
    expect(driver.calls).toContain('down');
  });

  it('기본(묻지 않음)이나 false면 끄지 않는다', async () => {
    for (const stopOnShutdown of [undefined, () => false]) {
      const driver = fakeDriver(READY);
      const h = await start(driver, { stopOnShutdown });
      await h.call('runtime.status');
      await h.backend.close();
      expect(driver.calls).not.toContain('down');
    }
  });

  it('드라이버를 고른 적이 없으면 끌 것도 없다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver, { stopOnShutdown: () => true });
    await h.backend.close();
    expect(driver.calls).toEqual([]);
  });

  it('끝내는 중에는 켜기·끄기를 받지 않고 화면도 열지 않는다', async () => {
    const lifecycle = new Lifecycle(quiet);
    const driver = fakeDriver(READY);
    const screen = fakeScreen();
    const service = new RuntimeService(
      deps(driver, { screen }),
      new EventBus(),
      quiet,
      new Redactor(),
      lifecycle
    );
    await lifecycle.shutdown();
    await expect(service.up()).rejects.toMatchObject({
      code: 'runtime',
      message: RUNTIME_MESSAGES.closing,
    });
    expect(await service.openScreen()).toEqual({ opened: false });
    expect(screen.opens).toBe(0);
  });
});

describe('실행 중인 것 (activity)', () => {
  it('새로 물으면 이미 켜져 있던 안드로이드도 찾고, 바뀔 때마다 알리고, 중지할 수 있다', async () => {
    // 예전 실행이 남긴 VM 처럼: 이 백엔드가 켜지 않았지만 드라이버는 켜져 있다고 본다
    const driver = fakeDriver(READY);
    const h = await start(driver);
    const seen: unknown[] = [];
    const stop = h.backend.onActivity((activity) => seen.push(activity));
    expect(await h.backend.activity()).toEqual({ android: 'ready', bots: 0 });
    expect(seen).toEqual([{ android: 'ready', bots: 0 }]);

    await h.backend.stopAndroid();
    expect(driver.calls).toContain('down');
    expect(seen.at(-1)).toEqual({ android: 'stopped', bots: 0 });

    stop();
    await h.backend.stopAndroid();
    expect(seen.at(-1)).toEqual({ android: 'stopped', bots: 0 });
    await h.backend.close();
  });

  it('중지는 진행 중인 켜기(첫 부팅)를 기다리지 않는다 — runtime.down은 그동안 거절된다', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    const h = await start(driver);
    void h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    expect(errorOf(await h.call('runtime.down')).message).toBe(
      RUNTIME_MESSAGES.busy
    );
    await h.backend.stopAndroid();
    expect(driver.calls).toContain('down');
    expect(h.records.map((r) => r.message)).toContain(
      '진행 중인 작업을 기다리지 않고 안드로이드를 중지합니다'
    );
    release();
    await h.backend.close();
  });

  it('실행 방식이 없어 상태를 읽지 못하면 null (오류를 던지지 않는다)', async () => {
    const h = await start(null);
    expect(await h.backend.activity()).toEqual({ android: null, bots: 0 });
    await h.backend.close();
  });
});
