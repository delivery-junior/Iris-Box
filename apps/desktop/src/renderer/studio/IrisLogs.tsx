// 로그 화면의 "Iris-EX 로그" 보기 — 프로젝트가 쓰는 Iris-EX 의 데몬 로그(GET /ex/logs, 0.2.0 이상).
// 처음에는 Iris-EX 가 가진 줄을 끝까지 읽고, 새로고침은 마지막으로 본 줄 뒤부터 더 읽는다. 최근 MAX_IRIS_LINES 줄까지.
// 비밀값·메시지 본문은 Iris-EX 가 가린 그대로 온다. 글자로만 그린다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { TabHeaderRefreshButton } from '@iris-box/ui/components';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { COMMON, IRIS_LOGS } from './copy.ts';
import { useStudio } from './context.ts';
import { findConnection, hasFeature } from './iris.ts';
import { errorText } from './load.ts';
import { ErrorBlock } from './states.tsx';

/** 화면에 남기는 줄 수 (Iris-EX 의 버퍼가 1,000줄) */
export const MAX_IRIS_LINES = 1000;
/** 한 번에 읽는 줄 수, 한 번 새로고침에서 넘기는 쪽수의 끝 */
export const IRIS_LOGS_PAGE = 500;
export const IRIS_LOGS_MAX_PAGES = 4;

type Line = MethodOutput<'iris.daemonLogs'>['entries'][number];

type State =
  | { state: 'loading' }
  | { state: 'unavailable'; message: string }
  | { state: 'error'; message: string }
  | { state: 'ok'; lines: Line[]; gap: boolean };

function clock(ms: number): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

/** since 뒤의 줄을 more 가 끝날 때까지(최대 IRIS_LOGS_MAX_PAGES 쪽) 읽는다 */
async function readFrom(
  client: RpcClient,
  profileId: string,
  since: number | undefined
): Promise<{ lines: Line[]; next: number | undefined; gap: boolean }> {
  const lines: Line[] = [];
  let next = since;
  let gap = false;
  for (let page = 0; page < IRIS_LOGS_MAX_PAGES; page += 1) {
    const result = await client.call('iris.daemonLogs', {
      profileId,
      limit: IRIS_LOGS_PAGE,
      ...(next === undefined ? {} : { since: next }),
    });
    lines.push(...result.entries);
    gap ||= result.gap;
    next = result.next;
    if (!result.more) break;
  }
  return { lines, next, gap };
}

export function IrisLogs() {
  const { client, project } = useStudio();
  const profile = project.connection.profile;
  const [view, setView] = useState<State>({ state: 'loading' });
  const [busy, setBusy] = useState(false);
  /** 다음 요청의 since 와 그 연결 (연결이 바뀌면 처음부터) */
  const cursor = useRef<{ profileId: string; next: number | undefined }>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const connection = await findConnection(client, profile);
      if (connection === undefined || connection.state !== 'connected') {
        setView({ state: 'unavailable', message: IRIS_LOGS.notConnected });
        return;
      }
      if (!hasFeature(connection, 'daemonLogs')) {
        setView({ state: 'unavailable', message: IRIS_LOGS.needVersion });
        return;
      }
      const known =
        cursor.current?.profileId === connection.profileId
          ? cursor.current.next
          : undefined;
      const read = await readFrom(client, connection.profileId, known);
      cursor.current = { profileId: connection.profileId, next: read.next };
      setView((old) => {
        const before = old.state === 'ok' && known !== undefined ? old : null;
        return {
          state: 'ok',
          lines: [...(before?.lines ?? []), ...read.lines].slice(
            -MAX_IRIS_LINES
          ),
          gap: (before?.gap ?? false) || read.gap,
        };
      });
    } catch (error) {
      setView({ state: 'error', message: errorText(error, COMMON.loadFailed) });
    } finally {
      setBusy(false);
    }
  }, [client, profile]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="dj-card dj-pad">
      <div className="dj-row">
        <p className="dj-note">{IRIS_LOGS.description}</p>
        <TabHeaderRefreshButton
          label={IRIS_LOGS.refresh}
          spinning={busy}
          disabled={busy}
          onClick={() => void load()}
        />
      </div>
      {view.state === 'loading' ? (
        <p className="dj-note">{COMMON.loading}</p>
      ) : view.state === 'unavailable' ? (
        <p className="dj-note" role="note">
          {view.message}
        </p>
      ) : view.state === 'error' ? (
        <ErrorBlock
          title={IRIS_LOGS.failed}
          message={view.message}
          onRetry={() => void load()}
        />
      ) : (
        <>
          {view.gap ? (
            <p className="dj-inline" role="note">
              <ToneTag tone="warn" text={IRIS_LOGS.gap} />
            </p>
          ) : null}
          {view.lines.length === 0 ? (
            <p className="dj-note">{IRIS_LOGS.empty}</p>
          ) : null}
          <ol
            className="dj-block-list dj-mono"
            role="log"
            aria-label={IRIS_LOGS.list}
          >
            {view.lines.map((line) => (
              <li key={line.seq}>
                <span className="dj-muted">{clock(line.atMs)}</span>{' '}
                {line.level === 'ERROR' ? (
                  <ToneTag tone="bad" text={IRIS_LOGS.error} />
                ) : (
                  <span className="dj-muted">{IRIS_LOGS.info}</span>
                )}{' '}
                {line.message}
              </li>
            ))}
          </ol>
          <p className="dj-hint">{IRIS_LOGS.kept(MAX_IRIS_LINES)}</p>
        </>
      )}
    </div>
  );
}
