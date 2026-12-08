// 화면 8 — 봇 로그. 세 보기: 로그(표준 출력 · 오류를 줄 단위로, 최근 5,000줄) / 실행 기록(기능별 트리거 → 조건 → 단계) / Iris-EX 로그(IrisLogs).
// 로그에는 대화 내용이 들어 있다 — 글자로만 그리고, 이 컴퓨터 밖으로 보내지 않는다.
import type { EventPayload, RpcClient } from '@iris-box/contract';
import { Button } from '@iris-box/ui';
import {
  SegmentedTabs,
  SettingEmpty,
  SettingSearchInput,
  SettingSegment,
  SkelCard,
  SkelGroup,
  TabHeader,
  Table,
  ToggleSwitch,
} from '@iris-box/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { LOGS, OUTCOME } from './copy.ts';
import { useStudio } from './context.ts';
import { useBotStatus } from './FeatureList.tsx';
import { useAllowedHostsGate } from './hostsGate.ts';
import { errorText } from './load.ts';
import { ErrorBlock } from './states.tsx';
import { IrisLogs } from './IrisLogs.tsx';
import { traceLabel } from './trace.ts';

/**
 * npm 은 안내(notice)와 경고(warn)도 표준 오류로 쓴다. 그런 줄을 "오류"로 붙이면 실패의 까닭처럼 보이므로 따로 붙인다
 * (샌드박스 빌드의 줄은 앞에 "[샌드박스] "가 붙는다)
 */
const NPM_LEVEL = /^(?:\[샌드박스\] )?npm (notice|warn)\b/;

function StreamTag({ line }: { line: LogLine }) {
  if (line.stream === 'stdout') {
    return <span className="dj-muted">{LOGS.stdout}</span>;
  }
  const level = NPM_LEVEL.exec(line.line)?.[1];
  if (level === 'notice') {
    return <span className="dj-muted">{LOGS.notice}</span>;
  }
  if (level === 'warn') return <ToneTag tone="warn" text={LOGS.warning} />;
  return <ToneTag tone="bad" text={LOGS.stderr} />;
}

/** 화면에 남기는 줄 수 (docs/STUDIO.md 5.5) */
export const MAX_LINES = 5000;

export type LogLine = EventPayload<'bot.log'> & { seq: number };
/** 실행 기록에는 시각이 없어 받은 시각을 붙인다 */
export type TraceRow = EventPayload<'bot.trace'> & {
  seq: number;
  receivedMs: number;
};

export interface LogBuffer {
  lines: LogLine[];
  traces: TraceRow[];
  clear: (view: 'log' | 'trace') => void;
}

/**
 * 봇 로그 · 실행 기록을 프로젝트 단위로 모은다 (Studio 화면 입구가 쥔다).
 * 로그 화면을 열기 전이나 다른 Studio 화면에 있는 동안 온 줄도 남는다. 최근 MAX_LINES 줄까지.
 */
export function useLogBuffer(
  client: RpcClient | null,
  projectId: string | null
): LogBuffer {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [traces, setTraces] = useState<TraceRow[]>([]);
  const seq = useRef(0);
  useEffect(() => {
    setLines([]);
    setTraces([]);
    if (client === null || projectId === null) return;
    const stopLog = client.subscribe('bot.log', { projectId }, (line) => {
      seq.current += 1;
      const next = { ...line, seq: seq.current };
      setLines((list) => [...list.slice(-(MAX_LINES - 1)), next]);
    });
    const stopTrace = client.subscribe('bot.trace', { projectId }, (row) => {
      seq.current += 1;
      const next = { ...row, seq: seq.current, receivedMs: Date.now() };
      setTraces((list) => [...list.slice(-(MAX_LINES - 1)), next]);
    });
    return () => {
      stopLog();
      stopTrace();
    };
  }, [client, projectId]);
  const clear = useCallback(
    (view: 'log' | 'trace') => (view === 'log' ? setLines([]) : setTraces([])),
    []
  );
  return { lines, traces, clear };
}

