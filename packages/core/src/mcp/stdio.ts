// stdio 전송: 입력 스트림에서 줄을 읽어 처리기에 넘긴다. 입력이 끝나면 처리 중인 요청을 마치고 끝난다.
// lib/mcp/stdio.mjs 를 옮겼다.
import { MAX_LINE_BYTES, lineSplitter } from './jsonrpc.ts';

/** serveStdio 가 쓰는 처리기의 모양 (createRpcServer, createMcpServer 가 돌려주는 것) */
export interface LineHandler {
  handleLine(line: string): unknown;
  oversize(): void;
  drain(): Promise<void>;
}

/** 입력 스트림 가운데 쓰는 부분 (보통 process.stdin) */
export interface LineInput {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
}

export function serveStdio(
  rpc: LineHandler,
  input: LineInput,
  maxLineBytes: number = MAX_LINE_BYTES
): Promise<void> {
  const split = lineSplitter(
    maxLineBytes,
    (line) => {
      void rpc.handleLine(line);
    },
    () => rpc.oversize()
  );
  return new Promise((resolve) => {
    input.on('data', (chunk) =>
      split.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    );
    input.on('end', () => {
      split.end();
      void rpc.drain().then(resolve);
    });
  });
}
