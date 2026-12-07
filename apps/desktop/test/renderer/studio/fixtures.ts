// Studio 화면 테스트와 화면 비교(gallery)가 함께 쓰는 가짜 데이터. 모양은 계약 · 스키마 그대로다.
import type { MethodOutput } from '@iris-box/contract';
import type {
  Feature,
  Project,
  Rooms,
  SandboxResult,
} from '@iris-box/studio-core';
import { createFakeRpc, type FakeRpc, type Handlers } from './fake-rpc.ts';

export const ROOM_MAIN = '18400000000000001';
export const ROOM_ADMIN = '18400000000000002';
export const ROOM_TEST = '18400000000000003';

export const project: Project = {
  schemaVersion: 2,
  id: 'makbot',
  name: '막내봇',
  bot: {
    name: '막내봇',
    prefix: '/',
    timezone: 'Asia/Seoul',
    admins: ['400000001'],
    testRoomIds: [ROOM_TEST],
  },
  connection: { profile: 'local' },
  kakaoLink: { appKeySecret: 'KAKAO_APP_KEY', origin: 'https://example.com' },
  config: { site: 'https://example.com' },
  secrets: ['KAKAO_APP_KEY', 'SCORE_API_KEY'],
  generator: { version: '1.0.0' },
};

export const rooms: Rooms = {
  schemaVersion: 1,
  rooms: {
    [ROOM_MAIN]: {
      label: '본방',
      adminRoomId: ROOM_ADMIN,
      features: {
        hello: {
          enabled: true,
          templates: { reply: '어서 오세요, {nickname}님' },
        },
      },
    },
    '18400000000000009': { label: '옛 방', features: {} },
  },
};

export const hello: Feature = {
  schemaVersion: 1,
  id: 'hello',
  name: '인사',
  description: '인사에 답합니다',
  enabledByDefault: false,
  trigger: { type: 'keyword', match: 'exact', patterns: ['안녕', 'ㅎㅇ'] },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [{ type: 'reply', template: 'reply' }],
  templates: { reply: '{nickname}님 안녕하세요!' },
};

/** 동작이 여러 종류인 기능 (편집 화면의 "동작" 구획 그림) */
export const score: Feature = {
  schemaVersion: 1,
  id: 'score',
  name: '점수 조회',
  enabledByDefault: false,
  trigger: { type: 'command', names: ['점수', '스코어'], args: 'optional' },
  scope: { rooms: 'list', roomIds: [ROOM_MAIN] },
  guards: [
    { type: 'role', allow: ['HOST', 'MANAGER'], onDenied: 'denied' },
    { type: 'dailyQuota', key: 'user', max: 20, onLimited: 'limited' },
  ],
  steps: [
    {
      type: 'http',
      method: 'GET',
      url: '{config.site}/score',
      query: { name: '{args}' },
      headers: { 'X-Api-Key': { secret: 'SCORE_API_KEY' } },
      timeoutMs: 5000,
      output: 'result',
      onError: 'httpError',
    },
    {
      type: 'branch',
      cases: [
        {
          when: { left: '{result.items|length}', op: 'eq', right: 0 },
          do: [{ type: 'reply', template: 'none' }, { type: 'stop' }],
        },
      ],
      otherwise: [
        {
          type: 'kakaolink',
          templateId: 12345,
          args: {
            NICKNAME: '{nickname|mask}',
            SCORE: '{result.items.0.score|number}',
          },
          fallback: 'scoreText',
        },
      ],
    },
  ],
  templates: {
    denied: '부방장 이상만 쓸 수 있습니다.',
    limited: '오늘은 더 쓸 수 없습니다. {seconds}초 뒤에 다시 해 주세요.',
    httpError: '점수를 불러오지 못했습니다.',
    none: '{args}님의 점수가 없습니다.',
    scoreText: '{nickname|mask}님 점수: {result.items.0.score|number}점',
  },
};

export const morning: Feature = {
  schemaVersion: 1,
  id: 'morning-notice',
  name: '아침 공지',
  enabledByDefault: false,
  trigger: {
    type: 'schedule',
    when: { kind: 'daily', at: '09:00', days: [1, 2, 3, 4, 5] },
  },
  scope: { rooms: 'list', roomIds: [ROOM_MAIN] },
  guards: [{ type: 'skipIfSameAsLast' }],
  steps: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'notice' }],
  templates: { notice: '좋은 아침입니다.' },
};

type Row = MethodOutput<'studio.features'>['features'][number];

