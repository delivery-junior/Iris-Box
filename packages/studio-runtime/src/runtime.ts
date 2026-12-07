// StudioRuntime 의 구현: 내용 불러오기·다시 읽기, 실행 상태, 보내기, 부모(Studio 백엔드)와의 IPC, 샌드박스.
import {
  ChatContext,
  MessageController,
  OnMessage,
  getRegisteredCommands,
  getRegisteredControllers,
  type IIrisAPI,
} from '@delivery-junior/node-iris';
import {
  FEATURES_DIR,
  EJECTED_DIR,
  STATE_DIR,
  controllerClassName,
  type CodeCommand,
  type FromBot,
  type RecordedSend,
  type SandboxInput,
  type SandboxResult,
  type TemplateEngine,
  type Validator,
} from '@iris-box/studio-core';
import { type Content, type LoadResult, loadContent } from './content.ts';
import {
  type EngineFactory,
  loadEngineFactory,
  loadValidator,
} from './core-bridge.ts';
import type {
  CardSender,
  Environment,
  IrisListener,
  LogLevel,
} from './environment.ts';
import { Handle } from './feature.ts';
import type {
  ChatContextLike,
  FeatureHandle,
  NicknameChange,
  NicknameChangeHandler,
  StudioRuntime,
  StudioStartOptions,
} from './index.ts';
import {
  type SandboxHttp,
  type SandboxRun,
  type Shared,
  sandboxRuns,
} from './shared.ts';
import { StateStore } from './store.ts';

/** package.json 의 version 과 같다 (테스트가 확인한다) */
export const RUNTIME_VERSION = '0.0.1';
const KAKAO_ID = /^-?[0-9]{1,20}$/;
const ROLE_CODES: Record<SandboxInput['senderRole'], number | null> = {
  HOST: 1,
  NORMAL: 2,
  MANAGER: 4,
  REAL_PROFILE: null,
};
/** 폴더 변경을 모아서 한 번 다시 읽는다 (편집기가 여러 번 나눠 쓰는 것을 한 번으로) */
export const RELOAD_DELAY_MS = 300;
/** 방별 대화 수는 메시지마다 쓰지 않고 모아서 쓴다 */
export const ACTIVITY_SAVE_DELAY_MS = 5_000;
/** 샌드박스 전용 프로세스가 불러올 빌드된 생성 코드 */
export const GENERATED_ENTRY = 'dist/studio/generated/index.js';
export const SANDBOX_REFUSED =
  '샌드박스 전용 프로세스는 메시지를 보내지 않습니다';
/** 닉네임 변경을 듣는 /ws 가 끊겼을 때 다시 붙기까지 (두 배씩, 최대) */
export const MEMBER_EVENTS_RETRY_MS = 1_000;
export const MEMBER_EVENTS_RETRY_MAX_MS = 30_000;
export const MEMBER_EVENTS_MESSAGES = {
  noUrl: 'IRIS_URL이 설정되어 있지 않아 닉네임 변경 이벤트를 받을 수 없습니다',
  pinned:
    '인증서 지문을 고정한 https 연결(IRIS_TLS_FINGERPRINT)에서는 아직 닉네임 변경 이벤트를 받을 수 없습니다',
  closed: (reason: string, seconds: number) =>
    `닉네임 변경 이벤트 연결이 끊겼습니다 (${reason}). ${seconds}초 뒤에 다시 연결합니다`,
  handlerFailed: (message: string) =>
    `닉네임 변경 처리기에서 오류가 발생했습니다: ${message}`,
} as const;

/** 숫자로 온 ID 는 JSON 의 원래 글자로 읽는다 (64비트 ID 가 number 로 바뀌며 자릿수를 잃지 않게) */
function idsAsText(
  key: string,
  value: unknown,
  context: { source: string }
): unknown {
  return (key === 'chat_id' || key === 'user_id') && typeof value === 'number'
    ? context.source
    : value;
}

