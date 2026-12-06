// 시험용 메모리 포트: 화면 쪽에서 send 로 넣고, 백엔드가 보낸 것은 sent 에 쌓인다.
import type { ClientFrame, HelloFrame, ServerFrame } from '@iris-box/contract';
import type { BackendEnvironment, BackendPort } from '../src/api/backend.ts';
import type { BackendFiles } from '../src/config/files.ts';

export const environment: BackendEnvironment = {
  version: '9.9.9',
  homeDir: '/nonexistent/home',
  resourcesDir: '/nonexistent/resources',
  platform: 'linux',
  arch: 'x64',
};

/** 아무 데도 쓰지 않고 기록만 하는 파일 (진짜 홈 폴더를 건드리지 않는다) */
export function memoryFiles() {
  const written = new Map<string, string>();
  const files: BackendFiles = {
    read: (path) => written.get(path),
    writeAtomic: (path, text) => void written.set(path, text),
    append: (path, text) =>
      void written.set(path, (written.get(path) ?? '') + text),
    list: () => [],
    remove: (path) => void written.delete(path),
  };
  return { files, written };
}

export function memoryPort() {
  const sent: (ServerFrame | HelloFrame)[] = [];
  let onFrame: (frame: unknown) => void = () => {};
  let onClose: () => void = () => {};
  let wake: () => void = () => {};
  const port: BackendPort = {
    post: (frame) => {
      sent.push(frame);
      wake();
    },
    onFrame: (listener) => void (onFrame = listener),
    onClose: (listener) => void (onClose = listener),
  };
  return {
    port,
    sent,
    send: (frame: ClientFrame) => onFrame(frame),
    /** 봉투가 아닌 값도 넣어 본다 */
    sendRaw: (frame: unknown) => onFrame(frame),
    close: () => onClose(),
    /** 보낸 것이 count 개가 될 때까지 기다린다 */
    async until(count: number) {
      while (sent.length < count) {
        await new Promise<void>((resolve) => (wake = resolve));
      }
      return sent;
    },
    /** id 에 대한 첫 봉투 */
    byId(id: number) {
      return sent.find((f) => 'id' in f && f.id === id);
    },
  };
}
