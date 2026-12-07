// 점검·상태에 쓰는 짧은 명령(docker info, qemu --version, Windows 의 PowerShell CIM 묻기 …)을 기다리는 방법.
//
// System.capture 는 spawnSync 라 끝날 때까지 이벤트 루프를 막는다. CLI 에서는 괜찮지만, 데스크톱 백엔드(utilityProcess)
// 에서 막히면 그동안 app.ping 같은 다른 요청에 답하지 못한다 — Windows 실행기에서 docker·PowerShell 이 몇 초씩 걸려
// 화면이 백엔드 버전을 15초 안에 받지 못했다. 그래서 백엔드는 ProcessHost 로 띄워 기다리는 이 함수(processCapture)를 쓴다.
// 정해진 시간 안에 끝나지 않는 명령은 끝내고 실패(ok: false)로 본다 — 점검이 끝없이 걸리지 않게.
import type { CaptureResult, ProcessHost, System } from '../api/system.ts';

/** 출력을 받아 오는 명령 실행. 실패해도 던지지 않는다 (System.capture 와 같은 답) */
export type AsyncCapture = (
  cmd: string,
  args: readonly string[]
) => Promise<CaptureResult>;

/** 점검 명령 하나를 기다리는 기본 시간 */
export const PROBE_TIMEOUT_MS = 15_000;
/** 시간이 지난 명령에 정상 종료를 요청한 뒤 강제로 끝내기까지 */
const KILL_GRACE_MS = 1_000;

/** System.capture 를 그대로 쓴다 (CLI·테스트의 기본. 이벤트 루프를 막는다) */
export function syncCapture(sys: Pick<System, 'capture'>): AsyncCapture {
  return async (cmd, args) => sys.capture(cmd, args);
}

/**
 * ProcessHost 로 띄워 기다린다 — 이벤트 루프를 막지 않는다. timeoutMs 안에 끝나지 않으면 끝내고
 * `ok: false` 와 그 까닭을 err 에 담아 돌려준다. 시작하지 못하면(명령 없음) missing.
 */
export function processCapture(
  processes: ProcessHost,
  timeoutMs: number = PROBE_TIMEOUT_MS
): AsyncCapture {
  return async (cmd, args) => {
    const child = processes.spawn({ cmd, args });
    const lines = { stdout: [] as string[], stderr: [] as string[] };
    child.onLine((stream, line) => void lines[stream].push(line));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void child.stop(KILL_GRACE_MS);
    }, timeoutMs);
    const exit = await child.exited;
    clearTimeout(timer);
    const out = lines.stdout.join('\n').trim();
    const err = lines.stderr.join('\n').trim();
    if (timedOut)
      return {
        ok: false,
        out,
        err: `${cmd} 이(가) ${timeoutMs / 1000}초 안에 끝나지 않았습니다.`,
        missing: false,
      };
    return {
      ok: exit.code === 0,
      out,
      err,
      // ProcessHost 는 시작하지 못한 경우를 code·signal 이 모두 null 인 끝으로 알린다
      missing: exit.code === null && exit.signal === null,
    };
  };
}