/**
 * /ws 의 글자 프레임이 Iris-EX 0.3.0 의 member_profile_changed 면 NicknameChange 로. 아니면 null.
 * Iris-EX 는 ID 를 문자열로 보낸다. 숫자로 와도 원래 글자(JSON.parse 의 source)로 읽어 자릿수를 잃지 않는다.
 */
export function nicknameChangeOf(text: string): NicknameChange | null {
  let frame: unknown;
  try {
    frame = JSON.parse(
      text,
      idsAsText as (this: unknown, key: string, value: unknown) => unknown
    );
  } catch {
    return null;
  }
  if (typeof frame !== 'object' || frame === null) return null;
  const f = frame as Record<string, unknown>;
  if (f.event !== 'member_profile_changed') return null;
  const changes = f.changes as Record<string, unknown> | null | undefined;
  const nickname = (
    typeof changes === 'object' && changes !== null ? changes.nickname : null
  ) as Record<string, unknown> | null | undefined;
  if (
    typeof f.chat_id !== 'string' ||
    !KAKAO_ID.test(f.chat_id) ||
    typeof f.user_id !== 'string' ||
    !KAKAO_ID.test(f.user_id) ||
    typeof nickname?.from !== 'string' ||
    typeof nickname.to !== 'string'
  )
    return null;
  return {
    roomId: f.chat_id,
    roomName: typeof f.room === 'string' ? f.room : null,
    userId: f.user_id,
    from: nickname.from,
    to: nickname.to,
    detectedAtMs: typeof f.detected_at_ms === 'number' ? f.detected_at_ms : 0,
  };
}

export const PREFIX_CHANGED = (from: string, to: string) =>
  `명령 접두사가 ${from}에서 ${to}로 바뀌었습니다. 코드를 다시 만들고 봇을 다시 시작해야 반영됩니다`;

/** 런타임이 쓰는 node-iris 의 공개 API (테스트에서 바꿔 넣을 수 있게) */
export interface NodeIrisApi {
  fromFrame: typeof ChatContext.fromFrame;
  getRegisteredCommands: typeof getRegisteredCommands;
  getRegisteredControllers: typeof getRegisteredControllers;
}

export interface RuntimeOptions {
  /** 시간대 → 문구 엔진. 없으면 @iris-box/studio-core/template 에서 찾는다 */
  engine?: EngineFactory;
  validator?: Validator;
  nodeIris?: NodeIrisApi;
}

/** 런타임의 안쪽 (생성 코드는 StudioRuntime 만 본다) */
export interface Runtime extends StudioRuntime {
  /** code 단계 호출(F.code)까지 갖춘 손잡이 (FeatureHandle 에 code 를 더하는 api PR #18 이 들어오면 같아진다) */
  feature(id: string): FeatureHandle & Pick<Handle, 'code'>;
  reload(): Promise<LoadResult>;
  sandbox(input: SandboxInput, http?: SandboxHttp): Promise<SandboxResult>;
  /** 샌드박스 전용 프로세스: Iris 에 연결하지 않고, 보내지 않고, 부모의 sandbox 요청만 처리한다 */
  startSandbox(options: { projectDir?: string }): Promise<void>;
}

interface CommandInfo {
  target?: string;
  method?: string;
  description?: string;
  category?: string;
  allCommands?: string[];
}

/** 부모가 보낸 메시지에서 sandbox 의 http 설정을 꺼낸다 (계약에 아직 없는 항목이라 모양을 직접 본다) */
export function sandboxHttpOf(message: Record<string, unknown>): SandboxHttp {
  const http = message.http as Record<string, unknown> | undefined;
  const responses = http?.responses;
  return {
    mode: http?.mode === 'real' ? 'real' : 'fake',
    responses:
      typeof responses === 'object' && responses !== null
        ? (responses as Record<string, unknown>)
        : {},
  };
}

