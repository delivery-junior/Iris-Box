// 화면 5 — 기능 편집: 블록 종류마다 입력 → 저장되는 JSON 이 스키마에 맞는다(Value.Check), 검증 오류는 그 입력 아래에,
// 저장 전 닫기 막기, Ctrl+S, 카드의 폴백이 비면 저장 불가, 직접 고친 기능은 구조가 잠긴다.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeStudio, hello, morning } from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';
import { openEditor, saveAndGet, segment, tab } from './editor-helpers.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('불러오기', () => {
  it('불러오는 중 → 오류 → 다시 시도', async () => {
    let fail = true;
    const wait = deferred<void>();
    const rpc = fakeStudio({
      'studio.feature': async () => {
        await wait.promise;
        if (fail) throw new Error('기능 파일을 읽지 못했습니다.');
        return { feature: hello, managed: 'managed', issues: [] };
      },
    });
    renderStudio('features', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '인사 편집' }));
    const loading = screen.getByRole('dialog', { name: '불러오는 중' });
    expect(within(loading).getByRole('status').getAttribute('aria-busy')).toBe(
      'true'
    );
    await act(async () => wait.resolve());
    expect((await screen.findByRole('alert')).textContent).toContain(
      '기능 파일을 읽지 못했습니다.'
    );
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await screen.findByRole('dialog', { name: '인사' });
  });

  it('닫은 뒤 늦게 온 응답은 버린다', async () => {
    const wait = deferred<void>();
    const rpc = fakeStudio({
      'studio.feature': async () => {
        await wait.promise;
        throw new Error('늦음');
      },
    });
    renderStudio('features', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '인사 편집' }));
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await act(async () => wait.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('언제 — 트리거 다섯 종류', () => {
  it('키워드: 비교 · 칩 더하기 · 빼기 · 대소문자', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('언제');
    segment(p, '일치 방식', '포함');
    fireEvent.change(p.getByLabelText('키워드 추가'), {
      target: { value: '하이' },
    });
    fireEvent.keyDown(p.getByLabelText('키워드 추가'), { key: 'Enter' });
    fireEvent.change(p.getByLabelText('키워드 추가'), {
      target: { value: '하이' },
    });
    fireEvent.click(p.getByRole('button', { name: '키워드 추가' }));
    fireEvent.keyDown(p.getByLabelText('키워드 추가'), { key: 'a' });
    fireEvent.click(p.getByRole('button', { name: 'ㅎㅇ 삭제' }));
    fireEvent.click(p.getByRole('switch', { name: '대소문자 구분 안 함' }));
    // 내용만 바뀜 → 바로 반영
    expect(
      screen.getByText('내용만 변경되었습니다. 저장하면 봇에 바로 적용됩니다.')
    ).toBeTruthy();
    const saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'keyword',
      match: 'contains',
      patterns: ['안녕', '하이'],
      ignoreCase: true,
    });
    await toast('봇에 바로 적용했습니다.');
  });

  it('키워드를 다 빼면 검증 오류가 그 칸 아래와 탭 점으로', async () => {
    await openEditor('인사');
    const p = tab('언제');
    fireEvent.click(p.getByRole('button', { name: '안녕 삭제' }));
    fireEvent.click(p.getByRole('button', { name: 'ㅎㅇ 삭제' }));
    expect(
      p.getByText(/1개 이상 있어야 합니다/, { selector: '.dj-error' })
    ).toBeTruthy();
    expect(screen.getByRole('tab', { name: /언제/ }).textContent).toContain(
      '수정할 항목 있음'
    );
  });

  it('명령: 이름 칩 · 접두사(기본/직접) · 인자 — 구조가 바뀌면 "적용" 안내', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('언제');
    segment(p, '종류', '명령');
    segment(p, '종류', '명령');
    expect(
      screen.getByText(
        '구조가 변경되었습니다. 저장한 뒤 "적용"을 눌러야 합니다.'
      )
    ).toBeTruthy();
    fireEvent.change(p.getByLabelText('명령 이름 추가'), {
      target: { value: '안녕' },
    });
    fireEvent.click(p.getByRole('button', { name: '명령 이름 추가' }));
    fireEvent.change(p.getByLabelText('명령 이름 추가'), {
      target: { value: '  ' },
    });
    fireEvent.click(p.getByRole('button', { name: '명령 이름 추가' }));
    segment(p, '접두사', '직접 입력');
    fireEvent.change(p.getByLabelText('접두사 문자'), {
      target: { value: '!' },
    });
    segment(p, '명령 뒤 내용', '필수');
    let saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'command',
      names: ['안녕'],
      args: 'required',
      prefix: '!',
    });
    segment(p, '접두사', '프로젝트 기본값 (/)');
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'command',
      names: ['안녕'],
      args: 'required',
    });
  });

  it('입장 · 퇴장 — 시스템 이벤트가 꺼져 있으면 경고, 퇴장 방식은 하나는 남는다', async () => {
    const rpc = fakeStudio({
      'iris.connections': () => ({
        connections: [
          {
            profileId: 'x',
            name: 'local',
            kind: 'local',
            origin: '127.0.0.1:3000',
            state: 'connected',
            systemEvents: false,
          },
        ],
      }),
    });
    const { d } = await openEditor('인사', rpc);
    const p = tab('언제');
    segment(p, '종류', '입장');
    expect(
      p.getByText(
        '누군가 방에 들어오면 실행합니다. 추가로 설정할 항목은 없습니다.'
      )
    ).toBeTruthy();
    expect(
      (await d.findByText(/시스템 이벤트가 꺼져 있어/)).getAttribute('role')
    ).toBe('alert');
    segment(p, '종류', '퇴장');
    const left = p.getByRole('checkbox', { name: '스스로 나감' });
    fireEvent.click(left);
    expect(
      (p.getByRole('checkbox', { name: '강제 퇴장' }) as HTMLInputElement)
        .disabled
    ).toBe(true);
    let saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({ type: 'leave', kinds: ['kicked'] });
    fireEvent.click(left);
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({ type: 'leave' });
  });

  it('정해진 때: 간격 · 매일(요일) · cron · 시간대 · 보내지 않을 시간대', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('언제');
    segment(p, '종류', '정해진 때');
    segment(p, '주기', '간격');
    segment(p, '주기', '간격');
    fireEvent.change(p.getByLabelText('간격 (분)'), {
      target: { value: '30' },
    });
    fireEvent.click(p.getByRole('switch', { name: '정각에 맞추기' }));
    // 스케줄에 "이 방에 답하기"는 쓸 수 없다 (F004) → 다른 방으로 보내기로 바꾼다
    expect(screen.getByRole('tab', { name: /동작/ }).textContent).toContain(
      '수정할 항목 있음'
    );
    let saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'schedule',
      when: { kind: 'interval', minutes: 30, alignToClock: false },
    });
    fireEvent.change(p.getByLabelText('간격 (분)'), { target: { value: '' } });
    expect((p.getByLabelText('간격 (분)') as HTMLInputElement).value).toBe('');
    segment(p, '주기', '매일');
    fireEvent.change(p.getByLabelText('시각'), { target: { value: '07:30' } });
    fireEvent.click(p.getByRole('checkbox', { name: '토' }));
    fireEvent.click(p.getByRole('checkbox', { name: '일' }));
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toMatchObject({
      when: { kind: 'daily', at: '07:30', days: [0, 6] },
    });
    fireEvent.click(p.getByRole('checkbox', { name: '토' }));
    fireEvent.click(p.getByRole('checkbox', { name: '일' }));
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toMatchObject({
      when: { kind: 'daily', at: '07:30' },
    });
    segment(p, '주기', 'cron');
    fireEvent.change(p.getByLabelText('cron 식'), {
      target: { value: '0 9 * * * *' },
    });
    expect(p.getByText(/칸이 5개여야 합니다/)).toBeTruthy();
    fireEvent.change(p.getByLabelText('cron 식'), {
      target: { value: '0 8 * * 1-5' },
    });
    fireEvent.change(p.getByLabelText('시간대'), {
      target: { value: 'Asia/Tokyo' },
    });
    fireEvent.click(p.getByRole('button', { name: '시간대 추가' }));
    fireEvent.change(p.getByLabelText('1 시작'), {
      target: { value: '23:00' },
    });
    fireEvent.change(p.getByLabelText('1 종료'), {
      target: { value: '07:00' },
    });
    fireEvent.click(p.getByRole('button', { name: '시간대 추가' }));
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'schedule',
      when: { kind: 'cron', expression: '0 8 * * 1-5' },
      timezone: 'Asia/Tokyo',
      exclude: [
        { from: '23:00', to: '07:00' },
        { from: '22:00', to: '08:00' },
      ],
    });
    for (let i = 0; i < 3; i++)
      fireEvent.click(p.getByRole('button', { name: '시간대 추가' }));
    expect(
      (p.getByRole('button', { name: '시간대 추가' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    for (let i = 5; i >= 1; i--)
      fireEvent.click(p.getByRole('button', { name: `${i}번째 시간대 삭제` }));
    fireEvent.change(p.getByLabelText('시간대'), { target: { value: '' } });
    saved = await saveAndGet(rpc);
    expect(saved.trigger).toEqual({
      type: 'schedule',
      when: { kind: 'cron', expression: '0 8 * * 1-5' },
    });
  });

  it('기능 정보: 이름 · 설명 · 도움말에 표시', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('언제');
    fireEvent.change(p.getByLabelText('이름'), { target: { value: '' } });
    expect(screen.getByRole('dialog', { name: '기능 정보' })).toBeTruthy();
    expect(
      p.getByText(/1자 이상이어야 합니다/, { selector: '.dj-error' })
    ).toBeTruthy();
    fireEvent.change(p.getByLabelText('이름'), { target: { value: '인사 2' } });
    fireEvent.change(p.getByLabelText('설명'), { target: { value: '' } });
    fireEvent.click(p.getByRole('switch', { name: '도움말에 표시' }));
    let saved = await saveAndGet(rpc);
    expect(saved).toMatchObject({ name: '인사 2', help: { show: false } });
    expect(saved.description).toBeUndefined();
    fireEvent.change(p.getByLabelText('설명'), {
      target: { value: '새 설명' },
    });
    saved = await saveAndGet(rpc);
    expect(saved.description).toBe('새 설명');
  });
});

