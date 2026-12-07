// 불러오기 도우미와 Iris 방 목록 — 늦게 온 옛 응답을 버리는지, 허용 주소 도우미.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parsePorts,
  widens,
} from '../../../src/renderer/studio/AllowedHosts.tsx';
import { useIrisRooms } from '../../../src/renderer/studio/iris.ts';
import { useLoad } from '../../../src/renderer/studio/load.ts';
import { fakeStudio, project } from './fixtures.ts';
import { deferred } from './render.tsx';

afterEach(cleanup);

describe('useLoad', () => {
  it('key 가 바뀐 뒤 옛 응답(성공 · 실패)은 버리고, 그동안은 "불러오는 중"', async () => {
    const calls: ReturnType<typeof deferred<string>>[] = [];
    const { result, rerender } = renderHook(
      ({ key }) =>
        useLoad(
          () => {
            const d = deferred<string>();
            calls.push(d);
            return d.promise;
          },
          key,
          '기본'
        ),
      { initialProps: { key: 'a' } }
    );
    rerender({ key: 'b' });
    expect(result.current.loaded).toEqual({ state: 'loading' });
    await act(async () => calls[0]?.reject(new Error('옛 실패')));
    await act(async () => calls[0]?.resolve('옛 값'));
    expect(result.current.loaded).toEqual({ state: 'loading' });
    await act(async () => calls[1]?.resolve('새 값'));
    expect(result.current.loaded).toEqual({ state: 'ok', data: '새 값' });
  });

  it('load 가 null 이면 부르지 않는다', () => {
    const { result } = renderHook(() => useLoad<string>(null, 'a', '기본'));
    expect(result.current.loaded).toEqual({ state: 'loading' });
  });
});

describe('useIrisRooms', () => {
  it('연결이 없거나 끊겼으면 오류', async () => {
    const rpc = fakeStudio({
      'iris.connections': () => ({
        connections: [
          {
            profileId: 'local',
            name: 'x',
            kind: 'local',
            origin: 'o',
            state: 'unreachable',
          },
        ],
      }),
    });
    const { result } = renderHook(() => useIrisRooms(rpc, project));
    await act(async () => {});
    expect(result.current).toEqual({ state: 'error', rooms: [] });
  });

  it('프로필 이름으로도 찾는다', async () => {
    const rpc = fakeStudio({
      'iris.connections': () => ({
        connections: [
          {
            profileId: 'id-1',
            name: 'local',
            kind: 'local',
            origin: 'o',
            state: 'connected',
          },
        ],
      }),
    });
    const { result } = renderHook(() => useIrisRooms(rpc, project));
    await act(async () => {});
    expect(result.current).toMatchObject({ state: 'ok', profileId: 'id-1' });
    expect(rpc.paramsOf('iris.rooms')).toEqual([{ profileId: 'id-1' }]);
  });

  it('화면을 떠난 뒤 온 응답은 쓰지 않는다 (성공 · 실패 둘 다)', async () => {
    const rooms = deferred<{ rooms: { id: string; name: string }[] }>();
    const rpc = fakeStudio({ 'iris.rooms': () => rooms.promise });
    const first = renderHook(() => useIrisRooms(rpc, project));
    await act(async () => {});
    first.unmount();
    await act(async () => rooms.resolve({ rooms: [] }));
    expect(first.result.current.state).toBe('loading');

    const connections = deferred<never>();
    const failing = fakeStudio({
      'iris.connections': () => connections.promise,
    });
    const second = renderHook(() => useIrisRooms(failing, project));
    second.unmount();
    await act(async () => connections.reject(new Error('끊김')));
    expect(second.result.current.state).toBe('loading');
  });
});

describe('허용 주소 도우미', () => {
  it('포트 읽기', () => {
    expect(parsePorts('')).toBeUndefined();
    expect(parsePorts(' , ')).toBeUndefined();
    expect(parsePorts('80, 8080, 80')).toEqual([80, 8080]);
    expect(parsePorts('0')).toBeNull();
    expect(parsePorts('65536')).toBeNull();
    expect(parsePorts('1.5')).toBeNull();
    expect(parsePorts('1,2,3,4,5,6,7,8,9,10,11')).toBeNull();
  });

  it('넓어졌는지: 새 호스트, 새 포트. 기본(80 · 443)끼리는 같다', () => {
    const saved = [{ host: 'a' }, { host: 'b', ports: [5000] }];
    expect(widens(saved, [{ host: 'a', note: '메모' }])).toEqual([]);
    expect(widens(saved, [{ host: 'a', ports: [443] }])).toEqual([]);
    expect(widens(saved, [{ host: 'a', ports: [8080] }])).toEqual([
      { host: 'a', ports: [8080] },
    ]);
    expect(widens(saved, [{ host: 'b' }])).toEqual([{ host: 'b' }]);
    expect(widens(saved, [{ host: 'b', ports: [5000] }])).toEqual([]);
    expect(widens(saved, [{ host: 'c' }])).toEqual([{ host: 'c' }]);
  });
});
