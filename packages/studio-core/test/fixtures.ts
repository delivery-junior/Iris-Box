// docs/STUDIO.md 의 예제 세 개와 같은 기능 정의. 형(Feature)과 스키마 양쪽으로 확인한다.
import type { Feature, Project, Rooms } from '@iris-box/studio-core';

export const hello: Feature = {
  schemaVersion: 1,
  id: 'hello',
  name: '인사',
  description: '인사에 답합니다',
  category: '일반',
  enabledByDefault: false,
  trigger: { type: 'keyword', match: 'exact', patterns: ['안녕', 'ㅎㅇ'] },
  scope: { rooms: 'enabled' },
  guards: [
    {
      type: 'throttle',
      key: 'roomUser',
      max: 3,
      windowSeconds: 60,
      onLimited: 'throttled',
    },
  ],
  steps: [{ type: 'reply', template: 'reply' }],
  templates: {
    reply: '{nickname}님 안녕하세요!',
    throttled: '{seconds}초 뒤에 다시 해 주세요.',
  },
};

export const lookupScore: Feature = {
  schemaVersion: 1,
  id: 'lookup-score',
  name: '점수 조회',
  description: '/점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다',
  category: '조회',
  enabledByDefault: false,
  trigger: { type: 'command', names: ['점수', 'score'], args: 'required' },
  scope: { rooms: 'enabled' },
  guards: [
    { type: 'role', allow: ['HOST', 'MANAGER', 'NORMAL'] },
    { type: 'dailyQuota', key: 'user', max: 20, onLimited: 'quota' },
  ],
  steps: [
    {
      type: 'http',
      method: 'GET',
      url: '{config.apiBase}/score',
      query: { name: '{args}' },
      headers: { Authorization: { secret: 'SCORE_API_KEY' } },
      timeoutMs: 8000,
      output: 'result',
      onError: 'error',
    },
    {
      type: 'branch',
      cases: [
        {
          when: { left: '{result.items|length}', op: 'eq', right: 0 },
          do: [{ type: 'reply', template: 'notFound' }, { type: 'stop' }],
        },
        {
          when: { left: '{result.items|length}', op: 'gt', right: 1 },
          do: [{ type: 'reply', template: 'multiple' }, { type: 'stop' }],
        },
      ],
    },
    {
      type: 'kakaolink',
      templateId: 12345,
      args: {
        NICKNAME: '{args|mask}',
        SCORE: '{result.items.0.score|number}',
        DATE: '{now|date:"YYYY년 M월 D일 H시"}',
      },
      fallback: 'cardFallback',
    },
  ],
  templates: {
    cardFallback:
      '{args|mask}님 점수: {result.items.0.score|number}점 ({now|date:"YYYY년 M월 D일 H시"} 기준)',
    notFound: "'{args}' 님을 찾지 못했어요.",
    multiple:
      '같은 이름이 {result.items|length}명 있어요. 조금 더 정확히 입력해 주세요.',
    error: '조회 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.',
    quota: '오늘은 여기까지! 내일 다시 이용해 주세요.',
  },
  help: { show: true, usage: '/점수 [이름]' },
};

export const morningNotice: Feature = {
  schemaVersion: 1,
  id: 'morning-notice',
  name: '아침 공지',
  enabledByDefault: false,
  trigger: {
    type: 'schedule',
    when: { kind: 'daily', at: '09:00', days: [1, 2, 3, 4, 5] },
    exclude: [{ from: '06:00', to: '06:10' }],
  },
  scope: { rooms: 'list', roomIds: ['18400000000000001'] },
  guards: [{ type: 'minActivity', messages: 5 }, { type: 'skipIfSameAsLast' }],
  steps: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'message' }],
  templates: {
    message: '좋은 아침입니다! 오늘은 {now|date:"M월 D일 dddd"}입니다.',
  },
};

export const welcome: Feature = {
  schemaVersion: 1,
  id: 'welcome',
  name: '환영 인사',
  enabledByDefault: false,
  trigger: { type: 'join' },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [
    { type: 'reply', template: 'message' },
    { type: 'send', to: { kind: 'adminRoom' }, template: 'adminNote' },
  ],
  templates: {
    message: '{nickname}님 환영해요! 공지를 꼭 읽어 주세요.',
    adminNote: '[입장] {nickname}',
  },
};

export const codeHook: Feature = {
  schemaVersion: 1,
  id: 'settle',
  name: '정산 보기',
  enabledByDefault: false,
  trigger: { type: 'command', names: ['정산'], prefix: '!', args: 'optional' },
  scope: { rooms: 'enabled' },
  guards: [{ type: 'botAdmin', onDenied: 'denied' }],
  steps: [
    {
      type: 'code',
      ref: 'src/hooks/settle.ts#summary',
      output: 'summary',
      onError: 'error',
    },
    { type: 'reply', template: 'reply' },
  ],
  templates: {
    reply: '{summary.text}',
    denied: '봇 관리자만 쓸 수 있어요.',
    error: '계산하지 못했어요.',
  },
};

export const project: Project = {
  schemaVersion: 2,
  id: 'my-bot',
  name: '우리 방 봇',
  bot: {
    name: '막내봇',
    prefix: '/',
    timezone: 'Asia/Seoul',
    admins: ['400000001'],
    testRoomIds: ['18400000000000009'],
  },
  connection: { profile: 'local' },
  kakaoLink: {
    appKeySecret: 'KAKAOLINK_APP_KEY',
    origin: 'https://example.com',
  },
  config: { apiBase: 'https://api.example.com' },
  secrets: ['KAKAOLINK_APP_KEY', 'SCORE_API_KEY'],
  generator: { version: '1.0.0' },
};

export const rooms: Rooms = {
  schemaVersion: 1,
  rooms: {
    '18400000000000001': {
      label: '본방',
      adminRoomId: '18400000000000002',
      features: {
        hello: {
          enabled: true,
          templates: { reply: '어서 오세요, {nickname}님' },
        },
        welcome: { enabled: true },
      },
    },
  },
};

export const features = [hello, lookupScore, morningNotice, welcome, codeHook];
