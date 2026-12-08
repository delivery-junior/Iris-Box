import { describe, expect, it } from 'vitest';
// runtime 영역의 Iris-EX 업데이트: 확인 시점·기억, 방식, 받기 + 다시 시작, 시작할 때 자동 업데이트, 트레이용 activity.
import { IrisBoxError, type ArtifactSpec } from '@iris-box/core';
import type {
  IrisUpdateMode,
  IrisUpdateOffer,
  IrisUpdater,
} from '@iris-box/core/driver';
import {
  IRIS_CHECK_INTERVAL_MS,
  IRIS_UPDATE_MESSAGES,
  IrisUpdates,
  RUNTIME_MESSAGES,
  RuntimeModule,
  type IrisExUpdateState,
  type IrisUpdateDeps,
  type RuntimeDeps,
} from '@iris-box/backend/runtime';
import { EventBus } from '../../src/events/event-bus.ts';
import type { SourceLogger } from '../../src/logging/logger.ts';
import {
  READY,
  fakeArtifacts,
  fakeDriver,
  fakeScreen,
  fakeSelector,
  status,
  type FakeDriver,
} from './fakes.ts';
import { errorOf, resultOf, startArea } from './harness.ts';

interface FakeUpdater extends IrisUpdater {
  version: string | null;
  current: IrisUpdateMode;
  offer: IrisUpdateOffer | null;
  checks: number;
  installs: string[];
  checkError?: unknown;
  installError?: unknown;
}

function fakeUpdater(over: Partial<FakeUpdater> = {}): FakeUpdater {
  const u: FakeUpdater = {
    version: '0.3.0',
    current: 'notify',
    offer: { version: '0.3.1', major: false, url: 'https://x/ex-v0.3.1' },
    checks: 0,
    installs: [],
    installed: () => ({ version: u.version, own: u.version === null }),
    mode: () => u.current,
    setMode: (mode) => (u.current = mode),
    async check() {
      u.checks += 1;
      if (u.checkError) throw u.checkError;
      return u.offer;
    },
    async install(version) {
      if (u.installError) throw u.installError;
      u.installs.push(version);
      u.version = version;
      return { version } as ArtifactSpec;
    },
    ...over,
  };
  return u;
}

function start(
  driver: FakeDriver,
  updater: FakeUpdater | null,
  allowed = true
) {
  const value: RuntimeDeps = {
    selector: fakeSelector(driver),
    artifacts: fakeArtifacts(),
    screen: fakeScreen(),
    ...(updater
      ? { irisUpdates: { updater, checksAllowed: async () => allowed } }
      : {}),
  };
  return startArea({ areas: { runtime: RuntimeModule.register(value) } });
}

const state = (frame: Parameters<typeof resultOf>[0]) =>
  resultOf(frame) as IrisExUpdateState;

