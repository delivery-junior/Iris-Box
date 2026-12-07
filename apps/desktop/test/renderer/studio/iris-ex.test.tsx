// Iris-EX 기능을 쓰는 작은 부품: Iris-EX 로그 보기, 시험 전송 결과 알림, 전체 방 목록 넘기기.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  IRIS_LOGS_MAX_PAGES,
  IRIS_LOGS_PAGE,
  IrisLogs,
  MAX_IRIS_LINES,
} from '../../../src/renderer/studio/IrisLogs.tsx';
import { sentToast } from '../../../src/renderer/studio/TestSendDialog.tsx';
import {
  ALL_ROOMS_MAX_PAGES,
  ALL_ROOMS_PAGE,
  loadRooms,
} from '../../../src/renderer/studio/iris.ts';
import { ROOM_MAIN, fakeStudio, irisExHandlers } from './fixtures.ts';
import { deferred, renderInStudio, renderStudio } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const ex = (overrides: Parameters<typeof fakeStudio>[0] = {}) =>
  fakeStudio({ ...irisExHandlers(), ...overrides });

const line = (seq: number, level = 'INFO') => ({
  seq,
  atMs: new Date(2026, 11, 8, 10, 0, seq % 60).getTime(),
  level,
  message: `줄 ${seq}`,
});

const logLines = () =>
  within(screen.getByRole('log', { name: 'Iris-EX 로그' }))
    .queryAllByRole('listitem')
    .map((li) => li.textContent);

describe('Iris-EX 로그', () => {
  it('로그 화면의 세 번째 보기: 시각 · 수준 · 내용, 오류 줄은 bad 글자, 비우기 단추 없음', async () => {
    renderStudio('logs', ex());
    fireEvent.click(await screen.findByRole('tab', { name: 'Iris-EX 로그' }));
    const panel = screen.getByRole('tabpanel', { name: 'Iris-EX 로그' });
    await waitFor(() =>
      expect(logLines()).toEqual([
        '09:00:01 출력 Iris-EX 0.3.0 started',
        '09:00:04 오류 reply timeout: not confirmed in 10s',
      ])
    );
    expect(
      within(panel).getByText('오류').className.includes('dj-tag-bad')
    ).toBe(true);
    expect(
      within(panel).getByText('최근 1,000줄까지 표시합니다.')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '비우기' })).toBeNull();
  });

  it('새로고침은 마지막 줄 뒤부터 이어 읽고, 밀려난 줄이 있으면 알린다', async () => {
    const rpc = ex();
    renderInStudio(<IrisLogs />, rpc);
    await waitFor(() => expect(logLines()).toHaveLength(2));
    expect(rpc.paramsOf('iris.daemonLogs')).toEqual([
      { profileId: 'local', limit: IRIS_LOGS_PAGE },
    ]);
    expect(screen.queryByRole('note')).toBeNull();

    rpc.handlers['iris.daemonLogs'] = () => ({
      entries: [line(3, 'WARN')],
      next: 3,
      more: false,
      gap: true,
    });
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() => expect(logLines()).toHaveLength(3));
    expect(rpc.paramsOf('iris.daemonLogs')[1]).toEqual({
      profileId: 'local',
      limit: IRIS_LOGS_PAGE,
      since: 2,
    });
    expect(logLines()[2]).toBe('10:00:03 출력 줄 3');
    expect(
      screen.getByText('일부 로그는 Iris-EX 버퍼에서 밀려나 표시되지 않습니다.')
    ).toBeTruthy();

    // 밀려났다는 표시는 다음 새로고침에도 남는다
    rpc.handlers['iris.daemonLogs'] = () => ({
      entries: [],
      next: 3,
      more: false,
      gap: false,
    });
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    await waitFor(() =>
      expect(rpc.paramsOf('iris.daemonLogs')).toHaveLength(3)
    );
    expect(
      screen.getByText('일부 로그는 Iris-EX 버퍼에서 밀려나 표시되지 않습니다.')
    ).toBeTruthy();
  });

  it(`more 가 이어지면 ${IRIS_LOGS_MAX_PAGES}쪽까지 넘기고, ${MAX_IRIS_LINES}줄만 남긴다`, async () => {
    let seq = 0;
    const rpc = ex({
      'iris.daemonLogs': () => {
        const entries = Array.from({ length: 300 }, () => line((seq += 1)));
        return { entries, next: seq, more: true, gap: false };
      },
    });
    renderInStudio(<IrisLogs />, rpc);
    await waitFor(() => expect(logLines()).toHaveLength(MAX_IRIS_LINES));
    expect(rpc.paramsOf('iris.daemonLogs')).toHaveLength(IRIS_LOGS_MAX_PAGES);
    expect(logLines()[0]).toBe(
      `10:00:${String(201 % 60).padStart(2, '0')} 출력 줄 201`
    );
  });

  it('빈 로그 · 읽는 중 · 오류는 그 자리에 다시 시도', async () => {
    const first = deferred<{
      entries: ReturnType<typeof line>[];
      next: number;
      more: boolean;
      gap: boolean;
    }>();
    const rpc = ex({ 'iris.daemonLogs': () => first.promise });
    renderInStudio(<IrisLogs />, rpc);
    expect(await screen.findByText('불러오는 중')).toBeTruthy();
    const refresh = screen.getByRole('button', { name: '새로고침' });
    await waitFor(() =>
      expect((refresh as HTMLButtonElement).disabled).toBe(true)
    );
    await act(async () =>
      first.resolve({ entries: [], next: 0, more: false, gap: false })
    );
    expect(screen.getByText('아직 로그가 없습니다.')).toBeTruthy();

    rpc.handlers['iris.daemonLogs'] = () => {
      throw new Error('Iris-EX가 응답하지 않습니다');
    };
    fireEvent.click(refresh);
    expect(await screen.findByText('Iris-EX가 응답하지 않습니다')).toBeTruthy();
    expect(screen.getByText('Iris-EX 로그를 불러오지 못했습니다')).toBeTruthy();
    rpc.handlers['iris.daemonLogs'] = irisExHandlers()['iris.daemonLogs'];
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(logLines()).toHaveLength(2));
  });

  it('연결이 없거나 끊겼으면, 0.2.0 전 판이면 사용할 수 없다고 알린다', async () => {
    const rpc = fakeStudio({ 'iris.connections': () => ({ connections: [] }) });
    renderInStudio(<IrisLogs />, rpc);
    expect(
      await screen.findByText(
        'Iris에 연결되어 있지 않아 Iris-EX 로그를 불러올 수 없습니다.'
      )
    ).toBeTruthy();
    cleanup();

    renderInStudio(<IrisLogs />, fakeStudio());
    expect(
      await screen.findByText(
        'Iris-EX 로그를 보려면 Iris-EX 0.2.0 이상이 필요합니다.'
      )
    ).toBeTruthy();
    cleanup();

    const down = fakeStudio({
      'iris.connections': () => ({
        connections: [
          {
            profileId: 'local',
            name: '이 컴퓨터',
            kind: 'local',
            origin: '127.0.0.1:3000',
            state: 'unreachable',
            features: ['daemonLogs'],
          },
        ],
      }),
    });
    renderInStudio(<IrisLogs />, down);
    expect(
      await screen.findByText(
        'Iris에 연결되어 있지 않아 Iris-EX 로그를 불러올 수 없습니다.'
      )
    ).toBeTruthy();
    expect(down.paramsOf('iris.daemonLogs')).toEqual([]);
  });

  it('연결 상태를 읽지 못하면 오류', async () => {
    renderInStudio(
      <IrisLogs />,
      fakeStudio({
        'iris.connections': () => {
          throw new Error('백엔드 오류');
        },
      })
    );
    expect(await screen.findByText('백엔드 오류')).toBeTruthy();
  });
});

