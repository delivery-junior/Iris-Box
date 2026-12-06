// 실제 컴퓨터를 건드리는 부분(자식 프로세스, 네트워크, 표준 출력)을 한곳에 모은다 (api/system.ts 의 HostSystem 구현).
// 명령 로직(드라이버, CLI)은 이 객체를 주입받아 쓰므로 테스트에서 가짜로 바꿀 수 있다. lib/system.mjs 를 옮겼다.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { pipeline } from 'node:stream';
import { IrisBoxError } from '../api/errors.ts';
import type {
  ConnectTarget,
  ControlSocket,
  HostSystem,
  SpawnOptions,
} from '../api/system.ts';

/** createSystem 이 읽는 프로세스 정보. 보통 `process` */
export interface ProcessLike {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  arch: string;
  stdin?: NodeJS.ReadableStream & { isTTY?: boolean };
  getuid?: () => number;
  getgid?: () => number;
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
}

/**
 * @param proc 보통 `process`
 * @param root 이 패키지의 최상위 폴더 (compose.yaml, image/ 가 있는 곳)
 */
export function createSystem(proc: ProcessLike, root: string): HostSystem {
  return {
    env: proc.env,
    platform: proc.platform,
    arch: proc.arch,
    root,
    fs,
    isTTY: Boolean(proc.stdin?.isTTY),
    owner: `${proc.getuid?.() ?? 0}:${proc.getgid?.() ?? 0}`,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    fetch: (url, init) => fetch(url, init),
    WebSocket: globalThis.WebSocket,
    stdin: proc.stdin as NodeJS.ReadableStream,
    out: (line) => void proc.stdout.write(`${line}\n`),
    err: (line) => void proc.stderr.write(`${line}\n`),

    run(cmd, args, options?: SpawnOptions) {
      const r = spawnSync(cmd, args, { stdio: 'inherit', ...options });
      if (r.error)
        throw new IrisBoxError(
          'host',
          `${cmd} 를 실행하지 못했습니다: ${r.error.message}`
        );
      return r.status ?? 1;
    },

    capture(cmd, args, options?: SpawnOptions) {
      const r = spawnSync(cmd, args, { encoding: 'utf8', ...options });
      return {
        ok: r.status === 0,
        out: (r.stdout || '').trim(),
        err: (r.stderr || '').trim(),
        missing:
          (r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT',
      };
    },

    pipeFile(file, cmd, args) {
      return new Promise((done) => {
        const child = spawn(cmd, args, {
          stdio: ['pipe', 'inherit', 'inherit'],
        });
        // 파일을 끝까지 읽지 못했으면(지워짐, 권한) 명령이 0 으로 끝나도 실패로 본다 — 덜 넘긴 입력을 성공으로 알리지 않게.
        let unreadable = false;
        const input = fs.createReadStream(file);
        input.on('error', (e: NodeJS.ErrnoException) => {
          // 명령이 먼저 끝나서 난 EPIPE(쓰기 쪽)가 아니라, 파일을 열거나 읽다가 난 오류만
          if (e.syscall === 'open' || e.syscall === 'read') unreadable = true;
        });
        child.on('error', () => {
          done(1);
        });
        child.on('close', (code) => {
          done(unreadable ? 1 : (code ?? 1));
        });
        // 명령이 입력을 다 읽기 전에 끝나면 EPIPE 가 난다. 결과는 종료 코드로 판단하므로 여기서는 삼킨다.
        pipeline(input, child.stdin, () => {});
      });
    },

    spawnDetached(cmd, args, logFile) {
      return new Promise((resolve, reject) => {
        const log = fs.openSync(logFile, 'a');
        const child = spawn(cmd, args, {
          detached: true,
          stdio: ['ignore', log, log],
          windowsHide: true,
        });
        fs.closeSync(log);
        child.once('error', (e) => {
          reject(
            new IrisBoxError(
              'host',
              `${cmd} 를 실행하지 못했습니다: ${e.message}`
            )
          );
        });
        child.once('spawn', () => {
          child.unref();
          resolve(child.pid as number);
        });
      });
    },

    connect(target: ConnectTarget) {
      return new Promise<ControlSocket>((resolve, reject) => {
        const socket =
          typeof target === 'string'
            ? net.connect(target)
            : net.connect(target.port, target.host);
        socket.once('error', reject);
        socket.once('connect', () => {
          socket.off('error', reject);
          resolve(socket);
        });
      });
    },

    isAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },

    kill(pid) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // 이미 끝난 프로세스
      }
    },
  };
}
