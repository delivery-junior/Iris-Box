// host/secrets.ts: 임시 폴더의 진짜 파일로 확인한다.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  lstatSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { isIrisBoxError } from '../../src/index.ts';
import {
  createFileSecretStore,
  MAX_SECRET_VALUE,
} from '../../src/host/index.ts';

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-secrets-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function rejection(work: Promise<unknown>): Promise<Error> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e as Error
  );
  expect(isIrisBoxError(error)).toBe(true);
  return error as Error;
}

const SECRET = 'tok-1234567890abcdef';

describe('createFileSecretStore', () => {
  it('없으면 비어 있고, 넣고·읽고·이름만 나열하고·지운다', async () => {
    const dir = scratch();
    const file = join(dir, 'home', 'secrets.json');
    const store = createFileSecretStore(file);
    expect(await store.list()).toEqual([]);
    expect(await store.get('iris.a.token')).toBeUndefined();
    await Promise.all([
      store.set('iris.b.token', 'second'),
      store.set('iris.a.token', SECRET),
    ]);
    expect(await store.get('iris.a.token')).toBe(SECRET);
    expect(await store.list()).toEqual(['iris.a.token', 'iris.b.token']);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      version: 1,
      entries: { 'iris.b.token': 'second', 'iris.a.token': SECRET },
    });
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'home')).mode & 0o777).toBe(0o700);
    }
    await store.delete('iris.a.token');
    await store.delete('iris.missing');
    expect(await store.list()).toEqual(['iris.b.token']);
    // 상속된 이름은 값이 아니다
    expect(await store.get('constructor')).toBeUndefined();
  });

  it('남아 있던 임시 파일·링크를 따라가지 않고 새 0600 파일로 쓴다', async () => {
    const dir = scratch();
    const file = join(dir, 'secrets.json');
    writeFileSync(`${file}.tmp`, 'old', { mode: 0o644 });
    await createFileSecretStore(file).set('a', 'b');
    if (process.platform !== 'win32')
      expect(statSync(file).mode & 0o777).toBe(0o600);
    if (process.platform !== 'win32') {
      // 임시 파일 자리의 링크가 가리키는 파일은 건드리지 않는다
      const victim = join(dir, 'victim.txt');
      writeFileSync(victim, 'keep');
      symlinkSync(victim, `${file}.tmp`);
      await createFileSecretStore(file).set('c', 'd');
      expect(readFileSync(victim, 'utf8')).toBe('keep');
      expect(lstatSync(file).isSymbolicLink()).toBe(false);
    }
  });

  it('올바르지 않은 이름·너무 긴 값은 거절하고 값을 오류에 넣지 않는다', async () => {
    const store = createFileSecretStore(join(scratch(), 'secrets.json'));
    for (const work of [
      store.get('../x'),
      store.set('a b', SECRET),
      store.delete(''),
    ]) {
      expect((await rejection(work)).message).toMatch(
        /이름이 올바르지 않습니다/
      );
    }
    const long = await rejection(
      store.set('ok', 'x'.repeat(MAX_SECRET_VALUE + 1))
    );
    expect(long.message).not.toContain('xxxx');
    // 실패 뒤에도 다음 요청은 돈다
    await store.set('ok', SECRET);
    expect(await store.get('ok')).toBe(SECRET);
  });

  it('깨진 파일은 덮어쓰지 않고 오류', async () => {
    const dir = scratch();
    const file = join(dir, 'secrets.json');
    const store = createFileSecretStore(file);
    for (const text of [
      'not json',
      'null',
      '{"entries":[]}',
      '{"entries":{"a":1}}',
      '{"entries":{"../x":"v"}}',
    ]) {
      writeFileSync(file, text);
      const error = await rejection(store.set('a', SECRET));
      expect(error.message).toMatch(/읽을 수 없습니다/);
      expect(error.message).not.toContain(SECRET);
      expect(readFileSync(file, 'utf8')).toBe(text);
    }
  });

  it('읽기·쓰기 실패는 경로 없는 한 문장', async () => {
    const dir = scratch();
    // 파일 자리에 폴더가 있으면 읽기가 EISDIR 로 실패한다
    const asDir = join(dir, 'secrets.json');
    mkdirSync(asDir);
    const read = await rejection(createFileSecretStore(asDir).list());
    expect(read.message).toBe(
      '비밀값 파일을 읽지 못했습니다. 설정 폴더의 권한을 확인해 주세요.'
    );
    // 임시 파일 자리에 폴더가 있으면 쓰기가 실패한다
    const target = join(dir, 'other.json');
    mkdirSync(`${target}.tmp`);
    const write = await rejection(
      createFileSecretStore(target).set('a', SECRET)
    );
    expect(write.message).toBe(
      '비밀값 파일을 쓰지 못했습니다. 설정 폴더의 권한을 확인해 주세요.'
    );
    expect(write.message).not.toContain(dir);
  });
});
