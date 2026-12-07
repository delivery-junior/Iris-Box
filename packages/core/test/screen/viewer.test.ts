// 화면 보기: 진짜 scrcpy·adb 를 띄우지 않는다. ProcessHost·드라이버·System 은 모두 가짜.
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  IrisBoxError,
  type AdbLease,
  type ArtifactState,
  type CaptureResult,
  type ChildExit,
  type ChildHandle,
  type ChildSpec,
  type RuntimeDriver,
  type System,
} from '@iris-box/core';
import type { LocalArtifactStore } from '@iris-box/core/artifacts';
import { createScreenViewer } from '@iris-box/core/screen';

function fakeSystem(
  over: { platform?: NodeJS.Platform; onPath?: Partial<CaptureResult> } = {}
) {
  const capture = vi.fn(
    (
      _cmd: string,
      _args: readonly string[],
      _options?: unknown
    ): CaptureResult => ({
      ok: true,
      out: 'scrcpy 5.0.1',
      err: '',
      missing: false,
      ...over.onPath,
    })
  );
  const system = {
    env: { PATH: '/usr/bin', HOME: '/home/test' },
    platform: over.platform ?? 'linux',
    arch: 'x64',
    capture,
  } as unknown as System;
  return { system, capture };
}

function fakeStore(state: Partial<ArtifactState>) {
  return {
    state: vi.fn(async () => ({ id: 'scrcpy', installed: false, ...state })),
  } as unknown as LocalArtifactStore;
}

/** exited 를 테스트가 끝낸다. stop() 은 끝난 것으로 친다 */
function fakeChild() {
  let finish!: (exit: ChildExit) => void;
  const exited = new Promise<ChildExit>((resolve) => {
    finish = resolve;
  });
  const child: ChildHandle = {
    pid: 4242,
    onLine: vi.fn(),
    onMessage: vi.fn(),
    send: vi.fn(),
    exited,
    stop: vi.fn(async () => {
      finish({ code: null, signal: 'SIGTERM' });
      return exited;
    }),
  };
  return { child, finish };
}

function fakeProcesses(child: ChildHandle) {
  const specs: ChildSpec[] = [];
  const spawn = vi.fn((spec: ChildSpec) => {
    specs.push(spec);
    return child;
  });
  return { processes: { spawn }, spawn, specs };
}

function fakeDriver(lease: Partial<Record<keyof AdbLease, unknown>> = {}) {
  const close = vi.fn(async () => undefined);
  const openAdb = vi.fn(async () => ({
    host: '127.0.0.1',
    port: 5555,
    close,
    ...lease,
  }));
  return { driver: { openAdb } as unknown as RuntimeDriver, openAdb, close };
}

async function failure(promise: Promise<unknown>): Promise<IrisBoxError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(IrisBoxError);
  return error as IrisBoxError;
}

describe('ScreenViewer.available', () => {
  it('앱이 받아 둔 scrcpy 가 있으면 PATH 를 보지 않는다', async () => {
    const { system, capture } = fakeSystem();
    const viewer = createScreenViewer({
      system,
      processes: fakeProcesses(fakeChild().child).processes,
      store: fakeStore({ installed: true, path: '/a/scrcpy/5.0.1~00000000' }),
    });
    expect(await viewer.available()).toBe(true);
    expect(capture).not.toHaveBeenCalled();
  });

  it('받아 두지 않았으면 PATH 의 scrcpy 를 찾는다', async () => {
    for (const [store, onPath, expected] of [
      [fakeStore({}), {}, true],
      [fakeStore({ installed: true }), {}, true], // 경로가 없는 상태는 받아 둔 것으로 보지 않는다
      [undefined, {}, true],
      [undefined, { ok: false, missing: true }, false],
      [undefined, { ok: false }, false],
      [fakeStore({}), { ok: true, missing: true }, false],
    ] as const) {
      const { system, capture } = fakeSystem({ onPath });
      const viewer = createScreenViewer({
        system,
        processes: fakeProcesses(fakeChild().child).processes,
        store,
      });
      expect(await viewer.available()).toBe(expected);
      expect(capture).toHaveBeenCalledWith('scrcpy', ['--version']);
    }
  });
});

