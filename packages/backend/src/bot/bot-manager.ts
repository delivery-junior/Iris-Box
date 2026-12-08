// 사용자 봇 프로세스와 샌드박스 전용 프로세스 (docs/STUDIO.md 5.2 · 5.5, docs/ARCHITECTURE.md "사용자 봇은 항상 별도 프로세스").
//
// 상태: stopped → installing(node_modules 가 없을 때만) → starting(빌드 + 실행) → running(런타임이 ready 를 보고) ⇄ stopping,
// 그리고 crashed. 죽어도 다시 띄우지 않는다. 사용자가 다시 시작을 누른다.
//
// 지키는 것:
// - 자식은 모두 ChildSupervisor 로 띄운다 (끝낼 때 SHUTDOWN_ORDER.bot 순서로 정리, 출력 줄은 가린 뒤 받음).
// - 비밀값(Iris 토큰, 프로젝트의 비밀값)은 실행 단계의 환경 변수로만 넘긴다. 설치·빌드 단계에는 넘기지 않는다
//   (의존성의 설치 스크립트가 토큰을 보지 못하게). 파일에 쓰지 않는다.
// - 정지: shutdown 메시지 → 5초 → 종료 신호 → 5초 → 강제 종료.
// - 봇이 IPC 로 보낸 값은 믿지 않는다 (bot-messages.ts 가 모양을 확인하고 자른다).
// - 샌드박스 전용 프로세스에는 Iris 주소·토큰을 주지 않는다. 런타임의 startSandbox 는 보내지 않고 기록만 한다.
import { join } from 'node:path';
import {
  IrisBoxError,
  type ChildExit,
  type ChildHandle,
  type ChildSpec,
  type ProcessHost,
  type SecretStore,
} from '@iris-box/core';
import { ensureNpmCache, withAppNpm } from '@iris-box/core/host';
import type { EventPayload, MethodOutput } from '@iris-box/contract';
import {
  BOT_ENV,
  GENERATED_IMPORTS,
  type CodeCommand,
  type SandboxInput,
  type SandboxResult,
  type ToBot,
} from '@iris-box/studio-core';
import { concat, defer, from, type Observable } from 'rxjs';
import type { BackendFiles } from '../config/files.ts';
import type { EventBus } from '../events/event-bus.ts';
import type { ProjectDirectory } from '../foundation.ts';
import { SHUTDOWN_ORDER, type Lifecycle } from '../lifecycle/lifecycle.ts';
import {
  ChildSupervisor,
  type StopPlan,
  type SupervisedChild,
} from '../lifecycle/supervisor.ts';
import type { Logger, SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import { nodeProjectFs, type ProjectFs } from '../studio/project-fs.ts';
import { ProjectFiles } from '../studio/project-files.ts';
import { loadProject, type Project } from '../studio/project-model.ts';
import {
  LIMITS,
  botMessageOf,
  clipText,
  type BotMessage,
} from './bot-messages.ts';
import { AllowedHostsAcks } from './allowed-hosts.ts';
import { withNodeFirst, type NodeRunner } from './node-runner.ts';
import {
  NPM_FAILURE_LINES,
  npmFailure,
  npmFailureHint,
} from './npm-failure.ts';

export type BotStatus = MethodOutput<'bot.status'>;
export type BotLogLine = EventPayload<'bot.log'>;
type BotState = BotStatus['state'];

/** Iris 접속 정보 (토큰 포함). 구현은 iris 영역(WP-08)의 접속 정보 저장소다 */
export interface BotConnection {
  url: string;
  token?: string;
  tlsFingerprint?: string;
}

export interface ConnectionResolver {
  /** 프로젝트의 connection.profile 이름으로. 모르면 undefined */
  connection(profileId: string): Promise<BotConnection | undefined>;
}

/** studio 영역이 봇에 바라는 것 */
export interface BotLink {
  /** 떠 있는 봇(과 샌드박스)에 원본을 다시 읽게 한다. 봇이 받아들였으면 true */
  reload(
    projectId: string,
    reason: 'features' | 'rooms' | 'project'
  ): Promise<boolean>;
  /** 봇이 마지막으로 보고한 손코드 명령 */
  codeCommands(projectId: string): CodeCommand[];
  /** 생성 코드가 바뀌었다: 다음 샌드박스는 다시 빌드하고, 떠 있는 봇에는 "다시 시작해야 반영" 을 표시한다 */
  codeChanged(projectId: string): Promise<void>;
  /** 구조가 바뀌어 다시 시작해야 반영되는 변경이 있다 */
  markRestartPending(projectId: string): void;
  sandbox(projectId: string, input: SandboxInput): Promise<SandboxResult>;
}

export const BOT_MESSAGES = {
  noProject: '프로젝트를 찾을 수 없습니다.',
  badProject:
    '프로젝트 설정(studio/project.json)에 오류가 있어 시작하지 않습니다. Studio의 설정 화면에서 수정해 주세요.',
  allowedHostsUnconfirmed:
    '이 프로젝트에는 사설망 허용 주소가 있습니다. 설정 → 허용 주소에서 목록을 확인한 뒤 시작할 수 있습니다.',
  noConnection: (profile: string) =>
    `연결 정보 "${profile}"를 찾을 수 없습니다. 설정에서 Iris 연결을 먼저 저장해 주세요.`,
  installFailed: (line: string) => `의존성을 설치하지 못했습니다. ${line}`,
  buildFailed: (line: string) => `빌드에 실패했습니다. ${line}`,
  exited: (code: number | null) =>
    code === null
      ? '봇이 신호를 받아 종료되었습니다.'
      : `봇이 종료되었습니다 (종료 코드 ${String(code)}).`,
  startFailed: '봇을 시작하지 못했습니다. 백엔드 로그를 확인해 주세요.',
  notReady:
    '봇은 실행 중이지만 Studio 런타임이 시작되지 않았습니다. app.ts에 studio.start()가 있는지 확인하세요.',
  reloadFailed: (message: string) =>
    `[Studio] 바뀐 내용을 반영하지 못해 이전 내용을 계속 사용합니다: ${message}`,
  sandboxNotInstalled:
    '아직 의존성이 설치되지 않았습니다. 봇을 한 번 시작해 설치한 뒤 테스트해 주세요.',
  sandboxBusy: '봇을 준비하는 중입니다. 완료된 뒤 다시 테스트해 주세요.',
  sandboxBuildFailed:
    '빌드에 실패해 테스트할 수 없습니다. 봇 로그에서 오류를 확인해 주세요.',
  sandboxStartFailed: (line: string) =>
    `샌드박스를 시작하지 못했습니다. ${line}`,
  sandboxEnded: '샌드박스 프로세스가 종료되었습니다. 다시 테스트해 주세요.',
  sandboxTimeout: '샌드박스가 제한 시간 안에 응답하지 않았습니다.',
  sandboxBadResult: '샌드박스 결과의 형식이 올바르지 않습니다.',
} as const;

/** 봇 로그를 메모리에 남기는 줄 수 (docs/ARCHITECTURE.md "로그") */
export const BOT_LOG_LINES = 5000;
/** 샌드박스 전용 프로세스를 띄우는 한 줄. 프로젝트 폴더에서 그 프로젝트의 런타임으로 startSandbox 를 부른다 */
export const SANDBOX_SCRIPT = `import(${JSON.stringify(GENERATED_IMPORTS.runtime)}).then((m) => m.studio.startSandbox({ projectDir: process.cwd() }), (e) => { console.error(String((e && e.message) || e)); process.exit(1); });`;
/** 봇을 띄우는 진입점 (create-node-iris-app 의 빌드 결과) */
export const BOT_ENTRY = 'dist/index.js';

export interface BotTiming {
  /** 런타임의 ready 를 기다리는 시간. 기본 15초 (docs/STUDIO.md 5.5) */
  readyMs: number;
  /** reload 에 reloaded 가 오기를 기다리는 시간 */
  reloadMs: number;
  /** 샌드박스 프로세스가 ready 를 보내기까지 */
  sandboxReadyMs: number;
  /** 샌드박스 요청 하나의 답 */
  sandboxMs: number;
  /** 정지 단계: 메시지 뒤, 신호 뒤 */
  stopGraceMs: number;
}

export const DEFAULT_TIMING: BotTiming = {
  readyMs: 15_000,
  reloadMs: 5_000,
  sandboxReadyMs: 30_000,
  sandboxMs: 30_000,
  stopGraceMs: 5_000,
};

export interface BotManagerDeps {
  runner: NodeRunner;
  connections: ConnectionResolver;
  processHost: ProcessHost;
  lifecycle: Lifecycle;
  logger: Logger;
  redactor: Redactor;
  events: EventBus;
  secrets: SecretStore;
  projects: ProjectDirectory;
  /** 봇 로그 파일(<homeDir>/logs/bot-<id>.log)을 쓰는 곳 */
  files: BackendFiles;
  homeDir: string;
  clock: () => number;
  fs?: ProjectFs;
  /** 자식에게 물려줄 환경 변수. 기본 process.env (IRIS_* 는 빼고 다시 채운다) */
  baseEnv?: Readonly<Record<string, string | undefined>>;
  timing?: Partial<BotTiming>;
  /** 허용 주소 확인 기록. 기본은 files 의 <homeDir>/studio-allowed-hosts.json */
  acks?: AllowedHostsAcks;
  /** 설치·빌드 전에 앱의 npm 캐시 폴더(<homeDir>/npm-cache)를 만든다. 기본 ensureNpmCache (core/host/npm.ts) */
  npmCache?: (homeDir: string) => void;
}

/** 프로젝트의 비밀값이 SecretStore 에 있는 이름 */
export function projectSecretName(projectId: string, name: string): string {
  return `studio.${projectId}.${name}`;
}

/** 부모의 환경에서 물려주지 않는 것 (다른 Iris 의 접속 정보, Studio 표시, Electron 을 Node 로 돌리는 표시). Windows 는 이름의 대소문자를 가리지 않으므로 /i */
const INHERIT_NOT = /^(?:IRIS_|ELECTRON_RUN_AS_NODE$)/i;

const ACTIVE: readonly BotState[] = [
  'installing',
  'starting',
  'running',
  'stopping',
];

type Stage = 'install' | 'build' | 'run' | 'sandbox';

interface SandboxProcess {
  child: SupervisedChild;
  handle: ChildHandle;
  ready: Promise<void>;
  pending: Map<
    number,
    { resolve(result: SandboxResult): void; reject(error: Error): void }
  >;
  nextId: number;
}

interface ProjectState {
  status: BotStatus;
  child?: SupervisedChild;
  handle?: ChildHandle;
  stopRequested: boolean;
  /** 실행 단계(dist/index.js)의 마지막 오류 줄 — crashed 일 때 보여 준다 */
  lastErrorLine?: string;
  codeCommands: CodeCommand[];
  reloads: Array<(ok: boolean) => void>;
  idle: Array<() => void>;
  lines: BotLogLine[];
  codeVersion: number;
  builtVersion: number | null;
  sandbox?: SandboxProcess;
  sandboxQueue: Promise<unknown>;
  /** 빌드는 프로젝트마다 하나씩 (봇의 빌드와 샌드박스의 빌드가 같은 dist/ 에 쓴다) */
  buildQueue: Promise<unknown>;
  /** 정지가 들어올 때마다 오른다. 준비하는 사이에 정지가 들어온 시작은 띄우지 않는다 */
  startToken: number;
  /** 시간을 넘겨 버린 reload 의 수. 봇은 차례로 답하므로 그만큼의 늦은 답은 버린다 */
  staleReloads: number;
  readyTimer?: ReturnType<typeof setTimeout>;
}

interface Prepared {
  dir: string;
  files: ProjectFiles;
  project: Project;
  installed: boolean;
  /** 이번 시작(또는 샌드박스)에 쓸 실행기 — 시작할 때 한 번 정해 설치·빌드·실행이 같은 Node 를 쓴다 */
  runner: NodeRunner;
}

/** ProcessHost 를 감싸 마지막으로 띄운 자식의 손잡이(IPC 포함)를 붙잡는다. ChildSupervisor 는 IPC 를 내놓지 않는다 */
class CapturingHost implements ProcessHost {
  last: ChildHandle | undefined;
  private readonly host: ProcessHost;

  constructor(host: ProcessHost) {
    this.host = host;
  }

  spawn(spec: ChildSpec): ChildHandle {
    this.last = this.host.spawn(spec);
    return this.last;
  }
}

function withTimer<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        resolve(onTimeout());
      } catch (error) {
        reject(error as Error);
      }
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

