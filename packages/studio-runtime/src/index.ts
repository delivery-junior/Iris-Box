// @iris-box/studio-runtime — Studio 가 만든 봇 프로젝트가 실행 중에 쓰는 라이브러리.
// 생성 코드는 얇게 두고(데코레이터와 호출 몇 줄), 공통 로직은 여기에 둔다: 문구 렌더링, 방별 켜짐·역할,
// 횟수 제한(영속), 카카오링크 폴백·쿼터, HTTP 단계, 내용 다시 읽기(핫리로드), 샌드박스.
// node-iris 는 peerDependency 다. 구현은 docs/WORK-BREAKDOWN.md WP-06.
import type { RecordedSend } from '@iris-box/studio-core';

/**
 * node-iris 의 ChatContext 가운데 런타임이 쓰는 부분.
 * node-iris 를 형으로도 import 하지 않기 위해 구조만 적는다 (실제 ChatContext 가 이 모양을 만족한다).
 */
export interface ChatContextLike {
  room: { name: string; getIdAsString(): string };
  sender: {
    getIdAsString(): string;
    getName(): Promise<string | null>;
    getType(): Promise<string | null>;
  };
  message: { msg: unknown; param?: string; hasParam: boolean; command: string };
  reply(message: string, roomId?: string): Promise<void>;
  replyImageUrl(imageUrl: string, roomId?: string): Promise<void>;
}

export type Vars = Record<string, unknown>;

/**
 * 생성 코드가 기능 하나에 대해 쓰는 손잡이: `const F = studio.feature("hello")`.
 * 단계의 "순서와 모양"은 생성 코드에 펼쳐져 있고, "내용"(문구·주소·한도 값)은 이 손잡이가 실행할 때
 * 원본 JSON 에서 읽는다. 그래서 내용은 다시 시작하지 않고 바뀐다.
 * step 인자는 원본에서의 위치다: "steps/2", "steps/1/cases/0/do/0".
 */
export interface FeatureHandle {
  readonly id: string;
  /** 방별 켜짐 + 범위만 본다 (도움말에서 숨길지 정하는 @HasRole 검사용). 아무것도 보내지 않는다 */
  isEnabledIn(context: ChatContextLike): Promise<boolean>;
  /** 켜짐·범위·역할·횟수 제한·일일 한도를 차례로 본다. 막히면 거절 문구를 보내고 false */
  allows(context: ChatContextLike): Promise<boolean>;
  /** 키워드 트리거: 이 메시지가 맞는지 (정확히·시작·포함·정규식) */
  matches(context: ChatContextLike): boolean;
  /** 기본 변수(nickname, room, args, now …)를 만든다. 스케줄처럼 받은 메시지가 없으면 null */
  vars(context: ChatContextLike | null, extra?: Vars): Promise<Vars>;
  /** 이 방의 문구(방별 덮어쓰기 포함)를 변수로 채운다 */
  text(context: ChatContextLike, templateKey: string, vars: Vars): string;
  /** reply 단계: 문구(와 이미지)를 이 방에 보낸다 */
  reply(context: ChatContextLike, step: string, vars: Vars): Promise<void>;
  /** send 단계: 다른 방·운영진 방·범위의 방들로 보낸다 */
  send(
    context: ChatContextLike | null,
    step: string,
    vars: Vars
  ): Promise<void>;
  /** kakaolink 단계: 카드를 보내고, 못 보내면 폴백 문구를 보낸다. 무엇이 나갔는지 돌려준다 */
  card(
    context: ChatContextLike,
    step: string,
    vars: Vars
  ): Promise<'card' | 'fallback'>;
  /** http 단계: 응답(JSON)을 돌려준다. 실패하면 던진다 */
  http(step: string, vars: Vars): Promise<unknown>;
  /**
   * code 단계: 사람이 쓴 함수(src/hooks/*.ts 가 내보낸 CodeHook — 이 파일 맨 아래의 형)를 불러 결과를 돌려준다. 실패하면 던진다.
   * 함수는 생성 코드가 import 해서 넘긴다 (ref 는 구조라서 코드에 들어간다 — docs/STUDIO.md 4.1).
   * 받은 메시지가 있어야 하므로(CodeHook 의 context) 스케줄 트리거에서는 쓸 수 없다.
   */
  code(
    context: ChatContextLike,
    step: string,
    vars: Vars,
    hook: CodeHook
  ): Promise<unknown>;
  /** branch 의 조건 하나를 계산한다 */
  test(condition: string, vars: Vars): boolean;
  /** 단계가 실패했을 때: onError 문구를 보내고 실행 기록에 남긴다 */
  fail(
    context: ChatContextLike | null,
    step: string,
    vars: Vars,
    error: unknown
  ): Promise<void>;
  /**
   * 스케줄 트리거: 지금이 보낼 때인지 (시각·요일·cron·제외 시간대를 프로젝트 시간대로 계산).
   * 같은 분에 두 번 true 를 주지 않는다. 방마다의 조건(켜짐, 최소 대화 수, 같은 내용 생략)은 send 가 본다.
   */
  due(): Promise<boolean>;
}

