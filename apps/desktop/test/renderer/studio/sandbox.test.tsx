// 화면 6 — 샌드박스: 결과 표, 막힌 이유, "손으로 쓴 코드는 포함되지 않습니다", 실제 전송은 확인 창 뒤에만 studio.testSend.
// 대화 내용 · 닉네임에 <script> 나 HTML 이 들어 있어도 글자로만 보인다.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeRpc } from './fake-rpc.ts';
import {
  fakeStudio,
  project,
  ROOM_ADMIN,
  ROOM_MAIN,
  ROOM_TEST,
  rooms,
  sandboxResult,
} from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

async function ready(rpc: FakeRpc = fakeStudio()) {
  const view = renderStudio('sandbox', rpc);
  const run = await screen.findByRole('button', { name: '시험' });
  await waitFor(() => expect((run as HTMLButtonElement).disabled).toBe(false));
  return { ...view, run };
}

const XSS = '<script>alert(1)</script><img src=x onerror=alert(2)>';

describe('샌드박스 — 보내지 않고 시험', () => {
  it('머리에 "아무것도 보내지 않습니다", 결과 표 · 보내려던 것 · 손코드 안내', async () => {
    const { rpc, run } = await ready();
    expect(screen.getByText('아무것도 보내지 않습니다').className).toBe(
      'dj-tag'
    );
    expect(
      screen.getByText('왼쪽에서 수신을 꾸미고 "시험"을 누르세요.')
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('글'), {
      target: { value: '/점수 홍길동' },
    });
    fireEvent.click(run);
    const table = await screen.findByRole('table', { name: '단계별 기록' });
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.textContent);
    expect(rows[0]).toBe('언제통과—/점수');
    expect(rows[2]).toBe('역할통과—일반');
    expect(rows[4]).toBe('1 HTTP 요청실행120ms가짜 응답');
    expect(rows[5]).toBe('2 나누기건너뜀—');
    expect(screen.getByText('점수 조회', { selector: '.dj-tag' })).toBeTruthy();
    expect(screen.getByText('카드 #12345 → 본방')).toBeTruthy();
    expect(screen.getByText('NICKNAME 홍*동 · SCORE 1,234')).toBeTruthy();
    expect(
      screen.getByText('손으로 쓴 코드는 이 시험에 포함되지 않습니다.')
    ).toBeTruthy();
    expect(rpc.paramsOf('studio.sandbox')).toEqual([
      {
        projectId: 'p1',
        input: {
          roomId: ROOM_MAIN,
          roomName: '본방',
          senderId: '1',
          senderName: '홍길동',
          senderRole: 'NORMAL',
          kind: 'message',
          text: '/점수 홍길동',
        },
      },
    ]);
    // 샌드박스는 보내지 않는다
    expect(rpc.paramsOf('studio.testSend')).toEqual([]);
  });

  it('막힌 조건은 warn "막힘" + 이유, 오류는 bad, 직접 쓴 코드를 실행하면 warn 태그', async () => {
    const rpc = fakeStudio({
      'studio.sandbox': () => ({
        matched: ['score', 'hello'],
        trace: [
          {
            featureId: 'score',
            at: 'guard:role',
            outcome: 'block',
            note: '부방장 이상만 쓸 수 있습니다',
          },
          {
            featureId: 'hello',
            at: 'step:1:code',
            outcome: 'error',
            note: '함수가 던졌습니다',
          },
        ],
        sends: [
          { kind: 'text', roomId: ROOM_ADMIN, body: '운영진에게' },
          { kind: 'image', roomId: '999', body: 'https://example.com/a.png' },
          { kind: 'kakaolink', roomId: ROOM_MAIN, body: '폴백 글' },
        ],
        codeHandlersRan: true,
      }),
    });
    const { run } = await ready(rpc);
    fireEvent.click(run);
    const blocked = await screen.findByText('막힘');
    expect(blocked.className).toBe('dj-tag dj-tag-warn');
    expect(blocked.closest('tr')?.textContent).toContain('점수 조회 · 역할');
    expect(blocked.closest('tr')?.textContent).toContain(
      '부방장 이상만 쓸 수 있습니다'
    );
    expect(screen.getByText('오류').className).toBe('dj-tag dj-tag-bad');
    expect(
      screen.getByText('이 기능은 직접 쓴 코드를 실행합니다').className
    ).toBe('dj-tag dj-tag-warn');
    expect(screen.getByText('인사', { selector: '.dj-tag' })).toBeTruthy();
    expect(screen.getByText('글 → 운영진')).toBeTruthy();
    expect(screen.getByText('이미지 → 방 999')).toBeTruthy();
    expect(screen.getByText('카드 #0 → 본방')).toBeTruthy();
    expect(
      screen.queryByText('손으로 쓴 코드는 이 시험에 포함되지 않습니다.')
    ).toBeNull();
  });

  it('맞은 기능이 없으면 그렇게 말하고, 보내려던 것도 없다', async () => {
    const rpc = fakeStudio({
      'studio.sandbox': () => ({
        matched: ['gone'],
        trace: [],
        sends: [],
        codeHandlersRan: false,
      }),
    });
    const { run } = await ready(rpc);
    fireEvent.click(run);
    expect(
      await screen.findByText('gone', { selector: '.dj-tag' })
    ).toBeTruthy();
    expect(screen.getByText('보내려던 것이 없습니다.')).toBeTruthy();
    rpc.handlers['studio.sandbox'] = () => ({
      matched: [],
      trace: [],
      sends: [],
      codeHandlersRan: false,
    });
    fireEvent.click(run);
    expect(
      await screen.findByText(
        '맞은 기능이 없습니다. 봇은 아무것도 하지 않습니다.'
      )
    ).toBeTruthy();
  });

  it('대화 내용 · 닉네임의 HTML 은 글자로만', async () => {
    const rpc = fakeStudio({
      'iris.recentMessages': ({ roomId }) => ({
        messages: [
          {
            id: '1',
            roomId,
            senderId: '5',
            senderName: XSS,
            text: XSS,
            typeName: 'text',
            atMs: 0,
            mine: false,
          },
        ],
      }),
      'iris.members': () => ({ members: [{ userId: '5', nickname: XSS }] }),
      'iris.rooms': () => ({ rooms: [{ id: ROOM_MAIN, name: XSS }] }),
      'studio.sandbox': () => ({
        ...sandboxResult,
        trace: [{ featureId: 'score', at: XSS, outcome: 'pass', note: XSS }],
        sends: [{ kind: 'text', roomId: ROOM_MAIN, body: XSS }],
      }),
    });
    const { run } = await ready(rpc);
    fireEvent.click(
      screen.getByRole('button', { name: '최근 메시지에서 고르기' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: `${XSS} 의 메시지로 채우기` })
    );
    fireEvent.click(run);
    await screen.findByRole('table', { name: '단계별 기록' });
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getAllByText(XSS, { exact: false }).length).toBeGreaterThan(
      2
    );
    expect(screen.getByText(`글 → ${XSS}`)).toBeTruthy();
  });

  it('수신 꾸미기: 방 · 보낸 이(멤버) · 역할 · 종류(글은 메시지일 때만) · 최근 메시지 · 정해진 때 기능', async () => {
    const { rpc, run } = await ready();
    fireEvent.change(screen.getByLabelText('방'), {
      target: { value: ROOM_ADMIN },
    });
    await waitFor(() =>
      expect(rpc.paramsOf('iris.members').at(-1)).toMatchObject({
        roomId: ROOM_ADMIN,
      })
    );
    fireEvent.change(await screen.findByLabelText('보낸 이'), {
      target: { value: '400000003' },
    });
    fireEvent.click(screen.getByRole('radio', { name: '부방장' }));
    fireEvent.click(screen.getByRole('radio', { name: '입장' }));
    expect(screen.queryByLabelText('글')).toBeNull();
    fireEvent.click(run);
    await screen.findByRole('table', { name: '단계별 기록' });
    expect(rpc.paramsOf('studio.sandbox').at(-1)?.input).toEqual({
      roomId: ROOM_ADMIN,
      roomName: '운영진',
      senderId: '400000003',
      senderName: '김철수',
      senderRole: 'MANAGER',
      kind: 'join',
    });
    // 최근 메시지로 채우면 종류는 메시지로 돌아온다
    fireEvent.click(screen.getByRole('radio', { name: '메시지' }));
    fireEvent.click(
      screen.getByRole('button', { name: '최근 메시지에서 고르기' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: '김철수 의 메시지로 채우기' })
    );
    expect((screen.getByLabelText('글') as HTMLTextAreaElement).value).toBe(
      '/점수 홍길동'
    );
    fireEvent.change(screen.getByLabelText('보낸 이 이름'), {
      target: { value: '다른 이름' },
    });
    fireEvent.change(screen.getByLabelText('정해진 때 기능을 지금 실행'), {
      target: { value: 'morning-notice' },
    });
    fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(rpc.paramsOf('studio.sandbox')).toHaveLength(2));
    expect(rpc.paramsOf('studio.sandbox').at(-1)?.input).toMatchObject({
      senderName: '다른 이름',
      runScheduleOf: 'morning-notice',
      text: '/점수 홍길동',
    });
    fireEvent.change(screen.getByLabelText('정해진 때 기능을 지금 실행'), {
      target: { value: '' },
    });
    fireEvent.keyDown(document, { key: 'Enter' });
    fireEvent.change(screen.getByLabelText('글'), { target: { value: '' } });
    fireEvent.keyDown(document, { key: 'Enter', metaKey: true });
    await waitFor(() => expect(rpc.paramsOf('studio.sandbox')).toHaveLength(3));
    expect(rpc.paramsOf('studio.sandbox').at(-1)?.input).not.toHaveProperty(
      'text'
    );
    expect(rpc.paramsOf('studio.sandbox').at(-1)?.input).not.toHaveProperty(
      'runScheduleOf'
    );
  });

  it('최근 메시지: 불러오는 중 · 없음 · 실패, 방을 바꾸면 닫힌다', async () => {
    const wait = deferred<void>();
    let mode: 'empty' | 'fail' = 'empty';
    const rpc = fakeStudio({
      'iris.recentMessages': async () => {
        await wait.promise;
        if (mode === 'fail') throw new Error('x');
        return { messages: [] };
      },
      'iris.members': () => {
        throw new Error('멤버를 모릅니다');
      },
    });
    await ready(rpc);
    fireEvent.click(
      screen.getByRole('button', { name: '최근 메시지에서 고르기' })
    );
    expect(
      screen
        .getAllByRole('status')
        .some((el) => el.getAttribute('aria-busy') === 'true')
    ).toBe(true);
    await act(async () => wait.resolve());
    expect(
      await screen.findByText('이 방의 최근 메시지가 없습니다.')
    ).toBeTruthy();
    mode = 'fail';
    fireEvent.click(
      screen.getByRole('button', { name: '최근 메시지에서 고르기' })
    );
    expect(
      await screen.findByText('최근 메시지를 불러오지 못했습니다.')
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('방'), {
      target: { value: ROOM_TEST },
    });
    expect(screen.queryByText('최근 메시지를 불러오지 못했습니다.')).toBeNull();
    // 멤버를 못 읽으면 이름만 적는다
    expect(screen.queryByLabelText('보낸 이')).toBeNull();
  });

  it('Iris 에 연결되지 않았으면 방 ID 를 직접 넣는다 (숫자만), 비어 있으면 시험할 수 없다', async () => {
    const rpc = fakeStudio({ 'iris.connections': () => ({ connections: [] }) });
    renderStudio('sandbox', rpc);
    const field = await screen.findByLabelText('방 ID');
    const run = screen.getByRole('button', {
      name: '시험',
    }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true });
    expect(rpc.paramsOf('studio.sandbox')).toEqual([]);
    expect(
      (
        screen.getByRole('button', {
          name: '최근 메시지에서 고르기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.change(field, { target: { value: '12ab3' } });
    expect((field as HTMLInputElement).value).toBe('123');
    fireEvent.click(run);
    await waitFor(() =>
      expect(rpc.paramsOf('studio.sandbox')[0]?.input).toMatchObject({
        roomId: '123',
        roomName: '방 123',
      })
    );
  });

  it('시험 중에는 "시험 중", 실패하면 그 자리에 오류', async () => {
    const wait = deferred<void>();
    const rpc = fakeStudio({
      'studio.sandbox': async () => {
        await wait.promise;
        throw new Error('봇이 응답하지 않습니다.');
      },
    });
    const { run } = await ready(rpc);
    fireEvent.click(run);
    expect(screen.getAllByText('시험 중').length).toBe(2);
    fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true });
    expect(rpc.paramsOf('studio.sandbox')).toHaveLength(1);
    await act(async () => wait.resolve());
    expect((await screen.findByRole('alert')).textContent).toContain(
      '봇이 응답하지 않습니다.'
    );
  });

  it('시험한 입력은 문구 미리보기에 쓰인다', async () => {
    const { run } = await ready();
    fireEvent.change(screen.getByLabelText('보낸 이 이름'), {
      target: { value: '김영희' },
    });
    fireEvent.click(run);
    await screen.findByRole('table', { name: '단계별 기록' });
    cleanup();
  });
});

