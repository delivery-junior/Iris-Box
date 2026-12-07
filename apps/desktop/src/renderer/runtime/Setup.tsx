// 화면 1 — 처음 실행(설정 마법사). 왼쪽에 단계, 오른쪽에 지금 단계 (docs/STUDIO.md 7장 "화면 1",
// docs/ARCHITECTURE.md "처음 실행 흐름"). 단계는 건너뛸 수 없고, 끝난 단계는 다시 하지 않는다.
// 앱을 연 뒤 처음 열면(fromStart) 끝난 단계가 있어도 1단계부터 보인다 — "완료" 표시를 보며 "다음"으로 넘어간다.
// 이미 다른 곳에서 Iris(-EX) 를 돌리는 사람은 2단계에서 "이미 있는 Iris 에 연결"을 골라 3~6단계 없이 끝낸다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card, Kicker } from '@iris-box/ui';
import { SkelCard, SkelGroup } from '@iris-box/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMMON, SETUP } from './copy.ts';
import { readDriverChoice, upParams } from './driver-choice.ts';
import { LoadError, StepMark, WaitingNote } from './parts.tsx';
import { useCall } from './rpc.ts';
import {
  doneFromStatus,
  mergeDone,
  openingStep,
  readSetup,
  stepNumber,
  stepsFor,
  writeSetup,
  type SetupPath,
  type StepId,
} from './setup-progress.ts';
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

export function SetupWizard({
  client,
  unavailable,
  pick,
  fromStart = false,
  onOpened,
  onExit,
}: {
  client: RpcClient | undefined;
  /** 앱 밖(브라우저)에서 열려 백엔드가 없을 때 */
  unavailable?: boolean;
  pick?: PickApk;
  /** 끝난 단계가 있어도 1단계부터 보인다 (앱을 연 뒤 처음 열 때). 아니면 다음에 할 단계부터 */
  fromStart?: boolean;
  /** 상태를 읽어 단계를 그리기 시작했을 때 한 번 */
  onOpened?: () => void;
  /** 끝났거나 "나중에 하기" */
  onExit: () => void;
}) {
  const status = useCall(client, 'runtime.status', {});
  const answered = status.load.state === 'ok' || status.load.state === 'error';
  // 한 번 그린 마법사는 상태를 다시 읽는 동안에도 그대로 둔다 (진행 중인 다운로드·시작을 잃지 않게)
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (answered) setShown(true);
  }, [answered]);
  const slow = status.load.state === 'loading' && !shown;
  return (
    <section className="dj-stack" aria-label={SETUP.title}>
      <div className="dj-row">
        <h1 className="dj-title">{SETUP.title}</h1>
        <Button size="sm" onClick={onExit}>
          {SETUP.exit}
        </Button>
      </div>
      {!client ? <WaitingNote unavailable={unavailable} /> : null}
      {status.load.state === 'error' ? (
        <LoadError load={status.load} onRetry={status.reload} />
      ) : null}
      {slow ? (
        <SkelGroup>
          <SkelCard lines={4} />
        </SkelGroup>
      ) : null}
      {/* 상태를 읽지 못해도(예: 이 컴퓨터에서 쓸 수 있는 실행 방식이 없음) 단계는 보인다 — 2단계 점검이 해결 방법을 알려 준다.
          그때는 저장한 진행만 믿고, 다시 시도해 읽으면 읽은 상태로 끝난 단계를 더한다 (지금 단계·진행 중인 일은 그대로) */}
      {client && (answered || shown) ? (
        <Wizard
          client={client}
          pick={pick}
          status={status.load.state === 'ok' ? status.load.data : undefined}
          fromStart={fromStart}
          onOpened={onOpened}
          onExit={onExit}
        />
      ) : null}
    </section>
  );
}

function Wizard({
  client,
  pick,
  status,
  fromStart,
  onOpened,
  onExit,
}: {
  client: RpcClient;
  pick?: PickApk;
  /** 읽은 상태. 읽지 못했으면(또는 다시 읽는 중이면) undefined — 저장한 진행만으로 끝난 단계를 정한다 */
  status: Status | undefined;
  fromStart: boolean;
  onOpened?: () => void;
  onExit: () => void;
}) {
  // 저장해 둔 진행(1·2·7단계와 고른 길)과 상태로 아는 것을 합쳐 끝난 단계를 안다. 끝난 단계는 다시 하지 않는다
  const [saved] = useState(() => readSetup());
  const [path, setPath] = useState<SetupPath>(saved.path);
  const [done, setDone] = useState<Set<StepId>>(() => mergeDone(status, saved));
  // 나중에 읽은 상태(다시 시도)로 아는 끝난 단계를 더한다. 끝냈다고 한 것을 빼지는 않는다
  useEffect(() => {
    if (!status) return;
    setDone((old) => {
      const known = doneFromStatus(status);
      if ([...known].every((id) => old.has(id))) return old;
      return new Set([...old, ...known]);
    });
  }, [status]);
  const [step, setStep] = useState<StepId>(() =>
    openingStep(done, path, fromStart)
  );
  // 끝난 단계가 있는데 1단계부터 다시 보이는 것이면, 왜 그런지와 다시 하지 않아도 된다는 것을 1단계에 알린다
  const [restarted] = useState(() => fromStart && done.size > 0);
  const [up, setUp] = useState<UpRun>({ state: 'idle' });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  const steps = stepsFor(path);
  const index = steps.indexOf(step);

  // 단계를 끝내거나 길을 바꿀 때마다 남긴다 ("나중에 하기"나 앱 종료 뒤에도 끝낸 단계를 다시 하지 않게)
  useEffect(() => {
    writeSetup({ path, done: [...done] });
  }, [path, done]);

  // 이번 실행에서 마법사를 열었다고 알린다 — 같은 실행에서 다시 열면 다음에 할 단계부터
  useEffect(() => {
    onOpened?.();
  }, [onOpened]);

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
          driver: status?.driver,
        });
      }
    );
  }, [client, status?.driver, mark]);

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
              <StepMark done={done.has(id)} now={id === step} />
              <span className="dj-num">{stepNumber(id, i)}</span>
              <span>{SETUP.steps[id]}</span>
            </div>
          ))}
        </div>
      </Card>
      <Card className="dj-pad">
        <Kicker>{stepNumber(step, index)}</Kicker>
        <h2 className="dj-title" tabIndex={-1} ref={headingRef}>
          {SETUP.steps[step]}
        </h2>
        {restarted && index === 0 ? (
          <p className="dj-note" role="note" data-testid="setup-restarted">
            {SETUP.restarted}
          </p>
        ) : null}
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