export function createStudioRuntime(
  env: Environment,
  options: RuntimeOptions = {}
): Runtime {
  const nodeIris: NodeIrisApi = options.nodeIris ?? {
    fromFrame: ChatContext.fromFrame.bind(ChatContext),
    getRegisteredCommands,
    getRegisteredControllers,
  };
  let engineFactory: EngineFactory | null = options.engine ?? null;
  const engines = new Map<string, TemplateEngine>();
  const engine = (from: Content): TemplateEngine => {
    const zone = from.project.bot.timezone;
    let found = engines.get(zone);
    if (!found) {
      found = (engineFactory as EngineFactory)(zone);
      engines.set(zone, found);
    }
    return found;
  };
  let validator: Validator | null = options.validator ?? null;
  let content: Content | null = null;
  let store = new StateStore(env, null);
  let projectDir = '';
  let bot: StudioStartOptions['bot'] | null = null;
  let readSecret: (name: string) => string | undefined = (name) =>
    env.env[name];
  let started = false;
  let sandboxOnly = false;
  /** 처음 읽은 명령 접두사. 생성 코드의 @Prefix 에 들어가므로 다시 시작해야 바뀐다 */
  let commandPrefix: string | null = null;
  let unwatch: Array<() => void> = [];
  let reloadTimer: unknown = null;
  let cardCache: { key: string; sender: CardSender } | null = null;
  const structures = new Map<string, string>();
  const secrets = new Set<string>();
  const handles = new Map<string, Handle>();
  let logId = 0;

  const redact = (text: string) => {
    let out = text;
    for (const secret of secrets) out = out.split(secret).join('[비밀값]');
    return out;
  };

  const secret = (name: string) => {
    const value = readSecret(name);
    if (value !== undefined && value.length >= 4) secrets.add(value);
    return value;
  };

  const log = (level: LogLevel, message: string) => {
    const text = redact(message);
    if (env.ipc) env.ipc.send({ type: 'log', level, message: text });
    else env.log(level, text);
  };

  const irisHost = () => {
    const url = env.env.IRIS_URL;
    if (!url) return null;
    try {
      return new URL(url.includes('://') ? url : `http://${url}`).hostname;
    } catch {
      return null;
    }
  };

  // 샌드박스 전용 프로세스는 샌드박스 실행 밖에서 아무것도(글·이미지·카드) 내보내지 않는다
  const refuseInSandboxProcess = () => {
    if (sandboxOnly) throw new Error(SANDBOX_REFUSED);
  };

  const shared: Shared = {
    env,
    engine,
    content: () => content,
    store: () => sandboxRuns.getStore()?.store ?? store,
    secret,
    redact,
    log,
    trace: (step) => {
      const run = sandboxRuns.getStore();
      if (run) run.trace.push(step);
      else if (env.ipc) env.ipc.send({ type: 'trace', steps: [step] });
    },
    cards: () => {
      if (sandboxOnly) return SANDBOX_REFUSED;
      const link = content?.project.kakaoLink;
      if (!link) return '프로젝트에 카카오링크 설정이 없습니다';
      const irisUrl = env.env.IRIS_URL;
      const appKey = secret(link.appKeySecret);
      if (!irisUrl || !appKey) {
        return 'IRIS_URL이나 카카오링크 앱 키가 설정되어 있지 않습니다';
      }
      const key = JSON.stringify([irisUrl, appKey, link.origin]);
      if (cardCache?.key !== key) {
        cardCache = {
          key,
          sender: env.cards({
            irisUrl,
            appKey,
            origin: link.origin,
            token: secret('IRIS_TOKEN'),
            tlsFingerprint: env.env.IRIS_TLS_FINGERPRINT,
          }),
        };
      }
      return cardCache.sender;
    },
    sendText: async (context, roomId, text) => {
      const run = sandboxRuns.getStore();
      if (run) {
        run.sends.push({ kind: 'text', roomId, body: text });
        return;
      }
      refuseInSandboxProcess();
      if (context) {
        if (context.room.getIdAsString() === roomId) await context.reply(text);
        else await context.reply(text, roomId);
      } else if (bot) {
        await bot.api.reply(roomId, text);
      } else {
        throw new Error('studio.start({ bot })가 불리지 않아 보낼 수 없습니다');
      }
    },
    sendImage: async (context, roomId, url) => {
      const run = sandboxRuns.getStore();
      if (run) {
        run.sends.push({ kind: 'image', roomId, body: url });
        return;
      }
      refuseInSandboxProcess();
      await context.replyImageUrl(url, roomId);
    },
    irisHost,
  };

  const codeCommands = (): CodeCommand[] => {
    const found = new Map<string, CodeCommand>();
    for (const [name, raw] of nodeIris.getRegisteredCommands()) {
      const info = raw as CommandInfo;
      const controller = info.target ?? '';
      if (controller.startsWith('Studio_')) continue;
      const key = `${controller}.${info.method ?? name}`;
      if (found.has(key)) continue;
      found.set(key, {
        names: info.allCommands ?? [name],
        controller,
        ...(info.description ? { description: info.description } : {}),
        ...(info.category ? { category: info.category } : {}),
      });
    }
    return [...found.values()];
  };

  const reload = async (): Promise<LoadResult> => {
    const loaded = await loadContent({
      env,
      projectDir,
      validator: validator as Validator,
      codeCommandNames: codeCommands().flatMap((c) => c.names),
      previous: content,
      structures,
    });
    if (loaded.content) {
      content = loaded.content;
      const prefix = content.project.bot.prefix;
      if (commandPrefix === null) commandPrefix = prefix;
      else if (prefix !== commandPrefix) {
        log('warn', PREFIX_CHANGED(commandPrefix, prefix));
      }
    }
    for (const problem of loaded.result.problems) log('warn', problem);
    return loaded.result;
  };

  const findController = (featureId: string) => {
    const name = controllerClassName(featureId);
    for (const list of nodeIris.getRegisteredControllers().values()) {
      const found = (list as Array<new () => unknown>).find(
        (c) => c.name === name
      );
      if (found) return found;
    }
    return null;
  };

  const recordingApi = (input: SandboxInput, run: SandboxRun): IIrisAPI => {
    const record = (
      kind: RecordedSend['kind'],
      roomId: unknown,
      body: string
    ) => run.sends.push({ kind, roomId: String(roomId), body });
    const role = ROLE_CODES[input.senderRole];
    const api: Record<string, unknown> = {
      reply: async (roomId: unknown, message: string) =>
        record('text', roomId, message),
      replyImageUrl: async (roomId: unknown, url: string) =>
        record('image', roomId, url),
      replyImageUrls: async (roomId: unknown, urls: string[]) => {
        for (const url of urls) record('image', roomId, url);
      },
      replyMedia: async (roomId: unknown) =>
        record('image', roomId, '(미디어)'),
      replyFile: async (roomId: unknown) => record('image', roomId, '(파일)'),
      // node-iris 의 User.getType() 이 묻는 역할: 입력에서 고른 역할로 답한다
      query: async (sql: string) =>
        sql.includes('link_member_type') && role !== null
          ? [{ link_member_type: role }]
          : [],
    };
    return new Proxy(api, {
      get: (target, name) =>
        target[name as string] ??
        (() => {
          throw new Error(
            `샌드박스에서는 ${String(name)}을 사용할 수 없습니다`
          );
        }),
    }) as unknown as IIrisAPI;
  };

  const contextFor = (input: SandboxInput, run: SandboxRun) => {
    const member = { userId: input.senderId, nickName: input.senderName };
    const feed =
      input.kind === 'join'
        ? { feedType: 4, members: [member] }
        : input.kind === 'leave'
          ? { feedType: 2, member }
          : { feedType: 6, member };
    const message = input.kind === 'message';
    logId += 1;
    return nodeIris.fromFrame(
      {
        room: input.roomName,
        sender: input.senderName,
        json: {
          id: String(logId),
          chat_id: input.roomId,
          user_id: input.senderId,
          type: message ? 1 : 0,
          message: message ? (input.text ?? '') : JSON.stringify(feed),
          attachment: '{}',
          v: JSON.stringify({
            origin: message
              ? 'MSG'
              : input.kind === 'join'
                ? 'NEWMEM'
                : 'DELMEM',
          }),
        },
      },
      recordingApi(input, run)
    );
  };

  /** node-iris 와 같은 명령 비교: 같거나, 뒤에 공백이 온다. 맞으면 param 을 채운다 */
  const commandMatch = (context: ChatContext, commands: string[]) => {
    // 글 메시지(type 1)의 msg 는 항상 글자다 (contextFor 가 만든다)
    const text = context.message.msg as string;
    for (const full of commands) {
      if (text === full || text.startsWith(`${full} `)) {
        const param = text.slice(full.length + 1).trim();
        context.message.command = full;
        context.message.param = param === '' ? undefined : param;
        context.message.hasParam = param !== '';
        return true;
      }
    }
    return false;
  };

  const sandbox = async (
    input: SandboxInput,
    http: SandboxHttp = { mode: 'fake', responses: {} }
  ): Promise<SandboxResult> => {
    const run: SandboxRun = {
      sends: [],
      trace: [],
      store: store.copy(),
      http,
      forceDue: input.runScheduleOf ?? null,
    };
    const matched: string[] = [];
    const result = () => ({
      matched,
      trace: run.trace.map((step) =>
        step.note === undefined ? step : { ...step, note: redact(step.note) }
      ),
      sends: run.sends,
      codeHandlersRan: false,
    });
    if (!KAKAO_ID.test(input.roomId) || !KAKAO_ID.test(input.senderId)) {
      run.trace.push({
        featureId: '',
        at: 'input',
        outcome: 'error',
        note: '방 ID와 보낸 사람 ID는 숫자여야 합니다',
      });
      return result();
    }
    const features = [...(content?.features.values() ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id)
    );
    await sandboxRuns.run(run, async () => {
      for (const feature of features) {
        const trigger = feature.trigger;
        let context: ChatContext | null = null;
        if (input.runScheduleOf !== undefined) {
          if (
            feature.id !== input.runScheduleOf ||
            trigger.type !== 'schedule'
          ) {
            continue;
          }
        } else {
          context = contextFor(input, run);
          const kind = input.kind === 'kicked' ? 'leave' : input.kind;
          if (trigger.type === 'command') {
            const prefix = trigger.prefix ?? (commandPrefix as string);
            if (
              kind !== 'message' ||
              !commandMatch(
                context,
                trigger.names.map((n) => prefix + n)
              )
            ) {
              continue;
            }
          } else if (trigger.type === 'keyword') {
            if (kind !== 'message' || !feature_(feature.id).matches(context)) {
              continue;
            }
          } else if (trigger.type !== kind) continue;
        }
        matched.push(feature.id);
        const Controller = findController(feature.id);
        if (!Controller) {
          run.trace.push({
            featureId: feature.id,
            at: 'trigger',
            outcome: 'error',
            note: '생성된 코드를 찾지 못했습니다. 코드를 만든 뒤 빌드해 주세요',
          });
          continue;
        }
        const method = context ? 'run' : 'tick';
        try {
          const instance = new Controller() as Record<string, unknown>;
          await (
            instance[method] as (c: ChatContext | null) => Promise<void>
          ).call(instance, context);
        } catch (error) {
          run.trace.push({
            featureId: feature.id,
            at: 'handler',
            outcome: 'error',
            note: (error as Error).message,
          });
        }
      }
    });
    return result();
  };

  const onParentMessage = async (raw: unknown) => {
    if (typeof raw !== 'object' || raw === null) return;
    const message = raw as Record<string, unknown>;
    const ipc = env.ipc as NonNullable<Environment['ipc']>;
    if (message.type === 'reload') {
      const result = await reload();
      ipc.send({
        type: 'reloaded',
        ok: result.ok,
        ...(result.ok ? {} : { message: redact(result.problems.join('\n')) }),
      });
    } else if (message.type === 'sandbox' && typeof message.id === 'number') {
      const result = await sandbox(
        message.input as SandboxInput,
        sandboxHttpOf(message)
      );
      ipc.send({ type: 'sandbox-result', id: message.id, result });
    } else if (message.type === 'shutdown') {
      await runtime.stop();
      env.exit(0);
    }
  };

  const prepare = async (dir: string | undefined) => {
    projectDir = dir ?? env.cwd();
    if (engineFactory === null) engineFactory = await loadEngineFactory();
    if (validator === null) validator = await loadValidator();
    store = new StateStore(env, `${projectDir}/${STATE_DIR}/state.json`);
    await store.load();
    secret('IRIS_TOKEN');
    await reload();
    started = true;
  };

  const connectParent = (ipc: NonNullable<Environment['ipc']>) => {
    ipc.onMessage((message) => {
      onParentMessage(message).catch((error: unknown) =>
        log(
          'error',
          `부모의 요청을 처리하지 못했습니다: ${(error as Error).message}`
        )
      );
    });
    // 부모(백엔드)가 죽으면 봇도 끝난다 (떠도는 봇을 남기지 않는다)
    ipc.onDisconnect(() => {
      void runtime.stop().then(() => env.exit(0));
    });
    const ready: FromBot = {
      type: 'ready',
      runtimeVersion: RUNTIME_VERSION,
      features: [...(content?.features.keys() ?? [])],
      codeCommands: codeCommands(),
    };
    ipc.send(ready);
  };

  const feature_ = (id: string): Handle => {
    let handle = handles.get(id);
    if (!handle) {
      handle = new Handle(id, shared);
      handles.set(id, handle);
    }
    return handle;
  };

  /** 방별 대화 수 세기: 스케줄의 "최소 대화 수" 조건이 쓴다 */
  class StudioActivityCounter {
    async count(context: ChatContextLike): Promise<void> {
      if (!started || sandboxOnly) return;
      const roomId = context.room.getIdAsString();
      store.data.activity[roomId] = (store.data.activity[roomId] ?? 0) + 1;
      store.saveLater(ACTIVITY_SAVE_DELAY_MS);
    }
  }
  // 데코레이터 문법 대신 node-iris 의 데코레이터 함수를 직접 부른다 (이 패키지는 experimentalDecorators 를 켜지 않는다)
  const proto = StudioActivityCounter.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(
    proto,
    'count'
  ) as PropertyDescriptor;
  Object.defineProperty(proto, 'count', OnMessage(proto, 'count', descriptor));
  MessageController(StudioActivityCounter);

  // ── 닉네임 변경 이벤트: 처리기가 하나라도 있는 동안만 Iris 의 /ws 에 따로 붙는다 ──
  const nicknameHandlers = new Set<NicknameChangeHandler>();
  let memberListener: IrisListener | null = null;
  let memberRetry: unknown = null;
  let memberRetryMs = MEMBER_EVENTS_RETRY_MS;
  let memberWarned = false;

  const dispatchNickname = (text: string) => {
    const change = nicknameChangeOf(text);
    if (!change) return;
    for (const handler of nicknameHandlers) {
      void Promise.resolve()
        .then(() => handler(change))
        .catch((error: unknown) =>
          log(
            'warn',
            MEMBER_EVENTS_MESSAGES.handlerFailed(
              error instanceof Error ? error.message : String(error)
            )
          )
        );
    }
  };

  const closeMembers = () => {
    if (memberRetry !== null) env.clearTimeout(memberRetry);
    memberRetry = null;
    const listener = memberListener;
    memberListener = null;
    listener?.close();
  };

  const connectMembers = () => {
    if (memberListener || memberRetry !== null || nicknameHandlers.size === 0)
      return;
    const url = env.env.IRIS_URL;
    // 지문 고정은 인증 기관 검사를 끄고 지문만 비교해야 해서, 봇 프로세스 안에서는 아직 하지 않는다
    if (!url || env.env.IRIS_TLS_FINGERPRINT) {
      if (!memberWarned)
        log(
          'warn',
          url ? MEMBER_EVENTS_MESSAGES.pinned : MEMBER_EVENTS_MESSAGES.noUrl
        );
      memberWarned = true;
      return;
    }
    const token = secret('IRIS_TOKEN');
    const listener: IrisListener = env.listenIris(
      { url, ...(token ? { token } : {}) },
      {
        onOpen: () => {
          memberRetryMs = MEMBER_EVENTS_RETRY_MS;
        },
        onText: dispatchNickname,
        onClose: (reason) => {
          // 처리기를 모두 떼어 닫았으면 closeMembers 가 이미 memberListener 를 비웠다
          if (memberListener !== listener) return;
          memberListener = null;
          log(
            'warn',
            MEMBER_EVENTS_MESSAGES.closed(reason, memberRetryMs / 1000)
          );
          memberRetry = env.setTimeout(() => {
            memberRetry = null;
            connectMembers();
          }, memberRetryMs);
          memberRetryMs = Math.min(
            memberRetryMs * 2,
            MEMBER_EVENTS_RETRY_MAX_MS
          );
        },
      }
    );
    memberListener = listener;
  };

  const runtime: Runtime = {
    version: RUNTIME_VERSION,
    controllers: [StudioActivityCounter],
    feature: (id: string) => feature_(id),
    reload,
    sandbox,
    async start(startOptions) {
      if (started) return;
      bot = startOptions.bot;
      if (startOptions.secret) readSecret = startOptions.secret;
      await prepare(startOptions.projectDir);
      if (env.ipc) {
        connectParent(env.ipc);
        return;
      }
      // Studio 밖에서 돌 때: studio/ 폴더가 바뀌면 다시 읽는다
      // 다시 읽을 때마다 보기도 새로 건다 (처음에 없던 features/ 가 나중에 생기거나 폴더가 바뀌어도 놓치지 않게)
      const watchAll = () => {
        for (const stopWatching of unwatch) stopWatching();
        unwatch = ['studio', FEATURES_DIR, EJECTED_DIR].map((dir) =>
          env.watch(`${projectDir}/${dir}`, schedule)
        );
      };
      const schedule = () => {
        if (reloadTimer !== null) env.clearTimeout(reloadTimer);
        reloadTimer = env.setTimeout(() => {
          reloadTimer = null;
          void reload().then(watchAll);
        }, RELOAD_DELAY_MS);
      };
      watchAll();
    },
    async startSandbox(sandboxOptions) {
      if (!env.ipc) {
        env.log('error', '샌드박스 전용 프로세스는 Studio가 실행해야 합니다');
        env.exit(1);
        return;
      }
      sandboxOnly = true;
      await prepare(sandboxOptions.projectDir);
      // 생성 코드를 불러야 Studio 컨트롤러가 node-iris 의 등록표에 들어간다. 생성 코드가 import 하는 런타임이
      // 이 런타임과 같은 것이어야 하므로, 이 함수는 봇 프로젝트 폴더에서 그 프로젝트의 런타임으로 부른다.
      try {
        await env.importModule(`${projectDir}/${GENERATED_ENTRY}`);
      } catch (error) {
        log(
          'error',
          `생성 코드(${GENERATED_ENTRY})를 불러오지 못했습니다. 코드를 만든 뒤 빌드해 주세요: ${(error as Error).message}`
        );
      }
      connectParent(env.ipc);
    },
    async stop() {
      for (const stopWatching of unwatch) stopWatching();
      unwatch = [];
      if (reloadTimer !== null) env.clearTimeout(reloadTimer);
      reloadTimer = null;
      started = false;
      nicknameHandlers.clear();
      closeMembers();
      await store.flush();
    },
    onNicknameChange(handler) {
      nicknameHandlers.add(handler);
      connectMembers();
      return () => {
        nicknameHandlers.delete(handler);
        if (nicknameHandlers.size === 0) closeMembers();
      };
    },
  };
  return runtime;
}