describe('시험 전송 결과 알림', () => {
  it('Iris-EX가 확인한 결과에 따라 알림을 고른다', () => {
    expect(sentToast({ delivered: true })).toMatchObject({
      tone: 'good',
      title: '전송 확인됨',
    });
    expect(sentToast({ delivered: false, result: 'timeout' })).toMatchObject({
      tone: 'warn',
      title: '전송 확인 시간 초과',
    });
    expect(sentToast({ delivered: false, result: 'failed' })).toMatchObject({
      tone: 'bad',
      title: '전송 실패',
    });
    expect(sentToast({ delivered: false, result: 'pending' })).toMatchObject({
      tone: 'warn',
      title: '전송 확인 중',
    });
    expect(sentToast({ delivered: false })).toMatchObject({ tone: 'warn' });
  });
});

describe('전체 방 목록 넘기기', () => {
  it(`hasMore 이면 다음 쪽을 읽되 ${ALL_ROOMS_MAX_PAGES}쪽에서 멈추고, 커서가 없으면 그만 읽는다`, async () => {
    const connection = (await ex().call('iris.connections', {}))
      .connections[0] as Parameters<typeof loadRooms>[1];
    let n = 0;
    const endless = ex({
      'iris.allRooms': () => {
        n += 1;
        return {
          rooms: [
            {
              id: `1840000000000${String(n).padStart(4, '0')}`,
              name: `방 ${n}`,
            },
          ],
          nextCursor: `1840000000000${String(n).padStart(4, '0')}`,
          hasMore: true,
        };
      },
    });
    expect(await loadRooms(endless, connection)).toHaveLength(
      ALL_ROOMS_MAX_PAGES
    );
    expect(endless.paramsOf('iris.allRooms')[0]).toEqual({
      profileId: 'local',
      limit: ALL_ROOMS_PAGE,
    });

    const noCursor = ex({
      'iris.allRooms': () => ({
        rooms: [{ id: ROOM_MAIN, name: '본방' }],
        hasMore: true,
      }),
    });
    expect(await loadRooms(noCursor, connection)).toEqual([
      { id: ROOM_MAIN, name: '본방' },
    ]);
    expect(noCursor.paramsOf('iris.allRooms')).toHaveLength(1);
  });
});
