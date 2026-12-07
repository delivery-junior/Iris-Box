import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeFiles, type SmallFiles } from '../src/main/files.ts';
import {
  SECRETS_FILE,
  SafeStorageSecrets,
  SecretAnswerError,
  parseSecretRequest,
  secretProtection,
  type SafeStorageLike,
} from '../src/main/secrets.ts';

/** 가짜 safeStorage: 앞에 표시를 붙이고 뒤집는다 (값이 파일에 글자 그대로 남지 않는지 보려는 것) */
function fakeStorage(available = true, backend?: string): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) =>
      Buffer.from(`enc:${[...plain].reverse().join('')}`),
    decryptString: (encrypted) => {
      const text = encrypted.toString();
      if (!text.startsWith('enc:')) throw new Error('bad');
      return [...text.slice(4)].reverse().join('');
    },
    ...(backend ? { getSelectedStorageBackend: () => backend } : {}),
  };
}

function memoryFiles(initial?: string) {
  const store = new Map<string, string>();
  if (initial !== undefined) store.set(join('/home', SECRETS_FILE), initial);
  const files: SmallFiles = {
    read: async (file) => store.get(file),
    write: vi.fn(async (file: string, text: string) => {
      store.set(file, text);
    }),
  };
  return { files, store };
}

describe('secretProtection', () => {
  it('키체인 · 약한 저장(basic_text) · 암호화 불가를 나눈다', () => {
    expect(secretProtection(fakeStorage())).toBe('os');
    expect(secretProtection(fakeStorage(true, 'gnome_libsecret'))).toBe('os');
    expect(secretProtection(fakeStorage(true, 'basic_text'))).toBe('weak');
    expect(secretProtection(fakeStorage(true, 'unknown'))).toBe('weak');
    expect(secretProtection(fakeStorage(false))).toBe('unavailable');
  });
});