export class BotManager implements BotLink {
  private readonly deps: BotManagerDeps;
  private readonly timing: BotTiming;
  private readonly fs: ProjectFs;
  private readonly host: CapturingHost;
  private readonly supervisor: ChildSupervisor;
  private readonly log: SourceLogger;
  private readonly states = new Map<string, ProjectState>();
  private logFileFailed = false;
  /** 허용 주소 확인 기록 (studio 영역도 쓴다) */
  readonly acks: AllowedHostsAcks;

  constructor(deps: BotManagerDeps) {
    this.deps = deps;
    this.timing = { ...DEFAULT_TIMING, ...deps.timing };
    this.fs = deps.fs ?? nodeProjectFs();
    this.acks = deps.acks ?? new AllowedHostsAcks(deps.files, deps.homeDir);
    this.host = new CapturingHost(deps.processHost);
    this.log = deps.logger.for('bot');
    this.supervisor = new ChildSupervisor(
      this.host,
      deps.lifecycle,
      deps.logger.for('process'),
      deps.redactor
    );
  }

  // ── 상태 ────────────────────────────────────────────────────────────

  private state(projectId: string): ProjectState {
    let state = this.states.get(projectId);
    if (!state) {
      state = {
        status: { state: 'stopped', restartPending: false },
        stopRequested: false,
        codeCommands: [],
        reloads: [],
        idle: [],
        lines: [],
        codeVersion: 0,
        builtVersion: null,
        sandboxQueue: Promise.resolve(),
        buildQueue: Promise.resolve(),
        startToken: 0,
        staleReloads: 0,
      };
      this.states.set(projectId, state);
    }
    return state;
  }