describe('ScreenViewer.open', () => {
  it('adb 를 127.0.0.1 로 열고 받아 둔 scrcpy 를 그 묶음의 adb 로 띄운다', async () => {
    const { system, capture } = fakeSystem();
    const { child, finish } = fakeChild();
    const { processes, specs } = fakeProcesses(child);
    const { driver, openAdb, close } = fakeDriver({ port: 40123 });
    const path = '/a/scrcpy/5.0.1~00000000';
    const viewer = createScreenViewer({
      system,
      processes,
      store: fakeStore({ installed: true, path }),
      freePort: async () => 41000,
    });
    const session = await viewer.open(driver);
    expect(openAdb).toHaveBeenCalledTimes(1);
    expect(session.pid).toBe(4242);
    expect(specs).toEqual([
      {
        cmd: join(path, 'scrcpy'),
        args: [
          '--tcpip=127.0.0.1:40123',
          '--window-title=Iris-Box 안드로이드 화면',
          '--no-audio',
        ],
        env: {
          PATH: '/usr/bin',
          HOME: '/home/test',
          ADB: join(path, 'adb'),
          ANDROID_ADB_SERVER_PORT: '41000',
        },
      },
    ]);
    expect(close).not.toHaveBeenCalled();
    const adbCalls = () =>
      capture.mock.calls.filter(([cmd]) => cmd === join(path, 'adb'));
    expect(adbCalls()).toEqual([]);
    // 사용자가 scrcpy 창을 닫음 (정상 종료) → 연결을 끊고 이 화면의 adb 서버를 끝낸 뒤 드라이버의 adb 를 닫는다
    finish({ code: 0, signal: null });
    await session.closed;
    expect(close).toHaveBeenCalledTimes(1);
    const env = specs[0]?.env;
    expect(adbCalls()).toEqual([
      [join(path, 'adb'), ['disconnect', '127.0.0.1:40123'], { env }],
      [join(path, 'adb'), ['kill-server'], { env }],
    ]);
    expect(
      Math.max(...capture.mock.invocationCallOrder.slice(-2), 0)
    ).toBeLessThan(close.mock.invocationCallOrder[0] as number);
  });

  it('드라이버가 이 설치의 adb 키를 주면 그 키로만 인증한다 (ADB_VENDOR_KEYS)', async () => {
    const { system } = fakeSystem();
    (system.env as Record<string, string>).ADB_VENDOR_KEYS = '/elsewhere';
    const { processes, specs } = fakeProcesses(fakeChild().child);
    for (const keyFile of ['/home/test/.iris-box/adb/adbkey', 42]) {
      const { driver } = fakeDriver({ keyFile });
      await createScreenViewer({
        system,
        processes,
        freePort: async () => 41001,
      }).open(driver);
    }
    expect(specs.map((s) => s.env?.ADB_VENDOR_KEYS)).toEqual([
      '/home/test/.iris-box/adb/adbkey',
      '/elsewhere', // 문자열이 아니면 쓰지 않는다
    ]);
  });

  it('adb 서버 포트를 고르지 못하면 adb 를 닫고 scrcpy 를 띄우지 않는다', async () => {
    const { driver, close } = fakeDriver();
    const { processes, spawn } = fakeProcesses(fakeChild().child);
    const cause = new Error('EADDRINUSE');
    const error = await failure(
      createScreenViewer({
        system: fakeSystem().system,
        processes,
        freePort: async () => {
          throw cause;
        },
      }).open(driver)
    );
    expect(error.code).toBe('runtime');
    expect(error.cause).toBe(cause);
    expect(close).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('Windows 에서는 .exe 를 쓰고, PATH 의 scrcpy 는 adb 도 PATH 의 것을 쓴다', async () => {
    const win = fakeSystem({ platform: 'win32' });
    const a = fakeProcesses(fakeChild().child);
    await createScreenViewer({
      system: win.system,
      processes: a.processes,
      store: fakeStore({ installed: true, path: 'C:\\scrcpy' }),
      title: '화면',
    }).open(fakeDriver().driver);
    expect(a.specs[0]?.cmd).toBe(join('C:\\scrcpy', 'scrcpy.exe'));
    expect(a.specs[0]?.env?.ADB).toBe(join('C:\\scrcpy', 'adb.exe'));
    expect(a.specs[0]?.args).toContain('--window-title=화면');

    // freePort 를 주지 않으면 실제로 127.0.0.1 의 빈 포트를 고른다
    const plain = fakeSystem();
    const bChild = fakeChild();
    const session = await createScreenViewer({
      system: plain.system,
      processes: fakeProcesses(bChild.child).processes,
    }).open(fakeDriver().driver);
    bChild.finish({ code: 0, signal: null });
    await session.closed;
    const disconnect = plain.capture.mock.calls.find(
      ([, args]) => args[0] === 'disconnect'
    ) as unknown as [string, string[], { env: Record<string, string> }];
    expect(disconnect[0]).toBe('adb');
    expect(disconnect[2].env.ADB).toBeUndefined();
    expect(Number(disconnect[2].env.ANDROID_ADB_SERVER_PORT)).toBeGreaterThan(
      0
    );

    const w = fakeSystem({ platform: 'win32' });
    const wChild = fakeChild();
    const wSession = await createScreenViewer({
      system: w.system,
      processes: fakeProcesses(wChild.child).processes,
      freePort: async () => 41001,
    }).open(fakeDriver().driver);
    wChild.finish({ code: 0, signal: null });
    await wSession.closed;
    expect(w.capture.mock.calls.at(-1)?.[0]).toBe('adb.exe');
  });

  it('scrcpy 가 비정상으로 끝나거나 시작하지 못해도 adb 를 닫는다', async () => {
    for (const exit of [
      { code: 1, signal: null },
      { code: null, signal: 'SIGKILL' },
      { code: null, signal: null }, // 시작하지 못함 (api/system.ts)
    ]) {
      const { child, finish } = fakeChild();
      const { driver, close } = fakeDriver();
      const session = await createScreenViewer({
        system: fakeSystem().system,
        processes: fakeProcesses(child).processes,
      }).open(driver);
      finish(exit);
      await session.closed;
      expect(close).toHaveBeenCalledTimes(1);
    }
  });

  it('close() 는 scrcpy 를 멈추고 adb 가 닫힐 때까지 기다린다 (adb 는 한 번만 닫는다)', async () => {
    const { child } = fakeChild();
    const { driver, close } = fakeDriver();
    const session = await createScreenViewer({
      system: fakeSystem().system,
      processes: fakeProcesses(child).processes,
      graceMs: 1500,
    }).open(driver);
    await session.close();
    expect(child.stop).toHaveBeenCalledWith(1500);
    expect(close).toHaveBeenCalledTimes(1);
    await session.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('scrcpy 가 없으면 adb 를 열지 않는다', async () => {
    const { driver, openAdb } = fakeDriver();
    const error = await failure(
      createScreenViewer({
        system: fakeSystem({ onPath: { ok: false, missing: true } }).system,
        processes: fakeProcesses(fakeChild().child).processes,
      }).open(driver)
    );
    expect(error.code).toBe('host');
    expect(openAdb).not.toHaveBeenCalled();
  });

  it('드라이버가 127.0.0.1 밖에 adb 를 열었으면 쓰지 않고 바로 닫는다', async () => {
    for (const host of [
      '0.0.0.0',
      'localhost',
      '::',
      '192.168.0.2',
      undefined,
    ]) {
      const { driver, close } = fakeDriver({ host });
      const { processes, spawn } = fakeProcesses(fakeChild().child);
      const error = await failure(
        createScreenViewer({ system: fakeSystem().system, processes }).open(
          driver
        )
      );
      expect(error.code).toBe('denied');
      expect(close).toHaveBeenCalledTimes(1);
      expect(spawn).not.toHaveBeenCalled();
    }
  });

  it('포트가 올바르지 않으면 쓰지 않고 바로 닫는다', async () => {
    for (const port of [0, -1, 65536, 1.5, '5555', undefined]) {
      const { driver, close } = fakeDriver({ port });
      const { processes, spawn } = fakeProcesses(fakeChild().child);
      const error = await failure(
        createScreenViewer({ system: fakeSystem().system, processes }).open(
          driver
        )
      );
      expect(error.code).toBe('runtime');
      expect(close).toHaveBeenCalledTimes(1);
      expect(spawn).not.toHaveBeenCalled();
    }
  });

  it('scrcpy 를 띄우지 못하면 adb 를 닫고 알린다', async () => {
    const { driver, close } = fakeDriver();
    const cause = new Error('spawn EACCES');
    const error = await failure(
      createScreenViewer({
        system: fakeSystem().system,
        processes: {
          spawn: () => {
            throw cause;
          },
        },
      }).open(driver)
    );
    expect(error.code).toBe('runtime');
    expect(error.cause).toBe(cause);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('adb 를 닫다가 실패하면 closed 가 그 오류로 끝난다 (기다리는 쪽이 없어도 프로세스를 죽이지 않는다)', async () => {
    const { child, finish } = fakeChild();
    const broken = new Error('adb close failed');
    const { driver } = fakeDriver({
      close: vi.fn(async () => {
        throw broken;
      }),
    });
    const session = await createScreenViewer({
      system: fakeSystem().system,
      processes: fakeProcesses(child).processes,
    }).open(driver);
    finish({ code: 0, signal: null });
    await expect(session.closed).rejects.toBe(broken);
  });
});
