import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Drawer,
  Modal,
  ModalSaveFooter,
  useUnsavedCloseGuard,
} from '@iris-box/ui/components';

afterEach(cleanup);

describe('Modal', () => {
  it('닫혀 있으면 그리지 않는다', () => {
    render(
      <Modal open={false} onClose={() => undefined} title="x">
        본문
      </Modal>
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('dialog + aria-modal, 제목 · 설명 연결, 머리의 닫기, 아래 줄', () => {
    const onClose = vi.fn();
    render(
      <Modal
        open
        onClose={onClose}
        title="되돌리기"
        subtitle="파일"
        meta={<span>뱃지</span>}
        footer={<button type="button">확인</button>}
        size="sm"
        closeLabel="그만"
      >
        본문
      </Modal>
    );
    const dialog = screen.getByRole('dialog', { name: '되돌리기' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toBe('dj-modal dj-modal-sm');
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby') as string)
        ?.textContent
    ).toBe('파일');
    expect(dialog.parentElement?.className).toBe('dj-overlay');
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(
      screen.getByRole('button', { name: '확인' }).parentElement?.className
    ).toBe('dj-modal-foot');
    expect(document.activeElement).toBe(dialog);
    fireEvent.click(screen.getByRole('button', { name: '그만' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('기본 크기는 md, 설명이 없으면 aria-describedby도 없다', () => {
    render(
      <Modal open onClose={() => undefined} title="t">
        b
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toBe('dj-modal dj-modal-md');
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(dialog.querySelector('.dj-modal-foot')).toBeNull();
  });

  it('Esc · 바깥 누르기로 닫힌다 (창 안을 누르면 남는다)', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="t">
        안
      </Modal>
    );
    fireEvent.click(screen.getByText('안'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('dj-overlay'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('dismissible=false면 Esc · 바깥으로 닫히지 않는다', () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="t" dismissible={false}>
        안
      </Modal>
    );
    fireEvent.click(screen.getByTestId('dj-overlay'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Tab은 창 안에서 돈다 (앞 · 뒤)', () => {
    render(
      <Modal
        open
        onClose={() => undefined}
        title="t"
        footer={<button type="button">저장</button>}
      >
        <input aria-label="이름" />
      </Modal>
    );
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: '닫기' });
    const input = screen.getByLabelText('이름');
    const save = screen.getByRole('button', { name: '저장' });
    // 창 자신에 포커스가 있을 때 Shift+Tab → 마지막
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
    // 가운데에서는 브라우저에 맡긴다
    input.focus();
    const event = fireEvent.keyDown(input, { key: 'Tab' });
    expect(event).toBe(true);
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(input);
  });

  it('열 때 먼저 포커스할 곳을 받고, 닫으면 연 곳으로 돌려준다', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      const keep = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            열기
          </button>
          <Modal
            open={open}
            onClose={() => setOpen(false)}
            title="t"
            initialFocusRef={keep}
            footer={
              <button type="button" ref={keep}>
                취소
              </button>
            }
          >
            b
          </Modal>
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: '열기' });
    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '취소' })
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('연 곳이 사라졌으면 포커스를 돌려주지 않는다', () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          {open ? null : (
            <button type="button" onClick={() => setOpen(true)}>
              열기
            </button>
          )}
          <Modal open={open} onClose={() => setOpen(false)} title="t">
            b
          </Modal>
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole('button', { name: '열기' });
    opener.focus();
    fireEvent.click(opener);
    expect(opener.isConnected).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('Drawer', () => {
  it('오른쪽 서랍: 기본 lg, 덮개도 서랍용', () => {
    render(
      <Drawer open onClose={() => undefined} title="인사">
        b
      </Drawer>
    );
    const dialog = screen.getByRole('dialog', { name: '인사' });
    expect(dialog.className).toBe('dj-modal dj-modal-lg dj-drawer');
    expect(dialog.parentElement?.className).toBe(
      'dj-overlay dj-overlay-drawer'
    );
    cleanup();
    render(
      <Drawer open={false} onClose={() => undefined} title="x">
        b
      </Drawer>
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('겹친 창에서 Esc는 맨 위 것만 닫는다', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <Drawer open onClose={outer} title="서랍">
        <Modal open onClose={inner} title="확인">
          b
        </Modal>
      </Drawer>
    );
    fireEvent.keyDown(screen.getByRole('dialog', { name: '확인' }), {
      key: 'Escape',
    });
    expect(inner).toHaveBeenCalledOnce();
    expect(outer).not.toHaveBeenCalled();
  });
});

describe('useUnsavedCloseGuard', () => {
  it('바뀐 것이 없으면 바로 닫는다', () => {
    const onClose = vi.fn();
    const { result } = renderHook(() => useUnsavedCloseGuard(false, onClose));
    act(() => result.current.requestClose());
    expect(onClose).toHaveBeenCalledOnce();
  });

  function Host({
    onClose,
    text,
  }: {
    onClose: () => void;
    text?: Parameters<typeof useUnsavedCloseGuard>[2];
  }) {
    const guard = useUnsavedCloseGuard(true, onClose, text);
    return (
      <>
        <button type="button" onClick={guard.requestClose}>
          닫기 요청
        </button>
        {guard.confirmNode}
      </>
    );
  }

  it('바뀐 것이 있으면 묻는다 — 기본 포커스는 "계속 고치기"', () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: '닫기 요청' }));
    const dialog = screen.getByRole('dialog', {
      name: '저장하지 않은 변경 사항이 있습니다',
    });
    expect(dialog.className).toContain('dj-modal-sm');
    expect(
      screen.getByText('지금 닫으면 변경한 내용이 사라집니다.')
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '계속 편집' })
    );
    fireEvent.click(screen.getByRole('button', { name: '계속 편집' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '닫기 요청' }));
    fireEvent.click(screen.getByRole('button', { name: '저장하지 않고 닫기' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('문구를 바꿀 수 있고 Esc는 묻는 창만 닫는다', () => {
    const onClose = vi.fn();
    render(
      <Host
        onClose={onClose}
        text={{
          title: '그만둘까요',
          message: '사라집니다',
          confirmLabel: '버리기',
          cancelLabel: '돌아가기',
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '닫기 요청' }));
    expect(screen.getByRole('dialog', { name: '그만둘까요' })).toBeTruthy();
    expect(screen.getByText('사라집니다')).toBeTruthy();
    expect(screen.getByRole('button', { name: '버리기' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: '돌아가기' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ModalSaveFooter', () => {
  it('바뀐 것이 없으면 저장을 누를 수 없다', () => {
    render(
      <ModalSaveFooter dirty={false} saving={false} onSave={() => undefined} />
    );
    expect(screen.getByText('변경 사항 없음').getAttribute('aria-live')).toBe(
      'polite'
    );
    const save = screen.getByRole('button', { name: '저장' });
    expect(save.className).toBe('dj-btn dj-btn-ink');
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '취소' })).toBeNull();
  });

  it('바뀐 것이 있으면 저장, 취소는 선 버튼', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <ModalSaveFooter
        dirty
        saving={false}
        onSave={onSave}
        onCancel={onCancel}
        cancelLabel="그만"
        label="적용"
      />
    );
    expect(screen.getByText('저장하지 않은 변경 사항 있음')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '적용' }));
    fireEvent.click(screen.getByRole('button', { name: '그만' }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '그만' }).className).toBe(
      'dj-btn dj-btn-line'
    );
  });

  it('저장 중 · 오류 · 꺼짐', () => {
    render(
      <ModalSaveFooter
        dirty
        saving
        onSave={() => undefined}
        status="저장하지 못했습니다"
        error
      />
    );
    const save = screen.getByRole('button', { name: '저장 중' });
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByText('저장하지 못했습니다').getAttribute('data-error')
    ).toBe('true');
    cleanup();
    render(
      <ModalSaveFooter dirty saving={false} onSave={() => undefined} disabled />
    );
    expect(
      screen.getByRole('button', { name: '저장' }).hasAttribute('disabled')
    ).toBe(true);
    expect(
      screen
        .getByText('저장하지 않은 변경 사항 있음')
        .hasAttribute('data-error')
    ).toBe(false);
  });
});
