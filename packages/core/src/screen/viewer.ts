// ScreenViewer 구현: scrcpy 를 별도 창으로 띄운다.
//
// adb 를 어떻게 여는지(어느 포트를 어떻게 넘기는지)는 드라이버의 openAdb() 가 정한다 — 이 파일은 그 결과가 정말
// 127.0.0.1 인지 확인하고, scrcpy 가 끝나면(정상·비정상·시작 실패 모두) 그 adb 를 닫는 것만 맡는다.
// docs/ARCHITECTURE.md 6장 "앱이 말없이 하지 않는 일": adb 는 scrcpy 를 보는 동안만 127.0.0.1.
import { join } from 'node:path';
import type { RuntimeDriver } from '../api/driver.ts';
import { IrisBoxError } from '../api/errors.ts';
import type { ScreenSession, ScreenViewer } from '../api/screen.ts';
import type { ChildHandle, ProcessHost, System } from '../api/system.ts';
import type { LocalArtifactStore } from '../artifacts/store.ts';

export interface ScreenViewerOptions {
  system: System;
  processes: ProcessHost;
  /** 앱이 받아 둔 scrcpy. 없거나 설치되지 않았으면 PATH 의 scrcpy 를 찾는다 */
  store?: LocalArtifactStore;
  /** scrcpy 창 제목 */
  title?: string;
  /** close() 가 scrcpy 에 정상 종료를 요청한 뒤 강제로 끝내기까지 기다리는 시간 */
  graceMs?: number;
}

interface Scrcpy {
  cmd: string;
  /** 받아 둔 묶음의 adb. scrcpy 는 환경 변수 ADB 로 쓸 adb 를 고른다 */
  adb?: string;
}

const DEFAULT_TITLE = 'Iris-Box 안드로이드 화면';

export function createScreenViewer(options: ScreenViewerOptions): ScreenViewer {
  const { system, processes } = options;
  const exe = system.platform === 'win32' ? '.exe' : '';

  async function locate(): Promise<Scrcpy | undefined> {
    const installed = await options.store?.state('scrcpy');
    if (installed?.installed && installed.path)
      return {
        cmd: join(installed.path, `scrcpy${exe}`),
        adb: join(installed.path, `adb${exe}`),
      };
    const probe = system.capture('scrcpy', ['--version']);
    return probe.ok && !probe.missing ? { cmd: 'scrcpy' } : undefined;
  }

  async function available(): Promise<boolean> {
    return (await locate()) !== undefined;
  }

  async function open(driver: RuntimeDriver): Promise<ScreenSession> {
    const scrcpy = await locate();
    if (!scrcpy)
      throw new IrisBoxError(
        'host',
        'scrcpy 를 찾지 못했습니다. 처음 설정에서 받거나 직접 설치해 주세요.'
      );

    const lease = await driver.openAdb();
    let released: Promise<void> | undefined;
    const release = (): Promise<void> => (released ??= lease.close());

    // 형은 127.0.0.1 이지만 드라이버가 실제로 무엇을 돌려줬는지 다시 본다. 다르면 쓰지 않고 바로 닫는다
    const { host, port } = lease as { host: unknown; port: unknown };
    if (host !== '127.0.0.1') {
      await release();
      throw new IrisBoxError(
        'denied',
        `adb 를 127.0.0.1 밖(${String(host)})에 연 드라이버는 쓰지 않습니다`
      );
    }
    if (
      typeof port !== 'number' ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      await release();
      throw new IrisBoxError(
        'runtime',
        `드라이버가 준 adb 포트가 올바르지 않습니다: ${String(port)}`
      );
    }

    let child: ChildHandle;
    try {
      child = processes.spawn({
        cmd: scrcpy.cmd,
        // --tcpip=<주소> : scrcpy 가 그 주소로 adb connect 한 뒤 화면을 연다. 사용자 입력은 넣지 않는다
        args: [
          `--tcpip=127.0.0.1:${port}`,
          `--window-title=${options.title ?? DEFAULT_TITLE}`,
          // 로그인에는 소리가 필요 없다. 소리를 가져오지 않으면 안드로이드 쪽 오디오 캡처도 시도하지 않는다
          '--no-audio',
        ],
        env: scrcpy.adb ? { ...system.env, ADB: scrcpy.adb } : undefined,
      });
    } catch (error) {
      await release();
      throw new IrisBoxError('runtime', 'scrcpy 를 시작하지 못했습니다', {
        cause: error,
      });
    }

    // 어떻게 끝나든 adb 를 닫는다. 시작하지 못한 경우도 exited 로 온다 (api/system.ts)
    const closed = child.exited.then(release);
    // adb 를 닫다가 난 오류는 closed 를 기다리는 쪽이 받는다. 아무도 기다리지 않아도 프로세스를 죽이지 않게 표시만 해 둔다
    closed.catch(() => undefined);
    const running = child;
    return {
      pid: running.pid,
      closed,
      async close(): Promise<void> {
        await running.stop(options.graceMs);
        await closed;
      },
    };
  }

  return { available, open };
}
