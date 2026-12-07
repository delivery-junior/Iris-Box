// 허용 주소 (docs/STUDIO.md 2.6 · 화면 9 "설정 → 프로젝트 → 허용 주소"). HTTP 단계가 사설망 기기에 요청해도 되는 곳.
// 위험을 먼저 설명하고, 더하거나 넓히는 저장은 확인 창을 거친다(취소가 기본 포커스). 줄이기 · 메모만 바꾸기는 묻지 않는다.
// 계약은 따로 없다 — studio.project 로 읽은 Project.network 를 studio.saveProject 로 쓴다.
// 설정 화면(WP-12)도 그대로 넣을 수 있게 StudioContext 없이 props 만 받는다.
import type { RpcClient } from '@iris-box/contract';
import {
  PATTERNS,
  type AllowedHost,
  type Project,
} from '@iris-box/studio-core';
import { validator } from '@iris-box/studio-core/validate';
import { Button } from '@iris-box/ui';
import {
  SettingSection,
  Table,
  TextField,
  type ToastInput,
} from '@iris-box/ui/components';
import { useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { HOSTS } from './copy.ts';
import { issuesUnder, type Issue } from './editor/draft.ts';
import { IssueList } from './editor/inputs.tsx';
import { errorText } from './load.ts';

const DEFAULT_PORTS = [80, 443];
const HOST = new RegExp(PATTERNS.allowedHost);

/** "5000, 8080" → [5000, 8080]. 비우면 undefined(80 · 443), 틀리면 null */
export function parsePorts(text: string): number[] | undefined | null {
  const parts = text
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (parts.length === 0) return undefined;
  const ports = parts.map(Number);
  const ok = ports.every(
    (p, i) => /^[0-9]+$/.test(parts[i] as string) && p >= 1 && p <= 65535
  );
  return ok && ports.length <= 10 ? [...new Set(ports)] : null;
}

/** 저장한 것보다 넓어졌는지 (새 호스트이거나 새 포트) */
export function widens(
  saved: readonly AllowedHost[],
  next: readonly AllowedHost[]
): AllowedHost[] {
  return next.filter((entry) => {
    const before = saved.find((s) => s.host === entry.host);
    if (before === undefined) return true;
    const had = before.ports ?? DEFAULT_PORTS;
    return (entry.ports ?? DEFAULT_PORTS).some((p) => !had.includes(p));
  });
}

export function AllowedHosts({
  client,
  projectId,
  project,
  onSaved,
  notify,
}: {
  client: RpcClient;
  projectId: string;
  project: Project;
  onSaved: (project: Project) => void;
  notify: (toast: ToastInput) => void;
}) {
  const saved = project.network?.allowedHosts ?? [];
  const [list, setList] = useState<AllowedHost[]>(saved);
  const [host, setHost] = useState('');
  const [ports, setPorts] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<AllowedHost[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedIssues, setSavedIssues] = useState<Issue[]>([]);

  const next: Project = { ...project, network: { allowedHosts: list } };
  const issues = [
    ...issuesUnder(validator.project(next).issues, '/network'),
    ...savedIssues,
  ];
  const dirty = JSON.stringify(list) !== JSON.stringify(saved);
  const parsedPorts = parsePorts(ports);
  const hostProblem =
    host === '' || HOST.test(host) ? undefined : HOSTS.hostHint;

  const write = () => {
    setBusy(true);
    client.call('studio.saveProject', { projectId, project: next }).then(
      (result) => {
        setBusy(false);
        setConfirming(null);
        setSavedIssues(issuesUnder(result.issues, '/network'));
        notify({ tone: 'good', title: HOSTS.saved });
        onSaved(next);
      },
      (error: unknown) => {
        setBusy(false);
        setConfirming(null);
        notify({
          tone: 'bad',
          title: HOSTS.saveFailed,
          message: errorText(error, ''),
        });
      }
    );
  };

  return (
    <SettingSection
      title={HOSTS.title}
      description={
        <>
          {HOSTS.explain.map((line) => (
            <span key={line} className="dj-stack">
              {line}
            </span>
          ))}
        </>
      }
    >
      <div className="dj-stack dj-pad">
        <Table
          caption={HOSTS.caption}
          rows={list}
          rowKey={(entry) => entry.host}
          empty={<p className="dj-note">{HOSTS.empty}</p>}
          columns={[
            {
              key: 'host',
              header: HOSTS.colHost,
              render: (entry) => <span className="dj-mono">{entry.host}</span>,
            },
            {
              key: 'ports',
              header: HOSTS.colPorts,
              numeric: true,
              render: (entry) =>
                entry.ports === undefined ? (
                  <span className="dj-muted">{HOSTS.portsDefault}</span>
                ) : (
                  entry.ports.join(', ')
                ),
            },
            {
              key: 'note',
              header: HOSTS.colNote,
              render: (entry) => entry.note ?? '',
            },
            {
              key: 'remove',
              header: HOSTS.colRemove,
              render: (entry) => (
                <Button
                  size="sm"
                  aria-label={HOSTS.remove(entry.host)}
                  onClick={() => setList(list.filter((e) => e !== entry))}
                >
                  <span>×</span>
                </Button>
              ),
            },
          ]}
        />
        <IssueList issues={issues} />
        <div className="dj-row">
          <TextField
            label={HOSTS.host}
            mono
            value={host}
            placeholder={HOSTS.hostPlaceholder}
            hint={HOSTS.hostHint}
            error={hostProblem}
            onChange={(event) =>
              setHost(event.target.value.trim().toLowerCase())
            }
          />
          <TextField
            label={HOSTS.ports}
            mono
            value={ports}
            placeholder={HOSTS.portsPlaceholder}
            hint={HOSTS.portsHint}
            error={parsedPorts === null ? HOSTS.portsInvalid : undefined}
            onChange={(event) => setPorts(event.target.value)}
          />
          <TextField
            label={HOSTS.note}
            value={note}
            maxLength={100}
            placeholder={HOSTS.notePlaceholder}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button
            disabled={
              host === '' ||
              hostProblem !== undefined ||
              parsedPorts === null ||
              list.length >= 20
            }
            onClick={() => {
              const entry: AllowedHost = { host };
              if (parsedPorts) entry.ports = parsedPorts;
              if (note.trim() !== '') entry.note = note.trim();
              setList([...list.filter((e) => e.host !== host), entry]);
              setHost('');
              setPorts('');
              setNote('');
            }}
          >
            <span>{HOSTS.add}</span>
          </Button>
        </div>
        <div className="dj-row">
          <Button
            variant="ink"
            disabled={!dirty || busy}
            onClick={() => {
              const wider = widens(saved, list);
              if (wider.length > 0) setConfirming(wider);
              else write();
            }}
          >
            <span>{HOSTS.save}</span>
          </Button>
        </div>
      </div>
      {confirming !== null ? (
        <ConfirmDialog
          title={HOSTS.confirmTitle}
          confirmLabel={HOSTS.confirm}
          busy={busy}
          onConfirm={write}
          onClose={() => setConfirming(null)}
        >
          <div className="dj-stack">
            <p className="dj-note">{HOSTS.confirmBody}</p>
            <ul className="dj-block-list dj-mono" aria-label={HOSTS.caption}>
              {confirming.map((entry) => (
                <li key={entry.host}>
                  {entry.host} : {(entry.ports ?? DEFAULT_PORTS).join(', ')}
                </li>
              ))}
            </ul>
          </div>
        </ConfirmDialog>
      ) : null}
    </SettingSection>
  );
}