describe('조건 — 여섯 종류, 같은 종류는 한 번', () => {
  it('켜고 끄고 값을 바꾼다', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('조건');
    // 사람이 있는 트리거에는 스케줄 전용 조건이 보이지 않는다
    expect(p.queryByRole('switch', { name: '최소 대화 수' })).toBeNull();
    fireEvent.click(p.getByRole('switch', { name: '역할' }));
    fireEvent.click(p.getByRole('checkbox', { name: '방장' }));
    expect(
      (p.getByRole('checkbox', { name: '부방장' }) as HTMLInputElement).disabled
    ).toBe(true);
    fireEvent.click(p.getByRole('checkbox', { name: '일반' }));
    fireEvent.click(p.getByRole('switch', { name: '일반 채팅방에서는 허용' }));
    fireEvent.change(p.getAllByLabelText('막혔을 때 문구')[0] as HTMLElement, {
      target: { value: 'reply' },
    });
    fireEvent.click(p.getByRole('switch', { name: '봇 관리자만' }));
    fireEvent.change(p.getAllByLabelText('막혔을 때 문구')[1] as HTMLElement, {
      target: { value: 'reply' },
    });
    fireEvent.click(p.getByRole('switch', { name: '횟수 제한' }));
    fireEvent.click(p.getByRole('switch', { name: '하루 한도' }));
    const limits = p.getAllByRole('radiogroup', { name: '기준' });
    fireEvent.click(
      within(limits[0] as HTMLElement).getByRole('radio', { name: '방' })
    );
    fireEvent.click(
      within(limits[1] as HTMLElement).getByRole('radio', {
        name: '방별 사용자',
      })
    );
    fireEvent.change(p.getByLabelText('횟수'), { target: { value: '5' } });
    fireEvent.change(p.getByLabelText('기간 (초)'), {
      target: { value: '30' },
    });
    fireEvent.change(p.getByLabelText('하루 횟수'), {
      target: { value: '100' },
    });
    fireEvent.change(
      p.getAllByLabelText('한도를 넘었을 때 문구')[0] as HTMLElement,
      { target: { value: 'reply' } }
    );
    let saved = await saveAndGet(rpc);
    expect(saved.guards).toEqual([
      {
        type: 'role',
        allow: ['MANAGER', 'NORMAL'],
        allowNonOpenChat: false,
        onDenied: 'reply',
      },
      { type: 'botAdmin', onDenied: 'reply' },
      {
        type: 'throttle',
        key: 'room',
        max: 5,
        windowSeconds: 30,
        onLimited: 'reply',
      },
      { type: 'dailyQuota', key: 'roomUser', max: 100 },
    ]);
    fireEvent.change(p.getAllByLabelText('막혔을 때 문구')[0] as HTMLElement, {
      target: { value: '' },
    });
    fireEvent.change(p.getAllByLabelText('막혔을 때 문구')[1] as HTMLElement, {
      target: { value: '' },
    });
    fireEvent.change(
      p.getAllByLabelText('한도를 넘었을 때 문구')[0] as HTMLElement,
      { target: { value: '' } }
    );
    fireEvent.click(p.getByRole('switch', { name: '하루 한도' }));
    saved = await saveAndGet(rpc);
    expect(saved.guards).toEqual([
      { type: 'role', allow: ['MANAGER', 'NORMAL'], allowNonOpenChat: false },
      { type: 'botAdmin' },
      { type: 'throttle', key: 'room', max: 5, windowSeconds: 30 },
    ]);
  });

  it('정해진 때의 조건: 최소 대화 수 · 같은 내용 건너뛰기 — 스케줄 기능에 사람 조건이 남아 있으면 보인다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...morning,
          guards: [
            { type: 'role', allow: ['HOST'] },
            { type: 'skipIfSameAsLast' },
          ],
        },
        managed: 'managed',
        issues: [],
      }),
    });
    const { rpc: r } = await openEditor('아침 공지', rpc);
    const p = tab('조건');
    expect(
      p.getByRole('switch', { name: '역할' }).getAttribute('aria-checked')
    ).toBe('true');
    expect(p.queryByRole('switch', { name: '횟수 제한' })).toBeNull();
    fireEvent.click(p.getByRole('switch', { name: '역할' }));
    fireEvent.click(p.getByRole('switch', { name: '최소 대화 수' }));
    fireEvent.change(p.getByLabelText('최소 대화 수', { selector: 'input' }), {
      target: { value: '3' },
    });
    const saved = await saveAndGet(r);
    expect(saved.guards).toEqual([
      { type: 'skipIfSameAsLast' },
      { type: 'minActivity', messages: 3 },
    ]);
  });
});
