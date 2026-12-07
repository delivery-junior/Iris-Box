// 구조화된 로그. 모든 줄은 가림(Redactor)을 거친 뒤에 받는 곳(LogSink)으로 간다 —
// 파일(file-sink.ts), 화면의 로그 탭(log-hub.ts), 테스트의 기록.
// 영역 코드는 `logger.for('runtime')` 처럼 출처를 붙인 SourceLogger 를 주입받아 쓴다.
import type { Redactor } from './redact.ts';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** 받는 곳에 가는 한 줄. 이미 가려져 있다 */
export interface LogRecord {
  timeMs: number;
  level: LogLevel;
  /** 어디서 (app, transport, runtime, iris, studio, bot, …) */
  source: string;
  /** 사람이 읽을 한 줄 */
  message: string;
  /** 덧붙이는 값. 파일에만 남고 화면의 로그 탭에는 가지 않는다 (오류의 스택 등) */
  fields?: Record<string, unknown>;
}

export interface LogSink {
  write(record: LogRecord): void;
}

export interface SourceLogger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  clock: () => number;
  redactor: Redactor;
  /** 이보다 낮은 단계는 버린다. 기본 info */
  minLevel?: LogLevel;
  /** 받는 곳이 던진 오류. 로그가 다시 로그를 부르지 않도록 여기서는 아무것도 적지 않는다. 기본은 버림 */
  onSinkError?: (error: unknown) => void;
}

export class Logger {
  private readonly clock: () => number;
  private readonly redactor: Redactor;
  private readonly minRank: number;
  private readonly onSinkError: (error: unknown) => void;
  private readonly sinks = new Set<LogSink>();

  constructor(options: LoggerOptions) {
    this.clock = options.clock;
    this.redactor = options.redactor;
    this.minRank = LOG_LEVELS.indexOf(options.minLevel ?? 'info');
    this.onSinkError = options.onSinkError ?? (() => {});
  }

  /** 받는 곳을 붙인다. 돌려주는 함수를 부르면 뗀다 */
  addSink(sink: LogSink): () => void {
    this.sinks.add(sink);
    return () => void this.sinks.delete(sink);
  }

  for(source: string): SourceLogger {
    return {
      debug: (message, fields) => {
        this.log('debug', source, message, fields);
      },
      info: (message, fields) => {
        this.log('info', source, message, fields);
      },
      warn: (message, fields) => {
        this.log('warn', source, message, fields);
      },
      error: (message, fields) => {
        this.log('error', source, message, fields);
      },
    };
  }

  log(
    level: LogLevel,
    source: string,
    message: string,
    fields?: Record<string, unknown>
  ): void {
    if (LOG_LEVELS.indexOf(level) < this.minRank) return;
    const record: LogRecord = {
      timeMs: this.clock(),
      level,
      source: this.redactor.redact(source),
      message: this.redactor.redact(message),
    };
    if (fields) {
      record.fields = this.redactor.redactValue(fields) as Record<
        string,
        unknown
      >;
    }
    for (const sink of this.sinks) {
      try {
        sink.write(record);
      } catch (error) {
        this.onSinkError(error);
      }
    }
  }
}
