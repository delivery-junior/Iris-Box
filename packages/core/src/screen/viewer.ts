// ScreenViewer 구현: scrcpy 를 별도 창으로 띄운다.
//
// adb 를 어떻게 여는지(어느 포트를 어떻게 넘기는지)는 드라이버의 openAdb() 가 정한다 — 이 파일은 그 결과가 정말
// 127.0.0.1 인지 확인하고, scrcpy 가 끝나면(정상·비정상·시작 실패 모두) 그 adb 를 닫는 것만 맡는다.
// scrcpy 가 쓰는 adb 서버는 이 화면 전용 포트에 띄우고, 끝나면 adb disconnect → kill-server 로 함께 끝낸다.
// docs/ARCHITECTURE.md 6장 "앱이 말없이 하지 않는 일": adb 는 scrcpy 를 보는 동안만 127.0.0.1.
import { join } from 'node:path';
import type { RuntimeDriver } from '../api/driver.ts';
import { IrisBoxError } from '../api/errors.ts';
import type { ScreenSession, ScreenViewer } from '../api/screen.ts';
import type { ChildHandle, ProcessHost, System } from '../api/system.ts';
import type { LocalArtifactStore } from '../artifacts/store.ts';
import { freeLoopbackPort } from '../driver/loopback.ts';

export interface ScreenViewerOptions {
  system: System;
  processes: ProcessHost;
  /** 앱이 받아 둔 scrcpy. 없거나 설치되지 않았으면 PATH 의 scrcpy 를 찾는다 */
  store?: LocalArtifactStore;
  /** scrcpy 창 제목 */
  title?: string;
  /** close() 가 scrcpy 에 정상 종료를 요청한 뒤 강제로 끝내기까지 기다리는 시간 */
  graceMs?: number;
  /** 이 화면만 쓰는 adb 서버의 포트를 고른다 (기본: 127.0.0.1 의 빈 포트) */
  freePort?: () => Promise<number>;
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
        'scrcpy를 찾지 못했습니다. 초기 설정에서 다운로드하거나 직접 설치해 주세요.'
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
        `adb를 127.0.0.1 밖(${String(host)})에 연 실행 방식은 사용하지 않습니다`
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
        `실행 방식이 알려 준 adb 포트가 올바르지 않습니다: ${String(port)}`
      );
    }

    // scrcpy 가 띄우는 adb 서버를 이 화면만 쓰는 포트에 둔다. 사용자가 따로 쓰는 adb 서버(기본 5037)를 건드리지 않고,
    // 끝나면 그 서버까지 끝내서 화면을 닫은 뒤에 adb 가 아무 포트도 듣고 있지 않게 한다.
    let serverPort: number;
    try {
      serverPort = await (options.freePort ?? freeLoopbackPort)();
    } catch (error) {
      await release();
      throw new IrisBoxError('runtime', 'adb 서버 포트를 선택하지 못했습니다', {
        cause: error,
      });
    }
    const adb = scrcpy.adb ?? `adb${exe}`;
    // 드라이버가 이 설치의 adb 키를 주면 그 키로 인증한다 (사용자가 따로 둔 ADB_VENDOR_KEYS 대신)
    const { keyFile } = lease as { keyFile?: unknown };
    const env: Record<string, string | undefined> = {
      ...system.env,
      ...(scrcpy.adb ? { ADB: scrcpy.adb } : {}),
      ANDROID_ADB_SERVER_PORT: String(serverPort),
    };
    if (typeof keyFile === 'string') env.ADB_VENDOR_KEYS = keyFile;
    // 연결을 끊고(adb disconnect) 이 화면의 adb 서버를 끝낸 뒤 드라이버의 adb 를 닫는다. 앞의 둘은 실패해도 넘어간다
    const finish = async (): Promise<void> => {
      system.capture(adb, ['disconnect', `127.0.0.1:${port}`], { env });
      system.capture(adb, ['kill-server'], { env });
      await release();
    };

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
        env,
      });
    } catch (error) {
      await release();
      throw new IrisBoxError('runtime', 'scrcpy를 시작하지 못했습니다', {
        cause: error,
      });
    }

    // 어떻게 끝나든 adb 를 닫는다. 시작하지 못한 경우도 exited 로 온다 (api/system.ts)
    const closed = child.exited.then(finish);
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