export const featureRows: Row[] = [
  {
    id: 'hello',
    origin: 'studio',
    name: '인사',
    description: '인사에 답합니다',
    triggerLabel: '키워드 "안녕" 외 1',
    managed: 'managed',
    enabledRooms: 3,
    issues: [],
  },
  {
    id: 'score',
    origin: 'studio',
    name: '점수 조회',
    triggerLabel: '명령 /점수',
    managed: 'stale',
    enabledRooms: 1,
    issues: [],
  },
  {
    id: 'morning-notice',
    origin: 'studio',
    name: '아침 공지',
    triggerLabel: '매일 09:00 (월–금)',
    managed: 'modified',
    enabledRooms: 1,
    issues: [],
  },
  {
    id: 'welcome',
    origin: 'studio',
    name: '환영 인사',
    triggerLabel: '입장',
    managed: 'managed',
    issues: [
      {
        code: 'F001',
        severity: 'error',
        path: '/steps/0/template',
        message:
          '문구 `welcome`이 없습니다. 문구를 추가하거나 다른 문구를 골라 주세요.',
      },
    ],
  },
  {
    id: 'future',
    origin: 'studio',
    name: '새 판 기능',
    triggerLabel: '명령 /새',
    managed: 'unsupported',
    issues: [],
  },
  {
    id: 'ping',
    origin: 'code',
    name: 'ping',
    triggerLabel: '명령 >>ping',
    issues: [],
  },
];

export const sandboxResult: SandboxResult = {
  matched: ['score'],
  trace: [
    { featureId: 'score', at: 'trigger', outcome: 'pass', note: '/점수' },
    { featureId: 'score', at: 'scope', outcome: 'pass' },
    { featureId: 'score', at: 'guard:role', outcome: 'pass', note: '일반' },
    {
      featureId: 'score',
      at: 'guard:dailyQuota',
      outcome: 'pass',
      note: '3/20',
    },
    {
      featureId: 'score',
      at: 'step:1:http',
      outcome: 'ran',
      ms: 120,
      note: '가짜 응답',
    },
    { featureId: 'score', at: 'step:2:branch', outcome: 'skipped' },
    { featureId: 'score', at: 'step:3:kakaolink', outcome: 'ran', ms: 4 },
  ],
  sends: [
    {
      kind: 'kakaolink',
      roomId: ROOM_MAIN,
      body: '홍*동님 점수: 1,234점',
      card: { templateId: 12345, args: { NICKNAME: '홍*동', SCORE: '1,234' } },
    },
  ],
  codeHandlersRan: false,
};

export const DIFF = [
  '--- a/src/studio/generated/morning-notice.ts',
  '+++ b/src/studio/generated/morning-notice.ts',
  '@@ -10,4 +10,5 @@',
  ' export class MorningNotice {',
  '-  @Schedule("0 9 * * 1-5")',
  '+  @Schedule("0 8 * * 1-5")',
  '+  // 8시로 당김',
  '   async run() {',
  '\\ No newline at end of file',
].join('\n');

const FEATURES: Record<string, Feature> = {
  hello,
  score,
  'morning-notice': morning,
};
const MANAGED: Record<string, 'managed' | 'stale' | 'modified'> = {
  hello: 'managed',
  score: 'stale',
  'morning-notice': 'modified',
};

