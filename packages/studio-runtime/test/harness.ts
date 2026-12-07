// 런타임 하나를 가짜 환경 위에 띄우고, node-iris 의 진짜 ChatContext.fromFrame 으로 받은 메시지를 만든다.
// 컨텍스트에 넣는 IIrisAPI 는 보내기를 기록만 하는 가짜다 (아무것도 카카오톡으로 나가지 않는다).
import './cwd.ts';
import { ChatContext, type IIrisAPI } from '@delivery-junior/node-iris';
import type { Feature, Project, Rooms } from '@iris-box/studio-core';
import {
  hello,
  lookupScore,
  morningNotice,
  project,
  rooms,
  welcome,
} from '../../studio-core/test/fixtures.ts';
import type { EngineFactory } from '../src/core-bridge.ts';
import { type Runtime, createStudioRuntime } from '../src/runtime.ts';
import type { NodeIrisApi } from '../src/runtime.ts';
import {
  type FakeEnv,
  type FakeIpc,
  engineFactory,
  fakeEnv,
  fakeIpc,
  fakeValidator,
} from './fakes.ts';

export const DIR = '/bot';
export const MAIN_ROOM = '18400000000000001';
export const ADMIN_ROOM = '18400000000000002';
export const OTHER_ROOM = '18400000000000003';
export const USER = '400000002';
export const ADMIN_USER = '400000001';
/** 2026-12-07(월) 09:00:10 서울 */
export const MONDAY_9AM = Date.UTC(2026, 11, 7, 0, 0, 10);

/** 예제 프로젝트: rooms.json 에서 본방에 hello · welcome · lookup-score 를 켠다 */
export const testRooms: Rooms = {
  schemaVersion: 1,
  rooms: {
    ...rooms.rooms,
    [MAIN_ROOM]: {
      ...(rooms.rooms[MAIN_ROOM] as Rooms['rooms'][string]),
      features: {
        ...(rooms.rooms[MAIN_ROOM] as Rooms['rooms'][string]).features,
        'lookup-score': { enabled: true },
      },
    },
    [OTHER_ROOM]: { features: { hello: { enabled: false } } },
  },
};

export const EXAMPLES: Feature[] = [hello, lookupScore, morningNotice, welcome];

export interface Sent {
  room: string;
  text: string;
  kind: 'text' | 'image';
}

/** 보내기를 기록하고, 역할 조회(User.getType)에는 고른 역할 코드로 답하는 IIrisAPI */
export function recordingIris(sent: Sent[], role: number | null = 2): IIrisAPI {
  const api: Record<string, unknown> = {
    reply: async (room: string, text: string) =>
      sent.push({ room, text, kind: 'text' }),
    replyImageUrl: async (room: string, url: string) =>
      sent.push({ room, text: url, kind: 'image' }),
    query: async (sql: string) =>
      sql.includes('link_member_type') && role !== null
        ? [{ link_member_type: role }]
        : [],
    resolveUserName: async () => null,
  };
  return new Proxy(api, {
    get: (target, name) => {
      if (name in target) return target[name as string];
      throw new Error(`테스트가 알 수 없는 API 호출: ${String(name)}`);
    },
  }) as unknown as IIrisAPI;
}

let logId = 1000;

export interface MessageOptions {
  room?: string;
  roomName?: string;
  user?: string;
  name?: string;
  role?: number | null;
}

/** 받은 글 하나 (node-iris 가 만드는 것과 같은 진짜 ChatContext) */
export function message(
  sent: Sent[],
  text: string,
  options: MessageOptions = {}
): ChatContext {
  logId += 1;
  return ChatContext.fromFrame(
    {
      room: options.roomName ?? '본방',
      sender: options.name ?? '홍길동',
      json: {
        id: String(logId),
        chat_id: options.room ?? MAIN_ROOM,
        user_id: options.user ?? USER,
        type: 1,
        message: text,
        attachment: '{}',
        v: '{}',
      },
    },
    recordingIris(sent, options.role === undefined ? 2 : options.role)
  );
}

/** 입장(feedType 4)·나감(2)·내보내짐(6) 피드 */
export function feed(
  sent: Sent[],
  feedType: 2 | 4 | 6,
  name: string,
  options: MessageOptions = {}
): ChatContext {
  logId += 1;
  const member = { userId: Number(options.user ?? USER), nickName: name };
  const body =
    feedType === 4 ? { feedType, members: [member] } : { feedType, member };
  return ChatContext.fromFrame(
    {
      room: options.roomName ?? '본방',
      json: {
        id: String(logId),
        chat_id: options.room ?? MAIN_ROOM,
        user_id: options.user ?? USER,
        type: 0,
        message: JSON.stringify(body),
        attachment: '{}',
        v: '{}',
      },
    },
    recordingIris(sent)
  );
}

export interface Harness {
  env: FakeEnv;
  runtime: Runtime;
  /** bot.api.reply 로 나간 것 (스케줄·다른 방 보내기) */
  botSent: Sent[];
  ipc: FakeIpc | null;
  engines: ReturnType<typeof engineFactory>;
  put(path: string, value: unknown): void;
}

export interface HarnessOptions {
  features?: Feature[];
  project?: Project;
  rooms?: Rooms;
  now?: number;
  vars?: Record<string, string | undefined>;
  ipc?: boolean;
  env?: FakeEnv;
  start?: boolean;
  nodeIris?: NodeIrisApi;
  /** 진짜 문구 엔진 등 (없으면 가짜 엔진) */
  engine?: EngineFactory;
  /** true 면 검증기를 넣지 않는다 → 런타임이 @iris-box/studio-core/validate 의 진짜 검증기를 찾는다 */
  realValidator?: boolean;
}

export function writeProject(env: FakeEnv, options: HarnessOptions): void {
  const put = (path: string, value: unknown) =>
    env.files.set(`${DIR}/${path}`, JSON.stringify(value));
  put('studio/project.json', options.project ?? project);
  put('studio/rooms.json', options.rooms ?? testRooms);
  for (const feature of options.features ?? EXAMPLES) {
    put(`studio/features/${feature.id}.json`, feature);
  }
}

export async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const ipc = options.ipc ? fakeIpc() : null;
  const env =
    options.env ??
    fakeEnv({
      now: options.now ?? MONDAY_9AM,
      vars: {
        IRIS_URL: '127.0.0.1:3000',
        IRIS_TOKEN: 'iris-token-secret',
        KAKAOLINK_APP_KEY: 'kakao-app-key',
        SCORE_API_KEY: 'score-api-key-secret',
        ...options.vars,
      },
      ipc,
    });
  if (!options.env) writeProject(env, options);
  const engines = engineFactory();
  const runtime = createStudioRuntime(env, {
    engine: options.engine ?? engines,
    ...(options.realValidator ? {} : { validator: fakeValidator() }),
    ...(options.nodeIris ? { nodeIris: options.nodeIris } : {}),
  });
  const botSent: Sent[] = [];
  if (options.start !== false) {
    await runtime.start({
      projectDir: DIR,
      bot: {
        api: {
          reply: async (room, text) =>
            botSent.push({ room, text, kind: 'text' }),
        },
      },
    });
  }
  return {
    env,
    runtime,
    botSent,
    ipc: ipc as FakeIpc | null,
    engines,
    put: (path, value) =>
      env.files.set(
        `${DIR}/${path}`,
        typeof value === 'string' ? value : JSON.stringify(value)
      ),
  };
}
