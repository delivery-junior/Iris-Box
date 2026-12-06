// 연결 상태와 백엔드 상태를 쥐고 화면 틀(Shell)에 넘긴다. 포트가 다시 오면(백엔드가 다시 뜸) 옛 연결을 닫고 새로 잇는다.
import { useEffect, useState } from 'react';
import { createRpcClient, type ConnectedClient } from '../rpc/client.ts';
import {
  listenForPort,
  type BackendStatus,
  type BridgedWindow,
} from '../rpc/connect.ts';
import { Shell, type Connection } from './Shell.tsx';

export function Root({ target }: { target: BridgedWindow }) {
  const [connection, setConnection] = useState<Connection>({
    state: 'waiting',
  });
  const [status, setStatus] = useState<BackendStatus | undefined>(undefined);

  useEffect(() => {
    let client: ConnectedClient | undefined;
    const stop = listenForPort(target, (port) => {
      client?.close();
      const next = createRpcClient(port, () =>
        setConnection({ state: 'waiting' })
      );
      client = next;
      next.ready.then(
        () => setConnection({ state: 'connected', client: next }),
        () => setConnection({ state: 'waiting' })
      );
    });
    if (stop === null) {
      setConnection({ state: 'unavailable' });
      return;
    }
    const stopStatus = target.irisBox!.onBackendState(setStatus);
    return () => {
      stop();
      stopStatus();
      client?.close();
    };
  }, [target]);

  const bridge = target.irisBox;
  return (
    <Shell
      connection={connection}
      status={status}
      onTheme={
        bridge
          ? (theme) =>
              void bridge
                .windowControl({ action: 'theme', theme })
                .catch(() => {})
          : undefined
      }
    />
  );
}
