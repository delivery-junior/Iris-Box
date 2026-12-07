// 시험용 진짜 ProcessHost: node:child_process 로 띄운다 (core 의 진짜 구현은 아직 없다 — WP-01).
// 봇 영역의 통합 시험이 `node` 자신으로 만든 가짜 봇·가짜 npm 을 띄울 때 쓴다.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { ChildExit, ProcessHost } from '@iris-box/core';

export function nodeProcessHost(): ProcessHost {
  return {
    spawn(spec) {
      const child = spawn(spec.cmd, [...spec.args], {
        cwd: spec.cwd,
        env: spec.env,
        stdio: spec.ipc
          ? ['ignore', 'pipe', 'pipe', 'ipc']
          : ['ignore', 'pipe', 'pipe'],
      });
      const lineListeners: ((s: 'stdout' | 'stderr', l: string) => void)[] = [];
      const messageListeners: ((m: unknown) => void)[] = [];
      for (const stream of ['stdout', 'stderr'] as const) {
        createInterface({ input: child[stream] as Readable }).on(
          'line',
          (line) => {
            for (const listener of lineListeners) listener(stream, line);
          }
        );
      }
      child.on('message', (message) => {
        for (const listener of messageListeners) listener(message);
      });
      const exited = new Promise<ChildExit>((resolve) => {
        child.on('close', (code, signal) => resolve({ code, signal }));
        child.on('error', () => resolve({ code: null, signal: null }));
      });
      return {
        pid: child.pid,
        exited,
        onLine: (listener) => void lineListeners.push(listener),
        onMessage: (listener) => void messageListeners.push(listener),
        send(message) {
          if (!child.connected) throw new Error('IPC 가 닫혔습니다');
          child.send(message as never);
        },
        stop(graceMs = 5_000) {
          child.kill('SIGTERM');
          const timer = setTimeout(() => child.kill('SIGKILL'), graceMs);
          return exited.finally(() => clearTimeout(timer));
        },
      };
    },
  };
}