describe('Iris-EX 업데이트 — runtime 영역', () => {
  it('꽂지 않으면 아직 없는 기능', async () => {
    const h = await start(fakeDriver(), null);
    for (const [method, params] of [
      ['runtime.irisExUpdate', {}],
      ['runtime.setIrisExUpdateMode', { mode: 'auto' }],
      ['runtime.updateIrisEx', { confirm: true, version: '0.3.1' }],
    ] as const)
      expect(errorOf(await h.call(method, params)).code).toBe(
        'not-implemented'
      );
    await h.backend.close();
  });

  it('상태: 처음 물을 때 확인하고, 오래되지 않았으면 다시 묻지 않는다 (refresh 면 바로)', async () => {
    const updater = fakeUpdater();
    const h = await start(fakeDriver(READY), updater);
    const events = await h.subscribe('runtime.irisExUpdateChanged');
    // 실행 중인 판은 상태를 읽은 뒤에 안다
    await h.call('runtime.status');
    expect(state(await h.call('runtime.irisExUpdate'))).toEqual({
      installed: '0.3.0',
      running: '0.1.0',
      latest: { version: '0.3.1', major: false, url: 'https://x/ex-v0.3.1' },
      mode: 'notify',
      checks: true,
    });
    await h.call('runtime.irisExUpdate');
    expect(updater.checks).toBe(1);
    await h.call('runtime.irisExUpdate', { refresh: true });
    expect(updater.checks).toBe(2);
    expect(h.events(events).length).toBeGreaterThan(0);
    expect(await h.backend.activity()).toMatchObject({
      irisExUpdate: '0.3.1',
    });
    await h.backend.close();
  });

  it('확인할 수 없으면(새 버전 확인 꺼짐) 묻지 않는다', async () => {
    const updater = fakeUpdater();
    const h = await start(fakeDriver(), updater, false);
    expect(
      state(await h.call('runtime.irisExUpdate', { refresh: true }))
    ).toEqual({ installed: '0.3.0', mode: 'notify', checks: false });
    expect(updater.checks).toBe(0);
    expect(await h.backend.activity()).toEqual({
      android: 'stopped',
      bots: 0,
    });
    await h.backend.close();
  });

  it('상태를 알리다 실패해도(설정을 읽지 못함) 안드로이드 상태 읽기는 그대로', async () => {
    const value: RuntimeDeps = {
      selector: fakeSelector(fakeDriver(READY)),
      artifacts: fakeArtifacts(),
      screen: fakeScreen(),
      irisUpdates: {
        updater: fakeUpdater(),
        checksAllowed: async () => {
          throw new Error('읽지 못함');
        },
      },
    };
    const h = await startArea({
      areas: { runtime: RuntimeModule.register(value) },
    });
    expect(
      (resultOf(await h.call('runtime.status')) as { phase: string }).phase
    ).toBe('ready');
    await h.backend.close();
  });

  it('확인이 실패하면 한 줄을 남긴다', async () => {
    const updater = fakeUpdater({ checkError: new Error('offline') });
    const h = await start(fakeDriver(), updater);
    expect(state(await h.call('runtime.irisExUpdate')).error).toBe(
      IRIS_UPDATE_MESSAGES.checkFailed
    );
    await h.backend.close();
  });

  it('방식을 바꾼다', async () => {
    const updater = fakeUpdater();
    const h = await start(fakeDriver(), updater);
    expect(
      state(await h.call('runtime.setIrisExUpdateMode', { mode: 'auto' })).mode
    ).toBe('auto');
    expect(updater.current).toBe('auto');
    expect(
      errorOf(await h.call('runtime.setIrisExUpdateMode', { mode: 'x' })).code
    ).toBe('invalid');
    await h.backend.close();
  });

  it('업데이트: 꺼져 있으면 받기만, 받은 판은 더 알리지 않는다', async () => {
    const driver = fakeDriver();
    const updater = fakeUpdater();
    const h = await start(driver, updater);
    await h.call('runtime.irisExUpdate');
    const after = state(
      await h.call('runtime.updateIrisEx', { confirm: true, version: '0.3.1' })
    );
    expect(updater.installs).toEqual(['0.3.1']);
    expect(after.installed).toBe('0.3.1');
    expect(after.latest).toBeUndefined();
    expect(driver.calls).not.toContain('down');
    // 확인 없이·모양이 다른 판은 계약이 거절한다
    for (const params of [
      { version: '0.3.1' },
      { confirm: true, version: 'latest' },
    ])
      expect(errorOf(await h.call('runtime.updateIrisEx', params)).code).toBe(
        'invalid'
      );
    await h.backend.close();
  });

  it('업데이트: 실행 중이면 다시 시작해 적용한다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver, fakeUpdater());
    resultOf(
      await h.call('runtime.updateIrisEx', { confirm: true, version: '0.3.1' })
    );
    expect(driver.calls.filter((c) => c === 'down' || c === 'up')).toEqual([
      'down',
      'up',
    ]);
    await h.backend.close();
  });

  it('업데이트: 받았어도 다시 시작이 실패하면 성공으로 답하지 않는다', async () => {
    const driver = fakeDriver(READY);
    driver.fail.up = new Error('boom');
    const updater = fakeUpdater();
    const h = await start(driver, updater);
    expect(
      errorOf(
        await h.call('runtime.updateIrisEx', {
          confirm: true,
          version: '0.3.1',
        })
      ).message
    ).toBe(IRIS_UPDATE_MESSAGES.restartFailed);
    expect(updater.installs).toEqual(['0.3.1']);
    await h.backend.close();
  });

  it('업데이트가 실패하면 그 한 줄로 답하고 상태에 남긴다', async () => {
    const updater = fakeUpdater({
      installError: new IrisBoxError('download', 'SHA-256이 다릅니다.'),
    });
    const h = await start(fakeDriver(READY), updater);
    await h.call('runtime.irisExUpdate');
    const error = errorOf(
      await h.call('runtime.updateIrisEx', { confirm: true, version: '0.3.1' })
    );
    expect(error.message).toBe('SHA-256이 다릅니다.');
    expect(state(await h.call('runtime.irisExUpdate')).error).toBe(
      'SHA-256이 다릅니다.'
    );
    await h.backend.close();
  });

  it('다시 시작: 끄고 켠다. 끄지 못하면 켜지 않는다', async () => {
    const driver = fakeDriver(READY);
    const h = await start(driver, null);
    expect(
      (
        resultOf(await h.call('runtime.restart', { confirm: true })) as {
          phase: string;
        }
      ).phase
    ).toBe('ready');
    expect(driver.calls.filter((c) => c === 'down' || c === 'up')).toEqual([
      'down',
      'up',
    ]);
    expect(errorOf(await h.call('runtime.restart')).code).toBe('invalid');

    driver.calls.length = 0;
    driver.fail.down = new Error('stuck');
    expect(
      (
        resultOf(await h.call('runtime.restart', { confirm: true })) as {
          phase: string;
        }
      ).phase
    ).toBe('error');
    expect(driver.calls).not.toContain('up');
    await h.backend.close();
  });

  it('시작할 때: 자동이면 큰 변경이 아닌 새 판을 받은 뒤 준비한다', async () => {
    const driver = fakeDriver(status());
    const updater = fakeUpdater({ current: 'auto' });
    const order: string[] = [];
    const install = updater.install.bind(updater);
    updater.install = async (version) => {
      order.push(`install ${version}`);
      return install(version);
    };
    const prepare = driver.prepare.bind(driver);
    driver.prepare = async (onProgress) => {
      order.push('prepare');
      return prepare(onProgress);
    };
    const h = await start(driver, updater);
    resultOf(await h.call('runtime.up'));
    expect(order).toEqual(['install 0.3.1', 'prepare']);
    expect(h.records.map((r) => r.message)).toContain(
      'Iris-EX를 자동으로 업데이트했습니다'
    );
    await h.backend.close();
  });

  it('시작할 때: 알림만·큰 변경·받기 실패면 받지 않거나 지금 판으로 켠다', async () => {
    for (const updater of [
      fakeUpdater(),
      fakeUpdater({
        current: 'auto',
        offer: { version: '1.0.0', major: true, url: 'https://x' },
      }),
      fakeUpdater({ current: 'auto', offer: null }),
      fakeUpdater({ current: 'auto', installError: new Error('boom') }),
    ]) {
      const driver = fakeDriver(status());
      const h = await start(driver, updater);
      expect(
        (resultOf(await h.call('runtime.up')) as { phase: string }).phase
      ).toBe('ready');
      expect(updater.installs).toEqual([]);
      await h.backend.close();
    }
  });

  it('시작할 때: 확인 여부를 읽지 못해도 지금 판으로 켠다', async () => {
    const updater = fakeUpdater({ current: 'auto' });
    const h = await startArea({
      areas: {
        runtime: RuntimeModule.register({
          selector: fakeSelector(fakeDriver(status())),
          artifacts: fakeArtifacts(),
          screen: fakeScreen(),
          irisUpdates: {
            updater,
            checksAllowed: async () => {
              throw new Error('settings');
            },
          },
        }),
      },
    });
    expect(
      (resultOf(await h.call('runtime.up')) as { phase: string }).phase
    ).toBe('ready');
    expect(updater.installs).toEqual([]);
    expect(h.records.map((r) => r.message)).toContain(
      '시작 전 Iris-EX 업데이트 확인을 건너뜁니다'
    );
    await h.backend.close();
  });

  it('바쁜 동안 업데이트는 거절된다', async () => {
    const driver = fakeDriver();
    let release!: () => void;
    driver.hold = new Promise<void>((resolve) => (release = resolve));
    const h = await start(driver, fakeUpdater());
    void h.call('runtime.up');
    await h.until(() => driver.calls.includes('up'));
    expect(
      errorOf(
        await h.call('runtime.updateIrisEx', {
          confirm: true,
          version: '0.3.1',
        })
      ).message
    ).toBe(RUNTIME_MESSAGES.busy);
    release();
    await h.backend.close();
  });
});