  private update(
    projectId: string,
    next: Partial<BotStatus> & { state: BotState },
    keep: readonly (keyof BotStatus)[] = []
  ): BotStatus {
    const state = this.state(projectId);
    const status: BotStatus = {
      state: next.state,
      restartPending: state.status.restartPending,
    };
    for (const key of keep) {
      if (state.status[key] !== undefined) {
        (status as Record<string, unknown>)[key] = state.status[key];
      }
    }
    for (const [key, value] of Object.entries(next)) {
      if (value !== undefined) (status as Record<string, unknown>)[key] = value;
    }
    state.status = status;
    this.deps.events.publish('bot.statusChanged', status, {
      scope: projectId,
      retain: true,
    });
    if (status.state === 'stopped' || status.state === 'crashed') {
      for (const wake of state.idle.splice(0)) wake();
    }
    return status;
  }

  private untilIdle(state: ProjectState): Promise<void> {
    if (!ACTIVE.includes(state.status.state)) return Promise.resolve();
    return new Promise((resolve) => state.idle.push(resolve));
  }

  async status(projectId: string): Promise<BotStatus> {
    await this.resolveDir(projectId);
    return this.state(projectId).status;
  }

  isActive(projectId: string): boolean {
    return ACTIVE.includes(this.state(projectId).status.state);
  }

