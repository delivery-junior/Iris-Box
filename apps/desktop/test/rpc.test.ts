import { describe, expect, it, vi } from 'vitest';
import type { ClientFrame } from '@iris-box/contract';
import {
  RpcCallError,
  createRpcClient,
  type ClientPort,
} from '../src/renderer/rpc/client.ts';
import {
  listenForPort,
  type BridgedWindow,
} from '../src/renderer/rpc/connect.ts';

function fakePort() {
  const sent: ClientFrame[] = [];
  const port: ClientPort = {
    postMessage: (frame) => void sent.push(frame),
    onmessage: null,
    onclose: null,
    start: vi.fn(),
    close: vi.fn(),
  };
  return { port, sent, receive: (data: unknown) => port.onmessage?.({ data }) };
}

describe('createRpcClient', () => {
  it('인사를 받으면 ready가 끝난다', async () => {
    const { port, receive } = fakePort();
    const client = createRpcClient(port);
    expect(port.start).toHaveBeenCalledTimes(1);
    receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await expect(client.ready).resolves.toEqual({
      t: 'hello',
      protocol: 1,
      backendVersion: '0.0.1',
    });
  });

  it('프로토콜 버전이 다르면 ready가 실패한다', async () => {
    const { port, receive } = fakePort();
    const client = createRpcClient(port);
    receive({ t: 'hello', protocol: 999, backendVersion: '9.0.0' });
    await expect(client.ready).rejects.toThrow('버전이 일치하지 않습니다');
  });

  it('호출마다 번호를 붙이고 같은 번호의 응답과 짝짓는다', async () => {
    const { port, sent, receive } = fakePort();
    const client = createRpcClient(port);
    const first = client.call('app.ping', { nonce: 'a' });
    const second = client.call('app.ping', { nonce: 'b' });
    expect(sent).toEqual([
      { t: 'req', id: 1, method: 'app.ping', params: { nonce: 'a' } },
      { t: 'req', id: 2, method: 'app.ping', params: { nonce: 'b' } },
    ]);
    receive({
      t: 'res',
      id: 2,
      ok: true,
      result: { nonce: 'b', backendVersion: '1', uptimeMs: 1 },
    });
    receive({
      t: 'res',
      id: 1,
      ok: true,
      result: { nonce: 'a', backendVersion: '1', uptimeMs: 2 },
    });
    await expect(first).resolves.toMatchObject({ nonce: 'a' });
    await expect(second).resolves.toMatchObject({ nonce: 'b' });
    receive({ t: 'res', id: 1, ok: true, result: 'late' }); // 이미 끝난 번호는 무시한다
    receive({
      t: 'res',
      id: 77,
      ok: false,
      error: { code: 'internal', message: 'x' },
    });
  });

  it('오류 응답은 종류(code)를 가진 RpcCallError가 된다', async () => {
    const { port, receive } = fakePort();
    const client = createRpcClient(port);
    const call = client.call('app.ping', { nonce: 'a' });
    receive({
      t: 'res',
      id: 1,
      ok: false,
      error: {
        code: 'invalid',
        message: '요청의 모양이 올바르지 않습니다: app.ping',
      },
    });
    const error = await call.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcCallError);
    expect(error).toMatchObject({
      name: 'RpcCallError',
      code: 'invalid',
      message: '요청의 모양이 올바르지 않습니다: app.ping',
    });
  });

  it('구독: 이벤트를 넘기고, 해지하면 unsub를 한 번 보낸다', () => {
    const { port, sent, receive } = fakePort();
    const client = createRpcClient(port);
    const payloads: unknown[] = [];
    const stop = client.subscribe('app.log', {}, (payload) =>
      payloads.push(payload)
    );
    expect(sent).toEqual([{ t: 'sub', id: 1, event: 'app.log', params: {} }]);
    const entry = { timeMs: 1, level: 'info', source: 's', message: 'm' };
    receive({ t: 'evt', id: 1, payload: entry });
    receive({ t: 'evt', id: 5, payload: 'other' }); // 모르는 구독은 무시한다
    expect(payloads).toEqual([entry]);
    stop();
    stop();
    expect(sent.slice(1)).toEqual([{ t: 'unsub', id: 1 }]);
    receive({ t: 'evt', id: 1, payload: entry });
    expect(payloads).toHaveLength(1);
  });

  it('백엔드가 구독을 끝내면 더 받지 않고, 해지해도 unsub를 보내지 않는다', () => {
    const { port, sent, receive } = fakePort();
    const client = createRpcClient(port);
    const onPayload = vi.fn();
    const stop = client.subscribe('app.log', {}, onPayload);
    receive({ t: 'end', id: 1 });
    receive({ t: 'evt', id: 1, payload: 'late' });
    expect(onPayload).not.toHaveBeenCalled();
    stop();
    expect(sent).toHaveLength(1);
  });

  it('닫으면 걸려 있던 호출이 오류로 끝나고 포트를 닫는다', async () => {
    const { port } = fakePort();
    const client = createRpcClient(port);
    const call = client.call('app.ping', { nonce: 'a' });
    client.subscribe('app.log', {}, vi.fn());
    client.close();
    await expect(call).rejects.toThrow('연결이 끊어졌습니다');
    await expect(client.ready).rejects.toThrow('연결이 끊어졌습니다');
    expect(port.close).toHaveBeenCalledTimes(1);
  });
});