/** 화면이 부르는 것 전부에 정상 응답을 하는 가짜. 테스트가 handlers 를 바꿔 오류 · 빈 상태를 만든다 */
export function defaultHandlers(): Handlers {
  return {
    'studio.projects': () => ({
      projects: [{ id: 'p1', name: '막내봇', dir: '/projects/makbot' }],
    }),
    'studio.project': () => ({ project, rooms, issues: [] }),
    'studio.features': () => ({ features: featureRows }),
    'studio.feature': ({ featureId }) => {
      const feature = FEATURES[featureId];
      if (feature === undefined) throw new Error('없는 기능입니다.');
      return { feature, managed: MANAGED[featureId] ?? 'managed', issues: [] };
    },
    'studio.saveFeature': () => ({
      issues: [],
      restartRequired: false,
      reloaded: true,
    }),
    'studio.saveProject': () => ({ issues: [] }),
    'studio.saveRooms': () => ({ issues: [], reloaded: true }),
    'studio.deleteFeature': () => ({ deleted: true }),
    'studio.generate': () => ({
      decisions: [
        {
          featureId: 'hello',
          path: 'src/studio/generated/hello.ts',
          before: 'managed',
          action: 'unchanged',
        },
        {
          featureId: 'score',
          path: 'src/studio/generated/score.ts',
          before: 'stale',
          action: 'written',
        },
        {
          featureId: 'morning-notice',
          path: 'src/studio/generated/morning-notice.ts',
          before: 'modified',
          action: 'skipped',
        },
      ],
      restartRequired: true,
    }),
    'studio.diff': () => ({ diff: DIFF }),
    'studio.revert': ({ featureId }) => ({
      featureId,
      path: `src/studio/generated/${featureId}.ts`,
      before: 'modified',
      action: 'written',
    }),
    'studio.eject': ({ featureId }) => ({
      movedTo: `src/features/${featureId}.ts`,
    }),
    'studio.sandbox': () => sandboxResult,
    'studio.testSend': () => ({ delivered: true }),
    'bot.status': () => ({
      state: 'running',
      pid: 1234,
      restartPending: false,
    }),
    'bot.start': () => ({ state: 'running', pid: 1235, restartPending: false }),
    'bot.stop': () => ({ state: 'stopping', pid: 1234, restartPending: false }),
    'bot.restart': () => ({
      state: 'running',
      pid: 1236,
      restartPending: false,
    }),
    'app.openInEditor': () => ({ opened: 'editor' }),
    'iris.connections': () => ({
      connections: [
        {
          profileId: 'local',
          name: '이 컴퓨터',
          kind: 'local',
          origin: '127.0.0.1:3000',
          state: 'connected',
          botId: '400000001',
          systemEvents: true,
        },
      ],
    }),
    'iris.rooms': () => ({
      rooms: [
        { id: ROOM_MAIN, name: '본방' },
        { id: ROOM_ADMIN, name: '운영진' },
        { id: ROOM_TEST, name: '시험방' },
      ],
    }),
    'iris.members': () => ({
      members: [
        { userId: '400000002', nickname: '홍길동' },
        { userId: '400000003', nickname: '김철수' },
      ],
    }),
    'iris.recentMessages': ({ roomId }) => ({
      messages: [
        {
          id: '900000001',
          roomId,
          senderId: '400000003',
          senderName: '김철수',
          text: '/점수 홍길동',
          typeName: 'text',
          atMs: 1_765_000_000_000,
          mine: false,
        },
      ],
    }),
  };
}

/** Iris-EX 0.3.0 에 연결된 상태 (전체 방 목록 · 역할 · 닉네임 변경 알림 · 데몬 로그를 쓰는 화면용) */
export function irisExHandlers(): Handlers {
  return {
    'iris.connections': () => ({
      connections: [
        {
          profileId: 'local',
          name: '이 컴퓨터',
          kind: 'local',
          origin: '127.0.0.1:3000',
          state: 'connected',
          serverName: 'Iris-EX',
          serverVersion: '0.3.0',
          botId: '400000001',
          systemEvents: true,
          features: [
            'replyStatus',
            'sendHealth',
            'allRooms',
            'memberRoles',
            'memberEvents',
            'daemonLogs',
          ],
          textReply: 'ok',
          memberEvents: false,
        },
      ],
    }),
    'iris.allRooms': ({ cursor }) =>
      cursor === undefined
        ? {
            rooms: [
              {
                id: ROOM_MAIN,
                name: '본방',
                updatedAt: '1796551234',
                type: 'OM',
                memberCount: 128,
              },
              {
                id: ROOM_ADMIN,
                name: '운영진',
                updatedAt: '1796550000',
                type: 'MultiChat',
                memberCount: 5,
              },
            ],
            nextCursor: ROOM_ADMIN,
            hasMore: true,
          }
        : {
            rooms: [
              {
                id: ROOM_TEST,
                name: '시험방',
                type: 'MemoChat',
                memberCount: 1,
              },
            ],
            hasMore: false,
          },
    'iris.members': ({ roles }) => ({
      members: [
        {
          userId: '400000002',
          nickname: '홍길동',
          ...(roles ? { role: 'HOST' as const } : {}),
        },
        {
          userId: '400000003',
          nickname: '김철수',
          ...(roles ? { role: 'MANAGER' as const } : {}),
        },
        { userId: '400000004', nickname: '이영희' },
      ],
    }),
    'iris.setMemberEvents': ({ enable }) => ({ enabled: enable, saved: true }),
    'iris.daemonLogs': () => ({
      entries: [
        {
          seq: 1,
          atMs: new Date(2026, 11, 8, 9, 0, 1).getTime(),
          level: 'INFO',
          message: 'Iris-EX 0.3.0 started',
        },
        {
          seq: 2,
          atMs: new Date(2026, 11, 8, 9, 0, 4).getTime(),
          level: 'ERROR',
          message: 'reply timeout: not confirmed in 10s',
        },
      ],
      next: 2,
      more: false,
      gap: false,
    }),
  };
}

export function fakeStudio(overrides: Handlers = {}): FakeRpc {
  return createFakeRpc({ ...defaultHandlers(), ...overrides });
}
