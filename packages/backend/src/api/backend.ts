// 백엔드의 공개 모양: 실행 환경, 전송 수단, 영역별 처리기.
// 구현은 영역마다 NestJS 모듈 하나다 (docs/ARCHITECTURE.md "백엔드", docs/WORK-BREAKDOWN.md WP-07~09).
import type {
  EventName,
  EventParams,
  EventPayload,
  HelloFrame,
  MethodInput,
  MethodName,
  MethodOutput,
  ServerFrame,
} from '@iris-box/contract';
import type { Observable } from 'rxjs';

/** 백엔드가 뜰 때 받는 값. 데스크톱은 main 프로세스가, headless 는 CLI 가 채운다 */
export interface BackendEnvironment {
  /** 앱 버전 (package.json) */
  version: string;
  /** 설정·내려받은 파일을 두는 폴더 (~/.iris-box 또는 운영체제의 앱 데이터 폴더) */
  homeDir: string;
  /** 패키지에 함께 든 자원 폴더 (image/, compose.yaml, 봇 프로젝트 템플릿) */
  resourcesDir: string;
  platform: NodeJS.Platform;
  arch: string;
}

/**
 * 전송 수단. 봉투(계약의 ClientFrame / ServerFrame)를 실어 나르기만 한다.
 * 데스크톱: Electron MessagePort. headless(v2): loopback 소켓. 처리기는 전송 수단을 모른다.
 */
export interface BackendPort {
  post(frame: ServerFrame | HelloFrame): void;
  /** 포트로 들어온 값 그대로. 봉투의 모양인지는 전송 계층이 확인한다 */
  onFrame(listener: (frame: unknown) => void): void;
  onClose(listener: () => void): void;
}

/** 메서드 하나의 처리기. 입력은 전송 계층이 계약의 스키마로 이미 검사했다 */
export type MethodHandler<M extends MethodName> = (
  params: MethodInput<M>
) => Promise<MethodOutput<M>> | MethodOutput<M>;

/** 이벤트 하나의 원천. 구독이 끊기면 Observable 을 정리한다 */
export type EventSource<E extends EventName> = (
  params: EventParams<E>
) => Observable<EventPayload<E>>;

/** 한 영역(app, runtime, iris, studio, bot)이 구현해야 하는 처리기 묶음 */
export type HandlersFor<Prefix extends string> = {
  [
    M in MethodName as M extends `${Prefix}.${string}` ? M : never
  ]: MethodHandler<M>;
};

export type SourcesFor<Prefix extends string> = {
  [
    E in EventName as E extends `${Prefix}.${string}` ? E : never
  ]: EventSource<E>;
};

export interface Backend {
  /** 새 연결(창 하나)을 붙인다 */
  attach(port: BackendPort): void;
  /** 봇·VM·scrcpy 등 자식 프로세스를 정리하고 끝낸다 */
  close(): Promise<void>;
}
