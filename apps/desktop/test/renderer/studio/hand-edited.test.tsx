// 화면 7 — "직접 수정됨" 카드: 네 버튼이 각각 맞는 호출을 한다. 되돌리기 · 넘기기는 확인 창(취소가 기본 포커스).
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandEdited } from '../../../src/renderer/studio/HandEdited.tsx';
import { fakeStudio } from './fixtures.ts';
import { deferred, renderInStudio } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function setup(overrides: Parameters<typeof fakeStudio>[0] = {}) {
  const onChanged = vi.fn();
  const view = renderInStudio(
    <HandEdited featureId="morning-notice" onChanged={onChanged} />,
    fakeStudio(overrides)
  );
  return {
    ...view,
    onChanged,
    notify: view.context.notify as ReturnType<typeof vi.fn>,
  };
}

describe('"직접 수정됨" 카드', () => {
  it('모양: warn 태그 · 제목 · 파일 · 잉크 하나 + 선 버튼 셋 (주황 없음)', () => {
    setup();
    const card = screen.getByRole('region', {
      name: '이 코드는 GUI로 읽을 수 없습니다',
    });
    expect(card.className).toContain('dj-card-muted');
    expect(within(card).getByText('직접 수정됨').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(
      within(card).getByText('src/studio/generated/morning-notice.ts').tagName
    ).toBe('CODE');
    const buttons = within(card).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual([
      '편집기로 열기',
      '변경 내용 보기',
      'Studio 버전으로 되돌리기',
      '코드로 넘기기',
    ]);
    expect(buttons.map((b) => b.className.split(' ')[1])).toEqual([
      'dj-btn-ink',
      'dj-btn-line',
      'dj-btn-line',
      'dj-btn-line',
    ]);
  });

  it('편집기로 열기 → app.openInEditor(파일). 편집기가 없어 폴더를 열면 · 실패하면 알려 준다', async () => {
    let opened: 'editor' | 'folder' = 'editor';
    let fail = false;
    const { rpc, notify } = setup({
      'app.openInEditor': () => {
        if (fail) throw new Error('편집기를 띄우지 못했습니다.');
        return { opened };
      },
    });
    const open = screen.getByRole('button', { name: '편집기로 열기' });
    fireEvent.click(open);
    await waitFor(() =>
      expect(rpc.paramsOf('app.openInEditor')).toEqual([
        { projectId: 'p1', file: 'src/studio/generated/morning-notice.ts' },
      ])
    );
    expect(notify).not.toHaveBeenCalled();
    opened = 'folder';
    fireEvent.click(open);
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith({
        tone: 'warn',
        title: expect.stringContaining('편집기를 찾지 못해 폴더를 열었습니다'),
      })
    );
    fail = true;
    fireEvent.click(open);
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith({
        tone: 'bad',
        title: '편집기로 열지 못했습니다',
        message: '편집기를 띄우지 못했습니다.',
      })
    );
  });

  it('변경 내용 보기 → 서랍에 줄 단위 비교 (지운 줄 bad · 더한 줄 good 글자, 화면 낭독기에는 글로)', async () => {
    const { rpc } = setup();
    fireEvent.click(screen.getByRole('button', { name: '변경 내용 보기' }));
    const drawer = await screen.findByRole('dialog', { name: '변경 내용' });
    const diff = await within(drawer).findByRole('region', {
      name: 'src/studio/generated/morning-notice.ts',
    });
    expect(diff.querySelectorAll('.dj-diff-del')).toHaveLength(1);
    expect(diff.querySelectorAll('.dj-diff-add')).toHaveLength(2);
    expect(diff.textContent).toContain('삭제된 줄:   @Schedule("0 9 * * 1-5")');
    expect(rpc.paramsOf('studio.diff')).toEqual([
      { projectId: 'p1', featureId: 'morning-notice' },
    ]);
    fireEvent.click(within(drawer).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('변경 내용을 못 읽으면 오류 → 다시 시도', async () => {
    let fail = true;
    const wait = deferred<void>();
    setup({
      'studio.diff': async () => {
        await wait.promise;
        if (fail) throw new Error('파일이 없습니다.');
        return { diff: '' };
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '변경 내용 보기' }));
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    await act(async () => wait.resolve());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('파일이 없습니다.');
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('변경된 내용이 없습니다.')).toBeTruthy();
  });

  it('되돌리기: 확인 창, 취소가 기본 포커스, 동사 그대로 · confirm: true로 부른다', async () => {
    const { rpc, onChanged, notify } = setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Studio 버전으로 되돌리기' })
    );
    const dialog = screen.getByRole('dialog', {
      name: 'Studio 버전으로 되돌립니다',
    });
    expect(document.activeElement).toBe(
      within(dialog).getByRole('button', { name: '취소' })
    );
    expect(within(dialog).getByText(/.studio\/trash\//)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(rpc.paramsOf('studio.revert')).toEqual([]);
    fireEvent.click(
      screen.getByRole('button', { name: 'Studio 버전으로 되돌리기' })
    );
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '되돌리기',
      })
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('reverted'));
    expect(rpc.paramsOf('studio.revert')).toEqual([
      { projectId: 'p1', featureId: 'morning-notice', confirm: true },
    ]);
    expect(notify).toHaveBeenCalledWith({
      tone: 'good',
      title: '되돌렸습니다. 이제 화면에서 편집할 수 있습니다.',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('코드로 넘기기: 확인 창 → studio.eject(confirm: true), 실패하면 알려 주고 창을 닫는다', async () => {
    let fail = true;
    const { rpc, onChanged, notify } = setup({
      'studio.eject': ({ featureId }) => {
        if (fail) throw new Error('옮기지 못했습니다.');
        return { movedTo: `src/features/${featureId}.ts` };
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '코드로 넘기기' }));
    expect(document.activeElement?.textContent).toBe('취소');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '넘기기' })
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith({
        tone: 'bad',
        title: '작업을 완료하지 못했습니다',
        message: '옮기지 못했습니다.',
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '코드로 넘기기' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '넘기기' })
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('ejected'));
    expect(rpc.paramsOf('studio.eject').at(-1)).toEqual({
      projectId: 'p1',
      featureId: 'morning-notice',
      confirm: true,
    });
  });

  it('부르는 동안에는 확인 창을 닫을 수 없다', async () => {
    const wait = deferred<{
      featureId: string;
      path: string;
      before: 'modified';
      action: 'written';
    }>();
    setup({ 'studio.revert': () => wait.promise });
    fireEvent.click(
      screen.getByRole('button', { name: 'Studio 버전으로 되돌리기' })
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '되돌리기' }));
    expect(
      (
        within(dialog).getByRole('button', {
          name: '취소',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () =>
      wait.resolve({
        featureId: 'morning-notice',
        path: 'x',
        before: 'modified',
        action: 'written',
      })
    );
  });
});

it('넘기기 확인 창의 취소', () => {
  const { rpc } = setup();
  fireEvent.click(screen.getByRole('button', { name: '코드로 넘기기' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: '취소' })
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(rpc.paramsOf('studio.eject')).toEqual([]);
});
