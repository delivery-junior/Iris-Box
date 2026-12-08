// 카카오톡 설치·버전 변경 (초기 설정 5단계와 설정 화면이 함께 쓴다).
// 파일 선택 → 무엇이 바뀌는지 확인(runtime.inspectKakaoTalk: 현재 설치된 버전 → 선택한 파일의 버전) → 설치.
// 낮은 버전이거나 서명이 달라 삭제 후 다시 설치해야 하면 확인 창을 띄운다 (데이터가 지워져 다시 로그인해야 한다).
// 고른 파일의 표(grant)는 확인을 기다리는 동안 백엔드에 남아 있어, 같은 표로 다시 부른다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button } from '@iris-box/ui';
import { SettingRow, SettingSection } from '@iris-box/ui/components';
import { useState } from 'react';
import { ConfirmDialog } from '../studio/ConfirmDialog.tsx';
import { SETUP } from './copy.ts';
import { ErrorLine } from './parts.tsx';
import { useAction, useEvent } from './rpc.ts';
import type { PickApk } from './Setup.tsx';

type Plan = MethodOutput<'runtime.inspectKakaoTalk'>;
export type KakaoInstallOutcome = MethodOutput<'runtime.installKakaoTalk'>;
/** 고른 파일의 표와 그 계획 */
type Chosen = { grants: string[]; plan: Plan };

const k = SETUP.kakao;

const versionText = (v: Plan['file']) =>
  v.versionName ? `${v.versionName} (${v.versionCode})` : `${v.versionCode}`;

/** 삭제 후 다시 설치해야 하는 까닭 */
function reasonText(reason: 'downgrade' | 'signature', plan: Plan): string {
  // 낮은 버전은 설치된 것이 있을 때만 나온다
  return reason === 'downgrade'
    ? k.reasonDowngrade(
        versionText(plan.installed as Plan['file']),
        versionText(plan.file)
      )
    : k.reasonSignature;
}

/** 선택한 파일로 무엇이 바뀌는지 */
function PlanView({ plan }: { plan: Plan }) {
  return (
    <div className="dj-stack" data-testid="kakao-plan">
      <p className="dj-note">
        {k.fileLine(
          versionText(plan.file),
          k.format[plan.format],
          plan.parts.length
        )}
      </p>
      <p className="dj-note">
        {k.installedLine(plan.installed ? versionText(plan.installed) : null)}
      </p>
      <p>{k.change[plan.change]}</p>
      {plan.skipped.length > 0 ? (
        <p className="dj-note">{k.skipped(plan.skipped.length)}</p>
      ) : null}
    </div>
  );
}

export function KakaoInstall({
  client,
  pick,
  onInstalled,
}: {
  client: RpcClient;
  pick: PickApk;
  onInstalled: (outcome: KakaoInstallOutcome) => void;
}) {
  const action = useAction();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  /** 삭제 후 다시 설치 확인 창: 까닭과 그 파일 */
  const [confirm, setConfirm] = useState<{
    reason: string;
    choice: Chosen;
  } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  useEvent(client, 'runtime.progress', action.busy ? {} : null, (p) => {
    setProgress(p.message);
  });

  const choose = async () => {
    setProgress(k.checking);
    const next = await action.run(async () => {
      const picked = await pick('apk');
      if ('canceled' in picked) return undefined;
      setChosen(null);
      const plan = await client.call('runtime.inspectKakaoTalk', {
        files: picked.grants,
      });
      return { grants: picked.grants, plan };
    });
    if (next) setChosen(next);
  };

  const install = async (choice: Chosen, reinstall: boolean) => {
    setConfirm(null);
    setProgress(null);
    const outcome = await action.run(() =>
      client.call('runtime.installKakaoTalk', {
        files: choice.grants,
        reinstall,
      })
    );
    if (!outcome) return;
    if (outcome.result === 'needsReinstall') {
      // needsReinstall 에는 늘 까닭이 있다 (계약에서는 다른 결과와 한 모양이라 선택 항목)
      setConfirm({
        reason: reasonText(
          outcome.reason as 'downgrade' | 'signature',
          outcome.plan
        ),
        choice,
      });
      return;
    }
    setChosen(null);
    onInstalled(outcome);
  };

  const downgrade = chosen?.plan.change === 'downgrade';
  return (
    <div className="dj-stack">
      {chosen ? <PlanView plan={chosen.plan} /> : null}
      {action.busy ? (
        <p className="dj-note" aria-live="polite">
          {progress ?? k.installing}
        </p>
      ) : null}
      {action.error ? <ErrorLine message={action.error} /> : null}
      <div className="dj-row">
        {chosen ? (
          <Button
            variant="ink"
            disabled={action.busy}
            onClick={() => {
              if (downgrade)
                setConfirm({
                  reason: reasonText('downgrade', chosen.plan),
                  choice: chosen,
                });
              else void install(chosen, false);
            }}
          >
            {downgrade ? k.reinstall : k.install}
          </Button>
        ) : null}
        <Button
          variant={chosen ? undefined : 'ink'}
          disabled={action.busy}
          onClick={() => void choose()}
        >
          {chosen ? k.repick : k.pick}
        </Button>
      </div>
      {confirm ? (
        <ConfirmDialog
          title={k.confirmTitle}
          confirmLabel={k.confirm}
          onConfirm={() => void install(confirm.choice, true)}
          onClose={() => {
            setConfirm(null);
          }}
        >
          <p>{confirm.reason}</p>
          <p>{k.confirmBody}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** 설정 화면의 "카카오톡": 초기 설정을 마친 뒤 버전을 변경할 때 */
export function KakaoSection({
  client,
  pick,
}: {
  client: RpcClient;
  pick: PickApk;
}) {
  const [done, setDone] = useState<string | null>(null);
  return (
    <SettingSection title={k.settingsTitle} description={k.settingsDescription}>
      <SettingRow title={k.pick} layout="block">
        {done !== null ? <p role="status">{done}</p> : null}
        <KakaoInstall
          client={client}
          pick={pick}
          onInstalled={(outcome) => {
            setDone(
              outcome.result === 'reinstalled'
                ? k.reinstalled
                : k.installed(outcome.status.kakaoTalk.version)
            );
          }}
        />
      </SettingRow>
    </SettingSection>
  );
}