  /** 설치·시작·실행·정지 중인 봇의 수 (앱을 끝낼 때 묻는 데 쓴다) */
  activeCount(): number {
    let count = 0;
    for (const state of this.states.values()) {
      if (ACTIVE.includes(state.status.state)) count += 1;
    }
    return count;
  }

  codeCommands(projectId: string): CodeCommand[] {
    return this.state(projectId).codeCommands;
  }

  /** 접속 프로필이 가리키는 Iris 의 호스트 (검증의 irisHosts — HTTP 단계가 Iris 로 요청하지 못하게). 모르면 undefined */
  async irisHosts(profile: string): Promise<string[] | undefined> {
    const connection = await this.deps.connections.connection(profile);
    if (connection === undefined) return undefined;
    try {
      return [new URL(connection.url).hostname];
    } catch {
      return undefined;
    }
  }

  markRestartPending(projectId: string): void {
    const state = this.state(projectId);
    if (!ACTIVE.includes(state.status.state) || state.status.restartPending) {
      return;
    }
    state.status = { ...state.status, restartPending: true };
    this.deps.events.publish('bot.statusChanged', state.status, {
      scope: projectId,
      retain: true,
    });
  }

  // ── 로그 ────────────────────────────────────────────────────────────

  private pushLine(
    projectId: string,
    stream: 'stdout' | 'stderr',
    raw: string
  ): void {
    const state = this.state(projectId);
    const line = clipText(this.deps.redactor.redact(raw), 4 * LIMITS.text);
    const entry: BotLogLine = { timeMs: this.deps.clock(), stream, line };
    state.lines.push(entry);
    if (state.lines.length > BOT_LOG_LINES) state.lines.shift();
    try {
      this.deps.files.append(
        join(this.deps.homeDir, 'logs', `bot-${projectId}.log`),
        `${new Date(entry.timeMs).toISOString()} ${stream} ${line}\n`
      );
    } catch (error) {
      if (!this.logFileFailed) {
        this.logFileFailed = true;
        this.log.warn('봇 로그 파일에 쓰지 못했습니다', { error });
      }
    }
    this.deps.events.publish('bot.log', entry, { scope: projectId });
  }

  /** 지금까지 남은 줄(최근 5,000줄)을 먼저, 그 뒤로 새 줄 */
  logs(projectId: string): Observable<BotLogLine> {
    // 구독하는 순간의 줄을 먼저, 이어서 새 줄 (한 번에 동기로 이어지므로 사이에 빠지는 줄이 없다)
    return defer(() =>
      concat(
        from([...this.state(projectId).lines]),
        this.deps.events.on('bot.log', projectId)
      )
    );
  }

  traces(projectId: string): Observable<EventPayload<'bot.trace'>> {
    return this.deps.events.on('bot.trace', projectId);
  }

  statusChanges(projectId: string): Observable<BotStatus> {
    return this.deps.events.on('bot.statusChanged', projectId);
  }

  // ── 준비 ────────────────────────────────────────────────────────────

  private async resolveDir(projectId: string): Promise<string> {
    const dir = await this.deps.projects.resolve(projectId);
    if (dir === undefined)
      throw new IrisBoxError('input', BOT_MESSAGES.noProject);
    return dir;
  }

  private async prepare(projectId: string): Promise<Prepared> {
    const dir = await this.resolveDir(projectId);
    const files = await ProjectFiles.open(this.fs, dir);
    const loaded = await loadProject(files);
    if (
      loaded.value === null ||
      loaded.issues.some((i) => i.severity === 'error')
    ) {
      throw new IrisBoxError('config', BOT_MESSAGES.badProject);
    }
    return {
      dir: files.root,
      files,
      project: loaded.value,
      installed: await files.hasDirectory('node_modules'),
      // 설정에서 실행기를 바꿔도 이미 시작한 순서(설치 → 빌드 → 실행)는 처음 것으로 끝낸다
      runner: this.deps.runner.current(),
    };
  }

