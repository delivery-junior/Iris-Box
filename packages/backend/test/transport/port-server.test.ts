import { describe, expect, it, vi } from 'vitest';
import { Controller, Module } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import { MessagePattern } from '@nestjs/microservices';
import { Observable, Subject, of, throwError } from 'rxjs';
import { EVENTS, METHODS } from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';
import {
  CONTRACT_NAMES,
  INTERNAL,
  PassThroughFilter,
  PortServer,
  RPC_MESSAGES,
  RpcFailure,
  notImplemented,
  toRpcError,
} from '@iris-box/backend/transport';
import { memoryPort } from '../memory-port.ts';

describe('오류 바꾸기', () => {
  it('IrisBoxError·RpcFailure 는 그대로, 그 밖의 것은 internal 로 바꾸고 report 로만 넘긴다', () => {
    const reported: unknown[] = [];
    const report = (e: unknown) => void reported.push(e);
    expect(toRpcError(new IrisBoxError('iris', '연결 실패'), report)).toEqual({
      code: 'iris',
      message: '연결 실패',
    });
    expect(toRpcError(notImplemented('bot.start'), report)).toEqual({
      code: 'not-implemented',
      message: '아직 만들지 않은 기능입니다: bot.start',
    });
    expect(toRpcError(new RpcFailure('invalid', 'x'), report)).toEqual({
      code: 'invalid',
      message: 'x',
    });
    expect(toRpcError('raw', report)).toBe(INTERNAL);
    expect(INTERNAL.message).toBe(RPC_MESSAGES.internal);
    expect(reported).toEqual(['raw']);
    expect(notImplemented('a.b').name).toBe('RpcFailure');
  });

  it('계약의 이름 목록은 메서드와 이벤트 전부다', () => {
    expect(CONTRACT_NAMES).toEqual([
      ...Object.keys(METHODS),
      ...Object.keys(EVENTS),
    ]);
  });
});

describe('PortServer — 바깥 모양', () => {
  it('바깥으로 내보낼 연결 객체나 상태 이벤트는 없다', () => {
    const server = new PortServer('1.0.0', () => {});
    expect(() => server.on()).toThrow('이벤트를 내지 않습니다');
    expect(() => server.unwrap()).toThrow('꺼낼 연결 객체가 없습니다');
  });

  it('같은 이름의 처리기가 두 번 등록되면 기억한다', () => {
    const server = new PortServer('1.0.0', () => {});
    server.addHandler('app.ping', async () => 1);
    expect(server.duplicated()).toEqual([]);
    server.addHandler('app.ping', async () => 2);
    expect(server.duplicated()).toEqual(['app.ping']);
  });

  it('처리기가 없는 계약 이름은 not-implemented, 계약 밖의 이름은 unknown-method', async () => {
    const server = new PortServer('1.0.0', () => {});
    const client = memoryPort();
    server.attach(client.port);
    client.send({ t: 'req', id: 1, method: 'runtime.status', params: {} });
    client.send({ t: 'req', id: 2, method: 'constructor', params: {} });
    client.send({ t: 'sub', id: 3, event: 'nope', params: {} });
    await client.until(4);
    expect(client.byId(1)).toEqual({
      t: 'res',
      id: 1,
      ok: false,
      error: {
        code: 'not-implemented',
        message: '아직 만들지 않은 기능입니다: runtime.status',
      },
    });
    expect(client.byId(2)).toEqual({
      t: 'res',
      id: 2,
      ok: false,
      error: { code: 'unknown-method', message: '모르는 요청입니다.' },
    });
    expect(client.byId(3)).toMatchObject({
      t: 'end',
      id: 3,
      error: { code: 'unknown-method' },
    });
    server.close();
  });
});

// ── 전송 계층: 시험용 처리기를 꽂아 오류·구독을 확인한다 ─────────────────────
type Log = { timeMs: number; level: 'info'; source: string; message: string };
let logs = new Subject<Log>();
let unsubscribed = 0;

@Controller()
class ProbeController {
  @MessagePattern('app.ping')
  ping(params: { nonce: string }) {
    if (params.nonce === 'known')
      throw new IrisBoxError('denied', '허용하지 않은 동작입니다');
    if (params.nonce === 'bug') throw new Error('secret-detail');
    if (params.nonce === 'late')
      return throwError(() => new Error('late-detail'));
    if (params.nonce === 'shape') return Promise.resolve({ nonce: 7 });
    return Promise.resolve({
      nonce: params.nonce,
      backendVersion: 'probe',
      uptimeMs: 0,
    });
  }

