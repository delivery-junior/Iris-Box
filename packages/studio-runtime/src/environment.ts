// 런타임이 바깥 세상과 닿는 곳을 모두 이 한 모양으로 받는다 (시계·타이머·파일·HTTP·카드·IPC·로그).
// 테스트는 가짜를 넣어 결정적으로 돌고(실제로 기다리지 않는다), 실제 봇은 node-environment.ts 의 것을 쓴다.
import type { FromBot } from '@iris-box/studio-core';

export interface HttpRequest {
  url: URL;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  /** 이보다 큰 응답은 읽다가 끊는다 */
  maxBytes: number;
}

export interface HttpResponse {
  status: number;
  body: string;
}

/** 카드 한 장 보내기 (node-iris KakaoLink.send 를 감싼 것) */
export interface CardSender {
  send(
    roomName: string,
    templateId: number,
    args: Record<string, string>
  ): Promise<void>;
}

export interface CardOptions {
  irisUrl: string;
  appKey: string;
  origin: string;
  token?: string;
  tlsFingerprint?: string;
}

/** Iris 의 /ws 에 붙는 데 쓰는 것 (IRIS_URL · IRIS_TOKEN · IRIS_TLS_FINGERPRINT) */
export interface IrisListenOptions {
  /** `host:port`, `http://…`, `https://…` */
  url: string;
  token?: string;
  /** https 일 때 고정할 인증서 SHA-256 지문 */
  tlsFingerprint?: string;
}

export interface IrisListenHandlers {
  onOpen(): void;
  /** 텍스트 프레임 하나 */
  onText(text: string): void;
  /** 연결하지 못했거나 끊겼다. close() 로 닫은 뒤에는 부르지 않는다 */
  onClose(reason: string): void;
}

export interface IrisListener {
  close(): void;
}

export interface Ipc {
  send(message: FromBot): void;
  onMessage(listener: (message: unknown) => void): void;
  onDisconnect(listener: () => void): void;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Environment {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** 환경 변수 (비밀값도 여기서 읽는다) */
  env: Readonly<Record<string, string | undefined>>;
  cwd(): string;
  /** 파일이 없으면 undefined */
  readText(path: string): Promise<string | undefined>;
  /** 폴더가 없으면 빈 배열 */
  listDir(path: string): Promise<string[]>;
  /** 같은 폴더의 임시 파일에 쓰고 이름을 바꾼다. 읽는 쪽은 옛 글자나 새 글자만 본다 */
  writeAtomic(path: string, text: string): Promise<void>;
  /** 폴더의 변경을 본다. 돌려준 함수로 그만 본다. 폴더가 없으면 아무것도 하지 않는다 */
  watch(dir: string, onChange: () => void): () => void;
  /** checkAddress 가 이유를 돌려주면 그 주소로 연결하지 않고 던진다 */
  request(
    request: HttpRequest,
    checkAddress: (address: string) => string | null
  ): Promise<HttpResponse>;
  /** 이름 하나를 풀어 나온 주소 전부 (연결한 Iris 의 이름이 어디로 풀리는지 보려고 쓴다). 못 풀면 던진다 */
  resolveAll(hostname: string): Promise<string[]>;
  cards(options: CardOptions): CardSender;
  /** Iris 의 /ws 를 듣는다 (닉네임 변경 이벤트처럼 node-iris 가 넘겨주지 않는 프레임용). 토큰은 헤더로만 보낸다 */
  listenIris(
    options: IrisListenOptions,
    handlers: IrisListenHandlers
  ): IrisListener;
  /** 샌드박스 전용 프로세스가 빌드된 생성 코드(dist/studio/generated/index.js)를 불러 컨트롤러를 등록한다 */
  importModule(path: string): Promise<unknown>;
  /** 부모(Studio 백엔드)와의 IPC. 없으면 null */
  ipc: Ipc | null;
  exit(code: number): void;
  log(level: LogLevel, message: string): void;
  sha256(text: string): string;
}
