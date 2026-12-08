// 연결 상태와 백엔드 상태를 쥐고 화면 틀(Shell)에 넘긴다. 포트가 다시 오면(백엔드가 다시 뜸) 옛 연결을 닫고 새로 잇는다.
// 백엔드가 죽어도 포트의 close 이벤트는 오지 않을 수 있다. 그래서 main 이 알려 주는 상태(restarting / failed)로도 연결을 끊는다.
import { useEffect, useMemo, useState } from 'react';
import { createRpcClient, type ConnectedClient } from '../rpc/client.ts';
import {
  listenForPort,
  type BackendStatus,
  type BridgedWindow,
  type QuitBehavior,
  type ThemeChoice,
} from '../rpc/connect.ts';
import { Shell, type Connection } from './Shell.tsx';
import { APP_VERSION } from './version.ts';

export function Root({ target }: { target: BridgedWindow }) {
  const [connection, setConnection] = useState<Connection>({
    state: 'waiting',
  });
  const [status, setStatus] = useState<BackendStatus | undefined>(undefined);

  const bridge = target.irisBox;
  const onTheme = useMemo(
    () =>
      bridge
        ? (theme: ThemeChoice) =>
            void bridge
              .windowControl({ action: 'theme', theme })
              .catch(() => {})
        : undefined,
    [bridge]
  );

  const quitBehavior = useMemo(
    () =>
      bridge
        ? {
            get: () => bridge.quitBehavior(),
            set: (behavior: QuitBehavior) => bridge.setQuitBehavior(behavior),
          }
        : undefined,
    [bridge]
  );

  useEffect(() => {
    let client: ConnectedClient | undefined;
    const stop = listenForPort(target, (port) => {
      client?.close();
      const next = createRpcClient(port, () =>
        setConnection({ state: 'waiting' })
      );
      client = next;
      // 인사를 받은 뒤 then 이 돌기 전에 끊었거나 다른 클라이언트로 바뀌었으면, 늦은 인사로 '연결됨'이 되지 않게
      next.ready.then(
        () => {
          if (client === next) {
            setConnection({ state: 'connected', client: next });
          }
        },
        // 거절은 close() 때 바로 일어나므로 다음 클라이언트가 이어지기 전에 끝난다
        () => setConnection({ state: 'waiting' })
      );
    });
    if (stop === null || !bridge) {
      setConnection({ state: 'unavailable' });
      return;
    }
    const stopStatus = bridge.onBackendState((next) => {
      setStatus(next);
      if (next.state === 'restarting' || next.state === 'failed') {
        client?.close();
        client = undefined;
        setConnection({ state: 'waiting' });
      }
    });
    return () => {
      stop();
      stopStatus();
      client?.close();
      // 옛 effect 의 늦은 인사가 닫힌 클라이언트로 '연결됨'을 넣지 않게
      client = undefined;
    };
  }, [target, bridge]);

  return (
    <Shell
      connection={connection}
      status={status}
      onTheme={onTheme}
      pick={bridge?.pick}
      quitBehavior={quitBehavior}
      version={APP_VERSION}
    />
  );
}
