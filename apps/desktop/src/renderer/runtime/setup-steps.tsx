// 처음 설정의 각 단계 (Setup.tsx 가 하나씩 그린다).
import type { EventPayload, MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card, Kicker } from '@iris-box/ui';
import {
  Checkbox,
  Meter,
  SettingSegment,
  SkelCard,
  SkelTable,
  Table,
  SkelGroup,
} from '@iris-box/ui/components';
import { useEffect, useState } from 'react';
import { StatusIcon, ToneTag } from '../icons.tsx';
import { AcceleratorPanel } from './Accelerator.tsx';
import { ConnectionForm } from './Connections.tsx';
import { ControlChannelPanel } from './ControlChannel.tsx';
import {
  effectiveDriver,
  readDriverChoice,
  writeDriverChoice,
  type DriverChoice,
} from './driver-choice.ts';
import {
  ARTIFACT_NAME,
  CHECK_LEVEL,
  DRIVER_NAME,
  DRIVER_TEXT,
  FIXES,
  PENDING_VALUE,
  SETUP,
  type TagText,
} from './copy.ts';
import { detectOs, formatBytes, percent } from './format.ts';
import {
  ErrorLine,
  LoadError,
  LogButton,
  StateIcon,
  StateTag,
  SupportMatrix,
} from './parts.tsx';
import { useAction, useCall, useEvent } from './rpc.ts';
import type { PickApk } from './Setup.tsx';

type Status = MethodOutput<'runtime.status'>;
type Progress = EventPayload<'runtime.progress'>;
type Artifact = MethodOutput<'runtime.artifacts'>['artifacts'][number];

/** 3·4단계가 함께 쓰는 runtime.up 한 번의 상태 */
export type UpRun =
  | { state: 'idle' }
  | { state: 'running'; progress?: Progress }
  | { state: 'ok'; status: Status }
  | { state: 'error'; message: string; driver: Status['driver'] | undefined };

// ── 1. 알아 둘 것 ─────────────────────────────────────────────────────────
export function NoticeStep({
  done,
  onDone,
}: {
  done: boolean;
  onDone: (value: boolean) => void;
}) {
  const n = SETUP.notice;
  return (
    <div className="dj-stack">
      <p className="dj-lead">{n.lead}</p>
      <Card muted className="dj-pad">
        <p className="dj-row">
          <ToneTag tone="warn" text={SETUP.login.must} />
          <span>{n.risk}</span>
        </p>
        <p>{n.throwaway}</p>
      </Card>
      <ul className="dj-block-list">
        <li>{n.sub}</li>
        <li>{n.apk}</li>
        <li>{n.host}</li>
        <li>{n.unrelated}</li>
      </ul>
      <Checkbox checked={done} onChange={onDone}>
        {n.consent}
      </Checkbox>
    </div>
  );
}

// ── 2. 이 컴퓨터 점검 ──────────────────────────────────────────────────────
export const DRIVER_CHOICES: readonly { value: DriverChoice; label: string }[] =
  [
    { value: 'auto', label: SETUP.check.choiceAuto },
    { value: 'direct', label: DRIVER_NAME.direct },
    { value: 'vm', label: DRIVER_NAME.vm },
  ];

