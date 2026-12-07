// 화면 4 — 기능 목록. 클릭으로 만든 기능과 코드로 쓴 기능을 한 표에. 상태 태그는 docs/STUDIO.md 화면 4 의 표.
// 위의 "적용" 띠: 구조가 바뀐 기능이 있거나 봇이 다시 시작해야 하면 → 코드 만들기 + 봇 다시 시작 (자동으로 다시 시작하지 않는다).
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import type { Feature } from '@iris-box/studio-core';
import { Button, Tag } from '@iris-box/ui';
import {
  Modal,
  SettingChoiceList,
  SettingEmpty,
  SettingSearchInput,
  SkelGroup,
  SkelTable,
  TabHeader,
  TabHeaderRefreshButton,
  Table,
  TextField,
} from '@iris-box/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { APPLY, CREATE, LIST, STARTERS, COMMON } from './copy.ts';
import { useStudio } from './context.ts';
import { isFeatureId, newFeature, type Starter } from './editor/draft.ts';
import { FeatureEditor } from './editor/FeatureEditor.tsx';
import type { PreviewInput } from './editor/TemplatesEditor.tsx';
import { useAllowedHostsGate } from './hostsGate.ts';
import { errorText, useLoad } from './load.ts';
import { ErrorBlock } from './states.tsx';
import { needsRegenerate, stateTags } from './status.ts';

type Row = MethodOutput<'studio.features'>['features'][number];
export type Bot = MethodOutput<'bot.status'>;
type Editing =
  | { kind: 'existing'; featureId: string }
  | { kind: 'new'; feature: Feature }
  | null;

const STARTER_KEYS: readonly Starter[] = [
  'keyword',
  'command',
  'join',
  'schedule',
];

/** 봇 상태 (Studio 화면 입구가 프로젝트마다 하나 쥔 것 — useBotSubscription) */
export function useBotStatus(): {
  bot: Bot | null;
  setBot: (bot: Bot) => void;
} {
  const { bot, setBot } = useStudio();
  return { bot, setBot };
}

/** 봇 상태를 처음 한 번 읽고, 바뀌면 받는다. 프로젝트가 없으면 null */
export function useBotSubscription(
  client: RpcClient | null,
  projectId: string | null
): { bot: Bot | null; setBot: (bot: Bot) => void } {
  const [bot, setBot] = useState<Bot | null>(null);
  const current = useRef(projectId);
  useEffect(() => {
    current.current = projectId;
    setBot(null);
    if (client === null || projectId === null) return;
    // 바뀜 알림을 먼저 받았으면 처음 물은 것의 (더 옛) 응답은 버린다. 화면을 떠난 뒤 온 것도
    let fresh = true;
    client.call('bot.status', { projectId }).then(
      (status) => {
        if (fresh) setBot(status);
      },
      () => {}
    );
    const stop = client.subscribe(
      'bot.statusChanged',
      { projectId },
      (status) => {
        fresh = false;
        setBot(status);
      }
    );
    return () => {
      fresh = false;
      stop();
    };
  }, [client, projectId]);
  // 켜기·끄기의 응답은 그것을 보낸 프로젝트의 것 — 그 사이 다른 프로젝트를 골랐으면 버린다
  const update = useCallback(
    (status: Bot) => {
      if (current.current === projectId) setBot(status);
    },
    [projectId]
  );
  return { bot, setBot: update };
}

