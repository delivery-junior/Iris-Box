// 받는 쪽이 먼저 끝났을 때(`iris-box status | head -1` 의 head): 표준 출력·오류에 쓰면 EPIPE 가 난다.
// Node 는 이를 처리하지 않은 'error' 로 보고 스택을 찍으며 죽는다. 그 대신 조용히 다룬다:
// - 표준 출력이 끊기면: 상태를 바꾸는 명령(up · backup …)은 중간에 끊기면 안 되므로 남은 출력만 버리고 끝까지 한다.
//   나머지(status · logs -f …)는 더 쓸 곳이 없으니 바로 끝낸다 (종료 코드는 그때까지 정한 것, 없으면 0).
// - 표준 오류만 끊기면: 안내만 버리고 계속한다 — 표준 출력을 받는 쪽은 아직 읽고 있을 수 있다.
// - EPIPE 가 아닌 쓰기 오류는 지금처럼 그대로 드러낸다.
import { changesState } from './main.ts';

export interface PipeStream {
  on(event: 'error', listener: (error: NodeJS.ErrnoException) => void): unknown;
}

export function quietOnBrokenPipe(
  argv: readonly string[],
  streams: { stdout: PipeStream; stderr: PipeStream },
  exit: () => void
): void {
  const keepGoing = changesState(argv);
  const listen = (stream: PipeStream, onBroken: () => void) =>
    stream.on('error', (error) => {
      if (error.code !== 'EPIPE') throw error;
      onBroken();
    });
  listen(streams.stdout, () => {
    if (!keepGoing) exit();
  });
  listen(streams.stderr, () => undefined);
}
