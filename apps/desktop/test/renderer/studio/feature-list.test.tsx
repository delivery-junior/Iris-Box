// 화면 4 — 기능 목록: 상태 태그 여섯 가지와 색, 찾기, 적용 띠(코드 만들기 → 봇 다시 시작), 빈 · 오류 · 불러오는 중, 기능 만들기.
import { Feature } from '@iris-box/studio-core';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { Value } from 'typebox/value';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioScreen } from '../../../src/renderer/studio/StudioScreen.tsx';
import { featureRows, fakeStudio, project, rooms } from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

const table = () => screen.findByRole('table', { name: '기능 목록' });
const rowOf = (name: string) =>
  screen.getByText(name, { selector: 'span' }).closest('tr') as HTMLElement;

describe('프로젝트 읽기', () => {
  it('백엔드와 연결되지 않았으면 알려 준다', () => {
    render(
      <StudioScreen
        route="features"
        client={null}
        onNavigate={vi.fn()}
        onOpenAllowedHosts={vi.fn()}
      />
    );
    expect(screen.getByText('백엔드에 연결되면 표시됩니다.')).toBeTruthy();
  });

  it('프로젝트 목록 오류 → 다시 시도', async () => {
    let fail = true;
    const rpc = fakeStudio({
      'studio.projects': () => {
        if (fail) throw new Error('백엔드가 응답하지 않습니다.');
        return { projects: [{ id: 'p1', name: '막내봇', dir: '/x' }] };
      },
    });
    renderStudio('features', rpc);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('백엔드가 응답하지 않습니다.');
    expect(within(alert).getByText('불러오지 못했습니다.').className).toBe(
      'dj-tag dj-tag-bad'
    );
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    await table();
  });

  it('프로젝트가 없으면 빈 상태', async () => {
    renderStudio(
      'features',
      fakeStudio({ 'studio.projects': () => ({ projects: [] }) })
    );
    expect(await screen.findByText('아직 봇 프로젝트가 없습니다')).toBeTruthy();
  });

  it('프로젝트를 읽지 못하면 오류 → 다시 시도', async () => {
    let fail = true;
    const rpc = fakeStudio({
      'studio.project': () => {
        if (fail) throw new Error('studio/project.json을 읽지 못했습니다.');
        return { project, rooms, issues: [] };
      },
    });
    renderStudio('features', rpc);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('studio/project.json');
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    await table();
  });

  it('불러오는 동안은 자리 표시 (빙글빙글 없이)', async () => {
    const wait = deferred<{
      projects: { id: string; name: string; dir: string }[];
    }>();
    renderStudio(
      'features',
      fakeStudio({ 'studio.projects': () => wait.promise })
    );
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    await act(async () => wait.resolve({ projects: [] }));
  });

  it('프로젝트가 여럿이면 고를 수 있다', async () => {
    const rpc = fakeStudio({
      'studio.projects': () => ({
        projects: [
          { id: 'p1', name: '막내봇', dir: '/a' },
          { id: 'p2', name: '둘째봇', dir: '/b' },
        ],
      }),
    });
    renderStudio('features', rpc);
    await table();
    fireEvent.change(screen.getByLabelText('프로젝트'), {
      target: { value: 'p2' },
    });
    await waitFor(() =>
      expect(rpc.paramsOf('studio.features').at(-1)).toEqual({
        projectId: 'p2',
      })
    );
    expect(rpc.paramsOf('studio.project').at(-1)).toEqual({ projectId: 'p2' });
  });
});