describe('IrisUpdates', () => {
  const quiet: SourceLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
  const make = (updater: FakeUpdater, now: () => number) => {
    const deps: IrisUpdateDeps = { updater, checksAllowed: async () => true };
    return new IrisUpdates(deps, new EventBus(), quiet, () => undefined, now);
  };

  it('겹친 확인은 하나를 기다리고, 시간이 지나면 다시 묻는다', async () => {
    const updater = fakeUpdater();
    let time = 0;
    const iris = make(updater, () => time);
    await Promise.all([iris.refresh(), iris.refresh()]);
    expect(updater.checks).toBe(1);
    time = IRIS_CHECK_INTERVAL_MS - 1;
    await iris.refresh();
    expect(updater.checks).toBe(1);
    time = IRIS_CHECK_INTERVAL_MS;
    await iris.refresh();
    expect(updater.checks).toBe(2);
  });

  it('다음에 쓸 판보다 높을 때만 알린다 (앱 업데이트로 고정 판이 올라간 뒤 등)', async () => {
    const updater = fakeUpdater();
    const iris = make(updater, () => 0);
    expect((await iris.refresh()).latest?.version).toBe('0.3.1');
    updater.version = '0.3.2';
    expect((await iris.snapshot()).latest).toBeUndefined();
    updater.version = 'custom';
    expect((await iris.snapshot()).latest).toBeUndefined();
  });

  it('사용자가 고른 APK 면 새 판을 알리지 않는다. IrisBoxError 가 아닌 실패는 정해진 한 줄', async () => {
    const updater = fakeUpdater({ version: null });
    const iris = make(updater, () => 0);
    expect((await iris.refresh()).latest).toBeUndefined();
    updater.installError = new Error('boom');
    await expect(iris.install('0.3.1')).rejects.toThrow('boom');
    expect((await iris.snapshot()).error).toBe(
      IRIS_UPDATE_MESSAGES.updateFailed
    );
  });
});
