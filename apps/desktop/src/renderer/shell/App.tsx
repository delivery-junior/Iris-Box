// 자리 표시 홈. 화면 ↔ 백엔드 왕복(app.ping)이 되는지만 보여 준다. 화면 틀(Shell.tsx)의 본문에 들어간다.
// 진짜 홈(실행 상태)은 docs/WORK-BREAKDOWN.md WP-12.
import type { RpcClient } from '@iris-box/contract';
import { Card, Kicker, Tag, type Tone } from '@iris-box/ui';
import { useEffect, useState } from 'react';

export type Connection =
  | { state: 'waiting' }
  | { state: 'unavailable' }
  | { state: 'connected'; client: RpcClient };

type Ping =
  | { state: 'pending' }
  | { state: 'ok'; backendVersion: string }
  | { state: 'failed'; message: string };

const LABEL: Record<
  Ping['state'] | 'unavailable',
  { tone: Tone; text: string }
> = {
  pending: { tone: 'neutral', text: '백엔드 연결 중' },
  ok: { tone: 'good', text: '백엔드 연결됨' },
  failed: { tone: 'bad', text: '백엔드 연결 실패' },
  unavailable: { tone: 'warn', text: '앱 밖에서 열림' },
};

export function App({ connection }: { connection: Connection }) {
  const [ping, setPing] = useState<Ping>({ state: 'pending' });

  useEffect(() => {
    if (connection.state !== 'connected') return;
    let current = true;
    const nonce = 'home';
    connection.client.call('app.ping', { nonce }).then(
      (result) => {
        if (!current) return;
        setPing(
          result.nonce === nonce
            ? { state: 'ok', backendVersion: result.backendVersion }
            : { state: 'failed', message: '응답이 요청과 맞지 않습니다.' }
        );
      },
      (error: Error) => {
        if (current) setPing({ state: 'failed', message: error.message });
      }
    );
    return () => {
      current = false;
    };
  }, [connection]);

  // 연결이 없으면(처음, 또는 백엔드가 사라진 뒤) 지난 왕복 결과를 보여 주지 않는다
  const shown: Ping =
    connection.state === 'connected' ? ping : { state: 'pending' };
  const label =
    LABEL[connection.state === 'unavailable' ? 'unavailable' : shown.state];

  return (
    <section className="dj-stack" aria-label="홈">
      <Kicker>Iris-Box</Kicker>
      <h1 className="dj-title">설계 단계</h1>
      <p className="dj-lead">
        아직 만드는 중인 앱입니다. 지금은 창과 백엔드가 서로 말할 수 있는지만
        확인합니다. 운영에 쓰지 마세요.
      </p>
      <Card className="dj-pad">
        <Kicker>백엔드</Kicker>
        <p className="dj-inline">
          <Tag tone={label.tone} data-testid="backend-state">
            {label.text}
          </Tag>
          {shown.state === 'ok' && (
            <span className="dj-num" data-testid="backend-version">
              {shown.backendVersion}
            </span>
          )}
        </p>
        {shown.state === 'failed' && (
          <p role="alert" className="dj-note">
            {shown.message}
          </p>
        )}
        {connection.state === 'unavailable' && (
          <p className="dj-note">
            이 화면은 Iris-Box 앱 안에서만 백엔드와 연결됩니다.
          </p>
        )}
      </Card>
    </section>
  );
}
