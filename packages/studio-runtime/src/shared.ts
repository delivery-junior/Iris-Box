// 기능 손잡이(FeatureHandle)들이 함께 쓰는 런타임의 상태. runtime.ts 가 하나 만들어 모든 손잡이에 준다.
import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  RecordedSend,
  TemplateEngine,
  TraceStep,
} from '@iris-box/studio-core';
import type { Content } from './content.ts';
import type { CardSender, Environment } from './environment.ts';
import type { ChatContextLike } from './index.ts';
import type { StateStore } from './store.ts';

/** 샌드박스의 http 단계: 기본은 가짜 응답(단계 위치 → JSON), 'real' 이면 GET 만 실제로 */
export interface SandboxHttp {
  mode: 'fake' | 'real';
  responses: Record<string, unknown>;
}

/** 샌드박스 실행 하나. 이 안에서는 아무것도 보내지 않고 기록만 한다 */
export interface SandboxRun {
  sends: RecordedSend[];
  trace: TraceStep[];
  /** 실제 상태의 복사본 (실제 횟수를 깎지 않는다) */
  store: StateStore;
  http: SandboxHttp;
  /** "지금 실행"할 스케줄 기능 */
  forceDue: string | null;
}

export const sandboxRuns = new AsyncLocalStorage<SandboxRun>();

export interface Shared {
  env: Environment;
  /** 그 실행이 쓰는 내용 덩어리의 프로젝트 시간대로 만든 문구 엔진 */
  engine(content: Content): TemplateEngine;
  /** 지금 쓰는 내용. 불러오기 전이거나 project.json 이 없으면 null */
  content(): Content | null;
  /** 샌드박스 실행 중이면 그 복사본, 아니면 실제 상태 */
  store(): StateStore;
  secret(name: string): string | undefined;
  redact(text: string): string;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
  trace(step: TraceStep): void;
  /** 카드 보내는 도구. 설정이 모자라면 이유(글) */
  cards(): CardSender | string;
  /** 글 보내기: context 가 있으면 그 컨텍스트로, 없으면 bot.api 로. 샌드박스에서는 기록만 */
  sendText(
    context: ChatContextLike | null,
    roomId: string,
    text: string
  ): Promise<void>;
  sendImage(
    context: ChatContextLike,
    roomId: string,
    url: string
  ): Promise<void>;
  /** Iris 의 호스트 (http 단계가 그곳으로 요청하지 못하게) */
  irisHost(): string | null;
}
