// 화면 2 — 홈(실행 상태). 안드로이드 · 카카오톡 · Iris-EX · 봇 네 칸, Iris-EX 업데이트 알림, 연결 표, 점검, 활동 기록.
// 처음 설정의 마지막 단계(연결 확인)를 마치기 전에는 홈 대신 설정 마법사를 1단계부터 보인다. 이번 실행에서 "나중에 하기"를
// 눌렀으면 실행 상태 대신 설정이 어디까지 됐는지와 이어 할 단추를 보인다 (앱을 다시 열면 다시 마법사부터).
// docs/STUDIO.md 7장 "화면 2".
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Kicker } from '@iris-box/ui';
import {
  Kpi,
  KpiGrid,
  SettingEmpty,
  SkelCard,
  SkelKpiStrip,
  SkelTable,
  TabHeader,
  Table,
  SkelGroup,
} from '@iris-box/ui/components';
import { useCallback, useEffect, useState } from 'react';
import {
  ACTIVITY_LIMIT,
  useActivityEntries,
  type ActivityLog,
} from './activity.ts';
import {
  BOT_STATE,
  CHECK_LEVEL,
  COMMON,
  CONNECTION_STATE,
  HOME,
  PHASE,
  SETUP,
  type TagText,
} from './copy.ts';
import { StatusIcon } from '../icons.tsx';
import { readDriverChoice, upParams } from './driver-choice.ts';
import { formatAgo, formatClock } from './format.ts';
import {
  ErrorLine,
  LoadError,
  StateIcon,
  StateTag,
  StepMark,
  WaitingNote,
} from './parts.tsx';
import { useAction, useCall, useEvent, type Load } from './rpc.ts';
import { IrisUpdateNotice } from './IrisUpdate.tsx';
import { SetupWizard, type PickApk } from './Setup.tsx';
import {
  firstOpenStep,
  isSetupComplete,
  mergeDone,
  newSetupRun,
  readSetup,
  showWizardFirst,
  stepNumber,
  stepsFor,
  type SavedSetup,
  type SetupRun,
} from './setup-progress.ts';

type Status = MethodOutput<'runtime.status'>;
type Probe = MethodOutput<'runtime.probe'>;

export interface RuntimeScreenProps {
  /** 백엔드와 이어진 호출 객체. 아직 이어지지 않았으면 undefined */
  client: RpcClient | undefined;
  /** 앱 밖(브라우저)에서 열려 백엔드가 없을 때 */
  unavailable?: boolean;
}

export interface HomeScreenProps extends RuntimeScreenProps {
  /** 파일 고르기 창 (preload 의 irisBox.pick). 앱 밖이면 없음 */
  pick?: PickApk;
  /** 활동 기록 — 화면 틀이 쥐고 쌓는다 (홈이 다시 그려져도 남게) */
  activity: ActivityLog;
  /** "전체 로그 보기" — 로그 화면으로. 없으면 단추를 그리지 않는다 */
  onOpenLogs?: () => void;
  /**
   * 이번 실행의 처음 설정 ("나중에 하기"를 눌렀는지, 마법사를 이미 열었는지). 화면 틀이 쥐고 넘긴다 — 메뉴를 옮겨 홈을 다시 그려도 남게.
   * 없으면 이 홈을 그리는 동안만 기억한다
   */
  setupRun?: SetupRun;
}

/**
 * 홈. 처음 설정을 마치기 전에는 홈 대신 설정 마법사를 먼저 그린다 — 이번 실행에서 처음 열면 1단계부터.
 * "나중에 하기"를 누르면 이번 실행 동안은 홈(진행 카드)을 보이고, 진행 카드에서 다시 열면 다음에 할 단계부터 이어 한다
 */
