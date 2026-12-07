import { describe, expect, it } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import { Logger, Redactor, type LogRecord } from '../../src/logging/index.ts';
import {
  MemorySecretStore,
  SECRET_NAME,
  channelSecretStore,
  checkSecretName,
  rememberSecrets,
  unavailableSecretStore,
  type SecretRequest,
} from '../../src/secrets/index.ts';

const TOKEN = 'fake-iris-token-9b1e77c2';

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(IrisBoxError);
    return (error as IrisBoxError).code;
  }
  throw new Error('던지지 않았습니다');
}

describe('비밀값 이름', () => {
  it('안전한 글자만 받는다', () => {
    expect(SECRET_NAME.test('iris.local_token-1')).toBe(true);
    checkSecretName('A');
    for (const bad of ['', '.hidden', 'a/b', '../x', 'a b', 'x'.repeat(101)]) {
      expect(() => checkSecretName(bad)).toThrow(IrisBoxError);
    }
  });
});

describe('MemorySecretStore', () => {
  it('넣고 읽고 지우고 이름만 나열한다', async () => {
    const store = new MemorySecretStore({ b: '2' });
    await store.set('a', '1');
    expect(await store.get('a')).toBe('1');
    expect(await store.list()).toEqual(['a', 'b']);
    await store.delete('a');
    expect(await store.get('a')).toBeUndefined();
    expect(await new MemorySecretStore().list()).toEqual([]);
  });
});

describe('unavailableSecretStore', () => {
  it('모든 동작이 config 오류다', async () => {
    expect(await codeOf(unavailableSecretStore.get('a'))).toBe('config');
    expect(await codeOf(unavailableSecretStore.set('a', 'b'))).toBe('config');
    expect(await codeOf(unavailableSecretStore.delete('a'))).toBe('config');
    expect(await codeOf(unavailableSecretStore.list())).toBe('config');
  });
});

describe('rememberSecrets — 읽고 쓴 값은 로그에 나가지 않는다', () => {
  it('get·set 한 값을 가림에 기억하고, 이름을 검사한다', async () => {
    const redactor = new Redactor();
    const records: LogRecord[] = [];
    const logger = new Logger({ clock: () => 0, redactor });
    logger.addSink({ write: (r) => void records.push(r) });
    const log = logger.for('iris');

    const inner = new MemorySecretStore({ 'iris.local': TOKEN });
    const store = rememberSecrets(inner, redactor);
    expect(await store.get('missing')).toBeUndefined();
    const token = await store.get('iris.local');
    log.info(`연결 중 token=${String(token)}`);
    await store.set('api.key', 'fake-api-key-55aa');
    log.warn('키', { key: 'fake-api-key-55aa', header: `Bearer ${TOKEN}` });
    await store.delete('api.key');
    log.info('지운 뒤에도 가린다: fake-api-key-55aa');
    expect(await store.list()).toEqual(['iris.local']);

    const emitted = JSON.stringify(records);
    expect(emitted).not.toContain(TOKEN);
    expect(emitted).not.toContain('fake-api-key-55aa');
    expect(records).toHaveLength(3);

    expect(await codeOf(store.get('../etc'))).toBe('input');
    expect(await codeOf(store.set('a b', 'x'))).toBe('input');
    expect(await codeOf(store.delete(''))).toBe('input');
  });
});

describe('channelSecretStore — 다른 프로세스의 답을 믿지 않는다', () => {
  it('요청의 모양대로 보내고 올바른 답을 돌려준다', async () => {
    const sent: SecretRequest[] = [];
    const answers: unknown[] = [
      { value: TOKEN },
      {},
      {},
      {},
      { names: ['a', 'b'] },
    ];
    const store = channelSecretStore(async (message) => {
      sent.push(message);
      return answers.shift();
    });
    expect(await store.get('a')).toBe(TOKEN);
    expect(await store.get('b')).toBeUndefined();
    await store.set('a', 'v');
    await store.delete('a');
    expect(await store.list()).toEqual(['a', 'b']);
    expect(sent).toEqual([
      { op: 'get', name: 'a' },
      { op: 'get', name: 'b' },
      { op: 'set', name: 'a', value: 'v' },
      { op: 'delete', name: 'a' },
      { op: 'list' },
    ]);
  });

  it('모양이 틀린 답은 config 오류이고, 받은 값을 메시지에 넣지 않는다', async () => {
    const reply = (answer: unknown) => channelSecretStore(async () => answer);
    expect(await codeOf(reply(null).get('a'))).toBe('config');
    expect(await codeOf(reply('x').set('a', 'b'))).toBe('config');
    expect(await codeOf(reply(undefined).delete('a'))).toBe('config');
    expect(await codeOf(reply({ value: 7 }).get('a'))).toBe('config');
    expect(await codeOf(reply({ names: 'a' }).list())).toBe('config');
    expect(await codeOf(reply({ names: ['a', 1] }).list())).toBe('config');
    // 배열이나 오류 모양의 답, 다른 요청의 답은 성공이 아니다
    expect(await codeOf(reply([]).set('a', 'b'))).toBe('config');
    expect(await codeOf(reply({ error: 'locked' }).set('a', 'b'))).toBe(
      'config'
    );
    expect(await codeOf(reply({ error: 'locked' }).delete('a'))).toBe('config');
    expect(await codeOf(reply({ names: [] }).get('a'))).toBe('config');
    expect(await codeOf(reply({ value: 'x' }).list())).toBe('config');
    try {
      await reply({ value: { leaked: TOKEN } }).get('a');
    } catch (error) {
      expect(String(error)).not.toContain(TOKEN);
    }
  });
});
