// 설정 → 프로젝트 → 허용 주소 (docs/STUDIO.md 2.6 · 화면 9). HTTP 단계가 사설망으로 요청해도 되는 곳의 목록.
// 계약은 따로 없다 — studio.project 로 읽고 studio.saveProject 로 쓴다(Project.network). 검사 결과는 그 응답의 issues(P001).
// 더하거나 넓히는 저장은 확인 창을 거친다(취소가 기본 포커스). 허용 주소가 있는 프로젝트를 이 앱에서 처음 열면 목록을 보여 주고
// 확인을 받는다. 확인은 백엔드가 기억한다(studio.acknowledgeAllowedHosts — 확인 전이면 bot.start 가 denied 로 거절).
// 확인했는지는 studio.project 의 allowedHostsAcknowledged 로 안다. 저장만으로는 넓힌 목록이 확인되지 않으므로,
// 이미 확인한 프로젝트에서 저장하면(넓히는 저장은 확인 창을 거친 뒤) 저장한 목록으로 다시 확인을 남긴다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button, Card } from '@iris-box/ui';
import {
  Modal,
  SelectField,
  SettingSection,
  SkelCard,
  SkelGroup,
  Table,
  TextField,
} from '@iris-box/ui/components';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ToneTag } from '../icons.tsx';
import { ALLOWED, COMMON, SETUP } from './copy.ts';
import { ErrorLine, LoadError, StateIcon } from './parts.tsx';
import { useAction, useCall } from './rpc.ts';

type Project = MethodOutput<'studio.project'>['project'];
type Issue = MethodOutput<'studio.project'>['issues'][number];
export type AllowedHost = NonNullable<
  Project['network']
>['allowedHosts'][number];

const MAX_HOSTS = 20;
/** packages/studio-core 의 PATTERNS.allowedHost 와 같은 모양 (자세한 판정은 저장 뒤 P001) */
const HOST_PATTERN = /^[a-z0-9.:-]{1,253}(\/[0-9]{1,3})?$/;
const ISSUE_PATH = '/network/allowedHosts';

/** 같은 허용인지 비교하는 열쇠 (메모는 넓히기와 무관하다) */
function hostKey(entry: AllowedHost): string {
  const ports = entry.ports ? [...entry.ports].sort((a, b) => a - b) : [];
  return `${entry.host}|${ports.join(',')}`;
}

export function signature(hosts: readonly AllowedHost[]): string {
  return hosts.map(hostKey).sort().join(';');
}

/** 새 목록에서 옛 목록에 없던 허용(새 호스트, 바뀐 포트) — 이것이 있으면 넓히기다 */
export function widened(
  before: readonly AllowedHost[],
  after: readonly AllowedHost[]
): AllowedHost[] {
  const old = new Set(before.map(hostKey));
  return after.filter((entry) => !old.has(hostKey(entry)));
}

/** 포트 칸: "5000, 8080" → [5000, 8080]. 비면 undefined(80·443), 이상하면 null */
export function parsePorts(text: string): number[] | undefined | null {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const ports = parts.map(Number);
  const ok =
    parts.length <= 10 &&
    parts.every((part) => /^[0-9]+$/.test(part)) &&
    ports.every((port) => port >= 1 && port <= 65535) &&
    new Set(ports).size === ports.length;
  return ok ? ports : null;
}

