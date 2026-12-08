// 화면 8 — 봇 로그: 로그 / 실행 기록, 거르기 · 찾기 · 따라가기 · 지우기, 5,000줄, 꺼짐 · 멈춤, 대화 내용은 글자로만.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_LINES } from '../../../src/renderer/studio/BotLogs.tsx';
import type { FakeRpc } from './fake-rpc.ts';
import { fakeStudio } from './fixtures.ts';
import { bodyButton, deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** 화면이 구독을 마친 뒤에 보낸다 (그 전에 보낸 줄은 받을 사람이 없다) */
const subscribed = (rpc: FakeRpc) =>
  waitFor(() => {
    expect(rpc.listeners('bot.log')).toBe(1);
    expect(rpc.listeners('bot.trace')).toBe(1);
  });

const at = (h: number, m: number, s: number) =>
  new Date(2026, 11, 7, h, m, s).getTime();

describe('봇 로그', () => {
  it('줄을 받아 보여 주고, 오류 줄은 bad 글자 · 대화 내용 안내 · 거르기 · 찾기 · 지우기', async () => {
    const { rpc } = renderStudio('logs');
    expect(await screen.findByText('아직 로그가 없습니다.')).toBeTruthy();
    expect(
      screen.getByText(/이 로그에는 대화 내용이 포함되어 있습니다/)
    ).toBeTruthy();
    await subscribed(rpc);
    act(() => {
      rpc.emit('bot.log', {
        timeMs: at(13, 2, 11),
        stream: 'stdout',
        line: 'Bot Connected',
      });
      rpc.emit('bot.log', {
        timeMs: at(13, 2, 40),
        stream: 'stderr',
        line: '<b>카드</b>를 보내지 못했습니다',
      });
    });
    const log = screen.getByRole('log', { name: '봇 로그' });
    const items = within(log).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      '13:02:11 출력 Bot Connected',
      '13:02:40 오류 <b>카드</b>를 보내지 못했습니다',
    ]);
    expect(within(items[1] as HTMLElement).getByText('오류').className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(log.querySelector('b')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '오류 출력만' }));
    expect(within(log).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('radio', { name: '전체' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '로그 검색' }), {
      target: { value: 'connected' },
    });
    expect(within(log).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('searchbox', { name: '로그 검색' }), {
      target: { value: '없는 글' },
    });
    expect(screen.getByText('검색어가 포함된 줄이 없습니다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '비우기' }));
    expect(screen.getByText('아직 로그가 없습니다.')).toBeTruthy();
  });

  it('표준 오류로 나온 npm notice · warn 줄은 오류가 아니라 알림 · 경고로 붙인다', async () => {
    const { rpc } = renderStudio('logs');
    await screen.findByText('아직 로그가 없습니다.');
    await subscribed(rpc);
    act(() => {
      for (const line of [
        'npm notice New major version of npm available!',
        'npm warn deprecated inflight@1.0.6',
        'npm error code EACCES',
        'npm noticed nothing',
      ]) {
        rpc.emit('bot.log', { timeMs: at(9, 0, 0), stream: 'stderr', line });
      }
    });
    const log = screen.getByRole('log', { name: '봇 로그' });
    const items = within(log).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      '09:00:00 알림 npm notice New major version of npm available!',
      '09:00:00 경고 npm warn deprecated inflight@1.0.6',
      '09:00:00 오류 npm error code EACCES',
      '09:00:00 오류 npm noticed nothing',
    ]);
    expect(within(items[0] as HTMLElement).getByText('알림').className).toBe(
      'dj-muted'
    );
    expect(within(items[1] as HTMLElement).getByText('경고').className).toBe(
      'dj-tag dj-tag-warn'
    );
  });

  it('따라가기: 켜져 있으면 새 줄에 맨 아래로, 끄면 그대로', async () => {
    const { rpc } = renderStudio('logs');
    await screen.findByText('아직 로그가 없습니다.');
    // 봇 상태까지 받은 뒤 (자리 표시가 사라진 뒤)
    await waitFor(() =>
      expect(
        screen
          .queryAllByRole('status')
          .filter((el) => el.getAttribute('aria-busy') === 'true')
      ).toHaveLength(0)
    );
    const log = screen.getByRole('log');
    Object.defineProperty(log, 'scrollHeight', {
      value: 500,
      configurable: true,
    });
    await subscribed(rpc);
    act(() => rpc.emit('bot.log', { timeMs: 0, stream: 'stdout', line: 'a' }));
    expect(log.scrollTop).toBe(500);
    fireEvent.click(screen.getByRole('switch', { name: '자동 스크롤' }));
    log.scrollTop = 10;
    await subscribed(rpc);
    act(() => rpc.emit('bot.log', { timeMs: 0, stream: 'stdout', line: 'b' }));
    expect(log.scrollTop).toBe(10);
  });

  it(`최근 ${MAX_LINES}줄까지만 남긴다`, async () => {
    const { rpc } = renderStudio('logs');
    await screen.findByText('아직 로그가 없습니다.');
    await subscribed(rpc);
    act(() => {
      for (let i = 0; i < MAX_LINES + 3; i++)
        rpc.emit('bot.log', { timeMs: 0, stream: 'stdout', line: `줄 ${i}` });
    });
    // getAllByRole 은 5,000개 각각의 접근성 역할을 계산해 느리다 (로컬 약 0.26초 → 0.04초) — li 를 바로 센다
    const items = screen.getByRole('log').querySelectorAll('li');
    expect(items).toHaveLength(MAX_LINES);
    expect(items[0]?.textContent).toContain('줄 3');
    expect(screen.getByText('최근 5,000줄까지 표시합니다.')).toBeTruthy();
    // 5,000개 li 를 실제로 그리는 것이 이 시험의 목적이라 무겁다. 로컬 0.4초,
    // 커버리지 계측과 병렬 실행이 겹친 CI 에서 5초를 넘긴 적이 있어 이 시험만 한도를 따로 둔다.
  }, 20_000);

  it('실행 기록: 기능별로 묶은 표, 막힘 warn · 오류 bad, 지우기', async () => {
    const { rpc } = renderStudio('logs');
    await screen.findByText('아직 로그가 없습니다.');
    fireEvent.click(screen.getByRole('tab', { name: '실행 기록' }));
    expect(screen.getByText(/아직 실행 기록이 없습니다/)).toBeTruthy();
    expect(screen.queryByRole('searchbox')).toBeNull();
    await subscribed(rpc);
    act(() => {
      rpc.emit('bot.trace', {
        featureId: 'score',
        at: 'guard:role',
        outcome: 'block',
        note: '부방장 이상만',
      });
      rpc.emit('bot.trace', {
        featureId: 'hello',
        at: 'trigger',
        outcome: 'pass',
      });
      rpc.emit('bot.trace', {
        featureId: 'score',
        at: 'step:1:http',
        outcome: 'error',
        ms: 30,
      });
      rpc.emit('bot.trace', {
        featureId: 'hello',
        at: 'step:1:reply',
        outcome: 'ran',
      });
    });
    const table = screen.getByRole('table', { name: '실행 기록' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(
      rows.map((r) => within(r).getAllByRole('cell')[1]?.textContent)
    ).toEqual(['hello', 'hello', 'score', 'score']);
    expect(rows[0]?.textContent).toContain('1 이 방에 답하기');
    expect(within(rows[2] as HTMLElement).getByText('오류').className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(within(rows[3] as HTMLElement).getByText('막힘').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(rows[3]?.textContent).toContain('부방장 이상만');
    expect(
      within(rows[0] as HTMLElement).getAllByRole('cell')[0]?.textContent
    ).toMatch(/^\d\d:\d\d:\d\d$/);
    fireEvent.click(screen.getByRole('button', { name: '비우기' }));
    expect(screen.getByText(/아직 실행 기록이 없습니다/)).toBeTruthy();
  });

  it('구독은 화면을 떠나면 끊는다', async () => {
    const { rpc, unmount } = renderStudio('logs');
    await screen.findByText('아직 로그가 없습니다.');
    // 글이 보여도 구독하는 effect 는 아직일 수 있다(느린 CI)
    await waitFor(() => expect(rpc.listeners('bot.log')).toBe(1));
    unmount();
    expect(rpc.listeners('bot.log')).toBe(0);
    expect(rpc.listeners('bot.trace')).toBe(0);
    expect(rpc.listeners('bot.statusChanged')).toBe(0);
  });
});

describe('봇 상태', () => {
  it('꺼져 있고 로그가 없으면 "봇이 중지되어 있습니다" + 봇 시작 (실패하면 토스트)', async () => {
    let fail = true;
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'bot.start': () => {
        if (fail) throw new Error('npm을 찾지 못했습니다.');
        return { state: 'starting', restartPending: false };
      },
    });
    renderStudio('logs', rpc);
    expect(await screen.findByText('봇이 중지되어 있습니다')).toBeTruthy();
    fireEvent.click(bodyButton('봇 시작'));
    await toast('봇을 시작하지 못했습니다');
    fail = false;
    fireEvent.click(bodyButton('봇 시작'));
    expect(await screen.findByText('아직 로그가 없습니다.')).toBeTruthy();
    expect(rpc.paramsOf('bot.start')).toHaveLength(2);
  });

  it('꺼져 있어도 받은 로그가 있으면 로그를 보여 준다', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
    });
    renderStudio('logs', rpc);
    await screen.findByText('봇이 중지되어 있습니다');
    await subscribed(rpc);
    act(() =>
      rpc.emit('bot.log', { timeMs: 0, stream: 'stdout', line: '끝냈습니다' })
    );
    expect(screen.getByRole('log').textContent).toContain('끝냈습니다');
  });

  it('멈췄으면 bad "비정상 종료 (종료 코드 1)" + 마지막 오류 + 다시 시작', async () => {
    const wait = deferred<{ state: 'running'; restartPending: boolean }>();
    const rpc = fakeStudio({
      'bot.status': () => ({
        state: 'crashed',
        exitCode: 1,
        lastError: 'Error: boom',
        restartPending: false,
      }),
      'bot.restart': () => wait.promise,
    });
    renderStudio('logs', rpc);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('비정상 종료 (종료 코드 1)').className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(alert.textContent).toContain('Error: boom');
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시작' }));
    expect(
      (
        within(alert).getByRole('button', {
          name: '다시 시작',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await act(async () =>
      wait.resolve({ state: 'running', restartPending: false })
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('종료 코드 · 마지막 오류가 없으면 "비정상 종료"만', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({
        state: 'crashed',
        exitCode: null,
        restartPending: false,
      }),
    });
    renderStudio('logs', rpc);
    expect(
      within(await screen.findByRole('alert')).getByText('비정상 종료')
    ).toBeTruthy();
  });

  it('상태를 받기 전에는 자리 표시', async () => {
    const wait = deferred<{ state: 'running'; restartPending: boolean }>();
    renderStudio('logs', fakeStudio({ 'bot.status': () => wait.promise }));
    await screen.findByRole('heading', { name: '로그' });
    expect(
      screen
        .getAllByRole('status')
        .some((el) => el.getAttribute('aria-busy') === 'true')
    ).toBe(true);
    await act(async () =>
      wait.resolve({ state: 'running', restartPending: false })
    );
  });
});
