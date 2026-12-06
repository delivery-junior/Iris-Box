import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from 'typebox';
import { IrisBoxError } from '@iris-box/core';
import {
  JsonStateStore,
  STATE_FILE_NAME,
  nodeFiles,
} from '../../src/config/index.ts';
import { Logger, Redactor, type LogRecord } from '../../src/logging/index.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'iris-box-config-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('nodeFiles', () => {
  it('없는 파일·폴더는 undefined·빈 배열, 그 밖의 실패는 던진다', () => {
    const files = nodeFiles();
    expect(files.read(join(dir, 'none.json'))).toBeUndefined();
    expect(files.list(join(dir, 'none'))).toEqual([]);
    expect(() => files.read(dir)).toThrow(); // 폴더를 파일로 읽음
    writeFileSync(join(dir, 'plain'), 'x');
    expect(() => files.list(join(dir, 'plain'))).toThrow(); // 파일을 폴더로 읽음
    files.remove(join(dir, 'none')); // 없어도 던지지 않는다
  });

  it('원자적으로 쓰고(임시 파일이 남지 않음) 덧붙이고 지운다. 새 파일은 0600, 새 폴더는 0700', () => {
    const files = nodeFiles();
    const path = join(dir, 'a', 'b', 'state.json');
    files.writeAtomic(path, 'one');
    files.writeAtomic(path, 'two');
    expect(files.read(path)).toBe('two');
    expect(readdirSync(join(dir, 'a', 'b'))).toEqual(['state.json']);
    const log = join(dir, 'logs', 'x.log');
    files.append(log, 'a\n');
    files.append(log, 'b\n');
    expect(readFileSync(log, 'utf8')).toBe('a\nb\n');
    if (process.platform !== 'win32') {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(log).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'a')).mode & 0o777).toBe(0o700);
    }
    files.remove(log);
    expect(files.list(join(dir, 'logs'))).toEqual([]);
  });

  it('쓰다가 실패하면 임시 파일을 지운다', () => {
    const files = nodeFiles();
    const target = join(dir, 'occupied');
    mkdirSync(join(target, 'inside'), { recursive: true }); // 비어 있지 않은 폴더 위로는 이름을 바꿀 수 없다
    expect(() => files.writeAtomic(target, 'x')).toThrow();
    expect(readdirSync(dir)).toEqual(['occupied']);
  });
});

describe('JsonStateStore', () => {
  const schema = Type.Object(
    {
      editor: Type.Optional(Type.String()),
      stopVmOnQuit: Type.Boolean(),
    },
    { additionalProperties: false }
  );

  function make(redactor = new Redactor()) {
    const records: LogRecord[] = [];
    const logger = new Logger({ clock: () => 0, redactor });
    logger.addSink({ write: (r) => void records.push(r) });
    const store = new JsonStateStore({
      files: nodeFiles(),
      dir,
      name: 'settings.json',
      schema,
      defaults: { stopVmOnQuit: true },
      redactor,
      log: logger.for('config'),
    });
    return { store, records };
  }

  it('이름은 파일 이름만 받는다', () => {
    expect(STATE_FILE_NAME.test('settings.json')).toBe(true);
    for (const name of ['../x.json', 'a/b.json', 'X.json', 'x.txt', '.json']) {
      expect(
        () =>
          new JsonStateStore({
            files: nodeFiles(),
            dir,
            name,
            schema,
            defaults: { stopVmOnQuit: true },
            redactor: new Redactor(),
            log: new Logger({ clock: () => 0, redactor: new Redactor() }).for(
              'x'
            ),
          })
      ).toThrow('상태 파일 이름');
    }
  });

  it('파일이 없으면 기본값(복사본), 쓰고 다시 읽으면 그 값', () => {
    const { store } = make();
    const first = store.read();
    first.stopVmOnQuit = false;
    expect(store.read()).toEqual({ stopVmOnQuit: true });
    store.write({ editor: 'vscode', stopVmOnQuit: false });
    expect(store.read()).toEqual({ editor: 'vscode', stopVmOnQuit: false });
    expect(store.path).toBe(join(dir, 'settings.json'));
    expect(store.update((current) => ({ ...current, editor: 'zed' }))).toEqual({
      editor: 'zed',
      stopVmOnQuit: false,
    });
    expect(JSON.parse(readFileSync(store.path, 'utf8'))).toEqual({
      editor: 'zed',
      stopVmOnQuit: false,
    });
  });

  it('깨진 파일과 모양이 다른 파일은 기본값을 쓰고 경고를 남긴다', () => {
    const { store, records } = make();
    writeFileSync(store.path, '{not json');
    expect(store.read()).toEqual({ stopVmOnQuit: true });
    writeFileSync(store.path, JSON.stringify({ stopVmOnQuit: 'yes' }));
    expect(store.read()).toEqual({ stopVmOnQuit: true });
    expect(records.map((r) => r.level)).toEqual(['warn', 'warn']);
    expect(records[0]?.message).toContain('settings.json');
  });

  it('모양이 틀린 값과 비밀값이 든 값은 쓰지 않는다', () => {
    const redactor = new Redactor();
    redactor.remember('fake-secret-value-123');
    const { store } = make(redactor);
    expect(() =>
      store.write({ stopVmOnQuit: 1 } as unknown as { stopVmOnQuit: boolean })
    ).toThrow(IrisBoxError);
    let caught: unknown;
    try {
      store.write({ editor: 'fake-secret-value-123', stopVmOnQuit: true });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(IrisBoxError);
    expect((caught as IrisBoxError).code).toBe('denied');
    expect((caught as Error).message).not.toContain('fake-secret-value-123');
    expect(readdirSync(dir)).toEqual([]);
  });
});
