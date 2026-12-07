// 화면 1 — 처음 실행(설정 마법사). 왼쪽에 단계, 오른쪽에 지금 단계 (docs/STUDIO.md 7장 "화면 1",
// docs/ARCHITECTURE.md "처음 실행 흐름"). 단계는 건너뛸 수 없고, 끝난 단계는 다시 하지 않는다.
// 이미 다른 곳에서 Iris(-EX) 를 돌리는 사람은 2단계에서 "이미 있는 Iris 에 연결"을 골라 3~6단계 없이 끝낸다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card, Kicker, Tag } from '@iris-box/ui';
import { SkelCard, SkelGroup } from '@iris-box/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMMON, SETUP } from './copy.ts';
import { readDriverChoice, upParams } from './driver-choice.ts';
import { LoadError, WaitingNote } from './parts.tsx';
import { useCall } from './rpc.ts';
import {
  AndroidStep,
  CheckStep,
  DownloadStep,
  KakaoStep,
  LoginStep,
  NoticeStep,
  RemoteStep,
  VerifyStep,
  type UpRun,
} from './setup-steps.tsx';

type Status = MethodOutput<'runtime.status'>;

/** preload 의 irisBox.pick('apk'). 돌려받는 것은 경로가 아니라 표(grant) */
export type PickApk = (
  kind: 'apk'
) => Promise<{ grants: string[] } | { canceled: true }>;

export const LOCAL_STEPS = [
  'notice',
  'check',
  'download',
  'android',
  'kakao',
  'login',
  'verify',
] as const;
export const REMOTE_STEPS = ['notice', 'check', 'remote'] as const;
export type StepId = (typeof LOCAL_STEPS)[number] | 'remote';

/** 이미 끝난 단계 (앱을 다시 열었을 때 이어서 하도록) */
export function doneFromStatus(status: Status): Set<StepId> {
  const done = new Set<StepId>();
  // 준비 전(absent)이거나 오류(error — 받기·만들기가 중간에 실패했을 수 있다)면 처음부터: 알아 둘 것과 받을 것의 동의를 다시 받는다
  if (status.phase !== 'absent' && status.phase !== 'error') {
    done.add('notice').add('check').add('download');
  }
  if (status.android.booted) done.add('android');
  if (status.kakaoTalk.installed) done.add('kakao');
  if (status.kakaoTalk.loggedIn === true) done.add('login');
  return done;
}

export function firstOpenStep(done: ReadonlySet<StepId>): StepId {
  // 마지막 단계(연결 확인)는 상태로는 끝났다고 보지 않으므로 늘 하나는 남는다
  return LOCAL_STEPS.find((step) => !done.has(step)) as StepId;
}

export function SetupWizard({
  client,
  pick,
  onExit,
}: {
  client: RpcClient | undefined;
  pick?: PickApk;
  /** 끝났거나 "나중에 하기" */
  onExit: () => void;
}) {
  const status = useCall(client, 'runtime.status', {});
  const slow = status.load.state === 'loading';
  return (
    <section className="dj-stack" aria-label={SETUP.title}>
      <div className="dj-row">
        <h1 className="dj-title">{SETUP.title}</h1>
        <Button size="sm" onClick={onExit}>
          {SETUP.exit}
        </Button>
      </div>
      {!client ? <WaitingNote /> : null}
      {status.load.state === 'error' ? (
        <LoadError load={status.load} onRetry={status.reload} />
      ) : null}
      {slow ? (
        <SkelGroup>
          <SkelCard lines={4} />
        </SkelGroup>
      ) : null}
      {status.load.state === 'ok' ? (
        <Wizard
          client={client as RpcClient}
          pick={pick}
          initial={status.load.data}
          onExit={onExit}
        />
      ) : null}
    </section>
  );
}

