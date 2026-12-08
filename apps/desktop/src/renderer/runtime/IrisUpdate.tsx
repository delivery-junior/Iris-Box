// Iris-EX 업데이트: 홈의 알림(새 버전 · 실행 중인 버전이 다음에 쓸 버전과 다름)과 설정의 "Iris-EX 업데이트" 칸.
// 업데이트·다시 시작은 봇을 잠시 중지시키므로 늘 확인 창을 거친다 (계약의 confirm: true).
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card } from '@iris-box/ui';
import {
  Modal,
  SettingRow,
  SettingSection,
  SettingSegment,
} from '@iris-box/ui/components';
import { useRef, useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { COMMON, IRIS_UPDATE } from './copy.ts';
import { ErrorLine, LoadError } from './parts.tsx';
import { useAction, useCall, useEvent, type CallState } from './rpc.ts';

type IrisUpdateState = MethodOutput<'runtime.irisExUpdate'>;
type Status = MethodOutput<'runtime.status'>;

/** 업데이트 상태를 읽고 바뀌면 받는다 */
function useIrisUpdate(
  client: RpcClient | undefined
): CallState<IrisUpdateState> {
  const state = useCall(client, 'runtime.irisExUpdate', {});
  useEvent(client, 'runtime.irisExUpdateChanged', {}, state.set);
  return state;
}

/** 실행 중인 Iris-EX 의 판. 홈이 받은 최신 상태를 먼저 본다 (업데이트 상태의 running 은 그보다 늦을 수 있다) */
function runningVersion(
  data: IrisUpdateState,
  status: Status | undefined
): string | undefined {
  return status?.irisEx.version ?? data.running;
}

/** 실행 중인 Iris-EX 가 다음에 쓸 버전과 다른가 (안드로이드를 다시 시작하면 적용된다) */
export function needsRestart(
  data: IrisUpdateState,
  status: Status | undefined
): boolean {
  const running = runningVersion(data, status);
  return (
    status?.phase === 'ready' &&
    running !== undefined &&
    data.installed !== null &&
    running !== data.installed
  );
}

function ConfirmModal({
  title,
  lines,
  accept,
  onAccept,
  onClose,
}: {
  title: string;
  lines: string[];
  accept: string;
  onAccept: () => void;
  onClose: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      open
      size="sm"
      title={title}
      onClose={onClose}
      initialFocusRef={cancelRef}
      closeLabel={COMMON.close}
      footer={
        <>
          <button
            ref={cancelRef}
            type="button"
            className="dj-btn dj-btn-line"
            onClick={onClose}
          >
            {IRIS_UPDATE.cancel}
          </button>
          <Button variant="ink" onClick={onAccept}>
            {accept}
          </Button>
        </>
      }
    >
      {lines.map((line) => (
        <p key={line} className="dj-note">
          {line}
        </p>
      ))}
    </Modal>
  );
}

/**
 * 홈의 알림. 새 버전이 있거나, 실행 중인 버전이 다음에 쓸 버전과 다르거나, 누른 일이 실패했을 때만 그린다.
 * 이 판의 백엔드에 기능이 없으면(not-implemented) 그리지 않는다
 */
export function IrisUpdateNotice({
  client,
  status,
  onStatus,
}: {
  client: RpcClient | undefined;
  status: Status | undefined;
  onStatus: (next: Status) => void;
}) {
  const update = useIrisUpdate(client);
  const action = useAction();
  const [confirm, setConfirm] = useState<'update' | 'restart' | null>(null);
  if (update.load.state !== 'ok') return null;
  const data = update.load.data;
  const latest = data.latest;
  const restart = needsRestart(data, status);
  // 확인 실패(예: 오프라인)는 홈에 늘 띄우지 않는다 — 설정의 "Iris-EX 업데이트"에 보인다
  if (!latest && !restart && !action.error) return null;

  const run = (kind: 'update' | 'restart') => {
    setConfirm(null);
    void action.run(async () => {
      const api = client as RpcClient;
      if (kind === 'update') {
        update.set(
          await api.call('runtime.updateIrisEx', {
            confirm: true,
            version: (latest as NonNullable<typeof latest>).version,
          })
        );
      } else {
        onStatus(await api.call('runtime.restart', { confirm: true }));
      }
    });
  };

  return (
    <Card muted className="dj-pad" data-testid="iris-update">
      <div className="dj-stack">
        {latest ? (
          <>
            <p className="dj-row">
              <ToneTag tone="neutral" text={IRIS_UPDATE.title} />
              <strong data-testid="iris-update-latest">
                {IRIS_UPDATE.available(latest.version)}
              </strong>
              <Button
                variant="ink"
                size="sm"
                disabled={action.busy}
                onClick={() => {
                  setConfirm('update');
                }}
              >
                {action.busy ? IRIS_UPDATE.updating : IRIS_UPDATE.update}
              </Button>
            </p>
            {latest.major ? (
              <p className="dj-note">{IRIS_UPDATE.major}</p>
            ) : null}
          </>
        ) : null}
        {restart ? (
          <p className="dj-row">
            <span className="dj-note" data-testid="iris-update-mismatch">
              {IRIS_UPDATE.mismatch(
                runningVersion(data, status) as string,
                data.installed as string
              )}
            </span>
            <Button
              size="sm"
              disabled={action.busy}
              onClick={() => {
                setConfirm('restart');
              }}
            >
              {action.busy ? IRIS_UPDATE.restarting : IRIS_UPDATE.restart}
            </Button>
          </p>
        ) : null}
        {action.error ? <ErrorLine message={action.error} /> : null}
      </div>
      {confirm === 'update' && latest ? (
        <ConfirmModal
          title={IRIS_UPDATE.confirmTitle}
          lines={[
            IRIS_UPDATE.confirmLead(latest.version),
            IRIS_UPDATE.confirmRestart,
            ...(latest.major ? [IRIS_UPDATE.major] : []),
          ]}
          accept={IRIS_UPDATE.update}
          onAccept={() => {
            run('update');
          }}
          onClose={() => {
            setConfirm(null);
          }}
        />
      ) : null}
      {confirm === 'restart' ? (
        <ConfirmModal
          title={IRIS_UPDATE.restartTitle}
          lines={[IRIS_UPDATE.restartLead]}
          accept={IRIS_UPDATE.restart}
          onAccept={() => {
            run('restart');
          }}
          onClose={() => {
            setConfirm(null);
          }}
        />
      ) : null}
    </Card>
  );
}

/** 설정의 "Iris-EX 업데이트": 방식(알림만 · 자동), 실행 중·다음 시작·최신 버전, 다시 확인 */
export function IrisUpdateSection({
  client,
}: {
  client: RpcClient | undefined;
}) {
  const update = useIrisUpdate(client);
  const action = useAction();
  const data = update.load.state === 'ok' ? update.load.data : null;
  if (update.load.state === 'error' && update.load.notImplemented) return null;
  const choose = (mode: 'notify' | 'auto') => {
    void action
      .run(() =>
        (client as RpcClient).call('runtime.setIrisExUpdateMode', { mode })
      )
      .then((next) => {
        if (next) update.set(next);
      });
  };
  const recheck = () => {
    void action
      .run(() =>
        (client as RpcClient).call('runtime.irisExUpdate', { refresh: true })
      )
      .then((next) => {
        if (next) update.set(next);
      });
  };
  const latestText = (state: IrisUpdateState): string => {
    if (state.latest) return state.latest.version;
    if (!state.checks || state.error) return IRIS_UPDATE.notChecked;
    return IRIS_UPDATE.upToDate;
  };
  return (
    <SettingSection
      title={IRIS_UPDATE.section}
      description={IRIS_UPDATE.sectionDescription}
      action={
        <Button
          size="sm"
          disabled={
            !data || !data.checks || data.installed === null || action.busy
          }
          onClick={recheck}
        >
          {IRIS_UPDATE.recheck}
        </Button>
      }
    >
      {update.load.state === 'error' ? (
        <LoadError load={update.load} onRetry={update.reload} />
      ) : null}
      {data ? (
        <>
          <SettingRow
            title={IRIS_UPDATE.modeRow}
            description={action.error ?? IRIS_UPDATE.modeDescription}
            layout="stack"
          >
            <SettingSegment
              label={IRIS_UPDATE.modeLabel}
              value={data.mode}
              onChange={choose}
              options={[
                { value: 'notify', label: IRIS_UPDATE.modeNotify },
                { value: 'auto', label: IRIS_UPDATE.modeAuto },
              ]}
            />
          </SettingRow>
          <SettingRow title={IRIS_UPDATE.running}>
            <span className="dj-num" data-testid="iris-running">
              {data.running ?? COMMON.none}
            </span>
          </SettingRow>
          <SettingRow
            title={IRIS_UPDATE.installed}
            description={
              data.installed === null ? IRIS_UPDATE.ownDescription : undefined
            }
          >
            <span className="dj-num" data-testid="iris-installed">
              {data.installed ?? IRIS_UPDATE.own}
            </span>
          </SettingRow>
          <SettingRow
            title={IRIS_UPDATE.latest}
            description={data.checks ? data.error : IRIS_UPDATE.checksOff}
          >
            <span className="dj-num" data-testid="iris-latest">
              {latestText(data)}
            </span>
          </SettingRow>
        </>
      ) : null}
    </SettingSection>
  );
}
