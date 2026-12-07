// vm 방식의 제어 채널 칸 (처음 설정의 점검 단계, 설정 → 실행 방식). Windows 에서만 보인다.
// Windows 에서는 앱이 VM 을 다루는 통로(QMP·게스트 에이전트)를 인증 없는 127.0.0.1 TCP 포트로 열어야 한다 —
// 같은 PC 의 다른 사용자도 그 포트로 VM 을 조종할 수 있으므로, 사용자가 위험을 읽고 "나 혼자 쓴다"를 체크해야 켠다.
// 고른 값은 백엔드가 이 앱의 설정(<설정 폴더>/.env)에 남긴다. 사용자가 파일을 열거나 명령을 칠 일은 없다.
import type { RpcClient } from '@iris-box/contract';
import { Card } from '@iris-box/ui';
import { Checkbox } from '@iris-box/ui/components';
import type { ReactNode } from 'react';
import { CONTROL } from './copy.ts';
import { ErrorLine, LoadError, StateTag } from './parts.tsx';
import { useAction, useCall } from './rpc.ts';

export function ControlChannelPanel({
  client,
  onChanged,
  frame = (panel) => panel,
}: {
  client: RpcClient | undefined;
  /** 허용을 바꾼 뒤 — 점검(runtime.probe)을 다시 하게 */
  onChanged?: () => void;
  /** 보일 때만 두르는 틀 (설정 화면의 줄). 이 운영체제에서 필요 없으면 틀도 그리지 않는다 */
  frame?: (panel: ReactNode) => ReactNode;
}) {
  const status = useCall(client, 'runtime.controlChannel', {});
  const action = useAction();
  // 불러오는 동안·필요 없는 운영체제(유닉스 소켓)·이 기능이 없는 백엔드에서는 아무것도 그리지 않는다
  if (status.load.state === 'loading') return null;
  if (status.load.state === 'error') {
    if (status.load.notImplemented) return null;
    return frame(<LoadError load={status.load} onRetry={status.reload} />);
  }
  const { required, allowed } = status.load.data;
  if (!required) return null;

  const choose = async (next: boolean) => {
    const result = await action.run(() =>
      (client as RpcClient).call('runtime.setControlChannel', {
        allowed: next,
      })
    );
    if (!result) return;
    status.set(result);
    onChanged?.();
  };

  return frame(
    <Card className="dj-pad" data-testid="control-channel">
      <div className="dj-stack">
        <p className="dj-row">
          <span className="dj-mono">{CONTROL.title}</span>
          <StateTag
            value={allowed ? CONTROL.on : CONTROL.off}
            data-testid="control-state"
          />
        </p>
        <p className="dj-note">{CONTROL.lead}</p>
        <p>{CONTROL.risk}</p>
        <Checkbox
          checked={allowed}
          disabled={action.busy}
          onChange={(next) => void choose(next)}
        >
          {CONTROL.consent}
        </Checkbox>
        <p className="dj-note" aria-live="polite">
          {action.busy
            ? CONTROL.saving
            : allowed
              ? CONTROL.onNote
              : CONTROL.offNote}
        </p>
        {action.error ? <ErrorLine message={action.error} /> : null}
      </div>
    </Card>
  );
}
