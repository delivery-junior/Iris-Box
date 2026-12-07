// 런타임 테스트의 가짜들: 메모리 파일, 손으로 돌리는 시계와 타이머, 기록하는 HTTP·카드·IPC, 아주 작은 문구 엔진과 검증기.
// 실제로 기다리거나, 네트워크에 나가거나, 카카오에 보내는 것은 하나도 없다.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type {
  FromBot,
  TemplateEngine,
  ValidationResult,
  Validator,
} from '@iris-box/studio-core';
import type {
  CardOptions,
  Environment,
  HttpRequest,
  HttpResponse,
  IrisListenHandlers,
  IrisListenOptions,
  LogLevel,
} from '../src/environment.ts';

/** listenIris 로 연 가짜 /ws 하나 */
export interface FakeIrisListen {
  options: IrisListenOptions;
  handlers: IrisListenHandlers;
  closed: boolean;
}

export interface FakeTimer {
  callback: () => void;
  at: number;
  cleared: boolean;
}

export interface FakeEnv extends Environment {
  files: Map<string, string>;
  /** 가짜 이름 풀이: 이름 → 주소 하나 또는 여럿 */
  dns: Record<string, string | string[]>;
  /** resolveAll 로 푼 이름들 */
  resolved: string[];
  logs: Array<{ level: LogLevel; message: string }>;
  timers: FakeTimer[];
  requests: HttpRequest[];
  cardCalls: Array<{
    options: CardOptions;
    room: string;
    templateId: number;
    args: Record<string, string>;
  }>;
  cardsMade: CardOptions[];
  /** listenIris 로 연 것들 (닫힌 것도 남는다) */
  listens: FakeIrisListen[];
  watched: Map<string, () => void>;
  exits: number[];
  writes: string[];
  imported: string[];
  /** 시계를 앞으로 돌리고, 그 사이에 울릴 타이머를 부른다 */
  advance(ms: number): void;
  setNow(ms: number): void;
  respond: (request: HttpRequest) => Promise<HttpResponse>;
  cardResult: () => Promise<void>;
  failWrites: boolean;
  importResult: () => Promise<unknown>;
}

export interface FakeIpc {
  sent: FromBot[];
  emit(message: unknown): void;
  disconnect(): void;
}

export function fakeIpc(): FakeIpc & NonNullable<Environment['ipc']> {
  const listeners: Array<(message: unknown) => void> = [];
  const disconnects: Array<() => void> = [];
  return {
    sent: [],
    send(message) {
      this.sent.push(message);
    },
    onMessage: (listener) => listeners.push(listener),
    onDisconnect: (listener) => disconnects.push(listener),
    emit: (message) => listeners.forEach((l) => l(message)),
    disconnect: () => disconnects.forEach((l) => l()),
  };
}

export function fakeEnv(
  options: {
    now?: number;
    vars?: Record<string, string | undefined>;
    ipc?: Environment['ipc'];
    cwd?: string;
  } = {}
): FakeEnv {
  let now = options.now ?? Date.UTC(2026, 11, 7, 3, 0, 0);
  const env: FakeEnv = {
    files: new Map(),
    dns: {},
    resolved: [],
    logs: [],
    timers: [],
    requests: [],
    cardCalls: [],
    cardsMade: [],
    listens: [],
    watched: new Map(),
    exits: [],
    writes: [],
    imported: [],
    failWrites: false,
    respond: async () => ({ status: 200, body: '{}' }),
    cardResult: async () => undefined,
    importResult: async () => ({}),
    now: () => now,
    setNow(ms) {
      now = ms;
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const next = env.timers
          .filter((t) => !t.cleared && t.at <= until)
          .sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        next.cleared = true;
        next.callback();
      }
      now = until;
    },
    setTimeout(callback, ms) {
      const timer = { callback, at: now + ms, cleared: false };
      env.timers.push(timer);
      return timer;
    },
    clearTimeout(handle) {
      (handle as FakeTimer).cleared = true;
    },
    env: options.vars ?? {},
    cwd: () => options.cwd ?? '/bot',
    async readText(path) {
      return env.files.get(path);
    },
    async listDir(path) {
      const prefix = `${path}/`;
      return [...env.files.keys()]
        .filter(
          (p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')
        )
        .map((p) => p.slice(prefix.length))
        .sort();
    },
    async writeAtomic(path, text) {
      env.writes.push(path);
      if (env.failWrites) throw new Error('디스크가 가득 찼습니다');
      env.files.set(path, text);
    },
    watch(dir, onChange) {
      env.watched.set(dir, onChange);
      return () => env.watched.delete(dir);
    },
    async request(request, checkAddress) {
      env.requests.push(request);
      // 진짜 환경처럼 이름을 푼 주소 전부를 검사한다 (가짜 DNS: 모르는 이름은 공인 주소 하나)
      const host = request.url.hostname.replace(/^\[|\]$/g, '');
      const found = isIP(host) ? [host] : [env.dns[host] ?? '93.184.216.34'];
      for (const address of found.flat()) {
        const reason = checkAddress(address);
        if (reason) throw new Error(reason);
      }
      return env.respond(request);
    },
    async resolveAll(hostname) {
      env.resolved.push(hostname);
      if (isIP(hostname)) return [hostname];
      const found = env.dns[hostname];
      if (found === undefined)
        throw new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      return [found].flat();
    },
    cards(cardOptions) {
      env.cardsMade.push(cardOptions);
      return {
        send: async (room, templateId, args) => {
          env.cardCalls.push({ options: cardOptions, room, templateId, args });
          await env.cardResult();
        },
      };
    },
    listenIris(listenOptions, handlers) {
      const listen: FakeIrisListen = {
        options: listenOptions,
        handlers,
        closed: false,
      };
      env.listens.push(listen);
      return {
        close: () => {
          listen.closed = true;
        },
      };
    },
    async importModule(path) {
      env.imported.push(path);
      return env.importResult();
    },
    ipc: options.ipc ?? null,
    exit: (code) => {
      env.exits.push(code);
    },
    log: (level, message) => {
      env.logs.push({ level, message });
    },
    sha256: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
  };
  return env;
}

