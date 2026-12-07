// 실행 화면들이 함께 쓰는 작은 조각: 상태 태그, 오류 한 줄, 로그 창, 지원 현황 표.
import type { RpcClient } from '@iris-box/contract';
import { Button } from '@iris-box/ui';
import { Modal, Table } from '@iris-box/ui/components';
import { useState, type ReactNode } from 'react';
import {
  COMMON,
  SETUP,
  SUPPORT_MATRIX,
  SUPPORT_TONE,
  type TagText,
} from './copy.ts';
import { StatusIcon, ToneTag } from '../icons.tsx';
import { useEvent } from './rpc.ts';

/** 표의 값 하나를 태그로. 색만으로 알리지 않도록 글자가 늘 함께 있다 (상태색이면 앞에 아이콘) */
export function StateTag({
  value,
  ...rest
}: {
  value: TagText;
  'data-testid'?: string;
}) {
  return <ToneTag tone={value.tone} text={value.text} {...rest} />;
}

/** 글자 없이 아이콘만 두는 상태 (점검 결과 · 완료 표시). 뜻은 화면 낭독기 이름과 툴팁으로 */
export function StateIcon({ value }: { value: TagText }) {
  return <StatusIcon tone={value.tone} label={value.text} />;
}

/** 설정 단계 앞의 표시: 끝난 단계는 체크, 지금 단계는 점, 남은 단계는 같은 너비의 빈 칸 (줄이 같은 자리에서 시작하게) */
export function StepMark({ done, now }: { done: boolean; now: boolean }) {
  if (done) return <StatusIcon tone="good" label={SETUP.stepDone} />;
  if (now) return <StatusIcon tone="neutral" label={SETUP.stepNow} />;
  return <span className="dj-icon-slot" aria-hidden="true" />;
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
      <StatusIcon tone="bad" label={COMMON.error} />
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
                <ToneTag tone={SUPPORT_TONE[row.status]} text={row.status} />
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
