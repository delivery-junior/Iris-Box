// 오류 자리 — 그 자리에 dj-tag-bad + 무슨 일인지 한 문장 + 할 수 있는 일. 화면 전체를 오류로 바꾸지 않는다.
import { Button } from '@iris-box/ui';
import type { ReactNode } from 'react';
import { ToneTag } from '../icons.tsx';
import { COMMON } from './copy.ts';

export function ErrorBlock({
  title,
  message,
  onRetry,
  extra,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
  /** 다시 시도 옆의 다른 버튼 (로그 보기 등) */
  extra?: ReactNode;
}) {
  return (
    <div className="dj-card dj-pad" role="alert">
      <p className="dj-inline">
        <ToneTag tone="bad" text={title} />
        <span className="dj-note">{message}</span>
      </p>
      {onRetry || extra ? (
        <div className="dj-row">
          {onRetry ? (
            <Button onClick={onRetry}>
              <span>{COMMON.retry}</span>
            </Button>
          ) : null}
          {extra}
        </div>
      ) : null}
    </div>
  );
}