export function HomeScreen({
  client,
  unavailable,
  pick,
  activity,
  onOpenLogs,
  setupRun,
}: HomeScreenProps) {
  const [ownRun] = useState(newSetupRun);
  const run = setupRun ?? ownRun;
  const [mode, setMode] = useState<'home' | 'setup'>(() =>
    showWizardFirst(readSetup(), run) ? 'setup' : 'home'
  );
  const onOpened = useCallback(() => {
    run.opened = true;
  }, [run]);
  if (mode === 'setup') {
    return (
      <SetupWizard
        client={client}
        unavailable={unavailable}
        pick={pick}
        // 설정을 마친 사람이 "초기 설정 계속"으로 열면 1단계가 아니라 남은 단계부터
        fromStart={!run.opened && !isSetupComplete(readSetup())}
        onOpened={onOpened}
        onExit={() => {
          // 끝냈으면 홈은 실행 상태를 보이고, 끝내지 않았으면 이번 실행 동안은 진행 카드를 보인다.
          // 진행 카드의 "0N … 부터 계속"은 그 단계를 연다 (상태를 읽기 전에 닫았어도)
          run.deferred = true;
          run.opened = true;
          setMode('home');
        }}
      />
    );
  }
  return (
    <HomeView
      client={client}
      unavailable={unavailable}
      onSetup={() => setMode('setup')}
      activity={activity}
      onOpenLogs={onOpenLogs}
    />
  );
}

function kakaoTag(status: Status): TagText {
  if (!status.kakaoTalk.installed) return HOME.kakaoNotInstalled;
  if (status.kakaoTalk.loggedIn === 'unknown') return HOME.kakaoUnknown;
  return status.kakaoTalk.loggedIn ? HOME.kakaoLoggedIn : HOME.kakaoLoggedOut;
}