export function FeatureList({ preview }: { preview: PreviewInput }) {
  const { client, projectId, notify } = useStudio();
  const { loaded, reload } = useLoad(
    () => client.call('studio.features', { projectId }),
    projectId,
    COMMON.loadFailed
  );
  const { bot, setBot } = useBotStatus();
  const guarded = useAllowedHostsGate();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [creating, setCreating] = useState<Starter | null>(null);
  const [busy, setBusy] = useState<'apply' | 'generate' | null>(null);
  const [restartPending, setRestartPending] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);

  // Ctrl/⌘+K: 기능 찾기
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        (
          (searchRef.current as HTMLDivElement).querySelector(
            'input'
          ) as HTMLInputElement
        ).focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rows: Row[] = loaded.state === 'ok' ? loaded.data.features : [];
  const pending = rows.filter(
    (row) => row.origin === 'studio' && needsRegenerate(row)
  ).length;
  const showBand =
    pending > 0 || restartPending || bot?.restartPending === true;

  const generate = (restart: boolean) => {
    setBusy(restart ? 'apply' : 'generate');
    client
      .call('studio.generate', { projectId })
      .then(async (result) => {
        const count = (action: string) =>
          result.decisions.filter((d) => d.action === action).length;
        notify({
          tone: count('skipped') > 0 ? 'warn' : 'good',
          title: APPLY.generated(count('written'), count('skipped')),
          message: APPLY.unchanged(count('unchanged')),
        });
        if (!restart) {
          // 이미 다시 시작이 필요했으면 그대로 둔다
          setRestartPending((pending) => pending || result.restartRequired);
          return;
        }
        const running = bot?.state === 'running';
        // 이번에 만든 것뿐 아니라 이미 기다리던 다시 시작도 함께 반영한다
        const needed =
          result.restartRequired ||
          restartPending ||
          bot?.restartPending === true;
        if (needed && running) {
          // 다시 시작은 허용 주소를 확인한 뒤에 — 막히면 기다리는 다시 시작은 그대로 남긴다.
          // 이 화면을 떠나면 그 표시를 잃으므로 설정으로 옮기지 않고 알리기만 한다
          const status = await guarded(
            () => client.call('bot.restart', { projectId }),
            { open: false }
          );
          if (status === null) {
            setRestartPending(true);
            return;
          }
          setBot(status);
          notify({ tone: 'good', title: APPLY.restarted });
        } else if (needed) {
          notify({ tone: 'neutral', title: APPLY.notRunning });
        }
        setRestartPending(false);
      })
      .then(
        () => {
          setBusy(null);
          reload();
        },
        (error: unknown) => {
          setBusy(null);
          notify({
            tone: 'bad',
            title: restart ? APPLY.failed : APPLY.generateFailed,
            message: errorText(error, ''),
          });
        }
      );
  };

  const q = query.trim().toLowerCase();
  const shown = rows.filter(
    (row) =>
      q === '' ||
      row.name.toLowerCase().includes(q) ||
      row.id.includes(q) ||
      row.triggerLabel.toLowerCase().includes(q)
  );
  const studioIds = rows.map((row) => row.id);

  return (
    <section className="dj-stack" aria-label={LIST.title}>
      <TabHeader
        title={LIST.title}
        badges={
          loaded.state === 'ok' ? (
            <Tag>{LIST.count(rows.length)}</Tag>
          ) : undefined
        }
        description={LIST.description}
        actions={
          <>
            <TabHeaderRefreshButton
              label={LIST.refresh}
              spinning={loaded.state === 'loading'}
              onClick={reload}
            />
            <Button
              disabled={busy !== null}
              aria-busy={busy === 'generate' || undefined}
              onClick={() => generate(false)}
            >
              <span>{LIST.generate}</span>
            </Button>
            <Button
              variant="accent"
              disabled={loaded.state !== 'ok'}
              onClick={() => setCreating('keyword')}
            >
              <span>{LIST.create}</span>
            </Button>
          </>
        }
        footer={
          <div ref={searchRef}>
            <SettingSearchInput
              label={LIST.search}
              placeholder={LIST.searchPlaceholder}
              value={query}
              onChange={setQuery}
            />
          </div>
        }
      />
      {showBand ? (
        <div className="dj-card dj-pad" role="status" data-testid="apply-band">
          <p className="dj-inline">
            <span className="dj-note">{APPLY.band(pending)}</span>
            <Button
              disabled={busy !== null}
              aria-busy={busy === 'apply' || undefined}
              onClick={() => generate(true)}
            >
              <span>{busy === 'apply' ? APPLY.applying : APPLY.apply}</span>
            </Button>
          </p>
        </div>
      ) : null}
      {loaded.state === 'loading' ? (
        <SkelGroup>
          <SkelTable rows={5} columns={4} />
        </SkelGroup>
      ) : null}
      {loaded.state === 'error' ? (
        <ErrorBlock
          title={COMMON.loadFailed}
          message={loaded.message}
          onRetry={reload}
        />
      ) : null}
      {loaded.state === 'ok' && rows.length === 0 ? (
        <div className="dj-card">
          <SettingEmpty
            title={LIST.emptyTitle}
            description={LIST.emptyDescription}
            action={
              <div className="dj-row">
                {STARTER_KEYS.map((starter) => (
                  <Button key={starter} onClick={() => setCreating(starter)}>
                    <span>{STARTERS[starter].label}</span>
                  </Button>
                ))}
              </div>
            }
          />
        </div>
      ) : null}
      {loaded.state === 'ok' && rows.length > 0 ? (
        <Table
          caption={LIST.caption}
          rows={shown}
          rowKey={(row) => `${row.origin}:${row.id}`}
          empty={<SettingEmpty compact title={LIST.noMatch(query)} />}
          columns={[
            {
              key: 'name',
              header: LIST.colName,
              render: (row) => (
                <span className="dj-stack">
                  {row.origin === 'studio' ? (
                    <span>
                      <button
                        type="button"
                        className="dj-btn dj-btn-line dj-btn-sm"
                        aria-label={LIST.open(row.name)}
                        onClick={() =>
                          setEditing({ kind: 'existing', featureId: row.id })
                        }
                      >
                        <span>{row.name}</span>
                      </button>
                    </span>
                  ) : (
                    <span>{row.name}</span>
                  )}
                  {row.description ? (
                    <span className="dj-note">{row.description}</span>
                  ) : null}
                </span>
              ),
            },
            {
              key: 'trigger',
              header: LIST.colTrigger,
              render: (row) => row.triggerLabel,
            },
            {
              key: 'rooms',
              header: LIST.colRooms,
              numeric: true,
              render: (row) =>
                row.enabledRooms === undefined ? COMMON.dash : row.enabledRooms,
            },
            {
              key: 'state',
              header: LIST.colState,
              render: (row) => (
                <span className="dj-row">
                  {stateTags(row).map((tag) => (
                    <ToneTag key={tag.text} tone={tag.tone} text={tag.text} />
                  ))}
                </span>
              ),
            },
          ]}
        />
      ) : null}
      {creating !== null ? (
        <CreateDialog
          starter={creating}
          taken={studioIds}
          onClose={() => setCreating(null)}
          onCreate={(feature) => {
            setCreating(null);
            setEditing({ kind: 'new', feature });
          }}
        />
      ) : null}
      {editing !== null ? (
        <FeatureEditor
          target={editing}
          preview={preview}
          onClose={() => setEditing(null)}
          onSaved={(outcome) => {
            if (outcome.restartRequired) setRestartPending(true);
            // 새 기능도 같은 편집 창에서 이어 고친다 (다시 불러오면 저장 중에 고친 것이 사라진다)
            reload();
          }}
        />
      ) : null}
    </section>
  );
}

