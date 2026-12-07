// 모달 · 서랍 — kochat-web DjModal 과 같은 모양.
// 가운데 창: 위 3px 잉크 선 + 제목 + 오른쪽 "닫기", 길면 본문만 스크롤, 아래 저장 줄.
// 서랍: 오른쪽 끝에 붙어 위아래로 꽉 차고 왼쪽 3px 잉크 선 (dj-drawer-sm/md/lg/xl = 30/36/48/64rem).
// 접근성: role="dialog" + aria-modal, 열리면 포커스를 안에 가두고(Tab 이 돈다) 닫히면 연 곳으로 돌려준다. Esc 로 닫는다.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from './util.ts';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  /** 닫기 단추 · Esc · 바깥 누르기 */
  onClose: () => void;
  title: ReactNode;
  /** 제목 아래 한 줄 설명 */
  subtitle?: ReactNode;
  /** 제목 옆 뱃지 (SaveStateTag 등) */
  meta?: ReactNode;
  /** 아래 동작 줄. 닫기는 머리에 있으므로 다시 넣지 않는다 */
  footer?: ReactNode;
  size?: ModalSize;
  /** false 면 바깥 누르기 · Esc 로 닫히지 않는다 (작업 중일 때) */
  dismissible?: boolean;
  /** 열렸을 때 먼저 포커스할 곳 (확인 창의 "취소" 등). 없으면 창 자신 */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** 닫기 단추 글자 */
  closeLabel?: string;
  children: ReactNode;
}

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function ModalFrame({
  variant,
  onClose,
  title,
  subtitle,
  meta,
  footer,
  size = variant === 'drawer' ? 'lg' : 'md',
  dismissible = true,
  initialFocusRef,
  closeLabel = '닫기',
  children,
}: Omit<ModalProps, 'open'> & { variant: 'center' | 'drawer' }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const subtitleId = useId();

  // 열 때 포커스를 안으로, 닫을 때 연 곳으로 (열린 동안 한 번만 — 처음 받은 값을 쓴다)
  const initialFocus = useRef(initialFocusRef);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement;
    (
      initialFocus.current?.current ?? (panelRef.current as HTMLElement)
    ).focus();
    return () => {
      if (opener.isConnected) opener.focus();
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      // 겹친 창(저장 전 확인 등)이면 맨 위 것만 닫는다
      event.stopPropagation();
      if (dismissible) onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    event.stopPropagation();
    // 닫기 단추가 늘 있으므로 포커스할 곳은 하나 이상이다
    const panel = panelRef.current as HTMLDivElement;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0] as HTMLElement;
    const last = items[items.length - 1] as HTMLElement;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      className={cx('dj-overlay', variant === 'drawer' && 'dj-overlay-drawer')}
      data-testid="dj-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx(
          'dj-modal',
          `dj-modal-${size}`,
          variant === 'drawer' && 'dj-drawer'
        )}
      >
        <div className="dj-modal-head">
          <div>
            <div className="dj-modal-titles">
              <h2 className="dj-modal-title" id={titleId}>
                {title}
              </h2>
              {meta}
            </div>
            {subtitle ? (
              <p className="dj-modal-subtitle" id={subtitleId}>
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="dj-btn dj-btn-line dj-btn-sm"
          >
            {closeLabel}
          </button>
        </div>
        <div className="dj-modal-body">{children}</div>
        {footer ? <div className="dj-modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}

/** 가운데 창 (확인 · 짧은 입력). 크기 sm 28rem · md 32rem · lg 42rem · xl 56rem */
export function Modal({ open, ...rest }: ModalProps) {
  return open ? <ModalFrame {...rest} variant="center" /> : null;
}

/** 오른쪽 서랍 (기능 편집 등 긴 편집). 크기 sm 30rem · md 36rem · lg 48rem · xl 64rem */
export function Drawer({ open, ...rest }: ModalProps) {
  return open ? <ModalFrame {...rest} variant="drawer" /> : null;
}

export interface UnsavedGuardText {
  /** 묻는 창 제목 (기본 "저장하지 않은 변경이 있습니다") */
  title?: string;
  /** 본문 (기본 "지금 닫으면 바꾼 내용이 사라집니다.") */
  message?: string;
  /** 버리고 닫는 단추 (기본 "저장하지 않고 닫기") */
  confirmLabel?: string;
  /** 돌아가는 단추 (기본 "계속 고치기") — 기본 포커스 */
  cancelLabel?: string;
}

/**
 * 저장 전 닫기 막기. dirty 이면 닫기 전에 가운데 작은 창으로 묻는다.
 * 돌려받은 requestClose 를 모달의 onClose 로, confirmNode 를 화면 어딘가에 그린다.
 */
export function useUnsavedCloseGuard(
  dirty: boolean,
  onClose: () => void,
  text: UnsavedGuardText = {}
): { requestClose: () => void; confirmNode: ReactNode } {
  const [asking, setAsking] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  const requestClose = useCallback(() => {
    if (dirty) setAsking(true);
    else onClose();
  }, [dirty, onClose]);

  const confirmNode = (
    <Modal
      open={asking}
      onClose={() => setAsking(false)}
      title={text.title ?? '저장하지 않은 변경 사항이 있습니다'}
      size="sm"
      initialFocusRef={keepRef}
      footer={
        <>
          <button
            ref={keepRef}
            type="button"
            className="dj-btn dj-btn-line"
            onClick={() => setAsking(false)}
          >
            {text.cancelLabel ?? '계속 편집'}
          </button>
          <button
            type="button"
            className="dj-btn dj-btn-ink"
            onClick={() => {
              setAsking(false);
              onClose();
            }}
          >
            {text.confirmLabel ?? '저장하지 않고 닫기'}
          </button>
        </>
      }
    >
      <p className="dj-note">
        {text.message ?? '지금 닫으면 변경한 내용이 사라집니다.'}
      </p>
    </Modal>
  );

  return { requestClose, confirmNode };
}

export interface ModalSaveFooterProps {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  /** 저장 단추 글자 (기본 "저장") */
  label?: string;
  /** 왼쪽 작은 안내. 없으면 바뀐 것이 있는지 적는다 */
  status?: ReactNode;
  /** 왼쪽 안내를 오류(빨간 글자)로 */
  error?: boolean;
  /** 취소 단추 (선 버튼). 없으면 그리지 않는다 */
  onCancel?: () => void;
  cancelLabel?: string;
  disabled?: boolean;
}

/** 저장 줄: 왼쪽 상태 글(aria-live) + 오른쪽 [취소] [저장(잉크)] */
export function ModalSaveFooter({
  dirty,
  saving,
  onSave,
  label = '저장',
  status,
  error = false,
  onCancel,
  cancelLabel = '취소',
  disabled = false,
}: ModalSaveFooterProps) {
  return (
    <div className="dj-savebar">
      <span
        className="dj-savebar-status"
        data-error={error || undefined}
        aria-live="polite"
      >
        {status ?? (dirty ? '저장하지 않은 변경 사항 있음' : '변경 사항 없음')}
      </span>
      <span className="dj-savebar-actions">
        {onCancel ? (
          <button
            type="button"
            className="dj-btn dj-btn-line"
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
        ) : null}
        <button
          type="button"
          className="dj-btn dj-btn-ink"
          onClick={onSave}
          disabled={!dirty || saving || disabled}
          aria-busy={saving || undefined}
        >
          <span>{saving ? '저장 중' : label}</span>
        </button>
      </span>
    </div>
  );
}