describe('기능 목록', () => {
  it('여섯 상태의 태그와 색 — 직접 수정됨은 warn, 주황은 없다', async () => {
    renderStudio('features');
    await table();
    const tagOf = (name: string, text: string) =>
      within(rowOf(name)).getByText(text, { selector: '.dj-tag' }).className;
    expect(tagOf('인사', '정상')).toBe('dj-tag dj-tag-good');
    expect(tagOf('점수 조회', '다시 만들기 필요')).toBe('dj-tag');
    expect(tagOf('아침 공지', '직접 수정됨')).toBe('dj-tag dj-tag-warn');
    expect(tagOf('환영 인사', '수정 필요 1')).toBe('dj-tag dj-tag-bad');
    expect(tagOf('새 판 기능', '읽기 전용')).toBe('dj-tag');
    expect(tagOf('ping', '코드')).toBe('dj-tag');
    expect(
      document.querySelector('[class*="accent"]:not(.dj-btn-accent)')
    ).toBeNull();
    expect(screen.getAllByRole('button', { name: /^.+ 편집$/ })).toHaveLength(
      5
    );
    expect(screen.getByText('기능 6개').className).toBe('dj-tag');
    // 켜진 방: 숫자는 모노, 없으면 —
    expect(within(rowOf('인사')).getByText('3').className).toBe('dj-cell-num');
    expect(within(rowOf('환영 인사')).getByText('—')).toBeTruthy();
    expect(within(rowOf('인사')).getByText('인사에 답합니다')).toBeTruthy();
  });

  it('찾기와 Ctrl+K', async () => {
    renderStudio('features');
    await table();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const search = screen.getByRole('searchbox', { name: '기능 검색' });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(document, { key: 'k' });
    fireEvent.change(search, { target: { value: '점수' } });
    expect(screen.queryByText('인사', { selector: 'span' })).toBeNull();
    expect(rowOf('점수 조회')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'morning' } });
    expect(rowOf('아침 공지')).toBeTruthy();
    fireEvent.change(search, { target: { value: '입장' } });
    expect(rowOf('환영 인사')).toBeTruthy();
    fireEvent.change(search, { target: { value: '없는것' } });
    expect(
      screen.getByText('"없는것"에 해당하는 기능이 없습니다.')
    ).toBeTruthy();
  });

  it('오류 · 새로고침', async () => {
    let fail = true;
    const rpc = fakeStudio({
      'studio.features': () => {
        if (fail) throw new Error('');
        return { features: featureRows };
      },
    });
    renderStudio('features', rpc);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('불러오지 못했습니다.');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '기능 목록 새로고침' }));
    await table();
  });

  it('빈 상태 — 시작 틀 네 개, 누르면 그 틀로 만들기 창', async () => {
    renderStudio(
      'features',
      fakeStudio({ 'studio.features': () => ({ features: [] }) })
    );
    expect(await screen.findByText('아직 기능이 없습니다')).toBeTruthy();
    for (const label of [
      '키워드에 답하기',
      '명령 만들기',
      '입장 환영',
      '정해진 시각 공지',
    ])
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '정해진 시각 공지' }));
    const dialog = screen.getByRole('dialog', { name: '기능 만들기' });
    expect(
      within(dialog)
        .getByRole('radio', { name: /정해진 시각 공지/ })
        .getAttribute('aria-checked')
    ).toBe('true');
  });
});

describe('적용 띠 — 구조 변경은 코드 만들기 + 봇 다시 시작', () => {
  it('다시 만들 기능이 있으면 띠, "적용" → studio.generate → bot.restart', async () => {
    const rpc = fakeStudio();
    renderStudio('features', rpc);
    await table();
    const band = await screen.findByTestId('apply-band');
    expect(band.textContent).toContain('적용되는 변경 사항이 1개 있습니다.');
    expect(band.querySelector('.dj-btn-accent')).toBeNull();
    fireEvent.click(within(band).getByRole('button', { name: '적용' }));
    await toast(
      '코드 1개를 만들었습니다 · 1개는 직접 수정된 파일이라 건너뛰었습니다'
    );
    await toast('봇을 다시 시작했습니다');
    expect(rpc.paramsOf('bot.restart')).toEqual([{ projectId: 'p1' }]);
    expect(screen.getByText('변경 없는 파일 1개')).toBeTruthy();
  });

  it('봇이 꺼져 있으면 다시 시작하지 않고 알려 준다', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'studio.generate': () => ({
        decisions: [
          {
            featureId: 'score',
            path: 'src/studio/generated/score.ts',
            before: 'stale',
            action: 'written',
          },
        ],
        restartRequired: true,
      }),
    });
    renderStudio('features', rpc);
    await table();
    fireEvent.click(
      within(await screen.findByTestId('apply-band')).getByRole('button', {
        name: '적용',
      })
    );
    await toast('봇이 중지되어 있어 다시 시작하지 않았습니다');
    expect(rpc.paramsOf('bot.restart')).toEqual([]);
  });

  it('다시 시작할 필요가 없으면 코드만 만든다', async () => {
    const rpc = fakeStudio({
      'studio.generate': () => ({ decisions: [], restartRequired: false }),
    });
    renderStudio('features', rpc);
    await table();
    fireEvent.click(
      within(await screen.findByTestId('apply-band')).getByRole('button', {
        name: '적용',
      })
    );
    await toast('코드 0개를 만들었습니다');
    expect(rpc.paramsOf('bot.restart')).toEqual([]);
  });

  it('"코드 만들기"는 다시 시작하지 않고, 다시 시작이 필요하면 띠를 남긴다', async () => {
    const managedOnly = featureRows.filter(
      (row) => row.managed === 'managed' || row.origin === 'code'
    );
    const rpc = fakeStudio({
      'studio.features': () => ({ features: managedOnly }),
    });
    renderStudio('features', rpc);
    await table();
    expect(screen.queryByTestId('apply-band')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '코드 만들기' }));
    expect(
      screen
        .getByRole('button', { name: '코드 만들기' })
        .getAttribute('aria-busy')
    ).toBe('true');
    const band = await screen.findByTestId('apply-band');
    expect(band.textContent).toContain(
      '봇을 다시 시작해야 적용되는 변경 사항이 있습니다.'
    );
    expect(rpc.paramsOf('bot.restart')).toEqual([]);
  });

  it('봇이 알려 준 "다시 시작 필요"와 바뀐 상태를 따른다', async () => {
    const managedOnly = featureRows.filter((row) => row.managed === 'managed');
    const rpc = fakeStudio({
      'studio.features': () => ({ features: managedOnly }),
      'bot.status': () => {
        throw new Error('봇 상태를 모릅니다');
      },
    });
    renderStudio('features', rpc);
    await table();
    expect(screen.queryByTestId('apply-band')).toBeNull();
    await waitFor(() => expect(rpc.listeners('bot.statusChanged')).toBe(1));
    act(() =>
      rpc.emit('bot.statusChanged', { state: 'running', restartPending: true })
    );
    expect(screen.getByTestId('apply-band')).toBeTruthy();
  });

  it('실패하면 오류 토스트', async () => {
    const rpc = fakeStudio({
      'studio.generate': () => {
        throw new Error('빌드하지 못했습니다.');
      },
    });
    renderStudio('features', rpc);
    await table();
    fireEvent.click(
      within(await screen.findByTestId('apply-band')).getByRole('button', {
        name: '적용',
      })
    );
    await toast('적용하지 못했습니다');
    fireEvent.click(screen.getByRole('button', { name: '코드 만들기' }));
    await toast('코드를 만들지 못했습니다');
    expect(
      screen
        .getAllByRole('alert')
        .some((el) => el.textContent?.includes('빌드하지 못했습니다.'))
    ).toBe(true);
  });

  it('적용 중에는 단추를 다시 누를 수 없다', async () => {
    const wait = deferred<{ decisions: never[]; restartRequired: boolean }>();
    const rpc = fakeStudio({ 'studio.generate': () => wait.promise });
    renderStudio('features', rpc);
    await table();
    const band = await screen.findByTestId('apply-band');
    fireEvent.click(within(band).getByRole('button', { name: '적용' }));
    const busy = within(band).getByRole('button', { name: '적용 중' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () =>
      wait.resolve({ decisions: [], restartRequired: false })
    );
  });
});