function CreateDialog({
  starter: initial,
  taken,
  onClose,
  onCreate,
}: {
  starter: Starter;
  taken: readonly string[];
  onClose: () => void;
  onCreate: (feature: Feature) => void;
}) {
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [starter, setStarter] = useState<Starter>(initial);
  const [tried, setTried] = useState(false);
  const idProblem =
    id === ''
      ? undefined
      : !isFeatureId(id)
        ? CREATE.idInvalid
        : taken.includes(id)
          ? CREATE.idTaken(id)
          : undefined;
  const nameProblem =
    tried && name.trim() === '' ? CREATE.nameRequired : undefined;
  const submit = () => {
    setTried(true);
    if (name.trim() === '' || id === '' || idProblem !== undefined) return;
    onCreate(newFeature(id, name.trim(), starter));
  };
  return (
    <Modal
      open
      size="md"
      title={CREATE.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>
            <span>{COMMON.cancel}</span>
          </Button>
          <Button variant="ink" onClick={submit}>
            <span>{CREATE.submit}</span>
          </Button>
        </>
      }
    >
      <form
        className="dj-stack"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={CREATE.name}
          value={name}
          placeholder={CREATE.namePlaceholder}
          error={nameProblem}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={CREATE.id}
          mono
          value={id}
          hint={CREATE.idHint}
          error={
            idProblem ?? (tried && id === '' ? CREATE.idInvalid : undefined)
          }
          onChange={(event) => setId(event.target.value.trim())}
        />
        <SettingChoiceList
          label={CREATE.starter}
          value={starter}
          onChange={setStarter}
          options={STARTER_KEYS.map((key) => ({
            value: key,
            label: STARTERS[key].label,
            meta: STARTERS[key].hint,
          }))}
        />
      </form>
    </Modal>
  );
}