function Wizard({
  client,
  pick,
  initial,
  onExit,
}: {
  client: RpcClient;
  pick?: PickApk;
  initial: Status;
  onExit: () => void;
}) {
  const [path, setPath] = useState<'local' | 'remote'>('local');
  const [done, setDone] = useState<Set<StepId>>(() => doneFromStatus(initial));
  const [step, setStep] = useState<StepId>(() => firstOpenStep(done));
  const [up, setUp] = useState<UpRun>({ state: 'idle' });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const steps: readonly StepId[] =
    path === 'local' ? LOCAL_STEPS : REMOTE_STEPS;
  const index = steps.indexOf(step);

  // 단계가 바뀌면 포커스를 그 단계의 제목으로 (화면 낭독기가 새 단계를 읽는다). 처음 그릴 때는 옮기지 않는다
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    (headingRef.current as HTMLHeadingElement).focus();
  }, [step]);

  const mark = useCallback((id: StepId, value = true) => {
    setDone((old) => {
      if (old.has(id) === value) return old;
      const next = new Set(old);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  // 단계가 effect 에서 부르는 것은 같은 함수를 넘긴다 (그리지 않아도 될 때 다시 부르지 않게)
  const onCheck = useCallback(
    (usable: boolean) => mark('check', usable),
    [mark]
  );
  const onVerified = useCallback(() => mark('verify'), [mark]);

  /** 3·4단계: 받기부터 부팅까지 한 번의 runtime.up. 받기가 끝나면(다른 단계의 진행이 오면) 4단계로 넘어간다 */
  const startUp = useCallback(() => {
    setUp({ state: 'running' });
    // 끝나면(아래 then) 곧바로 구독을 끊으므로 진행은 늘 "running" 일 때만 온다
    const stop = client.subscribe('runtime.progress', {}, (progress) => {
      setUp({ state: 'running', progress });
      if (!progress.step.startsWith('download')) {
        mark('download');
        setStep((old) => (old === 'download' ? 'android' : old));
      }
    });
    client.call('runtime.up', upParams(readDriverChoice())).then(
      (result) => {
        stop();
        if (result.phase === 'ready' && result.android.booted) {
          mark('download');
          mark('android');
          setStep((old) => (old === 'download' ? 'android' : old));
          setUp({ state: 'ok', status: result });
        } else {
          setUp({
            state: 'error',
            message: result.message ?? SETUP.android.notReady,
            driver: result.driver,
          });
        }
      },
      (error: unknown) => {
        stop();
        setUp({
          state: 'error',
          message: (error as Error).message || COMMON.unknownError,
          driver: initial.driver,
        });
      }
    );
  }, [client, initial.driver, mark]);

  const goRemote = () => {
    mark('check');
    setPath('remote');
    setStep('remote');
  };
  const back = () => {
    const previous = steps[index - 1] as StepId;
    if (previous === 'check' && path === 'remote') setPath('local');
    setStep(previous);
  };
  const isLast = index === steps.length - 1;
  const stepDone = done.has(step);

  return (
    <div className="dj-stack">
      {/* 단계 목록. 그림(STUDIO.md 7장)은 왼쪽 열이지만, 반반으로 나누면 "받을 것" 표가 좁아져 위 줄에 둔다 */}
      <Card className="dj-pad">
        <Kicker>{SETUP.stepsLabel}</Kicker>
        <div role="list" className="dj-row" aria-label={SETUP.stepsLabel}>
          {steps.map((id, i) => (
            <div
              role="listitem"
              key={id}
              className="dj-row"
              aria-current={id === step ? 'step' : undefined}
            >
              <span className="dj-num">{stepNumber(id, i)}</span>
              <span>{SETUP.steps[id]}</span>
              {done.has(id) ? (
                <Tag tone="good">{SETUP.stepDone}</Tag>
              ) : id === step ? (
                <Tag>{SETUP.stepNow}</Tag>
              ) : null}
            </div>
          ))}
        </div>
      </Card>
      <Card className="dj-pad">
        <Kicker>{stepNumber(step, index)}</Kicker>
        <h2 className="dj-title" tabIndex={-1} ref={headingRef}>
          {SETUP.steps[step]}
        </h2>
        {step === 'notice' ? (
          <NoticeStep done={stepDone} onDone={(v) => mark('notice', v)} />
        ) : null}
        {step === 'check' ? (
          <CheckStep client={client} onUsable={onCheck} onRemote={goRemote} />
        ) : null}
        {step === 'download' ? (
          <DownloadStep
            client={client}
            done={stepDone}
            up={up}
            onStart={startUp}
          />
        ) : null}
        {step === 'android' ? (
          <AndroidStep
            client={client}
            done={stepDone}
            up={up}
            onStart={startUp}
          />
        ) : null}
        {step === 'kakao' ? (
          <KakaoStep
            client={client}
            pick={pick}
            done={stepDone}
            onDone={() => mark('kakao')}
          />
        ) : null}
        {step === 'login' ? (
          <LoginStep
            client={client}
            done={stepDone}
            onDone={() => mark('login')}
          />
        ) : null}
        {step === 'verify' ? (
          <VerifyStep client={client} onDone={onVerified} />
        ) : null}
        {step === 'remote' ? (
          <RemoteStep client={client} onDone={() => mark('remote')} />
        ) : null}
        <div className="dj-row">
          {index > 0 ? <Button onClick={back}>{SETUP.back}</Button> : null}
          {isLast ? (
            <Button variant="ink" disabled={!stepDone} onClick={onExit}>
              {SETUP.verify.finish}
            </Button>
          ) : (
            <Button
              variant={stepDone ? 'ink' : 'line'}
              disabled={!stepDone}
              onClick={() => setStep(steps[index + 1] as StepId)}
            >
              {SETUP.next}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}

/** "01" · "02" … 이미 있는 Iris 에 연결은 7단계(연결 확인) 자리 */
function stepNumber(id: StepId, index: number): string {
  return String(id === 'remote' ? 7 : index + 1).padStart(2, '0');
}
