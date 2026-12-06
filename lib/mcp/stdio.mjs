// stdio 전송: 표준 입력에서 줄을 읽어 처리기에 넘긴다. 입력이 끝나면 처리 중인 요청을 마치고 끝난다.
import { MAX_LINE_BYTES, lineSplitter } from './jsonrpc.mjs';

/**
 * @param {{ handleLine(line: string): void, oversize(): void, drain(): Promise<void> }} rpc
 * @param {NodeJS.ReadableStream} input 보통 process.stdin
 * @param {number} [maxLineBytes]
 * @returns {Promise<void>}
 */
export function serveStdio(rpc, input, maxLineBytes = MAX_LINE_BYTES) {
  const split = lineSplitter(maxLineBytes, (line) => rpc.handleLine(line), () => rpc.oversize());
  return new Promise((resolve) => {
    input.on('data', (chunk) => split.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    input.on('end', () => {
      split.end();
      rpc.drain().then(resolve);
    });
  });
}