/** 실행이 다 끝나도록 마이크로태스크를 비운다 (실제 시간은 기다리지 않는다) */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

// ── 아주 작은 문구 엔진 (WP-04 의 진짜 엔진 대신. 런타임은 인터페이스만 쓴다) ──

function lookup(
  vars: Readonly<Record<string, unknown>>,
  path: string
): unknown {
  let value: unknown = vars;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

export interface FakeEngine extends TemplateEngine {
  timeZone: string;
  renders: Array<{ text: string; now: Date }>;
}

/** `{a.b}`, `{a|length}`, `{a|mask}`, `{a|number}`, `{now|date}`(인자는 무시하고 시간대의 YYYY-MM-DD HH:mm) 만 안다 */
export function fakeEngine(timeZone: string): FakeEngine {
  const engine: FakeEngine = {
    timeZone,
    renders: [],
    parse: () => ({ parts: [], errors: [] }),
    render(text, vars, now) {
      engine.renders.push({ text, now });
      return text.replace(
        /\{([^{}|]+)((?:\|[a-z]+(?::"[^"]*")?)*)\}/g,
        (_, path, filters) => {
          let value = lookup(vars, path as string);
          for (const filter of (filters as string)
            .split('|')
            .slice(1)
            .map((f) => f.split(':')[0])) {
            if (filter === 'length') {
              value =
                Array.isArray(value) || typeof value === 'string'
                  ? value.length
                  : 0;
            } else if (filter === 'mask') {
              const s = String(value ?? '');
              value =
                s.length < 2 ? s : `${s[0]}*${s.length > 2 ? s.slice(-1) : ''}`;
            } else if (filter === 'number') {
              value = Number(value).toLocaleString('en-US');
            } else if (filter === 'date') {
              value = new Intl.DateTimeFormat('sv-SE', {
                timeZone,
                dateStyle: 'short',
                timeStyle: 'short',
              }).format(value as Date);
            }
          }
          return value === undefined || value === null ? '' : String(value);
        }
      );
    },
  };
  return engine;
}

export function engineFactory(): ((zone: string) => FakeEngine) & {
  made: FakeEngine[];
} {
  const made: FakeEngine[] = [];
  return Object.assign(
    (zone: string) => {
      const engine = fakeEngine(zone);
      made.push(engine);
      return engine;
    },
    { made }
  );
}

// ── 아주 작은 검증기 (WP-04 의 진짜 검증기 대신) ──

const ok: ValidationResult = { ok: true, issues: [] };
const bad = (message: string): ValidationResult => ({
  ok: false,
  issues: [
    { code: 'S001', severity: 'error', path: '', message },
    {
      code: 'F016',
      severity: 'warning',
      path: '',
      message: '경고는 막지 않습니다',
    },
  ],
});

/** 모양 몇 가지만 본다: 기능은 name 이 'INVALID' 면, 프로젝트는 bot 이 없으면, 방 설정은 rooms 가 없으면 실패 */
export function fakeValidator(): Validator & {
  snapshots: unknown[];
  projects: unknown[];
} {
  const snapshots: unknown[] = [];
  const projects: unknown[] = [];
  return {
    snapshots,
    projects,
    feature(input, context) {
      snapshots.push(context);
      return (input as { name?: string }).name === 'INVALID'
        ? bad('기능이 올바르지 않습니다')
        : ok;
    },
    project(input) {
      projects.push(input);
      return typeof (input as { bot?: unknown }).bot === 'object'
        ? ok
        : bad('프로젝트가 올바르지 않습니다');
    },
    rooms(input) {
      return typeof (input as { rooms?: unknown }).rooms === 'object'
        ? ok
        : bad('방별 설정이 올바르지 않습니다');
    },
  };
}
