// 되돌리기 · 코드로 넘기기 · 지우기 · 시험 전송 같은 되돌릴 수 없는 일 앞의 확인 창 (가운데 sm).
// 버튼 글자는 동사 그대로, 취소가 기본 포커스다 (docs/STUDIO.md 화면 7).
import { Button } from '@iris-box/ui';
import { Modal } from '@iris-box/ui/components';
import { useRef, type ReactNode } from 'react';
import { COMMON } from './copy.ts';

export function ConfirmDialog({
  title,
  confirmLabel,
  busy = false,
  disabled = false,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  busy?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      open
      size="sm"
      title={title}
      onClose={onClose}
      dismissible={!busy}
      initialFocusRef={cancelRef}
      footer={
        <>
          <button
            ref={cancelRef}
            type="button"
            className="dj-btn dj-btn-line"
            onClick={onClose}
            disabled={busy}
          >
            <span>{COMMON.cancel}</span>
          </button>
          <Button
            variant="ink"
            onClick={onConfirm}
            disabled={busy || disabled}
            aria-busy={busy || undefined}
          >
            <span>{confirmLabel}</span>
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
