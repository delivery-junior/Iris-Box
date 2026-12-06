// 파일로 가는 받는 곳: <설정 폴더>/logs/app-YYYYMMDD.log, 한 줄에 JSON 하나, 7일 보관 (docs/ARCHITECTURE.md "로그").
// 날짜는 UTC 기준이다 (시간대가 바뀌어도 파일 이름이 흔들리지 않게).
// 봇 로그(logs/bot-<프로젝트>.log)는 WP-09 의 몫이며 같은 BackendFiles 를 쓴다.
import { join } from 'node:path';
import type { BackendFiles } from '../config/files.ts';
import type { LogRecord, LogSink } from './logger.ts';

export const LOG_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const APP_LOG = /^app-(\d{8})\.log$/;

/** 20261207 모양의 UTC 날짜 */
export function utcDay(timeMs: number): string {
  return new Date(timeMs).toISOString().slice(0, 10).replaceAll('-', '');
}

export class FileLogSink implements LogSink {
  private readonly dir: string;
  private readonly files: BackendFiles;
  private readonly retentionDays: number;
  private day = '';

  constructor(
    dir: string,
    files: BackendFiles,
    retentionDays = LOG_RETENTION_DAYS
  ) {
    this.dir = dir;
    this.files = files;
    this.retentionDays = retentionDays;
  }

  write(record: LogRecord): void {
    const day = utcDay(record.timeMs);
    if (day !== this.day) {
      // 날이 바뀌면(그리고 처음 쓸 때) 오래된 파일을 지운다
      this.day = day;
      this.prune(record.timeMs);
    }
    this.files.append(
      join(this.dir, `app-${day}.log`),
      `${JSON.stringify(record)}\n`
    );
  }

  /** 오늘을 포함해 retentionDays 일보다 오래된 app-*.log 를 지운다. 다른 파일은 건드리지 않는다 */
  prune(nowMs: number): void {
    const oldestKept = utcDay(nowMs - (this.retentionDays - 1) * DAY_MS);
    for (const name of this.files.list(this.dir)) {
      const day = APP_LOG.exec(name)?.[1];
      if (day !== undefined && day < oldestKept) {
        this.files.remove(join(this.dir, name));
      }
    }
  }
}