export function AllowedHostsSection({
  client,
  focus = false,
}: {
  client: RpcClient | undefined;
  /** 다른 화면의 "설정 → 허용 주소" 로 왔으면 이 자리로 옮기고 포커스를 둔다 */
  focus?: boolean;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const target = anchor.current as HTMLDivElement;
    // jsdom 에는 scrollIntoView 가 없다 (브라우저에는 늘 있다)
    target.scrollIntoView?.({ block: 'start' });
    target.focus();
  }, [focus]);
  const projects = useCall(client, 'studio.projects', {});
  const list = projects.load.state === 'ok' ? projects.load.data.projects : [];
  const [chosen, setChosen] = useState<string | null>(null);
  const projectId = chosen ?? list[0]?.id ?? null;

  return (
    <SettingSection title={ALLOWED.section} description={ALLOWED.title}>
      <div id={ALLOWED.anchor} ref={anchor} tabIndex={-1} className="dj-pad">
        <Card muted className="dj-pad">
          {ALLOWED.explain.map((line) => (
            <p key={line} className="dj-note">
              {line}
            </p>
          ))}
        </Card>
        {projects.load.state === 'loading' && client ? (
          <SkelGroup>
            <SkelCard lines={2} />
          </SkelGroup>
        ) : null}
        {projects.load.state === 'error' ? (
          <LoadError load={projects.load} onRetry={projects.reload} />
        ) : null}
        {projects.load.state === 'ok' && list.length === 0 ? (
          <p className="dj-note">{ALLOWED.noProject}</p>
        ) : null}
        {list.length > 1 ? (
          <SelectField
            label={ALLOWED.project}
            value={projectId as string}
            onChange={(event) => setChosen(event.target.value)}
            options={list.map((p) => ({ value: p.id, label: p.name }))}
          />
        ) : null}
        {client && projectId ? (
          <ProjectHosts key={projectId} client={client} projectId={projectId} />
        ) : null}
      </div>
    </SettingSection>
  );
}

function IssueList({ issues }: { issues: readonly Issue[] }) {
  const mine = issues.filter((issue) => issue.path.startsWith(ISSUE_PATH));
  if (mine.length === 0) return null;
  return (
    <ul className="dj-block-list" aria-label={ALLOWED.caption}>
      {mine.map((issue) => (
        <li key={`${issue.path}-${issue.code}`} className="dj-row">
          <StateIcon
            value={
              issue.severity === 'error'
                ? { tone: 'bad', text: ALLOWED.issueError }
                : { tone: 'warn', text: ALLOWED.issueWarning }
            }
          />
          <span className="dj-mono">{issue.code}</span>
          <span>{issue.message}</span>
        </li>
      ))}
    </ul>
  );
}

function ProjectHosts({
  client,
  projectId,
}: {
  client: RpcClient;
  projectId: string;
}) {
  const loaded = useCall(client, 'studio.project', { projectId });
  /** 백엔드가 확인을 남기지 않았다(그 사이 파일의 목록이 바뀜) — 다시 읽은 목록 위에 알린다 */
  const [stale, setStale] = useState(false);
  if (loaded.load.state === 'loading') {
    return (
      <SkelGroup>
        <SkelCard lines={3} />
      </SkelGroup>
    );
  }
  if (loaded.load.state === 'error') {
    return <LoadError load={loaded.load} onRetry={loaded.reload} />;
  }
  return (
    <>
      {stale ? <ErrorLine message={ALLOWED.ackStale} /> : null}
      <HostsEditor
        // 다시 읽어 목록이나 확인 여부가 바뀌면 새 값에서 다시 시작한다
        key={`${signature(loaded.load.data.project.network?.allowedHosts ?? [])}#${String(loaded.load.data.allowedHostsAcknowledged)}`}
        client={client}
        projectId={projectId}
        project={loaded.load.data.project}
        initialIssues={loaded.load.data.issues}
        initialAcked={loaded.load.data.allowedHostsAcknowledged}
        onStale={() => {
          setStale(true);
          loaded.reload();
        }}
      />
    </>
  );
}