/** 1초마다 지금 시각 (갱신 뒤 지난 시간 표시용) */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function HomeView({
  client,
  unavailable,
  onSetup,
  activity,
  onOpenLogs,
}: RuntimeScreenProps & {
  onSetup: () => void;
  activity: ActivityLog;
  onOpenLogs?: () => void;
}) {
  // 처음 설정에서 돌아오면 이 화면을 새로 그리므로 그때 다시 읽는다
  const [saved] = useState(() => readSetup());
  const setupComplete = isSetupComplete(saved);
  const status = useCall(client, 'runtime.status', {});
  const connections = useCall(client, 'iris.connections', {});
  const probe = useCall(client, 'runtime.probe', {});
  const ping = useCall(client, 'app.ping', { nonce: 'home' });
  const projects = useCall(client, 'studio.projects', {});
  const project =
    projects.load.state === 'ok' ? projects.load.data.projects[0] : undefined;
  const bot = useCall(
    client,
    'bot.status',
    project ? { projectId: project.id } : null
  );
  const action = useAction();
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const now = useNow(updatedAt !== null);

  useEffect(() => {
    if (status.load.state === 'ok') setUpdatedAt(Date.now());
  }, [status.load]);

  useEvent(client, 'runtime.statusChanged', {}, status.set);
  useEvent(
    client,
    'bot.statusChanged',
    project ? { projectId: project.id } : null,
    bot.set
  );

  const loadingSlow = client !== undefined && status.load.state === 'loading';
  const recheck = () => {
    status.reload();
    connections.reload();
    probe.reload();
    ping.reload();
  };
  const runtimeCall = (method: 'runtime.up' | 'runtime.down') => {
    void action.run(async () => {
      const next =
        method === 'runtime.up'
          ? await (client as RpcClient).call(
              'runtime.up',
              upParams(readDriverChoice())
            )
          : await (client as RpcClient).call('runtime.down', {});
      status.set(next);
    });
  };

  const current = status.load.state === 'ok' ? status.load.data : undefined;
  const hasRemote =
    connections.load.state === 'ok' &&
    connections.load.data.connections.some((c) => c.state === 'connected');
  const empty = setupComplete && current?.phase === 'absent' && !hasRemote;
  // 설정이 끝나기 전에는 실행 상태 대신 진행 카드. 상태를 읽는 동안은 자리 표시,
  // 백엔드와 이어지기 전(또는 다시 이어지는 동안)에는 저장한 진행만 보이고 단추는 끈다
  const showProgress = !setupComplete && !loadingSlow;
  // 안드로이드는 준비됐지만 카카오톡 설치·로그인이 남았으면 처음 설정을 이어 할 수 있게
  const setupUnfinished =
    current !== undefined &&
    current.phase !== 'absent' &&
    !hasRemote &&
    current.kakaoTalk.loggedIn !== true;

  const primary = (() => {
    if (!current || current.phase === 'absent') {
      return (
        <Button variant="ink" onClick={onSetup} disabled={!current}>
          {HOME.startSetup}
        </Button>
      );
    }
    if (current.phase === 'ready') {
      return (
        <Button
          variant="ink"
          disabled={action.busy}
          onClick={() => runtimeCall('runtime.down')}
        >
          {HOME.down}
        </Button>
      );
    }
    const settled = current.phase === 'stopped' || current.phase === 'error';
    return (
      <Button
        variant="ink"
        disabled={action.busy || !settled}
        onClick={() => runtimeCall('runtime.up')}
      >
        {HOME.up}
      </Button>
    );
  })();

  return (
    <section className="dj-stack" aria-label={HOME.title}>
      <TabHeader
        title={HOME.title}
        description={
          <span className="dj-row">
            <span>{COMMON.designStage}</span>
            {updatedAt !== null ? (
              <span className="dj-num" data-testid="updated">
                {HOME.updated(formatAgo(now - updatedAt))}
              </span>
            ) : null}
            {ping.load.state === 'ok' ? (
              <span className="dj-num">
                {HOME.backend}{' '}
                <span data-testid="backend-version">
                  {ping.load.data.backendVersion}
                </span>
              </span>
            ) : null}
          </span>
        }
        actions={
          <>
            <Button onClick={recheck} disabled={!client}>
              {HOME.recheck}
            </Button>
            {setupComplete && setupUnfinished ? (
              <Button onClick={onSetup}>{HOME.resumeSetup}</Button>
            ) : null}
            {/* 빈 상태·설정 전에는 본문의 단추 하나만 (다음에 할 일 하나) */}
            {empty || !setupComplete ? null : primary}
          </>
        }
      />
      {!client ? <WaitingNote unavailable={unavailable} /> : null}
      {action.error ? <ErrorLine message={action.error} /> : null}
      {status.load.state === 'error' ? (
        <LoadError load={status.load} onRetry={status.reload} />
      ) : null}
      {loadingSlow ? (
        <SkelGroup>
          {setupComplete ? (
            <SkelKpiStrip cells={4} withSub />
          ) : (
            <SkelCard lines={4} />
          )}
        </SkelGroup>
      ) : null}
      {showProgress ? (
        <SetupProgress
          status={current}
          connected={client !== undefined}
          saved={saved}
          onSetup={onSetup}
          // 설정 중에 켜 둔(예: 첫 부팅 도중 앱을 닫아 남은) 안드로이드를 설정을 마치지 않고도 중지할 수 있게
          onStop={
            current && RUNNING_PHASES.has(current.phase)
              ? () => {
                  runtimeCall('runtime.down');
                }
              : undefined
          }
          stopping={action.busy}
        />
      ) : null}
      {empty ? (
        <section className="dj-card" aria-label={HOME.emptyTitle}>
          <SettingEmpty
            title={HOME.emptyTitle}
            description={HOME.emptyDescription}
            action={
              <Button variant="ink" onClick={onSetup}>
                {HOME.startSetup}
              </Button>
            }
          />
        </section>
      ) : null}
      {setupComplete && current && !empty ? (
        <>
          <KpiGrid columns={4} label={HOME.kpiLabel}>
            <Kpi
              label={HOME.android}
              value={
                <StateTag
                  value={PHASE[current.phase]}
                  data-testid="kpi-android"
                />
              }
              sub={
                current.phase === 'error' && current.message
                  ? current.message
                  : HOME.driverSub(
                      current.driver,
                      selectedAccelerator(probe.load)
                    )
              }
            />
            <Kpi
              label={HOME.kakaoTalk}
              value={
                <StateTag value={kakaoTag(current)} data-testid="kpi-kakao" />
              }
              sub={current.kakaoTalk.version ?? COMMON.none}
            />
            <Kpi
              label={HOME.irisEx}
              value={
                <StateTag
                  value={
                    current.irisEx.reachable
                      ? HOME.irisReachable
                      : HOME.irisUnreachable
                  }
                  data-testid="kpi-iris"
                />
              }
              sub={irisSub(current)}
            />
            <Kpi
              label={HOME.bot}
              value={<BotValue projects={projects.load} bot={bot.load} />}
              sub={project ? HOME.project(project.name) : COMMON.none}
            />
          </KpiGrid>
          <IrisUpdateNotice
            client={client}
            status={current}
            onStatus={status.set}
          />
        </>
      ) : null}
      {setupComplete && client && !empty ? (
        <>
          <ConnectionsBlock
            load={connections.load}
            onRetry={connections.reload}
          />
          <ChecksBlock load={probe.load} onRetry={probe.reload} />
        </>
      ) : null}
      {/* 활동 기록은 연결·설정 상태와 관계없이 늘 (다시 이어지는 동안에도 지난 줄을 보인다) */}
      <ActivityBlock log={activity} onOpenLogs={onOpenLogs} />
    </section>
  );
}

