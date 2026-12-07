// 실행 화면들이 함께 쓰는 작은 조각: 상태 태그, 오류 한 줄, 로그 창, 지원 현황 표.
import type { RpcClient } from '@iris-box/contract';
import { Button, Tag } from '@iris-box/ui';
import { Modal, Table } from '@iris-box/ui/components';
import { useState, type ReactNode } from 'react';
import {
  COMMON,
  SETUP,
  SUPPORT_MATRIX,
  SUPPORT_TONE,
  type TagText,
} from './copy.ts';
import { useEvent } from './rpc.ts';

/** 표의 값 하나를 태그로. 색만으로 알리지 않도록 글자가 늘 함께 있다 */
export function StateTag({
  value,
  ...rest
}: {
  value: TagText;
  'data-testid'?: string;
}) {
  return (
    <Tag tone={value.tone} {...rest}>
      {value.text}
    </Tag>
  );
}

/** 그 자리의 오류: 빨간 태그 + 한 줄 + 할 수 있는 일. 화면 전체를 바꾸지 않는다 */
export function ErrorLine({
  message,
  onRetry,
  retryLabel = COMMON.retry,
  extra,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  extra?: ReactNode;
}) {
  return (
    <div role="alert" className="dj-row">
      <Tag tone="bad">오류</Tag>
      <span className="dj-note">{message}</span>
      {onRetry ? (
        <Button size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
      {extra}
    </div>
  );
}

/**
 * 불러오기 실패. 이 판의 백엔드에 아직 없는 기능(not-implemented)이면 오류가 아니라 안내 한 줄로 —
 * 사용자가 다시 시도해서 고칠 수 있는 일이 아니다.
 */
export function LoadError({
  load,
  onRetry,
}: {
  load: { message: string; notImplemented: boolean };
  onRetry: () => void;
}) {
  if (load.notImplemented) {
    return (
      <p className="dj-note" role="status">
        {load.message}
      </p>
    );
  }
  return <ErrorLine message={load.message} onRetry={onRetry} />;
}

/** 백엔드와 아직 이어지지 않았을 때 (앱 밖이면 unavailable) */
export function WaitingNote({ unavailable }: { unavailable?: boolean }) {
  return (
    <p className="dj-note" role="status">
      {unavailable ? COMMON.unavailable : COMMON.waiting}
    </p>
  );
}

export type LogSource = 'iris-ex' | 'android' | 'vm';

const LOG_LIMIT = 200;

/** 런타임 로그 창. 줄은 신뢰할 수 없는 글이므로 글자로만 그린다 (백엔드가 비밀값을 이미 가렸다) */
export function LogModal({
  client,
  source,
  onClose,
}: {
  client: RpcClient | undefined;
  source: LogSource;
  onClose: () => void;
}) {
  const [lines, setLines] = useState<string[]>([]);
  useEvent(client, 'runtime.log', { source }, ({ line }) =>
    setLines((old) => [...old, line].slice(-LOG_LIMIT))
  );
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={COMMON.showLog}
      subtitle={<span className="dj-mono">{source}</span>}
      closeLabel={COMMON.close}
    >
      <div aria-live="polite" className="dj-stack">
        {lines.length === 0 ? (
          <p className="dj-note">{COMMON.logEmpty}</p>
        ) : (
          <ol className="dj-block-list dj-mono" aria-label={COMMON.showLog}>
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ol>
        )}
      </div>
    </Modal>
  );
}

/** "로그 보기" 단추와 그 창 */
export function LogButton({
  client,
  source,
}: {
  client: RpcClient | undefined;
  source: LogSource;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {COMMON.showLog}
      </Button>
      {open ? (
        <LogModal
          client={client}
          source={source}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** 운영체제 · 방식별 확인 현황 (docs/VERIFICATION.md) */
export function SupportMatrix() {
  return (
    <div className="dj-stack">
      <Table
        caption={SETUP.check.matrixCaption}
        rows={SUPPORT_MATRIX}
        rowKey={(row) => `${row.os} ${row.driver}`}
        columns={[
          { key: 'os', header: SETUP.check.colOs, render: (row) => row.os },
          {
            key: 'driver',
            header: SETUP.check.colDriver,
            render: (row) => row.driver,
          },
          {
            key: 'status',
            header: SETUP.check.colStatus,
            render: (row) => (
              <span className="dj-row">
                <Tag tone={SUPPORT_TONE[row.status]}>{row.status}</Tag>
                <span className="dj-note">{row.note}</span>
              </span>
            ),
          },
        ]}
      />
      <p className="dj-note">{SETUP.check.matrixNote}</p>
    </div>
  );
}