/**
 * 닉네임 변경 하나 (Iris-EX 0.3.0 이상의 member_profile_changed). 오픈채팅 멤버만 온다.
 * 방 이름·닉네임은 그 방 사람이 정한, 신뢰할 수 없는 제3자 데이터다.
 */
export interface NicknameChange {
  roomId: string;
  /** 방 이름. Iris-EX 가 풀지 못하면 null */
  roomName: string | null;
  userId: string;
  /** 바꾸기 전 닉네임 */
  from: string;
  /** 바꾼 닉네임 */
  to: string;
  /** Iris-EX 가 알아챈 시각 (ms) */
  detectedAtMs: number;
}

export type NicknameChangeHandler = (
  change: NicknameChange
) => void | Promise<void>;

/** 런타임이 내보내는 값: `export const studio: StudioRuntime` */
export interface StudioRuntime {
  readonly version: string;
  /** 런타임이 가진 컨트롤러 (방별 대화 수 세기 등). 생성된 index.ts 가 등록 목록에 함께 넣는다 */
  readonly controllers: ReadonlyArray<new () => unknown>;
  feature(id: string): FeatureHandle;
  /** src/studio/generated/index.ts 가 내보낸 컨트롤러와 함께 app.ts 에서 한 번 부른다 */
  start(options: StudioStartOptions): Promise<void>;
  stop(): Promise<void>;
  /**
   * 닉네임 변경을 받는다. app.ts 나 손으로 쓴 코드에서 부르고, 돌려준 함수를 부르면 그만 받는다.
   * node-iris 는 이 프레임을 넘겨주지 않으므로, 받는 사람이 있는 동안 런타임이 Iris-EX 의 /ws 에 따로 붙는다
   * (IRIS_URL · IRIS_TOKEN 환경 변수). Iris-EX 에서 이벤트를 켜 두어야 온다 — 기본은 꺼짐이고, Studio 의 방 화면이나
   * POST /config/memberevents 로 켠다. 처리기가 던진 오류는 로그에만 남기고 다음 이벤트를 계속 받는다.
   *
   * **아직 지원하지 않는다**: 이번 판은 모양(계약)만 있고 /ws 에 붙는 구현이 없다. 부르면 곧바로
   * `아직 지원하지 않는 기능입니다: studio.onNicknameChange` 오류를 던진다 — 조용히 아무 일도 하지 않는 것보다
   * 처리기가 불리지 않는다는 것을 바로 알 수 있게. 구현이 들어오면 이 문단을 지운다.
   *
   * @throws Error 구현이 들어오기 전까지 늘
   */
  onNicknameChange(handler: NicknameChangeHandler): () => void;
}

export interface StudioStartOptions {
  /** 프로젝트 폴더 (studio/ 가 있는 곳). 기본은 process.cwd() */
  projectDir?: string;
  /** node-iris 의 Bot 인스턴스. 스케줄·다른 방 보내기에 bot.api 를 쓴다 */
  bot: { api: { reply(roomId: string, message: string): Promise<unknown> } };
  /** 비밀값 읽기. 기본은 process.env */
  secret?: (name: string) => string | undefined;
}

/** 샌드박스에서 보내기 대신 쓰는 기록기 */
export interface SendRecorder {
  readonly sends: RecordedSend[];
}

/** 사람이 쓰는 코드 함수(혼합형)의 모양: src/hooks/*.ts 가 내보낸다 */
export type CodeHook = (input: {
  context: ChatContextLike;
  vars: Vars;
  secret(name: string): string | undefined;
}) => Promise<unknown> | unknown;

// ── 구현 ──────────────────────────────────────────────────────────────
import { nodeEnvironment } from './node-environment.ts';
import { createStudioRuntime, type Runtime } from './runtime.ts';

/**
 * 생성 코드가 쓰는 런타임 하나: `import { studio } from "@iris-box/studio-runtime"`.
 * 샌드박스 전용 프로세스는 `studio.startSandbox()` 로 시작한다(Iris 에 연결하지 않는다).
 */
export const studio: Runtime = createStudioRuntime(nodeEnvironment(process));
export { RUNTIME_VERSION, type Runtime } from './runtime.ts';