describe('createRpcClient — 백엔드가 사라졌을 때', () => {
  it('걸려 있던 호출을 오류로 끝내고 알린다', async () => {
    const { port } = fakePort();
    const onLost = vi.fn();
    const client = createRpcClient(port, onLost);
    const call = client.call('app.ping', { nonce: 'a' });
    port.onclose?.();
    await expect(call).rejects.toThrow('연결이 끊어졌습니다');
    await expect(client.ready).rejects.toThrow('연결이 끊어졌습니다');
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(port.close).not.toHaveBeenCalled();
  });

  it('알릴 곳을 주지 않아도 된다', async () => {
    const { port } = fakePort();
    const client = createRpcClient(port);
    const call = client.call('app.ping', { nonce: 'a' });
    port.onclose?.();
    await expect(call).rejects.toThrow('연결이 끊어졌습니다');
  });

  it('우리가 닫은 경우에는 알리지 않는다', () => {
    const { port } = fakePort();
    const onLost = vi.fn();
    const client = createRpcClient(port, onLost);
    client.close();
    expect(port.onclose).toBeNull();
    expect(onLost).not.toHaveBeenCalled();
  });
});

describe('listenForPort', () => {
  function fakeWindow(withBridge = true) {
    type Listener = Parameters<BridgedWindow['addEventListener']>[1];
    const listeners = new Set<Listener>();
    const connect = vi.fn();
    const target: BridgedWindow = {
      ...(withBridge
        ? {
            irisBox: {
              connect,
              onBackendState: () => () => {},
              windowControl: async () => {},
              pick: async () => ({ canceled: true }) as const,
              quitBehavior: async () => 'ask' as const,
              setQuitBehavior: async (behavior) => behavior,
            },
          }
        : {}),
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
    };
    return {
      target,
      connect,
      listeners,
      dispatch: (event: Parameters<Listener>[0]) =>
        listeners.forEach((l) => l(event)),
    };
  }

  it('preload가 없으면 null을 돌려주고 아무것도 듣지 않는다', () => {
    const { target, listeners } = fakeWindow(false);
    expect(listenForPort(target, vi.fn())).toBeNull();
    expect(listeners.size).toBe(0);
  });

  it('듣기 시작한 뒤에 포트를 달라고 하고, 우리 창이 보낸 표식 메시지의 포트만 받는다', () => {
    const { target, connect, dispatch, listeners } = fakeWindow();
    const onPort = vi.fn();
    const stop = listenForPort(target, onPort);
    expect(connect).toHaveBeenCalledTimes(1);

    const port = { name: 'port' };
    dispatch({ source: {}, data: 'iris-box:port', ports: [port] }); // 다른 창
    dispatch({ source: target, data: 'something else', ports: [port] }); // 다른 메시지
    dispatch({ source: target, data: 'iris-box:port', ports: [] }); // 포트 없음
    expect(onPort).not.toHaveBeenCalled();
    dispatch({ source: target, data: 'iris-box:port', ports: [port] });
    expect(onPort).toHaveBeenCalledWith(port);

    stop?.();
    expect(listeners.size).toBe(0);
  });
});
