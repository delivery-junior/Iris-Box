// 가상화 가속 칸 (처음 설정의 점검 단계, 설정 → 실행 방식).
// 쓸 수 있는지와 까닭을 보이고, Windows 에서 기능이 꺼져 있으면 "가속 켜기" 단추 하나로 켠다 — 운영체제가 관리자 권한 창(UAC)을 띄운다.
// 단추로 켜지 못했거나(UAC 거절·실패) 앱이 켤 수 없는 일이면, 그대로 붙여 넣을 명령과 복사 단추, 어디서 실행하는지를 보인다.
// 컴퓨터를 다시 시작하는 단추는 두지 않는다: 다른 프로그램의 저장하지 않은 작업까지 닫게 되므로 사용자가 직접 한다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card, Kicker } from '@iris-box/ui';
import { SkelCard, SkelGroup } from '@iris-box/ui/components';
import { useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { ACCEL } from './copy.ts';
import { ErrorLine, LoadError, StateTag } from './parts.tsx';
import { useAction, useCall } from './rpc.ts';

type Status = MethodOutput<'runtime.accelerator'>;
type Manual = NonNullable<Status['manual']>;

/**
 * 글을 클립보드에 넣는다. 먼저 navigator.clipboard, 안 되면(권한 거절 — 앱은 화면의 권한 요청을 모두 거절한다)
 * 숨긴 글 칸을 골라 execCommand('copy'). 둘 다 안 되면 false.
 */
export async function copyText(
  text: string,
  doc: Document = document
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'dj-sr-only';
    doc.body.append(area);
    area.select();
    try {
      return doc.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

/** 붙여 넣을 명령 한 줄과 복사 단추, 어디서 실행하는지 */
export function ManualSteps({
  manual,
  copy = copyText,
}: {
  manual: Manual;
  copy?: (text: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="dj-stack" data-testid="accel-manual">
      <Kicker>{ACCEL.manualTitle}</Kicker>
      <ol className="dj-block-list">
        {ACCEL.steps[manual.shell].map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <Card muted className="dj-pad">
        <p className="dj-row">
          <code className="dj-mono" data-testid="accel-command">
            {manual.command}
          </code>
          <Button
            size="sm"
            onClick={() => void copy(manual.command).then(setCopied)}
          >
            {copied === true ? ACCEL.copied : ACCEL.copy}
          </Button>
        </p>
      </Card>
      {copied === false ? (
        <p className="dj-note" role="status">
          {ACCEL.copyFailed}
        </p>
      ) : null}
    </div>
  );
}

export function AcceleratorPanel({
  client,
  copy,
  onChanged,
}: {
  client: RpcClient | undefined;
  /** 클립보드 (테스트용) */
  copy?: (text: string) => Promise<boolean>;
  /** 다시 시작 없이 바로 쓸 수 있게 됐을 때 — 처음 설정의 점검(드라이버 고르기)도 다시 하게 */
  onChanged?: () => void;
}) {
  const status = useCall(client, 'runtime.accelerator', {});
  const enable = useAction();
  /** 켜기 결과: 다시 시작 필요 · 이미 쓸 수 있음 */
  const [enabled, setEnabled] = useState<'reboot' | 'already' | null>(null);

  if (status.load.state === 'loading')
    return (
      <SkelGroup>
        <SkelCard lines={2} />
      </SkelGroup>
    );
  if (status.load.state === 'error')
    return <LoadError load={status.load} onRetry={status.reload} />;

  // 방금 켜서 다시 시작을 기다리면, 켜기 전의 "꺼짐" 표시와 까닭 대신 다시 시작 필요만 보인다
  const s: Status =
    enabled === 'reboot'
      ? { ...status.load.data, reason: 'reboot' }
      : status.load.data;
  const rebootPending = enabled === 'reboot' || s.reason === 'reboot';
  const failed = enable.error !== null;
  const turnOn = async () => {
    setEnabled(null);
    const result = await enable.run(() =>
      (client as RpcClient).call('runtime.enableAccelerator', {
        confirm: true,
      })
    );
    if (!result) return;
    if (result.rebootRequired) setEnabled('reboot');
    else {
      setEnabled('already');
      status.reload();
      onChanged?.();
    }
  };
  // 앱이 켤 수 없는 일(예: Linux 의 kvm 그룹)은 처음부터, 앱이 켤 수 있는 일은 단추가 실패한 뒤에 손으로 하는 방법을 보인다
  const showManual =
    s.manual !== undefined && !rebootPending && (failed || !s.canEnable);

  return (
    <Card className="dj-pad" data-testid="accelerator">
      <div className="dj-stack">
        <p className="dj-row">
          <span className="dj-mono">{ACCEL.title}</span>
          <StateTag value={ACCEL.tag(s)} data-testid="accel-state" />
          <span className="dj-note">{s.label}</span>
        </p>
        {enabled === 'reboot' ? null : <p className="dj-note">{s.detail}</p>}
        {s.slow ? <p className="dj-note">{ACCEL.slow}</p> : null}
        {s.resign ? <p className="dj-note">{ACCEL.resign}</p> : null}
        {rebootPending ? (
          <div role="status" className="dj-row" data-testid="accel-reboot">
            <ToneTag tone="warn" text={ACCEL.rebootTitle} />
            <span>{ACCEL.reboot}</span>
          </div>
        ) : null}
        {enabled === 'already' ? <p role="status">{ACCEL.already}</p> : null}
        {s.canEnable && !rebootPending ? (
          <>
            <p className="dj-note">
              {enable.busy ? ACCEL.enabling : ACCEL.enableNote}
            </p>
            <div className="dj-row">
              <Button
                variant="ink"
                disabled={enable.busy || !client}
                onClick={() => void turnOn()}
              >
                {ACCEL.enable}
              </Button>
            </div>
          </>
        ) : null}
        {enable.error ? <ErrorLine message={enable.error} /> : null}
        {showManual ? (
          <>
            {failed ? <p className="dj-note">{ACCEL.manualLead}</p> : null}
            <ManualSteps manual={s.manual as Manual} copy={copy} />
          </>
        ) : null}
        <div className="dj-row">
          <Button size="sm" onClick={status.reload}>
            {ACCEL.recheck}
          </Button>
        </div>
      </div>
    </Card>
  );
}