  @MessagePattern('app.log')
  log() {
    return new Observable((subscriber) => {
      const inner = logs.subscribe(subscriber);
      return () => {
        unsubscribed += 1;
        inner.unsubscribe();
      };
    });
  }

  @MessagePattern('runtime.log')
  broken() {
    throw new Error('cannot-start');
  }
}

@Module({
  controllers: [ProbeController],
  providers: [{ provide: APP_FILTER, useClass: PassThroughFilter }],
})
class ProbeModule {}

async function probe(checkOutput = false) {
  logs = new Subject<Log>();
  unsubscribed = 0;
  const reported: unknown[] = [];
  const server = new PortServer('probe', (error) => reported.push(error), {
    checkOutput,
  });
  const app = await NestFactory.createMicroservice(ProbeModule, {
    strategy: server,
    logger: false,
  });
  await app.listen();
  const client = memoryPort();
  server.attach(client.port);
  return { server, app, client, reported };
}

describe('PortServer — 오류', () => {
  it('IrisBoxError 는 종류와 문구를 그대로, 그 밖의 예외는 internal 로 바꾸고 자세한 내용을 보내지 않는다', async () => {
    const { app, client, reported } = await probe();
    client.send({
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'known' },
    });
    client.send({
      t: 'req',
      id: 2,
      method: 'app.ping',
      params: { nonce: 'bug' },
    });
    client.send({
      t: 'req',
      id: 3,
      method: 'app.ping',
      params: { nonce: 'late' },
    });
    client.send({
      t: 'req',
      id: 4,
      method: 'app.ping',
      params: { nonce: 'fine' },
    });
    const frames = await client.until(5);
    const byId = (id: number) => frames.find((f) => 'id' in f && f.id === id);
    expect(byId(1)).toEqual({
      t: 'res',
      id: 1,
      ok: false,
      error: { code: 'denied', message: '허용하지 않은 동작입니다' },
    });
    for (const id of [2, 3]) {
      expect(byId(id)).toEqual({
        t: 'res',
        id,
        ok: false,
        error: {
          code: 'internal',
          message: '문제가 생겼습니다. 로그를 확인해 주세요.',
        },
      });
    }
    expect(JSON.stringify(frames)).not.toContain('detail');
    expect(reported.map(String)).toEqual([
      'Error: secret-detail',
      'Error: late-detail',
    ]);
    expect(byId(4)).toMatchObject({ ok: true, result: { nonce: 'fine' } });
    await app.close();
  });
});

describe('PortServer — 믿을 수 없는 입력', () => {
  it('봉투의 모양이 아닌 값은 버리고, 그 뒤의 올바른 요청에는 계속 답한다', async () => {
    const { app, client, reported } = await probe();
    for (const junk of [
      null,
      undefined,
      'req',
      7,
      {},
      { t: 'req' },
      { t: 'req', id: 'x', method: 'app.ping' },
    ]) {
      client.sendRaw(junk);
    }
    client.send({
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'fine' },
    });
    const frames = await client.until(2);
    expect(frames).toHaveLength(2);
    expect(frames[1]).toMatchObject({ t: 'res', id: 1, ok: true });
    expect(reported).toEqual([]);
    await app.close();
  });

  it('처리기를 부르는 단계에서 던져진 것도 internal 로 바꿔 답한다 (백엔드가 죽지 않는다)', async () => {
    const { server, app, client, reported } = await probe();
    // NestJS 를 거치지 않고 직접 꽂은 처리기: 던진 것이 스트림으로 바뀌지 않고 그대로 올라온다
    server.addHandler('app.editors', () =>
      Promise.reject(new Error('raw-detail'))
    );
    server.addHandler('bot.log', () => {
      throw new Error('raw-sub-detail');
    });
    client.send({ t: 'req', id: 1, method: 'app.editors', params: {} });
    client.send({
      t: 'sub',
      id: 2,
      event: 'bot.log',
      params: { projectId: 'p' },
    });
    const frames = await client.until(3);
    expect(frames.find((f) => 'id' in f && f.id === 1)).toEqual({
      t: 'res',
      id: 1,
      ok: false,
      error: {
        code: 'internal',
        message: '문제가 생겼습니다. 로그를 확인해 주세요.',
      },
    });
    expect(frames.find((f) => 'id' in f && f.id === 2)).toMatchObject({
      t: 'end',
      id: 2,
      error: { code: 'internal' },
    });
    expect(JSON.stringify(frames)).not.toContain('detail');
    expect(reported.map(String).sort()).toEqual([
      'Error: raw-detail',
      'Error: raw-sub-detail',
    ]);
    await app.close();
  });
});