describe('기능 만들기', () => {
  it('이름 · ID를 검사하고, 만들면 새 기능 편집이 열리고 저장한 뒤에도 그 창에서 이어 고친다', async () => {
    const rpc = fakeStudio();
    renderStudio('features', rpc);
    await table();
    const create = screen.getByRole('button', { name: '기능 만들기' });
    expect(create.className).toContain('dj-btn-accent');
    expect(document.querySelectorAll('.dj-btn-accent')).toHaveLength(1);
    fireEvent.click(create);
    const dialog = screen.getByRole('dialog', { name: '기능 만들기' });
    fireEvent.click(within(dialog).getByRole('button', { name: '만들기' }));
    expect(within(dialog).getByText('이름을 입력해 주세요.')).toBeTruthy();
    expect(
      within(dialog).getByText(/영문 소문자로 시작하고 영문 소문자/, {
        selector: '.dj-error',
      })
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('기능 ID'), {
      target: { value: 'Bad' },
    });
    expect(
      within(dialog).getByText(/영문 소문자로 시작하고 영문 소문자/, {
        selector: '.dj-error',
      })
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('기능 ID'), {
      target: { value: 'hello' },
    });
    expect(
      within(dialog).getByText('기능 ID `hello`는 이미 사용 중입니다.')
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('기능 ID'), {
      target: { value: 'greet' },
    });
    fireEvent.change(within(dialog).getByLabelText('이름'), {
      target: { value: '  인사 둘 ' },
    });
    fireEvent.click(within(dialog).getByRole('radio', { name: /명령 만들기/ }));
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);

    const editor = await screen.findByRole('dialog', { name: '인사 둘' });
    expect(editor.textContent).toContain(
      '새 기능 (저장하면 파일이 만들어집니다)'
    );
    expect(within(editor).getByText('저장 안 됨').className).toContain(
      'dj-tag-dirty'
    );
    fireEvent.click(within(editor).getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(rpc.paramsOf('studio.saveFeature')).toHaveLength(1)
    );
    const saved = rpc.paramsOf('studio.saveFeature')[0]?.feature;
    expect(Value.Check(Feature, saved)).toBe(true);
    expect(saved).toMatchObject({
      id: 'greet',
      name: '인사 둘',
      trigger: { type: 'command', names: ['인사둘'] },
    });
    // 같은 편집 창에서 이어 고친다 — 다시 불러오지 않고, 이제 지울 수 있다
    await waitFor(() =>
      expect(within(editor).getByText('저장됨').className).toContain(
        'dj-tag-good'
      )
    );
    expect(rpc.paramsOf('studio.feature')).toEqual([]);
    expect(
      within(editor).getByRole('button', { name: '기능 삭제' })
    ).toBeTruthy();
    fireEvent.change(within(editor).getByLabelText('이름'), {
      target: { value: '인사 셋' },
    });
    fireEvent.click(within(editor).getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(rpc.paramsOf('studio.saveFeature')).toHaveLength(2)
    );
  });

  it('취소하면 아무것도 만들지 않는다', async () => {
    const rpc = fakeStudio();
    renderStudio('features', rpc);
    await table();
    fireEvent.click(screen.getByRole('button', { name: '기능 만들기' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '취소' })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rpc.paramsOf('studio.saveFeature')).toEqual([]);
  });
});
