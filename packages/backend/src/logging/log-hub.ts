// 화면의 로그 탭(app.log)으로 가는 받는 곳. 최근 줄을 메모리에 두고, 구독하면 그 줄부터 보내고 이어서 새 줄을 보낸다.
// 화면에는 계약의 모양(timeMs, level, source, message)만 간다 — fields(스택 등)는 파일에만 남는다.
import type { EventPayload } from '@iris-box/contract';
import { Observable, Subject } from 'rxjs';
import type { LogRecord, LogSink } from './logger.ts';

export type AppLogLine = EventPayload<'app.log'>;

export const DEFAULT_LOG_HUB_LINES = 1000;

export class LogHub implements LogSink {
  private readonly capacity: number;
  private readonly lines: AppLogLine[] = [];
  private readonly live = new Subject<AppLogLine>();

  constructor(capacity = DEFAULT_LOG_HUB_LINES) {
    this.capacity = capacity;
  }

  write(record: LogRecord): void {
    const line: AppLogLine = {
      timeMs: record.timeMs,
      level: record.level,
      source: record.source,
      message: record.message,
    };
    this.lines.push(line);
    if (this.lines.length > this.capacity) this.lines.shift();
    this.live.next(line);
  }

  recent(): AppLogLine[] {
    return [...this.lines];
  }

  /** 지금까지의 최근 줄 → 새 줄. 백엔드가 끝나면(complete) 함께 끝난다 */
  stream(): Observable<AppLogLine> {
    return new Observable<AppLogLine>((subscriber) => {
      for (const line of this.lines) subscriber.next(line);
      return this.live.subscribe(subscriber);
    });
  }

  complete(): void {
    this.live.complete();
  }
}
