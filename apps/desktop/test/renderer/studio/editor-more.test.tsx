// 화면 5 — 문구 · 방 구획, 저장(Ctrl+S · 실패 · 고칠 곳 · 다시 시작 필요), 저장 전 닫기 막기, 직접 고친 기능의 잠금, 읽기 전용, 지우기.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { openEditor, saveAndGet, segment, tab } from './editor-helpers.tsx';
import {
  fakeStudio,
  hello,
  morning,
  project,
  ROOM_ADMIN,
  ROOM_MAIN,
  rooms,
  score,
} from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('문구', () => {
  it('변수 칩은 커서 자리에, 서식 칩도 — 미리보기는 실제 문구 엔진으로', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('문구');
    const field = p.getByLabelText('reply') as HTMLTextAreaElement;
    expect(
      p.getByRole('group', { name: 'reply 미리보기' }).textContent
    ).toContain('홍길동님 안녕하세요!');
    // 커서를 맨 앞에 두고 {room} 을 넣는다
    field.setSelectionRange(0, 0);
    fireEvent.select(field);
    fireEvent.click(p.getByRole('button', { name: '{room} 삽입' }));
    expect(field.value).toBe('{room}{nickname}님 안녕하세요!');
    // 이어서 넣으면 방금 넣은 것 뒤에
    fireEvent.click(p.getByRole('button', { name: '|mask 삽입' }));
    expect(field.value).toBe('{room}|mask{nickname}님 안녕하세요!');
    fireEvent.change(field, { target: { value: '{nickname|mask}님' } });
    expect(
      p.getByRole('group', { name: 'reply 미리보기' }).textContent
    ).toContain('홍*동님');
    expect(p.getByText(/방 "본방", 보낸 사람 "홍길동"/)).toBeTruthy();
    // 잘못된 문구 → 그 문구 아래 오류 (F002)
    fireEvent.change(field, { target: { value: '{nickname' } });
    expect(p.getByText(/닫는 중괄호가 없습니다/)).toBeTruthy();
    expect(screen.getByRole('tab', { name: /문구/ }).textContent).toContain(
      '수정할 항목 있음'
    );
    fireEvent.change(field, { target: { value: '안녕하세요 {config.site}' } });
    const saved = await saveAndGet(rpc);
    expect(saved.templates).toEqual({ reply: '안녕하세요 {config.site}' });
  });

  it('고른 문구가 없으면 첫 문구 끝에, 지운 문구를 골랐었다면 첫 문구에', async () => {
    await openEditor('점수 조회');
    const p = tab('문구');
    fireEvent.click(p.getByRole('button', { name: '{args} 삽입' }));
    expect((p.getByLabelText('denied') as HTMLTextAreaElement).value).toBe(
      '부방장 이상만 쓸 수 있습니다.{args}'
    );
    // 새 문구를 만들어 고른 뒤 지운다
    fireEvent.change(p.getByLabelText('문구 이름'), {
      target: { value: 'extra' },
    });
    fireEvent.click(p.getByRole('button', { name: '문구 추가' }));
    fireEvent.select(p.getByLabelText('extra'));
    fireEvent.click(p.getByRole('button', { name: '문구 extra 삭제' }));
    fireEvent.click(p.getByRole('button', { name: '{command} 삽입' }));
    expect((p.getByLabelText('denied') as HTMLTextAreaElement).value).toBe(
      '부방장 이상만 쓸 수 있습니다.{args}{command}'
    );
    // 명령 기능의 미리보기: {command} 는 대표 이름, {seconds} 는 남은 초
    expect(
      p.getByRole('group', { name: 'limited 미리보기' }).textContent
    ).toContain('42초');
    expect(
      p.getByRole('group', { name: 'denied 미리보기' }).textContent
    ).toContain('점수');
  });

  it('문구 추가 · 이름 검사 · 쓰는 문구는 지울 수 없다 · 문구가 하나도 없을 때', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: { ...hello, steps: [{ type: 'stop' }], templates: {} },
        managed: 'managed',
        issues: [],
      }),
    });
    await openEditor('인사', rpc);
    let p = tab('문구');
    expect(p.getByText('문구가 없습니다.')).toBeTruthy();
    expect(
      (p.getByRole('button', { name: '{room} 삽입' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.change(p.getByLabelText('문구 이름'), {
      target: { value: '1bad' },
    });
    expect(p.getByText(/영문 · 숫자 · 밑줄\(_\)만 최대 40자/)).toBeTruthy();
    fireEvent.change(p.getByLabelText('문구 이름'), {
      target: { value: 'good' },
    });
    fireEvent.click(p.getByRole('button', { name: '문구 추가' }));
    expect(p.getByText('미사용')).toBeTruthy();
    fireEvent.change(p.getByLabelText('문구 이름'), {
      target: { value: 'good' },
    });
    expect(p.getByText('같은 이름의 문구가 이미 있습니다.')).toBeTruthy();
    // 쓰는 문구는 지우기 단추가 꺼져 있다
    cleanup();
    await openEditor('인사');
    p = tab('문구');
    expect(
      (
        p.getByRole('button', {
          name: '문구 reply 삭제',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe('방', () => {
  it('켠 방: 기본 켜짐과 방마다 켜기 → 방별 설정도 함께 저장 ("변경됨"은 이 방 전용 문구)', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('방');
    const main = p.getByRole('switch', { name: '본방에서 켜기' });
    expect(main.getAttribute('aria-checked')).toBe('true');
    expect(
      within(main.closest('tr') as HTMLElement).getByText('변경됨')
    ).toBeTruthy();
    // 운영진은 Iris 방 목록에서만 온다 (늦게 도착)
    const admin = await p.findByRole('switch', { name: '운영진에서 켜기' });
    expect(
      within(admin.closest('tr') as HTMLElement).getByText('기본값 사용')
    ).toBeTruthy();
    // 방별 설정에만 있는 방(옛 방)도 보인다
    expect(p.getByText('옛 방')).toBeTruthy();
    fireEvent.click(
      p.getByRole('switch', { name: '새 방에서 켜진 상태로 시작' })
    );
    expect(admin.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(admin);
    fireEvent.click(p.getByRole('switch', { name: '옛 방에서 켜기' }));
    const saved = await saveAndGet(rpc);
    expect(saved.enabledByDefault).toBe(true);
    await waitFor(() =>
      expect(rpc.paramsOf('studio.saveRooms')).toHaveLength(1)
    );
    const savedRooms = rpc.paramsOf('studio.saveRooms')[0]?.rooms;
    expect(savedRooms?.rooms[ROOM_ADMIN]).toEqual({
      features: { hello: { enabled: false } },
    });
    expect(savedRooms?.rooms['18400000000000009']?.features.hello).toEqual({
      enabled: false,
    });
    expect(savedRooms?.rooms[ROOM_MAIN]?.features.hello?.templates).toEqual({
      reply: '어서 오세요, {nickname}님',
    });
    // 저장한 뒤에는 바뀐 것이 없다
    await waitFor(() =>
      expect(screen.getByText('변경 사항 없음')).toBeTruthy()
    );
  });

  it('고른 방만: 찾기 · 고르기 · 목록에 없는 ID 넣기(숫자만), 비면 F006', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('방');
    segment(p, '실행할 방', '선택한 방만');
    expect(p.getByText('방을 하나 이상 선택해 주세요.')).toBeTruthy();
    // 운영진은 Iris 방 목록에서만 온다 (늦게 도착)
    await p.findByRole('checkbox', { name: /운영진/ });
    fireEvent.change(p.getByRole('searchbox', { name: '방 검색' }), {
      target: { value: '운영' },
    });
    expect(p.queryByRole('checkbox', { name: /본방/ })).toBeNull();
    fireEvent.click(p.getByRole('checkbox', { name: /운영진/ }));
    fireEvent.change(p.getByRole('searchbox', { name: '방 검색' }), {
      target: { value: '18400000000000001' },
    });
    fireEvent.click(p.getByRole('checkbox', { name: /본방/ }));
    fireEvent.change(p.getByRole('searchbox', { name: '방 검색' }), {
      target: { value: 'zzz' },
    });
    expect(p.getByText(/확인된 방이 없습니다/)).toBeTruthy();
    fireEvent.change(p.getByLabelText('목록에 없는 방 ID'), {
      target: { value: 'abc' },
    });
    expect(p.getByText('방 ID는 숫자만 입력할 수 있습니다.')).toBeTruthy();
    fireEvent.change(p.getByLabelText('목록에 없는 방 ID'), {
      target: { value: ROOM_MAIN },
    });
    expect(
      (p.getByRole('button', { name: '방 추가' }) as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.change(p.getByLabelText('목록에 없는 방 ID'), {
      target: { value: '777' },
    });
    fireEvent.click(p.getByRole('button', { name: '방 추가' }));
    fireEvent.change(p.getByRole('searchbox', { name: '방 검색' }), {
      target: { value: '' },
    });
    expect(p.getByRole('checkbox', { name: /방 777/ })).toBeTruthy();
    fireEvent.click(p.getByRole('checkbox', { name: /운영진/ }));
    let saved = await saveAndGet(rpc);
    expect(saved.scope).toEqual({ rooms: 'list', roomIds: [ROOM_MAIN, '777'] });
    segment(p, '실행할 방', '켠 방');
    saved = await saveAndGet(rpc);
    expect(saved.scope).toEqual({ rooms: 'enabled' });
  });

  it('Iris 에서 방을 못 읽으면 알려 주고, 아는 방이 없으면 빈 표', async () => {
    const rpc = fakeStudio({
      'iris.rooms': () => {
        throw new Error('연결 안 됨');
      },
      'studio.project': () => ({
        project,
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
      }),
    });
    await openEditor('인사', rpc);
    const p = tab('방');
    expect(
      await p.findByText(/Iris에서 방 목록을 불러오지 못했습니다/)
    ).toBeTruthy();
    expect(p.getByText(/확인된 방이 없습니다/)).toBeTruthy();
  });

  it('방별 설정을 저장하지 못하면 저장 실패', async () => {
    const rpc = fakeStudio({
      'studio.saveRooms': () => {
        throw new Error('rooms.json을 쓰지 못했습니다.');
      },
    });
    await openEditor('인사', rpc);
    // 운영진은 Iris 방 목록에서만 온다 (늦게 도착)
    fireEvent.click(
      await tab('방').findByRole('switch', { name: '운영진에서 켜기' })
    );
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(
      await screen.findByText('rooms.json을 쓰지 못했습니다.')
    ).toBeTruthy();
    expect(screen.getByText('저장 실패').className).toContain('dj-tag-bad');
  });
});

describe('저장', () => {
  it('Ctrl+S로 저장, 바뀐 것이 없으면 아무것도 하지 않는다, 저장 중에는 다시 저장하지 않는다', async () => {
    const wait = deferred<{
      issues: never[];
      restartRequired: boolean;
      reloaded: boolean;
    }>();
    const rpc = fakeStudio({ 'studio.saveFeature': () => wait.promise });
    await openEditor('인사', rpc);
    fireEvent.keyDown(document, { key: 's', ctrlKey: true });
    expect(rpc.paramsOf('studio.saveFeature')).toEqual([]);
    fireEvent.change(tab('문구').getByLabelText('reply'), {
      target: { value: '바뀐 글' },
    });
    fireEvent.keyDown(document, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(document, { key: 'S', metaKey: true });
    fireEvent.keyDown(document, { key: 's', ctrlKey: true });
    expect(screen.getByText('저장 중', { selector: '.dj-tag' })).toBeTruthy();
    await act(async () =>
      wait.resolve({ issues: [], restartRequired: true, reloaded: false })
    );
    expect(rpc.paramsOf('studio.saveFeature')).toHaveLength(1);
    await toast('코드를 다시 만들고 봇을 다시 시작해야 적용됩니다.');
    expect(screen.getByText('저장됨', { selector: '.dj-tag' }).className).toBe(
      'dj-tag dj-tag-good'
    );
    // 저장 뒤 다시 시작 필요 → 목록에 적용 띠
    expect(screen.getByTestId('apply-band')).toBeTruthy();
  });

  it('반영하지 않았고 다시 시작도 필요 없으면 "저장했습니다"만, 고칠 곳이 있으면 경고 토스트', async () => {
    let result = {
      issues: [] as never[],
      restartRequired: false,
      reloaded: false,
    };
    const rpc = fakeStudio({ 'studio.saveFeature': () => result });
    await openEditor('인사', rpc);
    const p = tab('문구');
    fireEvent.change(p.getByLabelText('reply'), { target: { value: '하나' } });
    await saveAndGet(rpc);
    await toast('저장했습니다');
    result = {
      issues: [
        {
          code: 'X001',
          severity: 'error',
          path: '/trigger/patterns/0',
          message: '명령 `안녕`은 이미 `ping`에서 쓰고 있습니다.',
        },
      ] as never[],
      restartRequired: false,
      reloaded: false,
    };
    fireEvent.change(p.getByLabelText('reply'), { target: { value: '둘' } });
    await saveAndGet(rpc);
    await toast(
      '수정할 항목이 1개 있어, 해결할 때까지 이 기능은 실행되지 않습니다.'
    );
    // 화면에서 다시 계산할 수 없는 X001 은 저장 뒤에도 보인다
    expect(tab('언제').getByText(/이미 `ping`에서 쓰고 있습니다/)).toBeTruthy();
  });

  it('저장 실패는 저장 줄에 오류로 (빨간 글자), 저장 실패 태그', async () => {
    const rpc = fakeStudio({
      'studio.saveFeature': () => {
        throw new Error('');
      },
    });
    await openEditor('인사', rpc);
    fireEvent.change(tab('문구').getByLabelText('reply'), {
      target: { value: '바뀐 글' },
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    const status = await screen.findByText('저장하지 못했습니다');
    expect(status.getAttribute('data-error')).toBe('true');
    expect(
      screen.getByText('저장 실패', { selector: '.dj-tag' }).className
    ).toContain('dj-tag-bad');
  });

  it('저장하지 않고 닫으려 하면 묻는다 — 계속 고치기가 기본, Esc도 같다', async () => {
    await openEditor('인사');
    fireEvent.change(tab('문구').getByLabelText('reply'), {
      target: { value: '바뀐 글' },
    });
    expect(screen.getByText('저장 안 됨').className).toBe(
      'dj-tag dj-tag-dirty'
    );
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    let ask = screen.getByRole('dialog', {
      name: '저장하지 않은 변경 사항이 있습니다',
    });
    expect(document.activeElement?.textContent).toBe('계속 편집');
    fireEvent.click(within(ask).getByRole('button', { name: '계속 편집' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: '인사' }), {
      key: 'Escape',
    });
    ask = screen.getByRole('dialog', {
      name: '저장하지 않은 변경 사항이 있습니다',
    });
    fireEvent.click(
      within(ask).getByRole('button', { name: '저장하지 않고 닫기' })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('바뀐 것이 없으면 묻지 않고 닫는다', async () => {
    await openEditor('인사');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('직접 고친 기능 · 읽기 전용 · 지우기', () => {
  it('직접 수정됨: 맨 위에 카드, 언제 · 동작의 구조는 잠기고 문구 · 조건은 바꿀 수 있다', async () => {
    const { rpc, d } = await openEditor('아침 공지');
    expect(d.getByText('이 코드는 GUI로 읽을 수 없습니다')).toBeTruthy();
    expect(d.getByText('직접 수정됨').className).toBe('dj-tag dj-tag-warn');
    expect(
      d.getByText(/src\/studio\/generated\/morning-notice.ts/)
    ).toBeTruthy();
    let p = tab('언제');
    expect(p.queryByRole('radiogroup', { name: '종류' })).toBeNull();
    expect((p.getByLabelText('이름') as HTMLInputElement).disabled).toBe(true);
    expect((p.getByLabelText('설명') as HTMLInputElement).disabled).toBe(true);
    expect(
      (p.getByRole('switch', { name: '도움말에 표시' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    // 스케줄 시각은 내용 → 바꿀 수 있다
    fireEvent.change(p.getByLabelText('시각'), { target: { value: '08:00' } });
    p = tab('동작');
    expect(p.queryByRole('button', { name: '+ 동작 추가' })).toBeNull();
    expect(p.queryByRole('button', { name: '1번째 동작 삭제' })).toBeNull();
    const saved = await saveAndGet(rpc);
    expect(saved.trigger).toMatchObject({ when: { at: '08:00' } });
  });

  it('직접 고친 명령 기능: 명령 이름 · 접두사 · 인자 · 코드 함수 · 결과 이름이 잠긴다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...score,
          steps: [
            ...score.steps,
            {
              type: 'code',
              ref: 'src/hooks/score.ts#run',
              output: 'calc',
              onError: 'httpError',
            },
          ],
        },
        managed: 'unmarked',
        issues: [],
      }),
    });
    const { d } = await openEditor('점수 조회', rpc);
    let p = tab('언제');
    expect(
      (p.getByRole('button', { name: '점수 삭제' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(
      (p.getByLabelText('명령 이름 추가') as HTMLInputElement).disabled
    ).toBe(true);
    segment(p, '접두사', '직접 입력');
    segment(p, '명령 뒤 내용', '없음');
    expect(screen.getByText('변경 사항 없음')).toBeTruthy();
    p = tab('동작');
    expect((p.getByLabelText('파일#함수') as HTMLInputElement).disabled).toBe(
      true
    );
    const outputs = p.getAllByLabelText('결과 이름') as HTMLInputElement[];
    expect(outputs.every((input) => input.disabled)).toBe(true);
    expect(p.queryByRole('button', { name: '경우 추가' })).toBeNull();
    expect(p.queryByRole('button', { name: /경우 1 지우기/ })).toBeNull();
    expect(
      p.queryByRole('button', { name: /이 경우 실행할 동작 1번째 동작 지우기/ })
    ).toBeNull();
    expect(p.queryByLabelText('이 경우 실행할 동작 추가할 동작')).toBeNull();
    expect(
      d.getByText(/언제 · 조건 · 동작의 구조는 여기에서 변경할 수 없습니다/)
    ).toBeTruthy();
  });

  it('직접 고친 기능을 되돌리면 다시 불러오고, 넘기면 닫는다', async () => {
    const { rpc } = await openEditor('아침 공지');
    fireEvent.click(
      screen.getByRole('button', { name: 'Studio 버전으로 되돌리기' })
    );
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: 'Studio 버전으로 되돌립니다' })
      ).getByRole('button', { name: '되돌리기' })
    );
    await toast('되돌렸습니다');
    await waitFor(() => expect(rpc.paramsOf('studio.feature')).toHaveLength(2));
    await screen.findByRole('dialog', { name: '아침 공지' });
    fireEvent.click(screen.getByRole('button', { name: '코드로 넘기기' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '코드로 넘깁니다' })).getByRole(
        'button',
        { name: '넘기기' }
      )
    );
    await toast('코드로 넘겼습니다: src/features/morning-notice.ts');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '아침 공지' })).toBeNull()
    );
  });

  it('더 새로운 Studio의 기능은 읽기 전용 — 구획을 보이지 않고 저장할 수 없다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: hello,
        managed: 'unsupported',
        issues: [],
      }),
    });
    const { d } = await openEditor('새 판 기능', rpc).catch(async () => {
      // 이름이 hello 의 것("인사")으로 바뀌므로 다시 찾는다
      return { d: within(await screen.findByRole('dialog', { name: '인사' })) };
    });
    expect(d.getByText('읽기 전용').className).toBe('dj-tag');
    expect(d.getByText(/앱을 최신 버전으로 업데이트해 주세요/)).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(
      (screen.getByRole('button', { name: '저장' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('기능 지우기: 확인 창(취소가 기본) → 지우고 닫는다 / 실패하면 알려 준다', async () => {
    let fail = true;
    const rpc = fakeStudio({
      'studio.deleteFeature': () => {
        if (fail) throw new Error('지우지 못했습니다.');
        return { deleted: true };
      },
    });
    await openEditor('인사', rpc);
    fireEvent.click(tab('언제').getByRole('button', { name: '기능 삭제' }));
    const confirm = within(
      screen.getByRole('dialog', { name: '이 기능을 삭제합니다' })
    );
    expect(document.activeElement?.textContent).toBe('취소');
    expect(confirm.getByText(/"인사"의 원본 파일을 삭제합니다/)).toBeTruthy();
    fireEvent.click(confirm.getByRole('button', { name: '삭제' }));
    await toast('저장하지 못했습니다');
    fail = false;
    fireEvent.click(confirm.getByRole('button', { name: '삭제' }));
    await toast('기능을 삭제했습니다');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '인사' })).toBeNull()
    );
    expect(rpc.paramsOf('studio.deleteFeature').at(-1)).toEqual({
      projectId: 'p1',
      featureId: 'hello',
    });
  });

  it('지우기 창의 취소', async () => {
    await openEditor('인사');
    fireEvent.click(tab('언제').getByRole('button', { name: '기능 삭제' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: '이 기능을 삭제합니다' })
      ).getByRole('button', { name: '취소' })
    );
    expect(
      screen.queryByRole('dialog', { name: '이 기능을 삭제합니다' })
    ).toBeNull();
  });

  it('기능 전체에 대한 고칠 곳은 구획 위에 (X002)', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: hello,
        managed: 'managed',
        issues: [
          {
            code: 'X002',
            severity: 'error',
            path: '/id',
            message: '기능 ID `hello`가 파일 이름과 다릅니다.',
          },
        ],
      }),
    });
    const { d } = await openEditor('인사', rpc);
    expect(
      within(d.getByRole('list', { name: '수정할 항목' })).getByText(
        /파일 이름과 다릅니다/
      )
    ).toBeTruthy();
    void rooms;
    void morning;
  });
});

describe('구획 탭 — 키보드', () => {
  it('좌우 화살표로 옮긴다', async () => {
    renderStudio('features');
    fireEvent.click(await screen.findByRole('button', { name: '인사 편집' }));
    await screen.findByRole('dialog', { name: '인사' });
    const when = screen.getByRole('tab', { name: '언제' });
    when.focus();
    fireEvent.keyDown(when, { key: 'ArrowRight' });
    expect(
      screen.getByRole('tab', { name: '조건' }).getAttribute('aria-selected')
    ).toBe('true');
    expect(screen.getByRole('tabpanel', { name: '조건' })).toBeTruthy();
  });
});

describe('그 밖의 경우', () => {
  it('같은 조건이 두 번이면 그 조건 아래에 (F015), 이름 없는 방은 "방 ID"', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...hello,
          guards: [
            { type: 'botAdmin' },
            { type: 'botAdmin', onDenied: 'reply' },
          ],
        },
        managed: 'managed',
        issues: [],
      }),
      'studio.project': () => ({
        project,
        rooms: { schemaVersion: 1, rooms: { '1234': { features: {} } } },
        issues: [],
      }),
    });
    await openEditor('인사', rpc);
    expect(tab('조건').getByText(/같은 조건이 두 번 있습니다/)).toBeTruthy();
    expect(tab('방').getByText('방 1234')).toBeTruthy();
  });

  it('분기 안 동작의 고칠 곳은 그 블록에, 없는 문구는 "(없음)"으로 보이고 고칠 수 있다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...hello,
          steps: [
            {
              type: 'branch',
              cases: [
                {
                  when: { left: '{args}', op: 'notEmpty' },
                  do: [{ type: 'reply', template: 'nokey' }],
                },
              ],
            },
          ],
        },
        managed: 'managed',
        issues: [],
      }),
    });
    const { rpc: r } = await openEditor('인사', rpc);
    const p = tab('동작');
    const select = p.getByLabelText('문구') as HTMLSelectElement;
    expect(
      within(select).getByRole('option', { name: 'nokey (없음)' })
    ).toBeTruthy();
    expect(p.getAllByText(/문구 `nokey`가 없습니다/)).toHaveLength(1);
    fireEvent.change(select, { target: { value: 'reply' } });
    const saved = await saveAndGet(r);
    expect(saved.steps[0]).toMatchObject({
      cases: [{ do: [{ type: 'reply', template: 'reply' }] }],
    });
  });
});