function HostsEditor({
  client,
  projectId,
  project,
  initialIssues,
  initialAcked,
  onStale,
}: {
  client: RpcClient;
  projectId: string;
  /** 처음 읽은 프로젝트 (허용 주소 목록의 출발점) */
  project: Project;
  initialIssues: Issue[];
  /** 백엔드가 아는 확인 여부. 알려 주지 않으면 목록이 비었을 때만 확인할 것이 없다고 본다 */
  initialAcked: boolean | undefined;
  /** 백엔드가 지금 파일의 목록과 달라 확인을 남기지 않았다 — 프로젝트를 다시 읽는다 */
  onStale: () => void;
}) {
  const [saved, setSaved] = useState<AllowedHost[]>(
    project.network?.allowedHosts ?? []
  );
  const [hosts, setHosts] = useState<AllowedHost[]>(saved);
  const [issues, setIssues] = useState<Issue[]>(initialIssues);
  const [acked, setAcked] = useState(() => initialAcked ?? saved.length === 0);
  const [confirm, setConfirm] = useState<AllowedHost[] | null>(null);
  const [done, setDone] = useState(false);
  const action = useAction();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dirty =
    signature(hosts) !== signature(saved) || noteChanged(saved, hosts);

  /**
   * 백엔드에 확인을 남긴다. 못 남기면 확인 전으로 두어 확인 카드로 다시 시도할 수 있게 한다
   * (넓힌 저장 뒤라면 백엔드도 이제 확인 전이다). 그 사이 파일의 목록이 바뀌어 남기지 않았으면 프로젝트를 다시 읽는다
   */
  const acknowledge = async (list: AllowedHost[]): Promise<void> => {
    const outcome = await action.run(async () => {
      const result = await client.call('studio.acknowledgeAllowedHosts', {
        projectId,
        allowedHosts: list,
        confirm: true,
      });
      return result.acknowledged ? 'ok' : 'stale';
    });
    setAcked(outcome === 'ok');
    if (outcome === 'stale') onStale();
  };

  const write = async () => {
    setConfirm(null);
    const result = await action.run(async () => {
      // 화면을 연 뒤에 다른 곳(Studio 등)이 프로젝트의 다른 항목을 고쳤을 수 있다 — 저장 직전에 다시 읽어 network 만 바꾼다
      const latest = await client.call('studio.project', { projectId });
      const next: Project = {
        ...latest.project,
        network: { allowedHosts: hosts },
      };
      return client.call('studio.saveProject', { projectId, project: next });
    });
    if (!result) return;
    setIssues(result.issues);
    setSaved(hosts);
    // 이미 확인한 목록에서 더한 것은 방금 확인 창을 거쳤다. 확인하지 않은 목록에서 몇 줄 지운 것은 확인이 아니다 —
    // 남은 줄을 아직 아무도 보지 않았으므로 확인 카드를 그대로 둔다
    setDone(true);
    if (acked) await acknowledge(hosts);
  };

  const save = () => {
    const added = widened(saved, hosts);
    if (added.length > 0) setConfirm(added);
    else void write();
  };

  const edit = (next: AllowedHost[]) => {
    setDone(false);
    setHosts(next);
  };

  return (
    <div className="dj-stack">
      {!acked ? (
        <Card muted className="dj-pad" role="alert" data-testid="allowed-ack">
          <p className="dj-row">
            <ToneTag tone="warn" text={SETUP.login.must} />
            <strong>{ALLOWED.ackTitle}</strong>
          </p>
          <p className="dj-note">{ALLOWED.ackLead}</p>
          <HostList hosts={saved} />
          <div className="dj-row">
            <Button
              variant="ink"
              disabled={action.busy}
              onClick={() => void acknowledge(saved)}
            >
              {ALLOWED.ackAccept}
            </Button>
          </div>
        </Card>
      ) : null}
      <Table
        caption={ALLOWED.caption}
        rows={hosts}
        rowKey={(row) => row.host}
        empty={<p className="dj-note">{ALLOWED.empty}</p>}
        columns={[
          {
            key: 'host',
            header: ALLOWED.colHost,
            render: (row) => <span className="dj-mono">{row.host}</span>,
          },
          {
            key: 'ports',
            header: ALLOWED.colPorts,
            render: (row) => <span className="dj-mono">{portsText(row)}</span>,
          },
          {
            key: 'note',
            header: ALLOWED.colNote,
            render: (row) => row.note ?? COMMON.none,
          },
          {
            key: 'remove',
            header: ALLOWED.colRemove,
            render: (row) => (
              <Button
                size="sm"
                aria-label={ALLOWED.removeLabel(row.host)}
                onClick={() => edit(hosts.filter((h) => h.host !== row.host))}
              >
                {ALLOWED.remove}
              </Button>
            ),
          },
        ]}
      />
      <IssueList issues={issues} />
      <AddHostForm hosts={hosts} onAdd={(entry) => edit([...hosts, entry])} />
      {action.error ? <ErrorLine message={action.error} /> : null}
      <div className="dj-row">
        <Button variant="ink" disabled={!dirty || action.busy} onClick={save}>
          {action.busy ? ALLOWED.saving : ALLOWED.save}
        </Button>
        {dirty ? <span className="dj-note">{ALLOWED.dirty}</span> : null}
        {done ? (
          <span className="dj-note" role="status">
            {ALLOWED.saved}
          </span>
        ) : null}
      </div>
      {confirm ? (
        <Modal
          open
          size="sm"
          title={ALLOWED.confirmTitle}
          onClose={() => setConfirm(null)}
          initialFocusRef={cancelRef}
          closeLabel={COMMON.close}
          footer={
            <>
              <button
                ref={cancelRef}
                type="button"
                className="dj-btn dj-btn-line"
                onClick={() => setConfirm(null)}
              >
                {ALLOWED.confirmCancel}
              </button>
              <Button variant="ink" onClick={() => void write()}>
                {ALLOWED.confirmAccept}
              </Button>
            </>
          }
        >
          <p className="dj-note">{ALLOWED.confirmLead}</p>
          <HostList hosts={confirm} />
        </Modal>
      ) : null}
    </div>
  );
}

