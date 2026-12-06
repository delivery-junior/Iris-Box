// 실제 컴퓨터를 건드리는 부분(자식 프로세스, 네트워크, 표준 출력)을 한곳에 모은다.
// 명령 로직(lib/cli.mjs, lib/doctor.mjs)은 이 객체를 주입받아 쓰므로 테스트에서 가짜로 바꿀 수 있다.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { pipeline } from 'node:stream';
import { CliError } from './errors.mjs';

/**
 * @param {{ env: Record<string, string | undefined>, platform: string, arch: string,
 *   stdin?: NodeJS.ReadableStream & { isTTY?: boolean }, getuid?: () => number, getgid?: () => number,
 *   stdout: { write(s: string): unknown }, stderr: { write(s: string): unknown } }} proc 보통 `process`
 * @param {string} root 이 패키지의 최상위 폴더 (compose.yaml, image/ 가 있는 곳)
 */
export function createSystem(proc, root) {
  return {
    env: proc.env,
    platform: proc.platform,
    arch: proc.arch,
    root,
    fs,
    /** 표준 입력이 터미널인가 (`docker exec -it` 를 쓸 수 있는가) */
    isTTY: Boolean(proc.stdin?.isTTY),
    /** 새로 만든 파일의 주인으로 쓸 "uid:gid". uid 개념이 없는 운영체제(Windows)에서는 0:0 */
    owner: `${proc.getuid?.() ?? 0}:${proc.getgid?.() ?? 0}`,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    fetch: (url, init) => fetch(url, init),
    WebSocket: globalThis.WebSocket,
    stdin: proc.stdin,
    out: (line) => void proc.stdout.write(`${line}\n`),
    err: (line) => void proc.stderr.write(`${line}\n`),

    /** 화면에 그대로 내보내며 실행하고 종료 코드를 돌려준다. 실행 자체를 못 하면 CliError. */
    run(cmd, args, opts) {
      const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
      if (r.error) throw new CliError(`${cmd} 를 실행하지 못했습니다: ${r.error.message}`);
      return r.status ?? 1;
    },

    /** 출력을 받아 온다. 실패해도 던지지 않는다 (missing: 명령 자체가 없음). */
    capture(cmd, args, opts) {
      const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
      return {
        ok: r.status === 0,
        out: (r.stdout || '').trim(),
        err: (r.stderr || '').trim(),
        missing: r.error?.code === 'ENOENT',
      };
    },

    /** 파일 내용을 명령의 표준 입력으로 흘려 넣고 종료 코드를 돌려준다. */
    pipeFile(file, cmd, args) {
      return new Promise((done) => {
        const child = spawn(cmd, args, { stdio: ['pipe', 'inherit', 'inherit'] });
        child.on('error', () => done(1));
        child.on('close', (code) => done(code ?? 1));
        // 명령이 입력을 다 읽기 전에 끝나면 EPIPE 가 난다. 결과는 종료 코드로 판단하므로 여기서는 삼킨다.
        pipeline(fs.createReadStream(file), child.stdin, () => {});
      });
    },

    /**
     * 이 명령이 끝난 뒤에도 계속 도는 프로세스를 띄우고 pid 를 돌려준다 (vm 드라이버의 QEMU).
     * 표준 출력·오류는 logFile 에 이어 붙인다. 실행 자체를 못 하면 CliError.
     */
    spawnDetached(cmd, args, logFile) {
      return new Promise((resolve, reject) => {
        const log = fs.openSync(logFile, 'a');
        const child = spawn(cmd, args, { detached: true, stdio: ['ignore', log, log], windowsHide: true });
        fs.closeSync(log);
        child.once('error', (e) => reject(new CliError(`${cmd} 를 실행하지 못했습니다: ${e.message}`)));
        child.once('spawn', () => {
          child.unref();
          resolve(child.pid);
        });
      });
    },

    /** 유닉스 소켓 경로(문자열) 또는 { host, port } 에 붙는다. 붙지 못하면 reject. */
    connect(target) {
      return new Promise((resolve, reject) => {
        const socket = net.connect(target);
        socket.once('error', reject);
        socket.once('connect', () => {
          socket.off('error', reject);
          resolve(socket);
        });
      });
    },

    /** 그 pid 의 (내가 띄운) 프로세스가 살아 있는가 */
    isAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },

    /** 강제로 끝낸다. 이미 없으면 아무 일도 하지 않는다. */
    kill(pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // 이미 끝난 프로세스
      }
    },
  };
}
