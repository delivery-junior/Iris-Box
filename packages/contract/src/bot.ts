// bot.* — 사용자의 봇 프로세스 (항상 백엔드가 띄운 별도 자식 프로세스).
import { Type } from 'typebox';
import { event, method } from './define.ts';

const ProjectRef = Type.Object(
  { projectId: Type.String() },
  { additionalProperties: false }
);

export const BOT_STATES = [
  'stopped',
  'installing', // 의존성 설치 중 (처음 한 번)
  'starting',
  'running',
  'crashed', // 스스로 죽음. 자동으로 다시 띄우지 않는다
  'stopping',
] as const;

export const BotStatus = Type.Object({
  state: Type.Enum(BOT_STATES),
  pid: Type.Optional(Type.Integer()),
  startedAtMs: Type.Optional(Type.Number()),
  /** crashed 일 때 종료 코드와 마지막 오류 한 줄 */
  exitCode: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
  lastError: Type.Optional(Type.String()),
  /** 코드를 다시 만들었거나 손코드가 바뀌어 다시 시작해야 반영되는 변경이 있는지 */
  restartPending: Type.Boolean(),
  runtimeVersion: Type.Optional(Type.String()),
});

/** 봇을 무엇으로 실행하나: 앱에 든 Node(기본 — Node.js 를 설치하지 않아도 된다) 또는 이 컴퓨터에 설치한 Node.js */
export const NODE_RUNNERS = ['bundled', 'system'] as const;

/** 아직 아무것도 고르지 않았을 때의 실행기. 백엔드가 저장된 선택이 없으면 이 값을 쓴다 (소유자 결정 2026-12-07) */
export const DEFAULT_NODE_RUNNER: (typeof NODE_RUNNERS)[number] = 'bundled';

export const BotRunner = Type.Object({
  /**
   * 지금 쓰는 실행기. 응답이라 늘 들어 있다 — 고른 적이 없으면 백엔드가 DEFAULT_NODE_RUNNER 를 채운다
   * (기본값을 정하는 곳은 백엔드 bot 영역의 상태 파일 기본값이다).
   */
  selected: Type.Enum(NODE_RUNNERS, { default: DEFAULT_NODE_RUNNER }),
  /** 이 컴퓨터에서 찾은 Node.js. 못 찾았으면 없다. usable 은 판이 봇 프로젝트의 요구(22.12 이상)를 채우는지 */
  system: Type.Optional(
    Type.Object({
      path: Type.String(),
      version: Type.String(),
      usable: Type.Boolean(),
    })
  ),
});

export const botMethods = {
  'bot.status': method(ProjectRef, BotStatus),
  'bot.start': method(ProjectRef, BotStatus),
  'bot.stop': method(ProjectRef, BotStatus),
  'bot.restart': method(ProjectRef, BotStatus),
  /** 지금 고른 실행기와 이 컴퓨터에서 찾은 Node.js (부를 때마다 다시 찾는다) */
  'bot.runner': method(
    Type.Object({}, { additionalProperties: false }),
    BotRunner
  ),
  /**
   * 실행기를 고른다. system 은 쓸 수 있는 Node.js 를 찾았을 때만 받는다. 고른 것은 다음에 시작하는 봇부터 쓴다
   * (떠 있는 봇은 다시 시작할 때).
   */
  'bot.setRunner': method(
    Type.Object(
      { runner: Type.Enum(NODE_RUNNERS) },
      { additionalProperties: false }
    ),
    BotRunner
  ),
} as const;

export const botEvents = {
  'bot.statusChanged': event(ProjectRef, BotStatus),
  'bot.log': event(
    ProjectRef,
    Type.Object({
      timeMs: Type.Number(),
      stream: Type.Enum(['stdout', 'stderr']),
      line: Type.String(),
    })
  ),
  /** 기능별 실행 기록: 트리거 매칭 → 조건 → 단계 */
  'bot.trace': event(
    ProjectRef,
    Type.Object({
      featureId: Type.String(),
      at: Type.String(),
      outcome: Type.Enum(['pass', 'block', 'ran', 'error', 'skipped']),
      note: Type.Optional(Type.String()),
      ms: Type.Optional(Type.Number()),
    })
  ),
} as const;