  /** 물려줄 환경: 부모의 것에서 IRIS_* 등을 빼고 실행기의 값을 더한다 */
  private baseEnv(
    project: Project,
    extra: Record<string, string>
  ): Record<string, string | undefined> {
    const secretNames = new Set(project.secrets ?? []);
    const env: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(
      this.deps.baseEnv ?? process.env
    )) {
      if (!INHERIT_NOT.test(key) && !secretNames.has(key)) env[key] = value;
    }
    return { ...env, ...extra };
  }

  private async projectSecrets(
    projectId: string,
    project: Project
  ): Promise<Record<string, string>> {
    const values: Record<string, string> = {};
    for (const name of project.secrets ?? []) {
      const value = await this.deps.secrets.get(
        projectSecretName(projectId, name)
      );
      if (value !== undefined) values[name] = value;
    }
    return values;
  }

  private spawn(
    projectId: string,
    stage: Stage,
    runner: NodeRunner,
    command: { cmd: string; args: string[]; env: Record<string, string> },
    spec: {
      cwd: string;
      env: Record<string, string | undefined>;
      ipc: boolean;
    },
    stop: StopPlan,
    observe?: (stream: 'stdout' | 'stderr', line: string) => void
  ): { child: SupervisedChild; handle: ChildHandle } {
    const prefix = stage === 'sandbox' ? '[샌드박스] ' : '';
    // 스크립트(tsc 등)가 PATH 에서 찾는 `node` 가 이 실행기의 Node 가 되게 (Node.js 를 설치하지 않은 컴퓨터에서도).
    // 띄울 때마다 묻는다 — 설정에서 실행기를 바꿀 수 있고, 대리 스크립트는 같은 내용이면 다시 쓰지 않는다
    const nodeDir = runner.nodeDir(this.deps.homeDir);
    const child = this.supervisor.start(
      `bot:${projectId}:${stage}`,
      {
        cmd: command.cmd,
        args: command.args,
        cwd: spec.cwd,
        env: withNodeFirst(
          { ...spec.env, ...command.env },
          nodeDir,
          runner.platform
        ),
        ipc: spec.ipc,
      },
      {
        order: SHUTDOWN_ORDER.bot,
        stop,
        onLine: (stream, line) => {
          observe?.(stream, line);
          this.pushLine(projectId, stream, prefix + line);
        },
      }
    );
    return { child, handle: this.host.last as ChildHandle };
  }

  // ── 시작·정지 ────────────────────────────────────────────────────────

  async start(projectId: string): Promise<BotStatus> {
    const state = this.state(projectId);
    if (ACTIVE.includes(state.status.state)) return state.status;
    const token = state.startToken;
    const prepared = await this.prepare(projectId);
    // 남의 프로젝트가 내 망을 가리킬 수 있다: 허용 주소는 이 컴퓨터에서 확인한 목록 그대로일 때만 (docs/STUDIO.md 2.6)
    if (
      !this.acks.acknowledged(projectId, prepared.project.network?.allowedHosts)
    ) {
      throw new IrisBoxError('denied', BOT_MESSAGES.allowedHostsUnconfirmed);
    }
    const profile = prepared.project.connection.profile;
    const connection = await this.deps.connections.connection(profile);
    if (connection === undefined) {
      throw new IrisBoxError('config', BOT_MESSAGES.noConnection(profile));
    }
    if (connection.token) this.deps.redactor.remember(connection.token);
    const secrets = await this.projectSecrets(projectId, prepared.project);
    // 기다리는 동안 다른 시작이 먼저 들어왔거나 정지가 들어왔으면 띄우지 않는다
    if (ACTIVE.includes(state.status.state) || token !== state.startToken) {
      return state.status;
    }

    state.stopRequested = false;
    state.lastErrorLine = undefined;
    state.status = { ...state.status, restartPending: false };
    const status = this.update(projectId, {
      state: prepared.installed ? 'starting' : 'installing',
    });
    const runEnv = this.baseEnv(prepared.project, {
      ...secrets,
      IRIS_URL: connection.url,
      ...(connection.token ? { IRIS_TOKEN: connection.token } : {}),
      ...(connection.tlsFingerprint
        ? { IRIS_TLS_FINGERPRINT: connection.tlsFingerprint }
        : {}),
      TZ: prepared.project.bot.timezone,
      [BOT_ENV.managed]: '1',
    });
    void this.sequence(projectId, prepared, runEnv).catch((error: unknown) => {
      this.log.error('봇을 시작하지 못했습니다', { error });
      this.update(projectId, {
        state: 'crashed',
        exitCode: null,
        lastError:
          error instanceof IrisBoxError
            ? error.message
            : BOT_MESSAGES.startFailed,
      });
    });
    return status;
  }

  /**
   * 설치·빌드 같은 짧은 단계 하나. 끝난 결과와 마지막 줄을 돌려준다.
   * owner 가 bot 이면 봇의 시작 과정이다 (정지 요청을 보고, 정지할 때 멈출 자식으로 둔다).
   * sandbox 면 샌드박스를 위한 빌드다 — 떠 있는 봇의 상태(멈출 자식, 정지 요청)를 건드리지 않는다.
   */
  private async step(
    projectId: string,
    stage: 'install' | 'build',
    prepared: Prepared,
    owner: 'bot' | 'sandbox'
  ): Promise<{ exit: ChildExit; lastLine: string; lines: string[] }> {
    const state = this.state(projectId);
    const command =
      stage === 'install'
        ? prepared.runner.npm(
            (await prepared.files.entry('package-lock.json')).kind === 'file'
              ? ['ci', '--no-audit', '--no-fund']
              : ['install', '--no-audit', '--no-fund']
          )
        : prepared.runner.npm(['run', 'build']);
    // 준비하는 사이에 정지가 들어왔으면 띄우지 않는다 (sequence 가 stopped 로 마무리한다)
    if (owner === 'bot' && state.stopRequested) {
      return { exit: { code: null, signal: null }, lastLine: '', lines: [] };
    }
    let lastLine = '';
    // 설치가 실패하면 까닭을 고르려고 남기는 최근 줄 (npm-failure.ts)
    const lines: string[] = [];
    const run = async () => {
      // npm 캐시는 사용자의 ~/.npm 이 아니라 앱의 것 (그쪽 권한이 틀어져 있어도 설치되게. core/host/npm.ts)
      (this.deps.npmCache ?? ensureNpmCache)(this.deps.homeDir);
      const { child } = this.spawn(
        projectId,
        stage,
        prepared.runner,
        command,
        {
          cwd: prepared.dir,
          env: withAppNpm(
            this.baseEnv(prepared.project, {}),
            this.deps.homeDir
          ),
          ipc: false,
        },
        { signalGraceMs: this.timing.stopGraceMs },
        (_stream, line) => {
          if (line.trim() === '') return;
          lastLine = line;
          lines.push(line);
          if (lines.length > NPM_FAILURE_LINES) lines.shift();
        }
      );
      if (owner === 'bot') state.child = child;
      const exit = await child.exited;
      if (owner === 'bot') state.child = undefined;
      return { exit, lastLine, lines };
    };
    // 빌드·설치는 프로젝트마다 하나씩 (같은 node_modules/ · dist/ 에 쓴다)
    const queued = state.buildQueue.then(run);
    state.buildQueue = queued.catch(() => undefined);
    return queued;
  }

  private async sequence(
    projectId: string,
    prepared: Prepared,
    runEnv: Record<string, string | undefined>
  ): Promise<void> {
    const state = this.state(projectId);
    const stopped = () => {
      if (!state.stopRequested) return false;
      this.update(projectId, { state: 'stopped' });
      return true;
    };
    if (!prepared.installed) {
      const { exit, lines } = await this.step(
        projectId,
        'install',
        prepared,
        'bot'
      );
      if (stopped()) return;
      if (exit.code !== 0) {
        this.update(projectId, {
          state: 'crashed',
          exitCode: exit.code,
          lastError: BOT_MESSAGES.installFailed(
            npmFailureHint(npmFailure(lines, exit), prepared.runner.platform)
          ),
        });
        return;
      }
      this.update(projectId, { state: 'starting' });
    }
    const version = state.codeVersion;
    const { exit, lastLine } = await this.step(
      projectId,
      'build',
      prepared,
      'bot'
    );
    if (stopped()) return;
    if (exit.code !== 0) {
      this.update(projectId, {
        state: 'crashed',
        exitCode: exit.code,
        lastError: BOT_MESSAGES.buildFailed(lastLine),
      });
      return;
    }
    state.builtVersion = version;

    const { child, handle } = this.spawn(
      projectId,
      'run',
      prepared.runner,
      prepared.runner.node([BOT_ENTRY]),
      { cwd: prepared.dir, env: runEnv, ipc: true },
      {
        message: { type: 'shutdown' } satisfies ToBot,
        messageGraceMs: this.timing.stopGraceMs,
        signalGraceMs: this.timing.stopGraceMs,
      },
      (stream, line) => {
        if (stream === 'stderr' && line.trim() !== '') {
          state.lastErrorLine = line;
        }
      }
    );
    state.child = child;
    state.handle = handle;
    handle.onMessage((raw) => {
      this.onBotMessage(projectId, handle, raw);
    });
    this.update(projectId, {
      state: 'starting',
      pid: child.pid,
      startedAtMs: this.deps.clock(),
    });
    state.readyTimer = setTimeout(() => {
      // 정지하는 중이면 그대로 둔다 (ready 를 받았거나 끝났으면 이 타이머는 이미 지워졌다)
      if (state.status.state !== 'starting') return;
      this.pushLine(projectId, 'stderr', `[Studio] ${BOT_MESSAGES.notReady}`);
      this.update(
        projectId,
        { state: 'running', lastError: BOT_MESSAGES.notReady },
        ['pid', 'startedAtMs']
      );
    }, this.timing.readyMs);

    const ended = await child.exited;
    clearTimeout(state.readyTimer);
    state.child = undefined;
    state.handle = undefined;
    for (const resolve of state.reloads.splice(0)) resolve(false);
    if (state.stopRequested) {
      this.update(projectId, { state: 'stopped' });
      return;
    }
    this.update(projectId, {
      state: 'crashed',
      exitCode: ended.code,
      lastError: state.lastErrorLine ?? BOT_MESSAGES.exited(ended.code),
    });
  }

  private onBotMessage(
    projectId: string,
    handle: ChildHandle,
    raw: unknown
  ): void {
    const state = this.state(projectId);
    if (state.handle !== handle) return;
    const message = botMessageOf(raw);
    if (message === null) return;
    this.handleCommon(projectId, message);
    if (message.type === 'ready') {
      state.codeCommands = message.codeCommands;
      if (
        state.status.state === 'starting' ||
        state.status.state === 'running'
      ) {
        clearTimeout(state.readyTimer);
        this.update(
          projectId,
          { state: 'running', runtimeVersion: message.runtimeVersion },
          ['pid', 'startedAtMs']
        );
      }
    } else if (message.type === 'reloaded') {
      if (state.staleReloads > 0) {
        // 시간을 넘겨 버린 요청의 늦은 답이다
        state.staleReloads -= 1;
        return;
      }
      state.reloads.shift()?.(message.ok);
      if (!message.ok) {
        this.pushLine(
          projectId,
          'stderr',
          BOT_MESSAGES.reloadFailed(message.message ?? '')
        );
      }
    }
  }

  /** 봇과 샌드박스가 함께 보내는 것: 실행 기록, 런타임의 로그 */
  private handleCommon(projectId: string, message: BotMessage): void {
    if (message.type === 'trace') {
      for (const step of message.steps) {
        this.deps.events.publish(
          'bot.trace',
          this.deps.redactor.redactValue(step) as EventPayload<'bot.trace'>,
          { scope: projectId }
        );
      }
    } else if (message.type === 'log') {
      this.pushLine(
        projectId,
        message.level === 'warn' || message.level === 'error'
          ? 'stderr'
          : 'stdout',
        `[studio] ${message.message}`
      );
    }
  }

  async stop(projectId: string): Promise<BotStatus> {
    await this.resolveDir(projectId);
    const state = this.state(projectId);
    // 아직 준비 중(접속 정보·비밀값을 읽는 중)인 시작이 있으면 띄우지 않게 한다
    state.startToken += 1;
    if (state.status.state === 'stopped') return state.status;
    if (state.status.state === 'crashed') {
      return this.update(projectId, { state: 'stopped' });
    }
    state.stopRequested = true;
    if (state.status.state !== 'stopping') {
      this.update(projectId, { state: 'stopping' }, ['pid', 'startedAtMs']);
    }
    await state.child?.stop();
    await this.untilIdle(state);
    return state.status;
  }

  async restart(projectId: string): Promise<BotStatus> {
    await this.stop(projectId);
    return this.start(projectId);
  }

  async reload(
    projectId: string,
    reason: 'features' | 'rooms' | 'project'
  ): Promise<boolean> {
    const state = this.state(projectId);
    const message: ToBot = { type: 'reload', reason };
    if (state.sandbox) {
      try {
        state.sandbox.handle.send(message);
      } catch {
        // 샌드박스가 막 끝났다. 다음 시험 때 새로 띄우며 새 내용을 읽는다
      }
    }
    if (state.status.state !== 'running') return false;
    // 실행 중인 봇이 확인하지 않은 허용 주소를 읽어 들이지 않게: 그때는 다시 읽히지 않고 재시작을 기다린다 (시작이 거절한다)
    const acknowledged = await this.stillAcknowledged(projectId);
    return this.sendReload(projectId, message, acknowledged);
  }

  /** 프로젝트를 다 읽은 뒤: 그 사이 봇이 멈췄으면 보내지 않는다 */
  private sendReload(
    projectId: string,
    message: ToBot,
    acknowledged: boolean
  ): Promise<boolean> | false {
    const state = this.state(projectId);
    const handle = state.handle;
    if (handle === undefined || state.status.state !== 'running') return false;
    if (!acknowledged) {
      this.markRestartPending(projectId);
      return false;
    }
    let waiter!: (ok: boolean) => void;
    const answered = new Promise<boolean>((resolve) => {
      waiter = resolve;
      state.reloads.push(resolve);
    });
    const forget = () => {
      state.reloads = state.reloads.filter((item) => item !== waiter);
    };
    try {
      handle.send(message);
    } catch {
      forget();
      return false;
    }
    return withTimer(answered, this.timing.reloadMs, () => {
      forget();
      state.staleReloads += 1;
      return false;
    });
  }

  /** 지금 디스크의 허용 주소가 이 컴퓨터에서 확인한 목록인가. 프로젝트를 읽지 못하면 아니라고 본다 */
  private async stillAcknowledged(projectId: string): Promise<boolean> {
    try {
      const { project } = await this.prepare(projectId);
      return this.acks.acknowledged(projectId, project.network?.allowedHosts);
    } catch {
      return false;
    }
  }

  async codeChanged(projectId: string): Promise<void> {
    const state = this.state(projectId);
    state.codeVersion += 1;
    this.markRestartPending(projectId);
    // 샌드박스 요청과 같은 줄에 선다: 진행 중인 시험이 끝난 뒤에 멈춘다 (멈추기는 실패하지 않는다)
    const stopping = state.sandboxQueue.then(() => state.sandbox?.child.stop());
    state.sandboxQueue = stopping;
    await stopping;
  }

  // ── 샌드박스 ────────────────────────────────────────────────────────

  sandbox(projectId: string, input: SandboxInput): Promise<SandboxResult> {
    const state = this.state(projectId);
    const run = state.sandboxQueue.then(() =>
      this.runSandbox(projectId, input)
    );
    state.sandboxQueue = run.catch(() => undefined);
    return run;
  }

  private async runSandbox(
    projectId: string,
    input: SandboxInput
  ): Promise<SandboxResult> {
    const state = this.state(projectId);
    const prepared = await this.prepare(projectId);
    if (!prepared.installed) {
      throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxNotInstalled);
    }
    if (state.builtVersion !== state.codeVersion) {
      if (
        state.status.state === 'installing' ||
        state.status.state === 'starting'
      ) {
        throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxBusy);
      }
      const version = state.codeVersion;
      await state.sandbox?.child.stop();
      const { exit } = await this.step(projectId, 'build', prepared, 'sandbox');
      if (exit.code !== 0) {
        throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxBuildFailed);
      }
      state.builtVersion = version;
    }
    const sandbox =
      state.sandbox ?? (await this.startSandbox(projectId, prepared));
    const id = sandbox.nextId++;
    const answered = new Promise<SandboxResult>((resolve, reject) =>
      sandbox.pending.set(id, { resolve, reject })
    );
    try {
      sandbox.handle.send({ type: 'sandbox', id, input } satisfies ToBot);
    } catch {
      // IPC 가 막 닫혔다: 기다리지 않고 바로 실패. 요청을 지웠으므로 끝나는 쪽의 정리가 이 약속을 거절하지 않는다
      sandbox.pending.delete(id);
      throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxEnded);
    }
    return withTimer(answered, this.timing.sandboxMs, () => {
      sandbox.pending.delete(id);
      throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxTimeout);
    });
  }

  private async startSandbox(
    projectId: string,
    prepared: Prepared
  ): Promise<SandboxProcess> {
    const state = this.state(projectId);
    const secrets = await this.projectSecrets(projectId, prepared.project);
    let lastLine = '';
    // Iris 주소·토큰은 주지 않는다: 샌드박스는 카카오톡으로 아무것도 보내지 않는다.
    // 프로젝트 비밀값은 준다 — "코드 함수" 단계의 사람 함수는 샌드박스에서도 실제로 실행되고(docs/STUDIO.md 5.2,
    // 화면이 "이 기능은 직접 쓴 코드를 실행합니다" 로 알린다) secret() 으로 그 값을 읽는다. http 단계는 기본이 가짜 응답이다
    const env = this.baseEnv(prepared.project, {
      ...secrets,
      TZ: prepared.project.bot.timezone,
      [BOT_ENV.managed]: '1',
    });
    const { child, handle } = this.spawn(
      projectId,
      'sandbox',
      prepared.runner,
      prepared.runner.node(['-e', SANDBOX_SCRIPT]),
      { cwd: prepared.dir, env, ipc: true },
      {
        message: { type: 'shutdown' } satisfies ToBot,
        messageGraceMs: this.timing.stopGraceMs,
        signalGraceMs: this.timing.stopGraceMs,
      },
      (_stream, line) => {
        if (line.trim() !== '') lastLine = line;
      }
    );
    let readyNow!: () => void;
    let failNow!: (error: Error) => void;
    const sandbox: SandboxProcess = {
      child,
      handle,
      pending: new Map(),
      nextId: 1,
      ready: new Promise<void>((resolve, reject) => {
        readyNow = resolve;
        failNow = reject;
      }),
    };
    state.sandbox = sandbox;
    handle.onMessage((raw) => {
      const message = botMessageOf(raw);
      if (message === null) return;
      this.handleCommon(projectId, message);
      if (message.type === 'ready') readyNow();
      if (message.type === 'sandbox-result') {
        const waiting = sandbox.pending.get(message.id);
        sandbox.pending.delete(message.id);
        if (message.result === null) {
          waiting?.reject(
            new IrisBoxError('runtime', BOT_MESSAGES.sandboxBadResult)
          );
        } else {
          waiting?.resolve(
            this.deps.redactor.redactValue(message.result) as SandboxResult
          );
        }
      }
    });
    void child.exited.then(() => {
      // 샌드박스는 한 번에 하나다: 새로 띄우는 쪽(runSandbox)이 줄을 서서, 옛 것이 끝난 뒤에야 띄운다
      state.sandbox = undefined;
      failNow(
        new IrisBoxError(
          'runtime',
          BOT_MESSAGES.sandboxStartFailed(clipText(lastLine))
        )
      );
      for (const waiting of sandbox.pending.values()) {
        waiting.reject(new IrisBoxError('runtime', BOT_MESSAGES.sandboxEnded));
      }
      sandbox.pending.clear();
    });
    const ready = await withTimer(
      sandbox.ready.then(() => true),
      this.timing.sandboxReadyMs,
      () => false
    );
    if (!ready) {
      // 다음 요청이 멈추는 중인 프로세스로 가지 않게 지우고, 끝날 때까지 기다린다
      state.sandbox = undefined;
      await child.stop();
      throw new IrisBoxError('runtime', BOT_MESSAGES.sandboxStartFailed(''));
    }
    return sandbox;
  }
}
