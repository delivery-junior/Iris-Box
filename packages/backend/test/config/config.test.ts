import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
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
    const files = nodeFiles(dir);
    expect(files.read(join(dir, 'none.json'))).toBeUndefined();
    expect(files.list(join(dir, 'none'))).toEqual([]);
    expect(() => files.read(dir)).toThrow(); // 폴더를 파일로 읽음
    writeFileSync(join(dir, 'plain'), 'x');
    expect(() => files.list(join(dir, 'plain'))).toThrow(); // 파일을 폴더로 읽음
    files.remove(join(dir, 'none')); // 없어도 던지지 않는다
  });

  it('원자적으로 쓰고(임시 파일이 남지 않음) 덧붙이고 지운다. 새 파일은 0600, 새 폴더는 0700', () => {
    const files = nodeFiles(dir);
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
    const files = nodeFiles(dir);
    const target = join(dir, 'occupied');
    mkdirSync(join(target, 'inside'), { recursive: true }); // 비어 있지 않은 폴더 위로는 이름을 바꿀 수 없다
    expect(() => files.writeAtomic(target, 'x')).toThrow();
    expect(readdirSync(dir)).toEqual(['occupied']);
  });
  it('설정 폴더 밖은 거절한다 — .. 로 나가기, 밖의 절대 경로, 밖으로 이어진 심볼릭 링크', () => {
    const root = join(dir, 'home');
    const files = nodeFiles(root);
    expect(files.read(join(root, 'none.json'))).toBeUndefined();
    expect(files.list(join(root, 'logs'))).toEqual([]);
    files.remove(join(root, 'none'));
    expect(readdirSync(dir)).toEqual([]); // 읽기·목록·지우기는 폴더를 만들지 않는다
    files.writeAtomic('first.json', 'x');
    expect(files.list(root)).toEqual(['first.json']); // root 자체는 된다
    files.writeAtomic('relative.json', 'x'); // 상대 경로는 root 기준
    expect(files.read(join(root, 'relative.json'))).toBe('x');
    const denied = (work: () => unknown) => {
      expect(work).toThrow(IrisBoxError);
      expect(work).toThrow('설정 폴더 밖');
    };
    denied(() => files.read(join(root, '..', 'escape.json')));
    denied(() => files.writeAtomic('../escape.json', 'x'));
    denied(() => files.append(join(dir, 'other', 'x.log'), 'x'));
    denied(() => files.list(dir));
    denied(() => files.remove(join(dir, 'home-sibling')));
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(root, 'link'), 'junction');
    denied(() => files.writeAtomic(join(root, 'link', 'a', 'state.json'), 'x'));
    expect(readdirSync(elsewhere)).toEqual([]);
    writeFileSync(join(root, 'plain'), 'x');
    expect(() => files.read(join(root, 'plain', 'under'))).toThrow(/ENOTDIR/);
  });

  it('root 가 파일 시스템의 뿌리여도 그 안의 경로를 받는다', () => {
    const files = nodeFiles(parse(dir).root);
    expect(files.read(join(dir, 'none.json'))).toBeUndefined();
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
      files: nodeFiles(dir),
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
            files: nodeFiles(dir),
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
  it('비밀값은 문자열 값과 키에서만 찾는다 — JSON 문법이나 숫자·참거짓과 겹쳐도 거절하지 않는다', () => {
    const redactor = new Redactor();
    redactor.remember('true');
    redactor.remember('12');
    redactor.remember('": ');
    redactor.remember('fake-secret-value-123');
    const store = new JsonStateStore({
      files: nodeFiles(dir),
      dir,
      name: 'any.json',
      schema: Type.Any(),
      defaults: {},
      redactor,
      log: new Logger({ clock: () => 0, redactor }).for('config'),
    });
    store.write({ flag: true, count: 12, none: null, list: [1, 'ok', false] });
    expect(store.read()).toEqual({
      flag: true,
      count: 12,
      none: null,
      list: [1, 'ok', false],
    });
    const deniedFor = (value: unknown) =>
      expect(() => store.write(value)).toThrow(
        expect.objectContaining({ code: 'denied' })
      );
    deniedFor({ list: ['a', { deep: 'fake-secret-value-123' }] });
    deniedFor({ 'fake-secret-value-123': 1 });
    deniedFor('fake-secret-value-123');
  });
});
