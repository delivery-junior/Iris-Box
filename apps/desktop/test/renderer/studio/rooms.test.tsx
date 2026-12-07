// 방 화면 — Iris-EX 0.3.0(전체 방 목록 · 역할 · 닉네임 변경 알림)과 그 전 판, 연결 실패.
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
  ROOMS_PAGE,
  roomTime,
} from '../../../src/renderer/studio/RoomsScreen.tsx';
import {
  ROOM_ADMIN,
  ROOM_MAIN,
  fakeStudio,
  irisExHandlers,
} from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const ex = (overrides: Parameters<typeof fakeStudio>[0] = {}) =>
  fakeStudio({ ...irisExHandlers(), ...overrides });

const rows = (caption: string) =>
  within(screen.getByRole('table', { name: caption }))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    );

describe('roomTime', () => {
  it('초 단위 시각을 "연-월-일 시:분"으로, 숫자가 아니면 빈칸', () => {
    const at = new Date(2026, 11, 8, 9, 5).getTime() / 1000;
    expect(roomTime(String(at))).toBe('2026-12-08 09:05');
    expect(roomTime(undefined)).toBe('');
    expect(roomTime('')).toBe('');
    expect(roomTime('어제')).toBe('');
  });
});

describe('방 화면 — Iris-EX 0.3.0', () => {
  it('연결 이름 · 버전 · 답장 상태, 전체 방 목록(종류 · 인원)과 "더 보기"', async () => {
    const rpc = ex();
    renderStudio('rooms', rpc);
    const table = await screen.findByRole('table', { name: '방 목록' });
    expect(screen.getByText('이 컴퓨터')).toBeTruthy();
    expect(screen.getByText('Iris-EX 0.3.0')).toBeTruthy();
    expect(screen.getByText('답장 정상')).toBeTruthy();
    expect(
      screen.getByText('최근 대화가 없는 방까지 모두 표시합니다.')
    ).toBeTruthy();
    expect(table).toBeTruthy();
    expect(rows('방 목록').map((r) => r.slice(0, 3))).toEqual([
      ['본방', '오픈채팅', '128'],
      ['운영진', '그룹', '5'],
    ]);
    expect(rows('방 목록')[0]?.[4]).toBe(ROOM_MAIN);
    expect(screen.getByText('방 2개 이상')).toBeTruthy();
    expect(rpc.paramsOf('iris.allRooms')).toEqual([
      { profileId: 'local', limit: ROOMS_PAGE },
    ]);

    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    await waitFor(() => expect(rows('방 목록')).toHaveLength(3));
    expect(rpc.paramsOf('iris.allRooms')[1]).toEqual({
      profileId: 'local',
      limit: ROOMS_PAGE,
      cursor: ROOM_ADMIN,
    });
    expect(rows('방 목록')[2]?.slice(0, 4)).toEqual([
      '시험방',
      '나와의 채팅',
      '1',
      '',
    ]);
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
    expect(screen.getByText('방 3개')).toBeTruthy();
  });

  it('방을 선택하면 멤버와 역할(방장 · 부방장), 닫기', async () => {
    const rpc = ex();
    renderStudio('rooms', rpc);
    fireEvent.click(
      await screen.findByRole('button', { name: '운영진 멤버 보기' })
    );
    await screen.findByRole('table', { name: '멤버 목록' });
    expect(rpc.paramsOf('iris.members')).toEqual([
      { profileId: 'local', roomId: ROOM_ADMIN, roles: true },
    ]);
    expect(screen.getByText('운영진 멤버')).toBeTruthy();
    expect(
      screen.getByText('역할은 오픈채팅방에서만 표시됩니다.')
    ).toBeTruthy();
    expect(rows('멤버 목록')).toEqual([
      ['홍길동', '방장', '400000002'],
      ['김철수', '부방장', '400000003'],
      ['이영희', '', '400000004'],
    ]);
    expect(
      screen
        .getByRole('button', { name: '운영진 멤버 보기' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('table', { name: '멤버 목록' })).toBeNull();
  });

  it('이름 · 종류 · 인원이 없는 방, 모르는 종류, 빈 목록 · 빈 멤버', async () => {
    const rpc = ex({
      'iris.allRooms': () => ({
        rooms: [
          { id: ROOM_MAIN, name: '', type: 'NewKind' },
          { id: ROOM_ADMIN, name: '무엇' },
        ],
        hasMore: false,
      }),
      'iris.members': () => ({ members: [] }),
    });
    renderStudio('rooms', rpc);
    await screen.findByRole('table', { name: '방 목록' });
    expect(rows('방 목록').map((r) => r.slice(0, 4))).toEqual([
      ['(이름 없음)', 'NewKind', '', ''],
      ['무엇', '', '', ''],
    ]);
    fireEvent.click(
      screen.getByRole('button', { name: '(이름 없음) 멤버 보기' })
    );
    expect(await screen.findByText('확인된 멤버가 없습니다.')).toBeTruthy();

    rpc.handlers['iris.allRooms'] = () => ({ rooms: [], hasMore: false });
    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    expect(await screen.findByText('확인된 방이 없습니다.')).toBeTruthy();
  });

  it('답장 주의 · "더 보기" 실패는 알림, 멤버 · 목록 실패는 그 자리에 다시 시도', async () => {
    const base = irisExHandlers();
    const rpc = ex({
      'iris.connections': async (p) => {
        const result = await (
          base['iris.connections'] as NonNullable<
            (typeof base)['iris.connections']
          >
        )(p);
        return {
          connections: result.connections.map((c) => ({
            ...c,
            textReply: 'degraded' as const,
          })),
        };
      },
    });
    renderStudio('rooms', rpc);
    await screen.findByRole('table', { name: '방 목록' });
    expect(screen.getByText('답장 주의')).toBeTruthy();

    rpc.handlers['iris.allRooms'] = () => {
      throw new Error('Iris-EX가 HTTP 500으로 답했습니다');
    };
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    await toast('방 목록을 더 불러오지 못했습니다');
    expect(screen.getByRole('button', { name: '더 보기' })).toBeTruthy();

    rpc.handlers['iris.members'] = () => {
      throw new Error('멤버 오류');
    };
    fireEvent.click(screen.getByRole('button', { name: '본방 멤버 보기' }));
    expect(await screen.findByText('멤버를 불러오지 못했습니다')).toBeTruthy();
    rpc.handlers['iris.members'] = irisExHandlers()['iris.members'];
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('table', { name: '멤버 목록' });

    fireEvent.click(screen.getByRole('button', { name: '새로고침' }));
    const retry = await screen.findByRole('button', { name: '다시 시도' });
    expect(
      screen.getAllByText('Iris-EX가 HTTP 500으로 답했습니다').length
    ).toBeGreaterThan(0);
    rpc.handlers['iris.allRooms'] = irisExHandlers()['iris.allRooms'];
    fireEvent.click(retry);
    await screen.findByRole('table', { name: '방 목록' });
  });

  it('"더 보기"를 누르는 동안은 다시 누를 수 없다', async () => {
    const page = deferred<{
      rooms: { id: string; name: string }[];
      hasMore: boolean;
    }>();
    const rpc = ex();
    renderStudio('rooms', rpc);
    await screen.findByRole('table', { name: '방 목록' });
    rpc.handlers['iris.allRooms'] = () => page.promise;
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    const busy = screen.getByRole('button', { name: '불러오는 중' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    await act(async () => page.resolve({ rooms: [], hasMore: false }));
    expect(screen.queryByRole('button', { name: '불러오는 중' })).toBeNull();
  });

  it('닉네임 변경 알림: 켜기는 확인 창을 거치고, 끄기는 바로. 저장하지 못하면 주의 알림, 실패는 오류 알림', async () => {
    const rpc = ex();
    renderStudio('rooms', rpc);
    const toggle = await screen.findByRole('switch', {
      name: '닉네임 변경 알림',
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    const dialog = await screen.findByRole('dialog', {
      name: '닉네임 변경 알림 켜기',
    });
    expect(
      within(dialog).getByText(/모든 봇과 프로그램에 적용됩니다/)
    ).toBeTruthy();
    // 취소하면 아무것도 바꾸지 않는다
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(rpc.paramsOf('iris.setMemberEvents')).toEqual([]);

    fireEvent.click(toggle);
    fireEvent.click(
      within(
        await screen.findByRole('dialog', { name: '닉네임 변경 알림 켜기' })
      ).getByRole('button', { name: '켜기' })
    );
    await toast('닉네임 변경 알림을 켰습니다');
    expect(rpc.paramsOf('iris.setMemberEvents')).toEqual([
      { profileId: 'local', enable: true },
    ]);
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    rpc.handlers['iris.setMemberEvents'] = ({ enable }) => ({
      enabled: enable,
      saved: false,
    });
    fireEvent.click(toggle);
    await toast('이전 설정으로 돌아갑니다');
    expect(rpc.paramsOf('iris.setMemberEvents')[1]).toEqual({
      profileId: 'local',
      enable: false,
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(toggle);
    fireEvent.click(
      within(
        await screen.findByRole('dialog', { name: '닉네임 변경 알림 켜기' })
      ).getByRole('button', { name: '켜기' })
    );
    await waitFor(() =>
      expect(toggle.getAttribute('aria-checked')).toBe('true')
    );

    rpc.handlers['iris.setMemberEvents'] = () => {
      throw new Error('Iris-EX가 설정을 거부했습니다');
    };
    fireEvent.click(toggle);
    await toast('닉네임 변경 알림 설정을 변경하지 못했습니다');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});

describe('방 화면 — 그 전 판 · 연결 실패', () => {
  it('Iris-EX 0.1: 최근 방만(종류 · 인원 칸 없음), 역할 없는 멤버, 닉네임 변경 알림은 사용 불가', async () => {
    const rpc = fakeStudio();
    renderStudio('rooms', rpc);
    await screen.findByRole('table', { name: '방 목록' });
    expect(
      screen.getByText(
        '최근 대화가 있었던 방만 표시합니다. 모든 방을 보려면 Iris-EX 0.3.0 이상이 필요합니다.'
      )
    ).toBeTruthy();
    expect(
      within(screen.getByRole('table', { name: '방 목록' }))
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['방 이름', '최근 대화', '방 ID', '멤버']);
    expect(rpc.paramsOf('iris.allRooms')).toEqual([]);
    expect(screen.queryByText('답장 정상')).toBeNull();
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();

    const toggle = screen.getByRole('switch', { name: '닉네임 변경 알림' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText(
        '닉네임 변경 알림은 Iris-EX 0.3.0 이상에서 사용할 수 있습니다.'
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '본방 멤버 보기' }));
    await screen.findByRole('table', { name: '멤버 목록' });
    expect(rpc.paramsOf('iris.members')).toEqual([
      { profileId: 'local', roomId: ROOM_MAIN },
    ]);
    expect(
      within(screen.getByRole('table', { name: '멤버 목록' }))
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['닉네임', '사용자 ID']);
    expect(
      screen.getByText(
        '방장 · 부방장 같은 역할을 보려면 Iris-EX 0.3.0 이상이 필요합니다.'
      )
    ).toBeTruthy();
  });

  it('연결이 끊겼거나 연결 상태를 읽지 못하면 그 자리에 알리고 다시 시도', async () => {
    const rpc = fakeStudio({
      'iris.connections': () => ({ connections: [] }),
    });
    renderStudio('rooms', rpc);
    expect(await screen.findByText('연결 끊김')).toBeTruthy();
    expect(
      screen.getByText(/프로젝트의 연결 정보로 Iris에 연결하지 못했습니다/)
    ).toBeTruthy();
    rpc.handlers['iris.connections'] = () => {
      throw new Error('백엔드 오류');
    };
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('백엔드 오류')).toBeTruthy();
    rpc.handlers['iris.connections'] =
      fakeStudio().handlers['iris.connections'];
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('table', { name: '방 목록' });
  });

  it('버전을 모르는 연결은 버전 표시 없이', async () => {
    renderStudio('rooms', fakeStudio());
    await screen.findByRole('table', { name: '방 목록' });
    expect(screen.queryByText(/^Iris-EX \d+\.\d+\.\d+$/)).toBeNull();
  });
});
