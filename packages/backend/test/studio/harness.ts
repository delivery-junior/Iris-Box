// studio 영역 시험의 바탕: 임시 폴더(고르기 창의 표 하나), 프로젝트 목록, 가짜 봇·시험 전송.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { CodeCommand, Feature, SandboxInput } from '@iris-box/studio-core';
import { featureFile } from '@iris-box/studio-core';
import { AllowedHostsAcks } from '../../src/bot/allowed-hosts.ts';
import type { LogRecord } from '../../src/logging/index.ts';
import { Logger } from '../../src/logging/logger.ts';
import { Redactor } from '../../src/logging/redact.ts';
import {
  ProjectRegistry,
  StudioService,
  type StudioBots,
  type StudioDeps,
  type TestSendRequest,
} from '../../src/studio/index.ts';
import { memoryFiles } from '../memory-port.ts';

export const GRANT = 'grant-1';
export const HOME = '/home/test';

export interface FakeBots extends StudioBots {
  acks: AllowedHostsAcks;
  calls: string[];
  reloadResult: boolean;
  commands: CodeCommand[];
  hosts: string[] | undefined;
  sandboxInputs: SandboxInput[];
}

export function fakeBots(): FakeBots {
  const calls: string[] = [];
  const bots: FakeBots = {
    acks: new AllowedHostsAcks(memoryFiles().files, '/home/test'),
    calls,
    reloadResult: true,
    commands: [],
    hosts: ['127.0.0.1'],
    sandboxInputs: [],
    async reload(projectId: string, reason: string) {
      calls.push(`reload:${projectId}:${reason}`);
      return bots.reloadResult;
    },
    codeCommands: () => bots.commands,
    async codeChanged(projectId: string) {
      calls.push(`codeChanged:${projectId}`);
    },
    markRestartPending(projectId: string) {
      calls.push(`restartPending:${projectId}`);
    },
    async sandbox(_projectId: string, input: SandboxInput) {
      bots.sandboxInputs.push(input);
      return { matched: [], trace: [], sends: [], codeHandlersRan: false };
    },
    irisHosts: async () => bots.hosts,
  };
  return bots;
}

export function studioHarness(options: { deps?: Partial<StudioDeps> } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'iris-box-studio-'));
  const dir = join(root, 'my-bot');
  mkdirSync(dir);
  const { files, written } = memoryFiles();
  const registry = new ProjectRegistry(files, HOME);
  const bots = fakeBots();
  const sent: TestSendRequest[] = [];
  const records: LogRecord[] = [];
  const logger = new Logger({ clock: () => 0, redactor: new Redactor() });
  logger.addSink({ write: (record) => void records.push(record) });
  let now = Date.UTC(2026, 11, 7, 1, 2, 3);
  const grants = new Map([[GRANT, dir]]);
  const service = new StudioService({
    registry,
    bots,
    testSender: {
      async sendTest(request) {
        sent.push(request);
        return { delivered: true };
      },
    },
    resolveDirGrant: (grant) => grants.get(grant),
    clock: () => now,
    log: logger.for('studio'),
    runtimeVersion: '0.0.1',
    ...options.deps,
  });
  return {
    root,
    dir,
    service,
    registry,
    bots,
    sent,
    records,
    written,
    grants,
    tick: (ms = 1_000) => (now += ms),
    /** 새 프로젝트를 만들고 그 id */
    async create(name = '우리 방 봇', profile = 'local') {
      const { projectId } = await service.createProject({
        dir: GRANT,
        name,
        connectionProfile: profile,
      });
      return projectId;
    },
    read: (path: string) => readFileSync(join(dir, path), 'utf8'),
    write: (path: string, text: string) => {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    },
    /** 기능 원본을 Studio 를 거치지 않고 쓴다 */
    writeFeature: (
      feature: Feature | Record<string, unknown>,
      name?: string
    ) => {
      const path = name
        ? `studio/features/${name}`
        : featureFile((feature as Feature).id);
      mkdirSync(join(dir, 'studio', 'features'), { recursive: true });
      writeFileSync(join(dir, path), JSON.stringify(feature, null, 2));
    },
    /** 프로젝트 폴더의 모든 파일 (경로 → 글자) */
    snapshot(): Map<string, string> {
      const out = new Map<string, string>();
      const walk = (at: string) => {
        for (const name of readdirSync(at)) {
          const full = join(at, name);
          if (statSync(full).isDirectory()) walk(full);
          else
            out.set(
              relative(dir, full).split('\\').join('/'),
              readFileSync(full, 'utf8')
            );
        }
      };
      walk(dir);
      return out;
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