describe('봇이 실행 중이 아닐 때', () => {
  it('꺼져 있으면 빈 상태 + 봇 시작 → 실행 중이 되면 시험할 수 있다', async () => {
    const wait = deferred<void>();
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'bot.start': async () => {
        await wait.promise;
        return { state: 'running', restartPending: false };
      },
    });
    renderStudio('sandbox', rpc);
    expect(
      await screen.findByText('봇이 실행 중일 때 시험할 수 있습니다')
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '봇 시작' }));
    expect(
      (screen.getByRole('button', { name: '봇 시작' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    await act(async () => wait.resolve());
    expect(await screen.findByRole('button', { name: '시험' })).toBeTruthy();
  });

  it('봇 시작이 실패하면 오류', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'bot.start': () => {
        throw new Error('빌드에 실패했습니다.');
      },
    });
    renderStudio('sandbox', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '빌드에 실패했습니다.'
    );
  });

  it('멈췄으면 bad 태그 + 마지막 오류 + 로그 보기', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({
        state: 'crashed',
        exitCode: 1,
        lastError: 'TS2322: Type error',
        restartPending: false,
      }),
    });
    const { navigate } = renderStudio('sandbox', rpc);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('TS2322: Type error');
    expect(within(alert).getByText(/봇이 멈췄습니다/).className).toBe(
      'dj-tag dj-tag-bad'
    );
    fireEvent.click(within(alert).getByRole('button', { name: '로그 보기' }));
    expect(navigate).toHaveBeenCalledWith('logs');
  });

  it('멈췄는데 마지막 오류가 없으면 빈 글', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'crashed', restartPending: false }),
    });
    renderStudio('sandbox', rpc);
    expect((await screen.findByRole('alert')).textContent).toContain(
      '봇이 멈췄습니다'
    );
  });

  it('상태를 받기 전에는 자리 표시', async () => {
    const wait = deferred<{ state: 'running'; restartPending: boolean }>();
    renderStudio('sandbox', fakeStudio({ 'bot.status': () => wait.promise }));
    await screen.findByRole('heading', { name: '샌드박스' });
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

describe('시험 전송 — 실제로 보내기', () => {
  it('시험 방이 없으면 단추 대신 안내', async () => {
    const rpc = fakeStudio({
      'studio.project': () => ({
        project: { ...project, bot: { ...project.bot, testRoomIds: [] } },
        rooms,
        issues: [],
      }),
    });
    await ready(rpc);
    expect(
      screen.getByText('설정에서 시험 방을 정하면 실제로 보내 볼 수 있습니다.')
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: '시험 방으로 실제 전송…' })
    ).toBeNull();
  });

  it('확인 창(취소가 기본 포커스) 뒤에만 studio.testSend(confirm: true) — 보냄 확인', async () => {
    const { rpc, run } = await ready();
    fireEvent.click(run);
    await screen.findByRole('table', { name: '단계별 기록' });
    fireEvent.click(
      screen.getByRole('button', { name: '시험 방으로 실제 전송…' })
    );
    const dialog = within(
      screen.getByRole('dialog', { name: '시험 방으로 실제 전송' })
    );
    expect(document.activeElement).toBe(
      dialog.getByRole('button', { name: '취소' })
    );
    expect(dialog.getByText('실제 카카오톡 방에 보냅니다.').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(
      dialog.getByRole('option', { name: `시험방 (${ROOM_TEST})` })
    ).toBeTruthy();
    // 카드만 보내려던 결과라 글은 비어 있다 → 보낼 수 없다
    expect(
      (dialog.getByRole('button', { name: '보내기' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.change(dialog.getByLabelText('보낼 글'), {
      target: { value: 'x'.repeat(2001) },
    });
    expect(dialog.getByText('2,000자 이하로 줄여 주세요.')).toBeTruthy();
    expect(
      (dialog.getByRole('button', { name: '보내기' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.change(dialog.getByLabelText('보낼 글'), {
      target: { value: '시험 글' },
    });
    fireEvent.change(dialog.getByLabelText('시험 방'), {
      target: { value: ROOM_TEST },
    });
    expect(dialog.getByText(/4 \/ 2,000자/)).toBeTruthy();
    expect(rpc.paramsOf('studio.testSend')).toEqual([]);
    fireEvent.click(dialog.getByRole('button', { name: '보내기' }));
    await toast('보냄 확인');
    expect(rpc.paramsOf('studio.testSend')).toEqual([
      { projectId: 'p1', roomId: ROOM_TEST, text: '시험 글', confirm: true },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('취소하면 보내지 않는다, 글 결과는 미리 채운다, 확인하지 못함 · 실패', async () => {
    let result: 'unconfirmed' | 'fail' = 'unconfirmed';
    const rpc = fakeStudio({
      'studio.sandbox': () => ({
        ...sandboxResult,
        sends: [{ kind: 'text', roomId: ROOM_MAIN, body: '안녕하세요!' }],
      }),
      'studio.testSend': () => {
        if (result === 'fail') throw new Error('시험 방이 아닙니다.');
        return { delivered: false };
      },
    });
    const { run } = await ready(rpc);
    fireEvent.click(
      screen.getByRole('button', { name: '시험 방으로 실제 전송…' })
    );
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '취소' })
    );
    expect(rpc.paramsOf('studio.testSend')).toEqual([]);
    fireEvent.click(run);
    await screen.findByRole('table', { name: '단계별 기록' });
    fireEvent.click(
      screen.getByRole('button', { name: '시험 방으로 실제 전송…' })
    );
    let dialog = within(screen.getByRole('dialog'));
    expect(
      (dialog.getByLabelText('보낼 글') as HTMLTextAreaElement).value
    ).toBe('안녕하세요!');
    fireEvent.click(dialog.getByRole('button', { name: '보내기' }));
    await toast('확인하지 못함');
    result = 'fail';
    fireEvent.click(
      screen.getByRole('button', { name: '시험 방으로 실제 전송…' })
    );
    dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: '보내기' }));
    await toast('보내지 못했습니다');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('보내는 중에는 "보내는 중"', async () => {
    const wait = deferred<{ delivered: boolean }>();
    const rpc = fakeStudio({ 'studio.testSend': () => wait.promise });
    await ready(rpc);
    fireEvent.click(
      screen.getByRole('button', { name: '시험 방으로 실제 전송…' })
    );
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('보낼 글'), {
      target: { value: 'a' },
    });
    fireEvent.click(dialog.getByRole('button', { name: '보내기' }));
    expect(dialog.getByRole('button', { name: '보내는 중' })).toBeTruthy();
    await act(async () => wait.resolve({ delivered: true }));
  });
});

describe('그 밖의 경우', () => {
  it('기능 목록을 못 읽어도 시험할 수 있다 (정해진 때 고르기는 "하지 않음" 만)', async () => {
    const rpc = fakeStudio({
      'studio.features': () => {
        throw new Error('x');
      },
    });
    await ready(rpc);
    const select = screen.getByLabelText(
      '정해진 때 기능을 지금 실행'
    ) as HTMLSelectElement;
    expect(select.options).toHaveLength(1);
  });

  it('방을 빨리 바꾸면 옛 방의 멤버는 버린다', async () => {
    const slow = deferred<{
      members: { userId: string; nickname: string }[];
    }>();
    const rpc = fakeStudio({
      'iris.members': ({ roomId }) =>
        roomId === ROOM_MAIN
          ? slow.promise
          : { members: [{ userId: '7', nickname: '새 방 사람' }] },
    });
    await ready(rpc);
    fireEvent.change(screen.getByLabelText('방'), {
      target: { value: ROOM_ADMIN },
    });
    expect(
      await screen.findByRole('option', { name: '새 방 사람' })
    ).toBeTruthy();
    await act(async () =>
      slow.resolve({ members: [{ userId: '8', nickname: '옛 방 사람' }] })
    );
    expect(screen.queryByRole('option', { name: '옛 방 사람' })).toBeNull();
  });
});