/** 처음 설정 진행: 끝난 단계 · 지금 단계 · 이어 할 단추 하나 */
/** 진행 카드에서 "안드로이드 중지"를 보일 상태 (실행 중이거나 시작·부팅 중) */
const RUNNING_PHASES: ReadonlySet<Status['phase']> = new Set([
  'starting',
  'booting',
  'ready',
]);

function SetupProgress({
  status,
  connected,
  saved,
  onSetup,
  onStop,
  stopping,
}: {
  /** 상태를 읽지 못했으면 undefined — 저장한 것만 보인다 */
  status: Status | undefined;
  /** 백엔드와 이어졌는지. 끊겨 있으면 단추를 끈다 (상태를 읽지 못해도 마법사는 열 수 있다 — 2단계 점검이 까닭을 알려 준다) */
  connected: boolean;
  saved: SavedSetup;
  onSetup: () => void;
  /** 안드로이드가 실행 중일 때만 — "안드로이드 중지" */
  onStop?: () => void;
  stopping: boolean;
}) {
  const steps = stepsFor(saved.path);
  const done = mergeDone(status, saved);
  const next = firstOpenStep(done, saved.path);
  const finished = steps.filter((step) => done.has(step)).length;
  return (
    <section className="dj-card dj-pad" aria-label={HOME.setupTitle}>
      <Kicker>{SETUP.title}</Kicker>
      <h2 className="dj-title">{HOME.setupTitle}</h2>
      <p className="dj-lead">{HOME.setupProgress(finished, steps.length)}</p>
      <ol className="dj-block-list" aria-label={SETUP.stepsLabel}>
        {steps.map((id, index) => (
          <li
            key={id}
            className="dj-row"
            aria-current={id === next ? 'step' : undefined}
          >
            <StepMark done={done.has(id)} now={id === next} />
            <span className="dj-num">{stepNumber(id, index)}</span>
            <span>{SETUP.steps[id]}</span>
          </li>
        ))}
      </ol>
      <div className="dj-row">
        <Button variant="ink" onClick={onSetup} disabled={!connected}>
          {finished === 0
            ? HOME.startSetup
            : HOME.resumeAt(
                stepNumber(next, steps.indexOf(next)),
                SETUP.steps[next]
              )}
        </Button>
        {onStop ? (
          <Button disabled={stopping} onClick={onStop}>
            {HOME.down}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function selectedAccelerator(load: Load<Probe>): string | undefined {
  if (load.state !== 'ok') return undefined;
  const { selected, probes } = load.data;
  return probes.find((p) => p.driver === selected)?.accelerator;
}

function irisSub(status: Status): string {
  const { version, realtimeMode } = status.irisEx;
  if (!version) return COMMON.none;
  return realtimeMode ? `${version} · ${HOME.realtime(realtimeMode)}` : version;
}

function BotValue({
  projects,
  bot,
}: {
  projects: Load<MethodOutput<'studio.projects'>>;
  bot: Load<MethodOutput<'bot.status'>>;
}) {
  if (projects.state === 'error') {
    return <span className="dj-note">{HOME.botUnknown}</span>;
  }
  if (projects.state === 'ok' && projects.data.projects.length === 0) {
    return <span className="dj-note">{HOME.botNoProject}</span>;
  }
  if (bot.state === 'ok') {
    return <StateTag value={BOT_STATE[bot.data.state]} data-testid="kpi-bot" />;
  }
  if (bot.state === 'error') {
    return <span className="dj-note">{HOME.botUnknown}</span>;
  }
  return <span className="dj-note">{COMMON.none}</span>;
}

function ConnectionsBlock({
  load,
  onRetry,
}: {
  load: Load<MethodOutput<'iris.connections'>>;
  onRetry: () => void;
}) {
  const slow = load.state === 'loading';
  return (
    <section className="dj-stack" aria-label={HOME.connections}>
      <Kicker>{HOME.connections}</Kicker>
      {load.state === 'error' ? (
        <LoadError load={load} onRetry={onRetry} />
      ) : null}
      {slow ? (
        <SkelGroup>
          <SkelTable rows={1} columns={4} />
        </SkelGroup>
      ) : null}
      {load.state === 'ok' ? (
        <Table
          caption={HOME.connectionsCaption}
          rows={load.data.connections}
          rowKey={(row) => row.profileId}
          empty={<p className="dj-note">{HOME.connectionsEmpty}</p>}
          columns={[
            { key: 'name', header: HOME.colName, render: (row) => row.name },
            {
              key: 'origin',
              header: HOME.colOrigin,
              render: (row) => <span className="dj-mono">{row.origin}</span>,
            },
            {
              key: 'state',
              header: HOME.colState,
              render: (row) => <StateTag value={CONNECTION_STATE[row.state]} />,
            },
            {
              key: 'bot',
              header: HOME.colBotId,
              numeric: true,
              render: (row) => row.botId ?? COMMON.none,
            },
          ]}
        />
      ) : null}
    </section>
  );
}

function ChecksBlock({
  load,
  onRetry,
}: {
  load: Load<Probe>;
  onRetry: () => void;
}) {
  const slow = load.state === 'loading';
  const checks =
    load.state === 'ok'
      ? load.data.probes
          .filter(
            (p) =>
              load.data.selected === null || p.driver === load.data.selected
          )
          .flatMap((p) =>
            p.checks.map((check, index) => ({
              key: `${p.driver}-${index}`,
              driver: p.driver,
              ...check,
            }))
          )
      : [];
  return (
    <section className="dj-stack" aria-label={HOME.checks}>
      <Kicker>{HOME.checks}</Kicker>
      {load.state === 'error' ? (
        <LoadError load={load} onRetry={onRetry} />
      ) : null}
      {slow ? (
        <SkelGroup>
          <SkelTable rows={2} columns={2} />
        </SkelGroup>
      ) : null}
      {load.state === 'ok' && checks.length === 0 ? (
        <p className="dj-note">{HOME.checksEmpty}</p>
      ) : null}
      {checks.length > 0 ? (
        <ul className="dj-block-list" aria-label={HOME.checks}>
          {checks.map((check) => (
            <li key={check.key} className="dj-row">
              <StateIcon value={CHECK_LEVEL[check.level]} />
              <span>
                {load.state === 'ok' && load.data.selected === null ? (
                  <span className="dj-mono">{check.driver} · </span>
                ) : null}
                {check.title}
              </span>
              {check.detail ? (
                <span className="dj-note">{check.detail}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ActivityBlock({
  log,
  onOpenLogs,
}: {
  log: ActivityLog;
  onOpenLogs?: () => void;
}) {
  const items = useActivityEntries(log);
  const now = Date.now();
  return (
    <section className="dj-stack" aria-label={HOME.activity}>
      <div className="dj-row">
        <Kicker>{HOME.activity}</Kicker>
        {onOpenLogs ? (
          <Button size="sm" onClick={onOpenLogs}>
            {HOME.openLogs}
          </Button>
        ) : null}
      </div>
      <div aria-live="polite">
        {items.length === 0 ? (
          <p className="dj-note">{HOME.activityEmpty}</p>
        ) : (
          // 길면 이 칸 안에서 넘긴다. 넘기는 칸은 키보드로도 닿게 tabIndex
          <ol
            className="dj-block-list dj-scroll-list"
            aria-label={HOME.activity}
            tabIndex={0}
          >
            {items.map((item) => (
              <li key={item.id} className="dj-row">
                {item.tone ? (
                  <StatusIcon
                    tone={item.tone}
                    label={HOME.activityTone[item.tone]}
                  />
                ) : (
                  <span className="dj-icon-slot" aria-hidden="true" />
                )}
                <span className="dj-num dj-note">
                  {formatClock(item.atMs, now)}
                </span>
                <span>{item.text}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <p className="dj-hint">{HOME.activityKept(ACTIVITY_LIMIT)}</p>
    </section>
  );
}
