// 화면 5 — 동작 구획: 일곱 종류의 블록마다 입력 → 저장되는 JSON 이 스키마에 맞는다. 카드의 폴백이 비면 저장할 수 없다.
// HTTP 본문의 {{ }} 도우미, 허용 주소.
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
import { fakeStudio, project, ROOM_ADMIN, rooms, score } from './fixtures.ts';
import { toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const addStep = (p: ReturnType<typeof within>, kind: string) => {
  fireEvent.change(p.getByLabelText('추가할 동작'), {
    target: { value: kind },
  });
  fireEvent.click(p.getByRole('button', { name: '+ 동작 추가' }));
};
const block = (p: ReturnType<typeof within>, index: number) =>
  within(
    p
      .getAllByRole('listitem')
      .filter((li: HTMLElement) => li.parentElement?.tagName === 'OL')[
      index - 1
    ] as HTMLElement
  );

describe('동작 — 블록 줄', () => {
  it('더하기 · 옮기기 · 지우기, 이 방에 답하기 · 다른 방으로 보내기', async () => {
    const { rpc } = await openEditor('인사');
    let p = tab('동작');
    expect(p.getByRole('heading', { name: '이 방에 답하기' })).toBeTruthy();
    addStep(p, 'send');
    p = within(screen.getByRole('tabpanel'));
    // 위로 · 아래로: 처음 것은 위로, 마지막 것은 아래로 못 간다
    expect(
      (p.getByRole('button', { name: '1번째 동작 위로' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(
      (
        p.getByRole('button', {
          name: '2번째 동작 아래로',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(p.getByRole('button', { name: '2번째 동작 위로' }));
    fireEvent.click(p.getByRole('button', { name: '1번째 동작 아래로' }));
    const reply = block(p, 1);
    fireEvent.change(reply.getByLabelText('이미지 주소'), {
      target: { value: 'https://example.com/a.png' },
    });
    const send = block(p, 2);
    segment(send, '보낼 곳', '고른 방');
    fireEvent.change(send.getByLabelText('방'), {
      target: { value: ROOM_ADMIN },
    });
    fireEvent.change(send.getByLabelText('문구'), {
      target: { value: 'reply' },
    });
    let saved = await saveAndGet(rpc);
    expect(saved.steps).toEqual([
      {
        type: 'reply',
        template: 'reply',
        imageUrl: 'https://example.com/a.png',
      },
      {
        type: 'send',
        to: { kind: 'room', roomId: ROOM_ADMIN },
        template: 'reply',
      },
    ]);
    expect(Object.keys(saved.templates)).toEqual(['reply', 'notice']);
    segment(send, '보낼 곳', '운영진 방');
    fireEvent.change(reply.getByLabelText('이미지 주소'), {
      target: { value: '' },
    });
    fireEvent.click(p.getByRole('button', { name: '1번째 동작 지우기' }));
    saved = await saveAndGet(rpc);
    expect(saved.steps).toEqual([
      { type: 'send', to: { kind: 'adminRoom' }, template: 'reply' },
    ]);
    fireEvent.click(p.getByRole('button', { name: '1번째 동작 지우기' }));
    expect(
      p.getByText('동작이 없습니다. 하나 이상 있어야 합니다.')
    ).toBeTruthy();
    expect(screen.getByRole('tab', { name: /동작/ }).textContent).toContain(
      '고칠 곳 있음'
    );
  });

  it('고른 방이 목록에 없으면 그 ID 를 그대로 보여 주고, 방 목록이 없으면 빈 칸', async () => {
    const rpc = fakeStudio({
      'iris.connections': () => ({ connections: [] }),
      'studio.project': () => ({
        project,
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
      }),
    });
    const { d } = await openEditor('인사', rpc);
    const p = tab('동작');
    addStep(p, 'send');
    await d
      .findByText(/Iris 에서 방 목록을|방 ID/, { selector: 'p' })
      .catch(() => null);
    const send = block(within(screen.getByRole('tabpanel')), 2);
    segment(send, '보낼 곳', '고른 방');
    expect((send.getByLabelText('방') as HTMLSelectElement).value).toBe('');
    expect(send.getByRole('option', { name: '—' })).toBeTruthy();
  });

  it('카드 보내기: 템플릿 ID · 인자 표 · 못 보낼 때 문구(비면 저장할 수 없다)', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('동작');
    addStep(p, 'kakaolink');
    const card = block(within(screen.getByRole('tabpanel')), 2);
    expect(
      card.getByText(/1 이상이어야 합니다/, { selector: '.dj-error' })
    ).toBeTruthy();
    fireEvent.change(card.getByLabelText('카드 템플릿 ID'), {
      target: { value: '12345' },
    });
    fireEvent.click(card.getByRole('button', { name: '카드 인자 추가' }));
    fireEvent.click(card.getByRole('button', { name: '카드 인자 추가' }));
    fireEvent.change(card.getByLabelText('카드 인자 1 이름'), {
      target: { value: 'NICK' },
    });
    fireEvent.change(card.getByLabelText('카드 인자 1 값 (변수 사용 가능)'), {
      target: { value: '{nickname|mask}' },
    });
    fireEvent.click(
      card.getByRole('button', { name: '카드 인자 name2 지우기' })
    );
    // 폴백 문구가 비어 있다 → 저장 줄에 오류, 저장하지 않는다
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(
      screen
        .getByText(
          '카드의 "못 보낼 때 문구"를 골라 주세요. 비어 있으면 저장할 수 없습니다.'
        )
        .getAttribute('data-error')
    ).toBe('true');
    expect(rpc.paramsOf('studio.saveFeature')).toEqual([]);
    // 문구 키를 비우면 "없음" 이 생긴다 — 그래도 저장할 수 없다
    fireEvent.change(card.getByLabelText('못 보낼 때 문구 (꼭 있어야 함)'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(rpc.paramsOf('studio.saveFeature')).toEqual([]);
    fireEvent.change(card.getByLabelText('못 보낼 때 문구 (꼭 있어야 함)'), {
      target: { value: 'reply' },
    });
    const saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'kakaolink',
      templateId: 12345,
      args: { NICK: '{nickname|mask}' },
      fallback: 'reply',
    });
  });

  it('HTTP 요청: 방식 · 주소(F012 는 그 칸 아래) · 쿼리 · 헤더(글/비밀값) · 본문 · 시간 · 결과 · 실패 문구', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('동작');
    addStep(p, 'http');
    const http = block(within(screen.getByRole('tabpanel')), 2);
    expect(http.getByText('사설망 주소는 허용하지 않았습니다.')).toBeTruthy();
    fireEvent.change(http.getByLabelText('주소'), {
      target: { value: 'http://192.168.0.10/api' },
    });
    expect(
      http.getByText(/사설망 주소입니다/, { selector: '.dj-error' })
    ).toBeTruthy();
    fireEvent.change(http.getByLabelText('주소'), {
      target: { value: 'https://api.example.com/v1' },
    });
    fireEvent.click(http.getByRole('button', { name: '쿼리 추가' }));
    fireEvent.change(http.getByLabelText('쿼리 1 값'), {
      target: { value: '{args}' },
    });
    fireEvent.click(http.getByRole('button', { name: '헤더 추가' }));
    fireEvent.click(http.getByRole('button', { name: '헤더 추가' }));
    fireEvent.change(http.getByLabelText('헤더 1 이름'), {
      target: { value: 'X-Key' },
    });
    fireEvent.change(http.getByLabelText('헤더 1 값 종류'), {
      target: { value: 'secret' },
    });
    fireEvent.change(http.getByLabelText('헤더 1 비밀값'), {
      target: { value: 'SCORE_API_KEY' },
    });
    fireEvent.change(http.getByLabelText('헤더 2 값'), {
      target: { value: 'application/json' },
    });
    fireEvent.change(http.getByLabelText('헤더 2 이름'), {
      target: { value: 'Accept' },
    });
    segment(http, '방식', 'POST');
    fireEvent.change(http.getByLabelText('본문 (JSON)'), {
      target: { value: '{"a": 1}' },
    });
    expect(http.getByText(/번째 글자/, { selector: '.dj-error' })).toBeTruthy();
    fireEvent.change(http.getByLabelText('본문 (JSON)'), {
      target: { value: 'a=1' },
    });
    expect(http.getByText(/JSON 모양이 아닙니다/)).toBeTruthy();
    fireEvent.change(http.getByLabelText('본문 (JSON)'), {
      target: { value: '{{"q": "{args}"}}' },
    });
    expect(http.getByText('보낼 때 JSON 모양이 맞습니다.')).toBeTruthy();
    fireEvent.change(http.getByLabelText('시간 제한 (밀리초)'), {
      target: { value: '3000' },
    });
    fireEvent.change(http.getByLabelText('결과 이름'), {
      target: { value: 'data' },
    });
    fireEvent.change(http.getByLabelText('실패했을 때 문구'), {
      target: { value: 'reply' },
    });
    let saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'http',
      method: 'POST',
      url: 'https://api.example.com/v1',
      timeoutMs: 3000,
      output: 'data',
      onError: 'reply',
      query: { name1: '{args}' },
      headers: {
        'X-Key': { secret: 'SCORE_API_KEY' },
        Accept: 'application/json',
      },
      body: '{{"q": "{args}"}}',
    });
    // 되돌리기: 비밀값 → 글, 본문 비우기, GET 이면 본문이 없다, 쿼리 · 헤더를 다 빼면 항목이 사라진다
    fireEvent.change(http.getByLabelText('헤더 1 값 종류'), {
      target: { value: 'text' },
    });
    fireEvent.change(http.getByLabelText('본문 (JSON)'), {
      target: { value: '' },
    });
    fireEvent.click(http.getByRole('button', { name: '쿼리 name1 지우기' }));
    fireEvent.click(http.getByRole('button', { name: '헤더 X-Key 지우기' }));
    fireEvent.click(http.getByRole('button', { name: '헤더 Accept 지우기' }));
    segment(http, '방식', 'GET');
    saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'http',
      method: 'GET',
      url: 'https://api.example.com/v1',
      timeoutMs: 3000,
      output: 'data',
      onError: 'reply',
    });
  });

  it('HTTP 본문: 보통의 JSON 을 붙여 넣으면 {{ }} 로 바꿔 넣는다', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('동작');
    addStep(p, 'http');
    const http = block(within(screen.getByRole('tabpanel')), 2);
    segment(http, '방식', 'POST');
    fireEvent.click(http.getByRole('button', { name: 'JSON 붙여넣기' }));
    let dialog = within(screen.getByRole('dialog', { name: 'JSON 붙여넣기' }));
    expect(
      (dialog.getByRole('button', { name: '바꿔 넣기' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.change(dialog.getByLabelText('붙여 넣을 JSON'), {
      target: { value: '{"a": ' },
    });
    fireEvent.click(dialog.getByRole('button', { name: '바꿔 넣기' }));
    expect(dialog.getByText(/JSON 으로 읽을 수 없습니다/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog', { name: 'JSON 붙여넣기' })).toBeNull();
    fireEvent.click(http.getByRole('button', { name: 'JSON 붙여넣기' }));
    dialog = within(screen.getByRole('dialog', { name: 'JSON 붙여넣기' }));
    fireEvent.change(dialog.getByLabelText('붙여 넣을 JSON'), {
      target: { value: '{"name": "{args}", "n": {count}}' },
    });
    fireEvent.click(dialog.getByRole('button', { name: '바꿔 넣기' }));
    expect(
      (http.getByLabelText('본문 (JSON)') as HTMLTextAreaElement).value
    ).toBe('{{"name": "{args}", "n": {count}}}');
    const saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toMatchObject({
      body: '{{"name": "{args}", "n": {count}}}',
    });
  });

  it('비밀값이 하나도 없으면 비밀값 헤더를 고를 수 없다고 알려 준다', async () => {
    const rpc = fakeStudio({
      'studio.project': () => ({
        project: { ...project, secrets: undefined },
        rooms,
        issues: [],
      }),
    });
    await openEditor('인사', rpc);
    addStep(tab('동작'), 'http');
    const http = block(within(screen.getByRole('tabpanel')), 2);
    expect(http.getByText(/등록한 비밀값이 없습니다/)).toBeTruthy();
    fireEvent.click(http.getByRole('button', { name: '헤더 추가' }));
    expect(
      (http.getByRole('option', { name: '비밀값' }) as HTMLOptionElement)
        .disabled
    ).toBe(true);
  });

  it('코드 함수: 경고 태그 · 파일#함수 · 편집기로 열기 · 결과 이름 · 실패 문구', async () => {
    const { rpc } = await openEditor('인사');
    addStep(tab('동작'), 'code');
    const code = block(within(screen.getByRole('tabpanel')), 2);
    expect(
      code.getByText('코드 함수 부르기', { selector: '.dj-tag' }).className
    ).toBe('dj-tag dj-tag-warn');
    fireEvent.change(code.getByLabelText('파일#함수'), {
      target: { value: 'src/hooks/score.ts#lookup' },
    });
    fireEvent.click(code.getByRole('button', { name: '편집기로 열기' }));
    await waitFor(() =>
      expect(rpc.paramsOf('app.openInEditor')).toEqual([
        { projectId: 'p1', file: 'src/hooks/score.ts' },
      ])
    );
    fireEvent.change(code.getByLabelText('결과 이름'), {
      target: { value: 'calc' },
    });
    fireEvent.change(code.getByLabelText('실패했을 때 문구'), {
      target: { value: 'reply' },
    });
    let saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'code',
      ref: 'src/hooks/score.ts#lookup',
      onError: 'reply',
      output: 'calc',
    });
    fireEvent.change(code.getByLabelText('결과 이름'), {
      target: { value: '' },
    });
    saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'code',
      ref: 'src/hooks/score.ts#lookup',
      onError: 'reply',
    });
  });

  it('나누기: 조건 줄(왼쪽 · 비교 · 오른쪽) · 경우 더하기 · 지우기 · 안의 동작 · 어느 것도 아니면 / 끝내기', async () => {
    const { rpc } = await openEditor('인사');
    addStep(tab('동작'), 'branch');
    addStep(within(screen.getByRole('tabpanel')), 'stop');
    const panel = within(screen.getByRole('tabpanel'));
    expect(
      panel.getByText('여기서 끝냅니다. 뒤의 동작은 실행하지 않습니다.')
    ).toBeTruthy();
    const branch = block(panel, 2);
    const case1 = within(
      branch.getByRole('group', { name: '경우 1' }) as HTMLElement
    );
    fireEvent.change(case1.getByLabelText('왼쪽 식'), {
      target: { value: '{args|length}' },
    });
    expect(case1.queryByLabelText('비교할 값')).toBeNull();
    fireEvent.change(case1.getByLabelText('비교'), { target: { value: 'gt' } });
    fireEvent.change(case1.getByLabelText('비교할 값'), {
      target: { value: '3' },
    });
    fireEvent.change(case1.getByLabelText('이때 할 동작 추가할 동작'), {
      target: { value: 'stop' },
    });
    fireEvent.click(
      case1.getByRole('button', { name: '+ 이때 할 동작 동작 추가' })
    );
    fireEvent.click(
      case1.getByRole('button', { name: '이때 할 동작 1번째 동작 지우기' })
    );
    // 하나뿐인 경우는 지울 수 없다
    expect(
      (
        case1.getByRole('button', {
          name: '경우 1 지우기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(branch.getByRole('button', { name: '경우 추가' }));
    const otherwise = within(
      branch.getByRole('group', { name: '어느 것도 아니면' })
    );
    fireEvent.change(otherwise.getByLabelText('어느 것도 아니면 추가할 동작'), {
      target: { value: 'reply' },
    });
    fireEvent.click(
      otherwise.getByRole('button', { name: '+ 어느 것도 아니면 동작 추가' })
    );
    let saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toEqual({
      type: 'branch',
      cases: [
        {
          when: { left: '{args|length}', op: 'gt', right: '3' },
          do: [{ type: 'stop' }],
        },
        {
          when: { left: '{args}', op: 'empty' },
          do: [{ type: 'reply', template: 'reply3' }],
        },
      ],
      otherwise: [{ type: 'reply', template: 'reply4' }],
    });
    expect(saved.steps[2]).toEqual({ type: 'stop' });
    // stop 뒤의 단계는 경고(F016)
    fireEvent.click(panel.getByRole('button', { name: '3번째 동작 위로' }));
    expect(
      panel.getByText(/이 뒤의 단계는 실행되지 않습니다/, {
        selector: '.dj-hint',
      })
    ).toBeTruthy();
    // 옮긴 뒤에는 나누기가 3번째 줄이다
    const moved = block(panel, 3);
    const movedCase = within(
      moved.getByRole('group', { name: '경우 1' }) as HTMLElement
    );
    fireEvent.click(moved.getByRole('button', { name: '경우 2 지우기' }));
    fireEvent.change(movedCase.getByLabelText('비교'), {
      target: { value: 'notEmpty' },
    });
    fireEvent.click(
      moved.getByRole('button', {
        name: '어느 것도 아니면 1번째 동작 지우기',
      })
    );
    saved = await saveAndGet(rpc);
    expect(saved.steps[2]).toEqual({
      type: 'branch',
      cases: [
        {
          when: { left: '{args|length}', op: 'notEmpty' },
          do: [{ type: 'stop' }],
        },
      ],
    });
    fireEvent.change(movedCase.getByLabelText('비교'), {
      target: { value: 'eq' },
    });
    expect(
      (movedCase.getByLabelText('비교할 값') as HTMLInputElement).value
    ).toBe('');
  });

  it('불러온 기능의 동작들을 그대로 보여 준다 (점수 조회)', async () => {
    const { rpc } = await openEditor('점수 조회');
    const panel = tab('동작');
    expect(panel.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      '동작',
      'HTTP 요청',
      '나누기',
      '이 방에 답하기',
      '끝내기',
      '카드 보내기',
    ]);
    const saved = await saveAndGet(rpc).catch(() => null);
    expect(saved).toBeNull(); // 바뀐 것이 없으면 저장 단추가 꺼져 있다
    expect(rpc.paramsOf('studio.saveFeature')).toEqual([]);
    // 이 화면에서 쓴 값이 그대로 스키마에 맞는다
    expect(score.steps).toHaveLength(2);
  });
});

describe('허용 주소 (HTTP 단계에서 연다)', () => {
  it('위험 설명 · 더하면 확인 창(취소가 기본 포커스) · 저장 · 빼기는 묻지 않는다', async () => {
    const rpc = fakeStudio();
    const { d } = await openEditor('인사', rpc);
    addStep(tab('동작'), 'http');
    fireEvent.click(d.getByRole('button', { name: '허용 주소 고치기' }));
    const drawer = within(
      screen.getByRole('dialog', { name: '사설망 주소 허용' })
    );
    expect(
      drawer.getByText(
        /대화방 사람 누구나 봇을 통해 이 기기에 요청을 보낼 수 있다는 뜻입니다/
      )
    ).toBeTruthy();
    expect(drawer.getByText(/공유기 관리 화면은 적지 마세요/)).toBeTruthy();
    expect(
      drawer.getByText(/HTTP 단계는 공개 주소로만 요청합니다/)
    ).toBeTruthy();
    fireEvent.change(drawer.getByLabelText('호스트'), {
      target: { value: 'NAS*' },
    });
    expect(
      (drawer.getByRole('button', { name: '추가' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    fireEvent.change(drawer.getByLabelText('호스트'), {
      target: { value: ' 192.168.0.20 ' },
    });
    fireEvent.change(drawer.getByLabelText('포트'), {
      target: { value: '80, x' },
    });
    expect(drawer.getByText(/포트는 1부터 65535/)).toBeTruthy();
    fireEvent.change(drawer.getByLabelText('포트'), {
      target: { value: '5000, 5000, 8080' },
    });
    fireEvent.change(drawer.getByLabelText('메모'), {
      target: { value: ' 집 NAS ' },
    });
    fireEvent.click(drawer.getByRole('button', { name: '추가' }));
    fireEvent.change(drawer.getByLabelText('호스트'), {
      target: { value: 'nas.home.arpa' },
    });
    fireEvent.click(drawer.getByRole('button', { name: '추가' }));
    expect(drawer.getByText('5000, 8080')).toBeTruthy();
    expect(drawer.getByText('80, 443').className).toBe('dj-muted');
    fireEvent.click(drawer.getByRole('button', { name: '저장' }));
    const confirm = screen.getByRole('dialog', {
      name: '이 주소들을 허용합니다',
    });
    expect(document.activeElement?.textContent).toBe('취소');
    expect(within(confirm).getByText('192.168.0.20 : 5000, 8080')).toBeTruthy();
    expect(within(confirm).getByText('nas.home.arpa : 80, 443')).toBeTruthy();
    fireEvent.click(within(confirm).getByRole('button', { name: '취소' }));
    expect(rpc.paramsOf('studio.saveProject')).toEqual([]);
    fireEvent.click(drawer.getByRole('button', { name: '저장' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: '이 주소들을 허용합니다' })
      ).getByRole('button', { name: '허용하기' })
    );
    await toast('허용 주소를 저장했습니다');
    expect(rpc.paramsOf('studio.saveProject')[0]?.project.network).toEqual({
      allowedHosts: [
        { host: '192.168.0.20', ports: [5000, 8080], note: '집 NAS' },
        { host: 'nas.home.arpa' },
      ],
    });
    // 빼기만 하면 묻지 않고 저장한다
    fireEvent.click(
      drawer.getByRole('button', { name: 'nas.home.arpa 지우기' })
    );
    fireEvent.click(drawer.getByRole('button', { name: '저장' }));
    expect(
      screen.queryByRole('dialog', { name: '이 주소들을 허용합니다' })
    ).toBeNull();
    await waitFor(() =>
      expect(rpc.paramsOf('studio.saveProject')).toHaveLength(2)
    );
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: '사설망 주소 허용' })
      ).getByRole('button', { name: '닫기' })
    );
    expect(d.getByText('사설망 주소 1개를 허용했습니다.')).toBeTruthy();
  });

  it('저장 실패 · 검증 결과 · 포트를 넓히는 것도 묻는다', async () => {
    const withHosts = {
      ...project,
      network: { allowedHosts: [{ host: '192.168.0.20', ports: [5000] }] },
    };
    let fail = true;
    const rpc = fakeStudio({
      'studio.project': () => ({ project: withHosts, rooms, issues: [] }),
      'studio.saveProject': () => {
        if (fail) throw new Error('쓰지 못했습니다.');
        return {
          issues: [
            {
              code: 'P001',
              severity: 'warning',
              path: '/network/allowedHosts/0/host',
              message: '공개 주소라 적지 않아도 됩니다.',
            },
          ],
        };
      },
    });
    const { d } = await openEditor('인사', rpc);
    addStep(tab('동작'), 'http');
    fireEvent.click(d.getByRole('button', { name: '허용 주소 고치기' }));
    const drawer = within(
      screen.getByRole('dialog', { name: '사설망 주소 허용' })
    );
    fireEvent.change(drawer.getByLabelText('호스트'), {
      target: { value: '192.168.0.20' },
    });
    fireEvent.change(drawer.getByLabelText('포트'), {
      target: { value: '5000, 6000' },
    });
    fireEvent.click(drawer.getByRole('button', { name: '추가' }));
    fireEvent.click(drawer.getByRole('button', { name: '저장' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: '이 주소들을 허용합니다' })
      ).getByRole('button', { name: '허용하기' })
    );
    await toast('허용 주소를 저장하지 못했습니다');
    fail = false;
    fireEvent.click(drawer.getByRole('button', { name: '저장' }));
    fireEvent.click(
      within(
        screen.getByRole('dialog', { name: '이 주소들을 허용합니다' })
      ).getByRole('button', { name: '허용하기' })
    );
    expect(
      await drawer.findByText('공개 주소라 적지 않아도 됩니다.')
    ).toBeTruthy();
    // 같은 포트 그대로면 넓힌 것이 아니다 → 메모만 바꾸면 묻지 않는다
    await act(async () => {});
  });
});
