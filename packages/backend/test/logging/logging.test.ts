import { describe, expect, it, vi } from 'vitest';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom, take, toArray } from 'rxjs';
import { nodeFiles, type BackendFiles } from '../../src/config/index.ts';
import {
  DEFAULT_LOG_HUB_LINES,
  FileLogSink,
  LOG_RETENTION_DAYS,
  LogHub,
  Logger,
  REDACTED,
  Redactor,
  utcDay,
  type LogRecord,
} from '../../src/logging/index.ts';

// 시험용 가짜 토큰 (실제 값이 아니다)
const TOKEN = 'fake-token-3f9a2c71d0e84b56';

function recorder() {
  const records: LogRecord[] = [];
  return { records, sink: { write: (r: LogRecord) => void records.push(r) } };
}

describe('Redactor', () => {
  it('기억한 비밀값과 Bearer 모양을 가린다 — 긴 것부터', () => {
    const redactor = new Redactor();
    redactor.remember('');
    redactor.remember('abc');
    redactor.remember('abcdef');
    redactor.remember('abc'); // 두 번 기억해도 하나
    expect(redactor.size).toBe(2);
    expect(redactor.redact('x abcdef y abc z')).toBe('x *** y *** z');
    expect(redactor.redact('Authorization: Bearer zzz.yyy-1')).toBe(
      'Authorization: Bearer ***'
    );
    expect(redactor.redact('"bearer qq", next')).toBe('"bearer ***", next');
    expect(redactor.redact('nothing here')).toBe('nothing here');
  });

  it('JSON 으로 이스케이프된 모양도 가리고 찾는다', () => {
    const redactor = new Redactor();
    redactor.remember('p"a\\ss');
    expect(redactor.size).toBe(2);
    const line = JSON.stringify({ v: 'p"a\\ss' });
    expect(redactor.contains(line)).toBe(true);
    expect(redactor.redact(line)).toBe('{"v":"***"}');
    expect(redactor.contains('clean')).toBe(false);
  });

  it('구조가 있는 값 안으로 들어가 가린다', () => {
    const redactor = new Redactor();
    redactor.remember(TOKEN);
    const error = new Error(`failed with ${TOKEN}`);
    const noStack = new Error('plain');
    noStack.stack = undefined;
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 10; i += 1) {
      cursor.next = {};
      cursor = cursor.next as Record<string, unknown>;
    }
    const out = redactor.redactValue({
      [TOKEN]: 'key is secret',
      list: [TOKEN, 1, true, null, undefined, 10n],
      fn: () => TOKEN,
      sym: Symbol('s'),
      error,
      noStack,
      deep,
    }) as Record<string, unknown>;
    const text = JSON.stringify(out);
    expect(text).not.toContain(TOKEN);
    expect(out[REDACTED]).toBe('key is secret');
    expect(out.list).toEqual([REDACTED, 1, true, null, undefined, '10']);
    expect(out.fn).toBeUndefined();
    expect(out.sym).toBeUndefined();
    expect(out.error).toMatchObject({
      name: 'Error',
      message: `failed with ${REDACTED}`,
    });
    expect(out.noStack).toEqual({
      name: 'Error',
      message: 'plain',
      stack: undefined,
    });
    expect(text).toContain('[…]');
  });
});

describe('Logger', () => {
  it('단계 아래의 줄은 버리고, 가린 뒤에 받는 곳으로 보낸다', () => {
    const redactor = new Redactor();
    redactor.remember(TOKEN);
    const logger = new Logger({ clock: () => 42, redactor });
    const { records, sink } = recorder();
    const detach = logger.addSink(sink);
    const log = logger.for('iris');
    log.debug('버려짐');
    log.info(`토큰 ${TOKEN}`);
    log.warn('경고', { token: TOKEN });
    log.error('오류', { error: new Error(TOKEN) });
    logger.log('info', `src-${TOKEN}`, 'm');
    detach();
    log.info('뗀 뒤');
    expect(records.map((r) => r.level)).toEqual([
      'info',
      'warn',
      'error',
      'info',
    ]);
    expect(records[0]).toEqual({
      timeMs: 42,
      level: 'info',
      source: 'iris',
      message: `토큰 ${REDACTED}`,
    });
    expect(records[1]?.fields).toEqual({ token: REDACTED });
    expect(records[3]?.source).toBe(`src-${REDACTED}`);
    expect(JSON.stringify(records)).not.toContain(TOKEN);
  });

  it('debug 까지 받을 수 있고, 받는 곳이 던져도 다른 곳과 부른 쪽은 계속한다', () => {
    const onSinkError = vi.fn();
    const logger = new Logger({
      clock: () => 1,
      redactor: new Redactor(),
      minLevel: 'debug',
      onSinkError,
    });
    const { records, sink } = recorder();
    logger.addSink({
      write: () => {
        throw new Error('disk full');
      },
    });
    logger.addSink(sink);
    logger.for('x').debug('보임');
    expect(records).toHaveLength(1);
    expect(onSinkError).toHaveBeenCalledWith(new Error('disk full'));
  });

  it('기본으로는 받는 곳의 오류를 조용히 버린다', () => {
    const logger = new Logger({ clock: () => 1, redactor: new Redactor() });
    logger.addSink({
      write: () => {
        throw new Error('x');
      },
    });
    expect(() => logger.for('x').error('e')).not.toThrow();
  });
});