export function CheckStep({
  client,
  onUsable,
  onRemote,
  userAgent = navigator.userAgent,
}: {
  client: RpcClient;
  onUsable: (usable: boolean) => void;
  onRemote: () => void;
  /** 고치는 방법을 고를 운영체제 (테스트용) */
  userAgent?: string;
}) {
  const probe = useCall(client, 'runtime.probe', {});
  const slow = probe.load.state === 'loading';
  const c = SETUP.check;
  const os = detectOs(userAgent);

  const [choice, setChoice] = useState<DriverChoice>(() => readDriverChoice());
  const selected =
    probe.load.state === 'ok' ? effectiveDriver(choice, probe.load.data) : null;
  useEffect(() => {
    onUsable(selected !== null);
  }, [selected, onUsable]);
  const choose = (next: DriverChoice) => {
    writeDriverChoice(next);
    setChoice(next);
  };

  return (
    <div className="dj-stack">
      <p className="dj-lead">{c.lead}</p>
      {slow ? (
        <SkelGroup>
          <SkelCard lines={3} />
        </SkelGroup>
      ) : null}
      {probe.load.state === 'error' ? (
        <LoadError load={probe.load} onRetry={probe.reload} />
      ) : null}
      {probe.load.state === 'ok' ? (
        <>
          <SettingSegment
            label={c.choiceLabel}
            value={choice}
            onChange={choose}
            options={DRIVER_CHOICES}
          />
          <p role="status" className="dj-row">
            {selected === null ? (
              <>
                <StateIcon value={c.unusable} />
                <span>
                  {choice === 'auto'
                    ? c.noneUsable
                    : c.chosenUnusable(DRIVER_NAME[choice])}
                </span>
              </>
            ) : (
              <>
                <StateIcon value={c.usable} />
                <span>{c.selected(DRIVER_NAME[selected])}</span>
              </>
            )}
          </p>
          {probe.load.data.probes.map((p) => (
            <Card
              key={p.driver}
              className="dj-pad"
              data-testid={`probe-${p.driver}`}
            >
              <p className="dj-row">
                <span className="dj-mono">{DRIVER_NAME[p.driver]}</span>
                <StateTag value={p.usable ? c.usable : c.unusable} />
                {p.driver === selected ? (
                  <ToneTag tone="good" text={c.chosen} />
                ) : null}
                {p.accelerator ? (
                  <span className="dj-note">
                    {c.accelerator(p.accelerator)}
                  </span>
                ) : null}
              </p>
              <p className="dj-note">{DRIVER_TEXT[p.driver]}</p>
              <ul className="dj-block-list">
                {p.checks.map((check, i) => (
                  <li key={i} className="dj-row">
                    <StateIcon value={CHECK_LEVEL[check.level]} />
                    <span>{check.title}</span>
                    {check.detail ? (
                      <span className="dj-note">{check.detail}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {p.usable ? null : (
                <div className="dj-stack">
                  <Kicker>{c.fixes}</Kicker>
                  <ul className="dj-block-list">
                    {FIXES[os][p.driver].map((fix) => (
                      <li key={fix} className="dj-note">
                        {fix}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          ))}
          {/* vm 방식의 가속: 쓸 수 없으면 까닭과 할 일, Windows 는 "가속 켜기" 단추 */}
          <AcceleratorPanel client={client} onChanged={probe.reload} />
          {/* Windows 의 vm 방식: 제어 채널을 "나 혼자 쓴다"로 켜야 쓸 수 있다. 바꾸면 점검을 다시 한다 */}
          <ControlChannelPanel client={client} onChanged={probe.reload} />
          <p className="dj-note">{c.choiceNote}</p>
          <Button onClick={probe.reload}>{c.recheck}</Button>
        </>
      ) : null}
      <Kicker>{c.matrix}</Kicker>
      <SupportMatrix />
      <Card muted className="dj-pad">
        <p className="dj-note">{c.remoteLead}</p>
        <div className="dj-row">
          <Button onClick={onRemote}>{c.remote}</Button>
        </div>
      </Card>
    </div>
  );
}

// ── 3. 받을 것 ─────────────────────────────────────────────────────────────
interface ArtifactRow {
  key: string;
  name: string;
  size: string;
  license: string;
  source: string;
  tag: TagText;
}

export function artifactRows(artifacts: readonly Artifact[]): ArtifactRow[] {
  const d = SETUP.download;
  const rows = artifacts.map((a): ArtifactRow => {
    const pending =
      a.version === PENDING_VALUE || a.sourceUrl === PENDING_VALUE;
    return {
      key: a.id,
      name: `${ARTIFACT_NAME[a.id]}${pending ? '' : ` ${a.version}`}`,
      size: formatBytes(a.bytes) ?? d.sizeUnknown,
      license: a.license,
      source: a.sourceUrl,
      tag: a.installed ? d.installed : pending ? d.pending : d.toDownload,
    };
  });
  // 안드로이드 이미지는 목록 파일로 받지 않고 docker 가 직접 받는다 (docs/ARCHITECTURE.md "묶는 것과 내려받는 것")
  rows.push({
    key: 'redroid',
    name: d.androidImage,
    size: d.androidImageSize,
    license: 'Apache-2.0',
    source: d.androidImageSource,
    tag: d.toDownload,
  });
  return rows;
}

function UpProgress({ up }: { up: UpRun }) {
  if (up.state !== 'running') return null;
  // 얼마나 남았는지 모르는 단계(게스트 부팅, VM 안의 안드로이드 이미지 받기 등)는 0% 가 아니라 숫자 없이 움직이는 막대로
  const fraction = up.progress?.fraction;
  const value = fraction === undefined ? undefined : percent(fraction);
  return (
    <div className="dj-card dj-pad" aria-live="polite">
      <p className="dj-row">
        <span>{up.progress?.message ?? SETUP.download.running}</span>
        {value === undefined ? null : <span className="dj-num">{value}%</span>}
      </p>
      <Meter value={value} max={100} label={SETUP.download.running} />
    </div>
  );
}

function UpError({
  client,
  up,
  onStart,
}: {
  client: RpcClient;
  up: UpRun;
  /** 없으면 "다시 시도"를 그리지 않는다 */
  onStart?: () => void;
}) {
  if (up.state !== 'error') return null;
  return (
    <ErrorLine
      message={up.message}
      onRetry={onStart}
      extra={
        <LogButton
          client={client}
          source={up.driver === 'vm' ? 'vm' : 'android'}
        />
      }
    />
  );
}

export function DownloadStep({
  client,
  done,
  up,
  onStart,
}: {
  client: RpcClient;
  done: boolean;
  up: UpRun;
  onStart: () => void;
}) {
  const artifacts = useCall(client, 'runtime.artifacts', {});
  const slow = artifacts.load.state === 'loading';
  const [consent, setConsent] = useState(false);
  const d = SETUP.download;
  const rows =
    artifacts.load.state === 'ok'
      ? artifactRows(artifacts.load.data.artifacts)
      : [];
  const running = up.state === 'running';

  return (
    <div className="dj-stack">
      <p className="dj-lead">{d.lead}</p>
      {slow ? (
        <SkelGroup>
          <SkelTable rows={4} columns={5} />
        </SkelGroup>
      ) : null}
      {artifacts.load.state === 'error' ? (
        <LoadError load={artifacts.load} onRetry={artifacts.reload} />
      ) : null}
      {artifacts.load.state === 'ok' ? (
        <Table
          caption={d.caption}
          rows={rows}
          rowKey={(row) => row.key}
          columns={[
            { key: 'what', header: d.colWhat, render: (row) => row.name },
            {
              key: 'size',
              header: d.colSize,
              numeric: true,
              render: (row) => row.size,
            },
            {
              key: 'license',
              header: d.colLicense,
              render: (row) => <span className="dj-mono">{row.license}</span>,
            },
            {
              key: 'source',
              header: d.colSource,
              render: (row) => <span className="dj-mono">{row.source}</span>,
            },
            {
              key: 'state',
              header: d.colState,
              render: (row) =>
                row.tag === d.installed ? (
                  <StateIcon value={row.tag} />
                ) : (
                  <StateTag value={row.tag} />
                ),
            },
          ]}
        />
      ) : null}
      {rows.some((row) => row.tag === d.pending) ? (
        <p className="dj-note">{d.pendingNote}</p>
      ) : null}
      <p className="dj-note">{d.noKakao}</p>
      {done ? (
        <p role="status">{d.done}</p>
      ) : (
        <>
          <Checkbox
            checked={consent}
            onChange={setConsent}
            disabled={running || artifacts.load.state !== 'ok'}
          >
            {d.consent}
          </Checkbox>
          <UpProgress up={up} />
          {/* 다시 시도도 받기다 — 동의를 끈 뒤에는 단추를 보이지 않는다 */}
          <UpError
            client={client}
            up={up}
            onStart={consent ? onStart : undefined}
          />
          {up.state === 'error' ? null : (
            <div className="dj-row">
              <Button
                variant="ink"
                disabled={!consent || running}
                onClick={onStart}
              >
                {running ? d.running : d.start}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── 4. 안드로이드 켜기 ─────────────────────────────────────────────────────
export function AndroidStep({
  client,
  done,
  up,
  onStart,
}: {
  client: RpcClient;
  done: boolean;
  up: UpRun;
  onStart: () => void;
}) {
  const a = SETUP.android;
  return (
    <div className="dj-stack">
      <p className="dj-lead">{a.lead}</p>
      {done ? (
        <p role="status">{a.done}</p>
      ) : (
        <>
          <UpProgress up={up} />
          <UpError client={client} up={up} onStart={onStart} />
          {up.state === 'idle' ? (
            <div className="dj-row">
              <Button variant="ink" onClick={onStart}>
                {a.start}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

// ── 5. 카카오톡 설치 ───────────────────────────────────────────────────────
export function KakaoStep({
  client,
  pick,
  done,
  onDone,
}: {
  client: RpcClient;
  pick?: PickApk;
  done: boolean;
  onDone: () => void;
}) {
  const k = SETUP.kakao;
  const action = useAction();
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  useEvent(client, 'runtime.progress', action.busy ? {} : null, (p) =>
    setProgress(p.message)
  );

  const install = async (choose: PickApk) => {
    setResult(null);
    setProgress(null);
    const status = await action.run(async () => {
      const chosen = await choose('apk');
      if ('canceled' in chosen) return undefined;
      setPicked(chosen.grants.length);
      return client.call('runtime.installKakaoTalk', { files: chosen.grants });
    });
    if (!status) return;
    if (status.kakaoTalk.installed) {
      setResult(k.installed(status.kakaoTalk.version));
      onDone();
    } else {
      action.setError(k.notInstalled);
    }
  };

  return (
    <div className="dj-stack">
      <p className="dj-lead">{k.lead}</p>
      <p className="dj-note">{k.noDownload}</p>
      {done ? <p role="status">{result ?? k.installed()}</p> : null}
      {picked !== null ? <p className="dj-note">{k.picked(picked)}</p> : null}
      {!done && !pick ? <p className="dj-note">{k.noPick}</p> : null}
      {!done && pick ? (
        <>
          {action.busy ? (
            <p className="dj-note" aria-live="polite">
              {progress ?? k.installing}
            </p>
          ) : null}
          {action.error ? <ErrorLine message={action.error} /> : null}
          <div className="dj-row">
            <Button
              variant="ink"
              disabled={action.busy}
              onClick={() => void install(pick)}
            >
              {k.pick}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

// ── 6. 로그인 ──────────────────────────────────────────────────────────────
export function LoginStep({
  client,
  done,
  onDone,
}: {
  client: RpcClient;
  done: boolean;
  onDone: () => void;
}) {
  const l = SETUP.login;
  const open = useAction();
  const check = useAction();
  const [opened, setOpened] = useState<boolean | null>(null);
  const [notYet, setNotYet] = useState(false);
  useEvent(client, 'runtime.statusChanged', {}, (status) => {
    if (status.kakaoTalk.loggedIn === true) onDone();
  });

  const openScreen = async () => {
    const result = await open.run(() => client.call('runtime.openScreen', {}));
    setOpened(result ? result.opened : false);
  };
  const confirm = async () => {
    const status = await check.run(() => client.call('runtime.status', {}));
    if (!status) return;
    const loggedIn = status.kakaoTalk.loggedIn === true;
    setNotYet(!loggedIn);
    if (loggedIn) onDone();
  };

  return (
    <div className="dj-stack">
      <p className="dj-lead">{l.lead}</p>
      <Card muted className="dj-pad" data-testid="sub-warning">
        <p className="dj-row">
          <ToneTag tone="warn" text={l.must} />
          <strong>{l.warning}</strong>
        </p>
        <p className="dj-note">{l.throwaway}</p>
      </Card>
      {done ? (
        <p role="status">{l.done}</p>
      ) : (
        <>
          {opened === true ? <p role="status">{l.opened}</p> : null}
          {opened === false ? (
            <ErrorLine message={open.error ?? l.notOpened} />
          ) : null}
          {opened === false ? <p className="dj-note">{l.fallback}</p> : null}
          {notYet ? <p role="status">{l.notYet}</p> : null}
          {check.error ? <ErrorLine message={check.error} /> : null}
          <div className="dj-row">
            <Button
              variant="ink"
              disabled={open.busy}
              onClick={() => void openScreen()}
            >
              {l.open}
            </Button>
            <Button disabled={check.busy} onClick={() => void confirm()}>
              {l.confirm}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ── 7. 연결 확인 ───────────────────────────────────────────────────────────
export function VerifyStep({
  client,
  onDone,
}: {
  client: RpcClient;
  onDone: () => void;
}) {
  const v = SETUP.verify;
  const status = useCall(client, 'runtime.status', {});
  const connections = useCall(client, 'iris.connections', {});
  const slow = status.load.state === 'loading';
  const iris = status.load.state === 'ok' ? status.load.data.irisEx : null;
  const reachable = iris?.reachable === true;
  useEffect(() => {
    if (reachable) onDone();
  }, [reachable, onDone]);

  const local =
    connections.load.state === 'ok'
      ? connections.load.data.connections.find((c) => c.kind === 'local')
      : undefined;
  const recheck = () => {
    status.reload();
    connections.reload();
  };

  return (
    <div className="dj-stack">
      <p className="dj-lead">{v.lead}</p>
      {slow ? (
        <SkelGroup>
          <SkelCard lines={3} />
        </SkelGroup>
      ) : null}
      {status.load.state === 'error' ? (
        <LoadError load={status.load} onRetry={status.reload} />
      ) : null}
      {iris && reachable ? (
        <>
          <p role="status" className="dj-row">
            <StatusIcon tone="good" label={SETUP.stepDone} />
            <span>{v.ok}</span>
          </p>
          <dl className="dj-stack">
            <div className="dj-row">
              <dt>{v.version}</dt>
              <dd className="dj-num">{iris.version ?? '—'}</dd>
            </div>
            <div className="dj-row">
              <dt>{v.realtime}</dt>
              <dd className="dj-mono">{iris.realtimeMode ?? '—'}</dd>
            </div>
            <div className="dj-row">
              <dt>{v.botId}</dt>
              <dd className="dj-num">{local?.botId ?? '—'}</dd>
            </div>
          </dl>
        </>
      ) : null}
      {iris && !reachable ? (
        <ErrorLine
          message={v.notReachable}
          onRetry={recheck}
          retryLabel={v.check}
          extra={<LogButton client={client} source="iris-ex" />}
        />
      ) : null}
    </div>
  );
}

// ── 이미 있는 Iris 에 연결 ──────────────────────────────────────────────────
export function RemoteStep({
  client,
  onDone,
}: {
  client: RpcClient;
  onDone: () => void;
}) {
  return (
    <div className="dj-stack">
      <p className="dj-lead">{SETUP.remote.lead}</p>
      <ConnectionForm client={client} onSaved={() => onDone()} />
    </div>
  );
}