function portsText(entry: AllowedHost): string {
  return entry.ports ? entry.ports.join(', ') : ALLOWED.defaultPorts;
}

function noteChanged(
  before: readonly AllowedHost[],
  after: readonly AllowedHost[]
): boolean {
  const notes = new Map(before.map((h) => [h.host, h.note]));
  return after.some((h) => notes.get(h.host) !== h.note);
}

function HostList({ hosts }: { hosts: readonly AllowedHost[] }) {
  return (
    <ul className="dj-block-list">
      {hosts.map((h) => (
        <li key={h.host} className="dj-row">
          <span className="dj-mono">{h.host}</span>
          <span className="dj-mono dj-note">{portsText(h)}</span>
          {h.note ? <span className="dj-note">{h.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function AddHostForm({
  hosts,
  onAdd,
}: {
  hosts: readonly AllowedHost[];
  onAdd: (entry: AllowedHost) => void;
}) {
  const [host, setHost] = useState('');
  const [ports, setPorts] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ host?: string; ports?: string }>({});
  const full = hosts.length >= MAX_HOSTS;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = host.trim().toLowerCase();
    const parsed = parsePorts(ports);
    const found: { host?: string; ports?: string } = {};
    if (!HOST_PATTERN.test(name)) found.host = ALLOWED.hostInvalid;
    else if (hosts.some((h) => h.host === name))
      found.host = ALLOWED.hostDuplicate;
    if (parsed === null) found.ports = ALLOWED.portsInvalid;
    setErrors(found);
    if (found.host || found.ports) return;
    onAdd({
      host: name,
      ...(parsed ? { ports: parsed } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setHost('');
    setPorts('');
    setNote('');
  };

  return (
    <form className="dj-stack" onSubmit={submit} noValidate>
      <div className="dj-split">
        <TextField
          label={ALLOWED.host}
          hint={ALLOWED.hostHint}
          error={errors.host}
          mono
          maxLength={256}
          value={host}
          onChange={(event) => setHost(event.target.value)}
        />
        <TextField
          label={ALLOWED.ports}
          hint={ALLOWED.portsHint}
          error={errors.ports}
          mono
          maxLength={80}
          value={ports}
          onChange={(event) => setPorts(event.target.value)}
        />
        <TextField
          label={ALLOWED.note}
          maxLength={100}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {full ? <p className="dj-note">{ALLOWED.full}</p> : null}
      <div className="dj-row">
        <Button type="submit" disabled={full}>
          {ALLOWED.add}
        </Button>
      </div>
    </form>
  );
}