describe('parseSecretRequest', () => {
  it('정해진 모양만 받는다', () => {
    expect(parseSecretRequest({ op: 'list' })).toEqual({ op: 'list' });
    expect(parseSecretRequest({ op: 'get', name: 'iris.token' })).toEqual({
      op: 'get',
      name: 'iris.token',
    });
    expect(parseSecretRequest({ op: 'delete', name: 'a' })).toEqual({
      op: 'delete',
      name: 'a',
    });
    expect(parseSecretRequest({ op: 'set', name: 'a', value: 'v' })).toEqual({
      op: 'set',
      name: 'a',
      value: 'v',
    });
    for (const bad of [
      null,
      'list',
      { op: 'list', extra: 1 },
      { op: 'get' },
      { op: 'get', name: '../x' },
      { op: 'get', name: 'a', value: 'v' },
      { op: 'set', name: 'a' },
      { op: 'set', name: 'a', value: 1 },
      { op: 'set', name: 'a', value: 'x'.repeat(16 * 1024 + 1) },
      { op: 'drop', name: 'a' },
    ]) {
      expect(parseSecretRequest(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('SafeStorageSecrets', () => {
  it('넣고 · 읽고 · 이름만 보이고 · 지운다. 파일에는 암호화한 값만 있다', async () => {
    const { files, store } = memoryFiles();
    const secrets = new SafeStorageSecrets('/home', fakeStorage(), files);
    await expect(secrets.answer({ op: 'list' })).resolves.toEqual({
      names: [],
    });
    await expect(
      secrets.answer({ op: 'set', name: 'b', value: 'token-123' })
    ).resolves.toEqual({});
    await secrets.answer({ op: 'set', name: 'a', value: 'key' });
    await expect(secrets.answer({ op: 'get', name: 'b' })).resolves.toEqual({
      value: 'token-123',
    });
    await expect(secrets.answer({ op: 'get', name: 'zz' })).resolves.toEqual(
      {}
    );
    await expect(secrets.answer({ op: 'list' })).resolves.toEqual({
      names: ['a', 'b'],
    });
    const text = store.get(join('/home', SECRETS_FILE))!;
    expect(text).not.toContain('token-123');
    expect(JSON.parse(text)).toMatchObject({ version: 1 });

    await secrets.answer({ op: 'delete', name: 'b' });
    await secrets.answer({ op: 'delete', name: 'never' }); // 없는 이름은 쓰지 않는다
    expect(files.write).toHaveBeenCalledTimes(3);
    await expect(secrets.answer({ op: 'list' })).resolves.toEqual({
      names: ['a'],
    });
  });

  it('constructor · toString 같은 이름도 그냥 없는 이름이다 (상속된 값을 읽지 않는다)', async () => {
    const { files } = memoryFiles(
      JSON.stringify({ version: 1, entries: { a: 'ZW5jOnY=' } })
    );
    const secrets = new SafeStorageSecrets('/home', fakeStorage(), files);
    for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
      await expect(secrets.answer({ op: 'get', name })).resolves.toEqual({});
      await expect(secrets.answer({ op: 'delete', name })).resolves.toEqual({});
    }
    expect(files.write).not.toHaveBeenCalled();
    await secrets.answer({ op: 'set', name: 'constructor', value: 'x' });
    await expect(
      secrets.answer({ op: 'get', name: 'constructor' })
    ).resolves.toEqual({ value: 'x' });
    await expect(secrets.answer({ op: 'list' })).resolves.toEqual({
      names: ['a', 'constructor'],
    });
  });

  it('동시에 온 요청을 차례로 처리한다 (서로의 값을 지우지 않는다)', async () => {
    const { files } = memoryFiles();
    const secrets = new SafeStorageSecrets('/home', fakeStorage(), files);
    await Promise.all([
      secrets.answer({ op: 'set', name: 'a', value: '1' }),
      secrets.answer({ op: 'set', name: 'b', value: '2' }),
      secrets.answer({ op: 'bad' }).catch(() => {}),
      secrets.answer({ op: 'set', name: 'c', value: '3' }),
    ]);
    await expect(secrets.answer({ op: 'list' })).resolves.toEqual({
      names: ['a', 'b', 'c'],
    });
  });

  it('거절: 모양이 틀림 · 암호화 불가 · 풀 수 없음 · 깨진 파일 — 값이 들어 있지 않은 문장으로', async () => {
    const { files } = memoryFiles(
      JSON.stringify({ version: 1, entries: { a: 'bm90LWVuYw==' } })
    );
    const secrets = new SafeStorageSecrets('/home', fakeStorage(), files);
    await expect(secrets.answer({ op: 'get', name: '' })).rejects.toThrow(
      '비밀값 요청 형식이 올바르지 않습니다.'
    );
    await expect(secrets.answer({ op: 'get', name: 'a' })).rejects.toThrow(
      '저장된 비밀값을 복호화할 수 없습니다.'
    );

    const locked = new SafeStorageSecrets(
      '/home',
      fakeStorage(false),
      memoryFiles().files
    );
    await expect(locked.answer({ op: 'list' })).rejects.toBeInstanceOf(
      SecretAnswerError
    );

    for (const broken of [
      '{',
      'null',
      '{"entries":[]}',
      '{"entries":{"../x":"a"}}',
      '{"entries":{"a":1}}',
    ]) {
      const store = new SafeStorageSecrets(
        '/home',
        fakeStorage(),
        memoryFiles(broken).files
      );
      await expect(store.answer({ op: 'list' }), broken).rejects.toThrow(
        '비밀값 파일(secrets.json)을 읽을 수 없습니다.'
      );
    }
  });

  it('파일 오류의 원래 글(경로)은 넘기지 않는다', async () => {
    const files: SmallFiles = {
      read: async () => undefined,
      write: async () => {
        throw new Error('EACCES: /home/user/secret/path');
      },
    };
    const secrets = new SafeStorageSecrets('/home', fakeStorage(), files);
    const error = await secrets
      .answer({ op: 'set', name: 'a', value: 'v' })
      .catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(SecretAnswerError);
    expect((error as Error).message).not.toContain('/home/user');
  });
});

describe('nodeFiles', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'iris-box-files-'));
    dirs.push(dir);
    return dir;
  };

  it('없는 파일은 undefined, 쓴 파일은 0600으로 폴더까지 만든다', async () => {
    const dir = temp();
    const file = join(dir, 'nested', 'a.json');
    await expect(nodeFiles.read(file)).resolves.toBeUndefined();
    await nodeFiles.write(file, 'one');
    await nodeFiles.write(file, 'two');
    expect(readFileSync(file, 'utf8')).toBe('two');
    await expect(nodeFiles.read(file)).resolves.toBe('two');
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it('읽기 오류(폴더를 읽음)는 그대로 던지고, 쓰기 실패 때 임시 파일을 남기지 않는다', async () => {
    const dir = temp();
    await expect(nodeFiles.read(dir)).rejects.toThrow();
    // 대상 자리에 폴더가 있으면 이름 바꾸기가 실패한다
    const target = join(dir, 'taken');
    writeFileSync(join(dir, 'keep'), 'x');
    await nodeFiles.write(join(target, 'inner'), 'x');
    await expect(nodeFiles.write(target, 'y')).rejects.toThrow();
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(dir).sort()).toEqual(['keep', 'taken']);
  });
});