describe('PortServer — 구독', () => {
  it('이벤트를 흘려보내고, 해지하면 원천의 구독도 끊는다', async () => {
    const { app, client } = await probe();
    client.send({ t: 'sub', id: 10, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observed).toBe(true));
    logs.next({ timeMs: 1, level: 'info', source: 'test', message: '하나' });
    logs.next({ timeMs: 2, level: 'info', source: 'test', message: '둘' });
    const frames = await client.until(3);
    expect(frames.slice(1)).toEqual([
      {
        t: 'evt',
        id: 10,
        payload: { timeMs: 1, level: 'info', source: 'test', message: '하나' },
      },
      {
        t: 'evt',
        id: 10,
        payload: { timeMs: 2, level: 'info', source: 'test', message: '둘' },
      },
    ]);
    client.send({ t: 'unsub', id: 10 });
    client.send({ t: 'unsub', id: 999 }); // 없는 구독을 해지해도 아무 일 없다
    await vi.waitFor(() => expect(unsubscribed).toBe(1));
    logs.next({ timeMs: 3, level: 'info', source: 'test', message: '셋' });
    expect(client.sent).toHaveLength(3);
    await app.close();
  });

  it('모양이 틀린 구독, 시작하지 못한 구독은 end 로 알린다', async () => {
    const { app, client, reported } = await probe();
    client.send({
      t: 'sub',
      id: 11,
      event: 'app.log',
      params: { extra: true },
    });
    client.send({
      t: 'sub',
      id: 12,
      event: 'runtime.log',
      params: { source: 'vm' },
    });
    const frames = await client.until(3);
    expect(frames[1]).toMatchObject({
      t: 'end',
      id: 11,
      error: { code: 'invalid' },
    });
    expect(frames[2]).toMatchObject({
      t: 'end',
      id: 12,
      error: { code: 'internal' },
    });
    expect(reported.map(String)).toEqual(['Error: cannot-start']);
    await app.close();
  });

  it('원천이 오류를 내면 end 에 오류를 담아 보낸다', async () => {
    const { app, client, reported } = await probe();
    client.send({ t: 'sub', id: 20, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observed).toBe(true));
    logs.error(new Error('stream-detail'));
    await client.until(2);
    expect(client.sent[1]).toEqual({
      t: 'end',
      id: 20,
      error: {
        code: 'internal',
        message: '문제가 생겼습니다. 로그를 확인해 주세요.',
      },
    });
    expect(reported.map(String)).toEqual(['Error: stream-detail']);
    await app.close();
  });

  it('원천이 끝나면 오류 없는 end 를 보낸다', async () => {
    const { app, client } = await probe();
    client.send({ t: 'sub', id: 21, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observed).toBe(true));
    logs.complete();
    await client.until(2);
    expect(client.sent[1]).toEqual({ t: 'end', id: 21 });
    await app.close();
  });

  it('구독이 시작되는 사이에 해지되면 원천을 붙이지 않고 아무것도 보내지 않는다', async () => {
    const { server, app, client } = await probe();
    let release: (value: unknown) => void = () => {};
    let subscribedTo = 0;
    server.addHandler(
      'bot.log',
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const source = new Observable(() => {
      subscribedTo += 1;
    });
    client.send({
      t: 'sub',
      id: 40,
      event: 'bot.log',
      params: { projectId: 'p' },
    });
    client.send({ t: 'unsub', id: 40 }); // 아직 처리기가 답하기 전
    release(source);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(subscribedTo).toBe(0);
    expect(client.sent).toHaveLength(1); // 인사뿐
    await app.close();
  });

  it('구독이 시작되는 사이에 포트가 닫혀도 원천이 남지 않는다', async () => {
    const { server, app, client } = await probe();
    let release: (value: unknown) => void = () => {};
    let subscribedTo = 0;
    server.addHandler(
      'bot.log',
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const source = new Observable(() => {
      subscribedTo += 1;
    });
    client.send({
      t: 'sub',
      id: 41,
      event: 'bot.log',
      params: { projectId: 'p' },
    });
    client.close();
    release(source);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(subscribedTo).toBe(0);
    expect(client.sent).toHaveLength(1);
    await app.close();
  });

  it('같은 번호로 다시 구독하면 앞의 것을 끊고 새것만 남긴다', async () => {
    const { app, client } = await probe();
    client.send({ t: 'sub', id: 50, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observers.length).toBe(1));
    client.send({ t: 'sub', id: 50, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(unsubscribed).toBe(1));
    await vi.waitFor(() => expect(logs.observers.length).toBe(1));
    logs.next({ timeMs: 1, level: 'info', source: 'test', message: '한 번만' });
    await client.until(2);
    expect(client.sent).toHaveLength(2);
    await app.close();
  });

  it('포트가 닫히거나 백엔드가 끝나면 걸려 있던 구독을 모두 끊는다', async () => {
    const { server, app, client } = await probe();
    const other = memoryPort();
    server.attach(other.port);
    client.send({ t: 'sub', id: 30, event: 'app.log', params: {} });
    other.send({ t: 'sub', id: 31, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observers.length).toBe(2));
    client.close();
    expect(unsubscribed).toBe(1);
    client.close(); // 두 번 닫혀도 아무 일 없다
    await app.close();
    expect(unsubscribed).toBe(2);
  });
});

describe('PortServer — 출력 검사 (개발 빌드)', () => {
  it('켜면 계약과 다른 응답을 internal 로 바꾸고 이름을 report 로 남긴다. 끄면 그대로 보낸다', async () => {
    const checked = await probe(true);
    checked.client.send({
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'shape' },
    });
    checked.client.send({
      t: 'req',
      id: 2,
      method: 'app.ping',
      params: { nonce: 'fine' },
    });
    await checked.client.until(3);
    expect(checked.client.byId(1)).toEqual({
      t: 'res',
      id: 1,
      ok: false,
      error: INTERNAL,
    });
    expect(checked.client.byId(2)).toMatchObject({ ok: true });
    expect(checked.reported.map(String)).toEqual([
      'Error: 처리기의 출력이 계약과 다릅니다: app.ping',
    ]);
    await checked.app.close();

    const loose = await probe(false);
    loose.client.send({
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'shape' },
    });
    await loose.client.until(2);
    expect(loose.client.byId(1)).toEqual({
      t: 'res',
      id: 1,
      ok: true,
      result: { nonce: 7 },
    });
    await loose.app.close();
  });

  it('계약과 다른 이벤트가 오면 그 구독을 internal 로 끝내고 원천을 끊는다', async () => {
    const { app, client, reported } = await probe(true);
    client.send({ t: 'sub', id: 5, event: 'app.log', params: {} });
    await vi.waitFor(() => expect(logs.observed).toBe(true));
    logs.next({ timeMs: 1, level: 'info', source: 's', message: '좋음' });
    logs.next({ timeMs: 2 } as Log);
    logs.next({ timeMs: 3, level: 'info', source: 's', message: '안 감' });
    await client.until(3);
    expect(client.sent.slice(1)).toEqual([
      {
        t: 'evt',
        id: 5,
        payload: { timeMs: 1, level: 'info', source: 's', message: '좋음' },
      },
      { t: 'end', id: 5, error: INTERNAL },
    ]);
    expect(unsubscribed).toBe(1);
    expect(reported.map(String)).toEqual([
      'Error: 처리기의 출력이 계약과 다릅니다: app.log',
    ]);
    await app.close();
  });

  it('구독하는 순간 한꺼번에 오는 값 가운데 틀린 것이 있으면 그 뒤의 값은 보내지 않는다', async () => {
    const { server, app, client } = await probe(true);
    server.addHandler('bot.log', async () =>
      of(
        { timeMs: 1, stream: 'stdout', line: 'a' },
        { bad: true },
        { timeMs: 2, stream: 'stdout', line: 'b' }
      )
    );
    client.send({
      t: 'sub',
      id: 6,
      event: 'bot.log',
      params: { projectId: 'p' },
    });
    await client.until(3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(client.sent.slice(1)).toEqual([
      { t: 'evt', id: 6, payload: { timeMs: 1, stream: 'stdout', line: 'a' } },
      { t: 'end', id: 6, error: INTERNAL },
    ]);
    await app.close();
  });
});