describe('LogHub (화면의 로그 탭)', () => {
  const record = (n: number): LogRecord => ({
    timeMs: n,
    level: 'info',
    source: 's',
    message: `m${n}`,
    fields: { stack: 'only-in-file' },
  });

  it('최근 줄을 먼저, 이어서 새 줄을 계약의 모양으로 보낸다 (fields 는 빼고)', async () => {
    const hub = new LogHub(2);
    hub.write(record(1));
    hub.write(record(2));
    hub.write(record(3));
    expect(hub.recent().map((l) => l.message)).toEqual(['m2', 'm3']);
    const got = firstValueFrom(hub.stream().pipe(take(3), toArray()));
    hub.write(record(4));
    const lines = await got;
    expect(lines.map((l) => l.message)).toEqual(['m2', 'm3', 'm4']);
    expect(lines[0]).toEqual({
      timeMs: 2,
      level: 'info',
      source: 's',
      message: 'm2',
    });
    expect(JSON.stringify(lines)).not.toContain('only-in-file');
  });

  it('끝내면 구독도 끝난다. 기본 크기가 있다', async () => {
    const hub = new LogHub();
    expect(DEFAULT_LOG_HUB_LINES).toBe(1000);
    const all = firstValueFrom(hub.stream().pipe(toArray()));
    hub.complete();
    expect(await all).toEqual([]);
  });
});

describe('FileLogSink', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const at = Date.UTC(2026, 11, 7, 23, 59);

  it('UTC 날짜로 파일 이름을 만든다', () => {
    expect(utcDay(at)).toBe('20261207');
    expect(utcDay(at + 60_000)).toBe('20261208');
  });

  it('날마다 파일 하나, JSON 한 줄씩. 날이 바뀌면 7일보다 오래된 app 로그만 지운다', () => {
    const removed: string[] = [];
    const appended: [string, string][] = [];
    let listed = 0;
    const files: BackendFiles = {
      read: () => undefined,
      writeAtomic: () => {},
      append: (path, text) => void appended.push([path, text]),
      list: () => {
        listed += 1;
        return [
          'app-20261130.log',
          'app-20261201.log',
          'app-20261202.log',
          'bot-p1.log',
          'app-old.log',
        ];
      },
      remove: (path) => void removed.push(path),
    };
    const sink = new FileLogSink('/logs', files);
    expect(LOG_RETENTION_DAYS).toBe(7);
    const rec: LogRecord = {
      timeMs: at,
      level: 'info',
      source: 's',
      message: 'a',
    };
    sink.write(rec);
    sink.write({ ...rec, message: 'b' });
    expect(listed).toBe(1); // 같은 날에는 다시 보지 않는다
    expect(removed).toEqual([join('/logs', 'app-20261130.log')]);
    expect(appended.map(([p]) => p)).toEqual([
      join('/logs', 'app-20261207.log'),
      join('/logs', 'app-20261207.log'),
    ]);
    expect(JSON.parse(appended[0]![1])).toEqual(rec);
    expect(appended[0]![1].endsWith('\n')).toBe(true);
    sink.write({ ...rec, timeMs: at + DAY });
    expect(listed).toBe(2);
    expect(removed).toContain(join('/logs', 'app-20261201.log'));
  });

  it('진짜 파일에 쓰고, 토큰은 글자 그대로 남지 않는다 (0600)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'iris-box-log-'));
    try {
      const redactor = new Redactor();
      const logger = new Logger({ clock: () => at, redactor });
      logger.addSink(new FileLogSink(join(dir, 'logs'), nodeFiles(dir)));
      redactor.remember(TOKEN);
      logger.for('iris').info(`connect Bearer ${TOKEN}`, { token: TOKEN });
      logger.for('iris').error('failed', { error: new Error(TOKEN) });
      const names = readdirSync(join(dir, 'logs'));
      expect(names).toEqual(['app-20261207.log']);
      const text = readFileSync(join(dir, 'logs', names[0]!), 'utf8');
      const lines = text.trim().split('\n');
      expect(lines).toHaveLength(2);
      for (const line of lines) expect(line).not.toContain(TOKEN);
      if (process.platform !== 'win32') {
        expect(statSync(join(dir, 'logs', names[0]!)).mode & 0o777).toBe(0o600);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
