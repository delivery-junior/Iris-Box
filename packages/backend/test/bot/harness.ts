// bot 영역 시험의 바탕: 임시 프로젝트 폴더, 가짜 ProcessHost, 기반 부품(가림·로그·이벤트·끝내기).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventPayload } from '@iris-box/contract';
import type { Project } from '@iris-box/studio-core';
import { PROJECT_FILE } from '@iris-box/studio-core';
import {
  BotManager,
  systemNode,
  type BotManagerDeps,
  type BotStatus,
  type ConnectionResolver,
} from '../../src/bot/index.ts';
import { EventBus } from '../../src/events/event-bus.ts';
import { Lifecycle } from '../../src/lifecycle/lifecycle.ts';
import { Logger, type LogRecord } from '../../src/logging/logger.ts';
import { Redactor } from '../../src/logging/redact.ts';
import { MemorySecretStore, rememberSecrets } from '../../src/secrets/index.ts';
import { project } from '../../../studio-core/test/fixtures.ts';
import { memoryFiles } from '../memory-port.ts';
import { FakeHost, type FakeChild } from './fake-process-host.ts';

export const TOKEN = 'iris-token-for-tests-5c4b3a';
export const SCORE_KEY = 'score-key-for-tests-77aa';
export const PROJECT_ID = 'my-bot';

export { project };

/** 임시 프로젝트 폴더. installed 면 node_modules/ 를 만든다 */
export function tempProject(
  options: {
    installed?: boolean;
    lock?: boolean;
    project?: Project | string;
  } = {}
): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-bot-'));
  mkdirSync(join(dir, 'studio'));
  const value = options.project ?? project;
  writeFileSync(
    join(dir, PROJECT_FILE),
    typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  );
  if (options.installed ?? true) mkdirSync(join(dir, 'node_modules'));
  if (options.lock) writeFileSync(join(dir, 'package-lock.json'), '{}');
  return dir;
}

export interface AutoPilot {
  installExit: number | null;
  buildExit: number | null;
  /** 봇이 뜨자마자 ready 를 보낸다 */
  ready: boolean;
  /** 샌드박스가 뜨자마자 ready 를 보낸다 */
  sandboxReady: boolean;
  /** 샌드박스 요청에 답한다 */
  sandboxAnswer: ((input: unknown) => unknown) | null;
  /** reload 에 답한다 */
  reloadAnswer: { ok: boolean; message?: string } | null;
}

const kindOf = (child: FakeChild) => {
  const args = child.spec.args.join(' ');
  if (child.spec.args[0] === '-e') return 'sandbox';
  if (args.includes('dist/index.js')) return 'run';
  if (args.includes('run build')) return 'build';
  return 'install';
};

export function harness(
  options: {
    dir?: string;
    connections?: ConnectionResolver;
    deps?: Partial<BotManagerDeps>;
    pilot?: Partial<AutoPilot>;
    secrets?: Record<string, string>;
  } = {}
) {
  const dir = options.dir ?? tempProject();
  const redactor = new Redactor();
  const records: LogRecord[] = [];
  const logger = new Logger({ clock: () => 5_000, redactor });
  logger.addSink({ write: (record) => void records.push(record) });
  const events = new EventBus();
  const lifecycle = new Lifecycle(logger.for('lifecycle'));
  const host = new FakeHost();
  const { files, written } = memoryFiles();
  const store = new MemorySecretStore(
    options.secrets ?? { [`studio.${PROJECT_ID}.SCORE_API_KEY`]: SCORE_KEY }
  );
  const pilot: AutoPilot = {
    installExit: 0,
    buildExit: 0,
    ready: true,
    sandboxReady: true,
    sandboxAnswer: () => ({
      matched: ['hello'],
      trace: [],
      sends: [],
      codeHandlersRan: false,
    }),
    reloadAnswer: { ok: true },
    ...options.pilot,
  };
  host.onSpawn = (child) => {
    const kind = kindOf(child);
    child.onSend = (message, self) => {
      const m = message as { type: string; id?: number; input?: unknown };
      if (m.type === 'reload' && pilot.reloadAnswer) {
        queueMicrotask(() =>
          self.message({ type: 'reloaded', ...pilot.reloadAnswer })
        );
      }
      if (m.type === 'sandbox' && pilot.sandboxAnswer) {
        const answer = pilot.sandboxAnswer;
        queueMicrotask(() =>
          self.message({
            type: 'sandbox-result',
            id: m.id,
            result: answer(m.input),
          })
        );
      }
    };
    queueMicrotask(() => {
      if (kind === 'install' && pilot.installExit !== null) {
        child.exit(pilot.installExit);
      } else if (kind === 'build' && pilot.buildExit !== null) {
        child.line('stdout', 'tsc');
        child.exit(pilot.buildExit);
      } else if (
        (kind === 'run' && pilot.ready) ||
        (kind === 'sandbox' && pilot.sandboxReady)
      ) {
        child.message({
          type: 'ready',
          runtimeVersion: '0.0.1',
          features: ['hello'],
          codeCommands: [{ names: ['점수'], controller: 'ScoreController' }],
        });
      }
    });
  };
  const connections: ConnectionResolver = options.connections ?? {
    connection: async (profile) =>
      profile === 'local'
        ? { url: 'http://127.0.0.1:9', token: TOKEN, tlsFingerprint: 'AA:BB' }
        : undefined,
  };
  const npmCaches: string[] = [];
  const manager = new BotManager({
    runner: systemNode({
      nodePath: '/opt/node/bin/node',
      platform: 'linux',
      npmCli: '/opt/npm/bin/npm-cli.js',
    }),
    connections,
    processHost: host,
    lifecycle,
    logger,
    redactor,
    events,
    secrets: rememberSecrets(store, redactor),
    projects: {
      resolve: async (id) => (id === PROJECT_ID ? dir : undefined),
    },
    files,
    homeDir: '/home/test',
    npmCache: (home) => npmCaches.push(home),
    clock: () => 5_000,
    baseEnv: {
      PATH: '/usr/bin',
      IRIS_TOKEN: 'parent-token',
      iris_token: 'parent-token-lower',
      IRIS_URL: 'http://parent',
      SCORE_API_KEY: 'from-parent',
      ELECTRON_RUN_AS_NODE: '1',
    },
    timing: {
      readyMs: 40,
      reloadMs: 40,
      sandboxReadyMs: 40,
      sandboxMs: 40,
      stopGraceMs: 10,
    },
    ...options.deps,
  });
  const statuses: BotStatus['state'][] = [];
  events
    .on('bot.statusChanged', PROJECT_ID)
    .subscribe((status) => statuses.push(status.state));
  const lines: EventPayload<'bot.log'>[] = [];
  events.on('bot.log', PROJECT_ID).subscribe((line) => lines.push(line));
  return {
    dir,
    manager,
    npmCaches,
    host,
    pilot,
    events,
    lifecycle,
    redactor,
    records,
    written,
    statuses,
    lines,
    kindOf,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