function clock(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function BotLogs() {
  const { client, projectId, notify, logs } = useStudio();
  const { lines, traces } = logs;
  const { bot, setBot } = useBotStatus();
  const guarded = useAllowedHostsGate();
  const [view, setView] = useState<'log' | 'trace' | 'iris'>('log');
  const [filter, setFilter] = useState<'all' | 'errors'>('all');
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  // 따라가기: 새 줄이 오면 맨 아래로
  useEffect(() => {
    const list = listRef.current;
    if (follow && list !== null) list.scrollTop = list.scrollHeight;
  }, [lines, follow]);

  const act = (method: 'bot.start' | 'bot.restart') => {
    setBusy(true);
    guarded(() => client.call(method, { projectId })).then(
      (status) => {
        setBusy(false);
        if (status) setBot(status);
      },
      (error: unknown) => {
        setBusy(false);
        notify({
          tone: 'bad',
          title: LOGS.startFailed,
          message: errorText(error, ''),
        });
      }
    );
  };

  const q = query.trim().toLowerCase();
  const shown = lines.filter(
    (line) =>
      (filter === 'all' || line.stream === 'stderr') &&
      (q === '' || line.line.toLowerCase().includes(q))
  );

  return (
    <section className="dj-stack" aria-label={LOGS.title}>
      <TabHeader
        title={LOGS.title}
        description={LOGS.privacy}
        actions={
          <>
            <SegmentedTabs
              label={LOGS.views}
              value={view}
              onChange={setView}
              items={[
                {
                  value: 'log',
                  label: LOGS.viewLog,
                  panelId: 'studio-logs-panel',
                },
                {
                  value: 'trace',
                  label: LOGS.viewTrace,
                  panelId: 'studio-logs-panel',
                },
                {
                  value: 'iris',
                  label: LOGS.viewIris,
                  panelId: 'studio-logs-panel',
                },
              ]}
            />
            {view === 'iris' ? null : (
              <Button onClick={() => logs.clear(view)}>
                <span>{LOGS.clear}</span>
              </Button>
            )}
          </>
        }
        footer={
          view === 'log' ? (
            <div className="dj-row">
              <SettingSegment
                label={LOGS.filter}
                value={filter}
                options={[
                  { value: 'all', label: LOGS.filterAll },
                  { value: 'errors', label: LOGS.filterErrors },
                ]}
                onChange={setFilter}
              />
              <SettingSearchInput
                label={LOGS.search}
                placeholder={LOGS.searchPlaceholder}
                value={query}
                onChange={setQuery}
              />
              <span className="dj-row">
                <ToggleSwitch
                  label={LOGS.follow}
                  checked={follow}
                  onChange={setFollow}
                />
                <span aria-hidden="true">{LOGS.follow}</span>
              </span>
            </div>
          ) : undefined
        }
      />
      {view === 'iris' ? (
        <div id="studio-logs-panel" role="tabpanel" aria-label={LOGS.viewIris}>
          <IrisLogs />
        </div>
      ) : (
        <>
          {bot === null ? (
            <SkelGroup>
              <SkelCard lines={2} />
            </SkelGroup>
          ) : null}
          {bot?.state === 'crashed' ? (
            <ErrorBlock
              title={LOGS.crashed(bot.exitCode)}
              message={bot.lastError ?? ''}
              extra={
                <Button
                  variant="ink"
                  disabled={busy}
                  onClick={() => act('bot.restart')}
                >
                  <span>{LOGS.restart}</span>
                </Button>
              }
            />
          ) : null}
          {bot?.state === 'stopped' && lines.length === 0 ? (
            <div className="dj-card">
              <SettingEmpty
                title={LOGS.offTitle}
                description={LOGS.offDescription}
                action={
                  <Button
                    variant="ink"
                    disabled={busy}
                    onClick={() => act('bot.start')}
                  >
                    <span>{LOGS.start}</span>
                  </Button>
                }
              />
            </div>
          ) : (
            <div
              id="studio-logs-panel"
              role="tabpanel"
              aria-label={view === 'log' ? LOGS.viewLog : LOGS.viewTrace}
            >
              {view === 'log' ? (
                <div className="dj-card dj-pad">
                  {lines.length === 0 ? (
                    <p className="dj-note">{LOGS.empty}</p>
                  ) : shown.length === 0 ? (
                    <p className="dj-note">{LOGS.noMatch}</p>
                  ) : null}
                  <ol
                    ref={listRef}
                    className="dj-block-list dj-mono"
                    role="log"
                    aria-label={LOGS.list}
                  >
                    {shown.map((line) => (
                      <li key={line.seq}>
                        <span className="dj-muted">{clock(line.timeMs)}</span>{' '}
                        <StreamTag line={line} /> {line.line}
                      </li>
                    ))}
                  </ol>
                  <p className="dj-hint">{LOGS.kept(MAX_LINES)}</p>
                </div>
              ) : (
                <Table
                  caption={LOGS.traceCaption}
                  rows={[...traces].sort(
                    (a, b) =>
                      a.featureId.localeCompare(b.featureId) || b.seq - a.seq
                  )}
                  rowKey={(row) => String(row.seq)}
                  empty={<SettingEmpty compact title={LOGS.traceEmpty} />}
                  columns={[
                    {
                      key: 'time',
                      header: LOGS.colTime,
                      numeric: true,
                      render: (row) => clock(row.receivedMs),
                    },
                    {
                      key: 'feature',
                      header: LOGS.colFeature,
                      render: (row) => (
                        <span className="dj-mono">{row.featureId}</span>
                      ),
                    },
                    {
                      key: 'at',
                      header: LOGS.colAt,
                      render: (row) => traceLabel(row.at),
                    },
                    {
                      key: 'outcome',
                      header: LOGS.colOutcome,
                      render: (row) => (
                        <ToneTag
                          tone={OUTCOME[row.outcome].tone}
                          text={OUTCOME[row.outcome].text}
                        />
                      ),
                    },
                    {
                      key: 'note',
                      header: LOGS.colNote,
                      render: (row) => row.note ?? '',
                    },
                  ]}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