describe('여러 개 중 하나 고치기', () => {
  it('경우 · 안의 동작 · 헤더 · 쿼리 · 보내지 않을 시간대가 여럿일 때 그것만 바뀐다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...hello,
          steps: [
            {
              type: 'branch',
              cases: [
                {
                  when: { left: '{args}', op: 'empty' },
                  do: [{ type: 'stop' }],
                },
                {
                  when: { left: '{args}', op: 'eq' },
                  do: [
                    { type: 'reply', template: 'reply' },
                    {
                      type: 'send',
                      to: { kind: 'room', roomId: '999' },
                      template: 'reply',
                    },
                  ],
                },
              ],
            },
            {
              type: 'http',
              method: 'GET',
              url: 'https://example.com',
              timeoutMs: 1000,
              output: 'result',
              onError: 'reply',
            },
          ],
        },
        managed: 'managed',
        issues: [],
      }),
    });
    const { rpc: r } = await openEditor('인사', rpc);
    const p = tab('동작');
    // 오른쪽 값이 없는 비교 (F014) — 칸은 비어 있다
    const rights = p.getAllByLabelText('비교할 값') as HTMLInputElement[];
    expect(rights[0]?.value).toBe('');
    fireEvent.change(rights[0] as HTMLElement, { target: { value: '0' } });
    fireEvent.change(p.getAllByLabelText('비교 대상')[1] as HTMLElement, {
      target: { value: '{x}' },
    });
    // 목록에 없는 방은 ID 그대로
    expect(p.getByRole('option', { name: '999' })).toBeTruthy();
    fireEvent.change(p.getAllByLabelText('이미지 주소')[0] as HTMLElement, {
      target: { value: 'https://e.com/i.png' },
    });
    fireEvent.change(
      p.getAllByLabelText('이 경우 실행할 동작 추가할 동작')[0] as HTMLElement,
      { target: { value: 'reply' } }
    );
    fireEvent.click(
      p.getAllByRole('button', {
        name: '+ 이 경우 실행할 동작 동작 추가',
      })[0] as HTMLElement
    );
    // 헤더 · 쿼리: 둘 더하고 첫째를 뺀 뒤 다시 더해도 이름이 겹치지 않는다
    for (const what of ['헤더', '쿼리']) {
      fireEvent.click(p.getByRole('button', { name: `${what} 추가` }));
      fireEvent.click(p.getByRole('button', { name: `${what} 추가` }));
      const first = what === '헤더' ? 'X-Header-1' : 'name1';
      fireEvent.click(p.getByRole('button', { name: `${what} ${first} 삭제` }));
      fireEvent.click(p.getByRole('button', { name: `${what} 추가` }));
    }
    const saved = await saveAndGet(r);
    expect(saved.steps[0]).toMatchObject({
      cases: [
        {
          when: { left: '{args}', op: 'empty' },
          do: [{ type: 'stop' }, { type: 'reply' }],
        },
        {
          when: { left: '{x}', op: 'eq' },
          do: [
            { type: 'reply', imageUrl: 'https://e.com/i.png' },
            { type: 'send' },
          ],
        },
      ],
    });
    expect(saved.steps[1]).toMatchObject({
      headers: { 'X-Header-2': '', 'X-Header-3': '' },
      query: { name2: '', name3: '' },
    });
  });

  it('보내지 않을 시간대가 둘일 때 하나만 고친다', async () => {
    const rpc = fakeStudio({
      'studio.feature': () => ({
        feature: {
          ...morning,
          trigger: {
            type: 'schedule',
            when: { kind: 'daily', at: '09:00' },
            exclude: [
              { from: '22:00', to: '08:00' },
              { from: '12:00', to: '13:00' },
            ],
          },
        },
        managed: 'managed',
        issues: [],
      }),
    });
    const { rpc: r } = await openEditor('아침 공지', rpc);
    const p = tab('언제');
    fireEvent.change(p.getByLabelText('2 시작'), {
      target: { value: '11:30' },
    });
    fireEvent.change(p.getByLabelText('1 종료'), {
      target: { value: '07:00' },
    });
    const saved = await saveAndGet(r);
    expect(saved.trigger).toMatchObject({
      exclude: [
        { from: '22:00', to: '07:00' },
        { from: '11:30', to: '13:00' },
      ],
    });
  });

  it('불러오는 동안 닫으면 늦게 온 기능은 버린다', async () => {
    const wait = deferred<void>();
    const rpc = fakeStudio({
      'studio.feature': async () => {
        await wait.promise;
        return { feature: hello, managed: 'managed', issues: [] };
      },
    });
    renderStudio('features', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '인사 편집' }));
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    await act(async () => wait.resolve());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
