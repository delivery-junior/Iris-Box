// 연결 상태를 쥐고 App 에 넘긴다. 포트가 다시 오면(백엔드가 다시 뜸) 옛 연결을 닫고 새로 잇는다.
import { useEffect, useState } from 'react';
import { createRpcClient, type ConnectedClient } from '../rpc/client.ts';
import { listenForPort, type BridgedWindow } from '../rpc/connect.ts';
import { App, type Connection } from './App.tsx';

export function Root({ target }: { target: BridgedWindow }) {
  const [connection, setConnection] = useState<Connection>({
    state: 'waiting',
  });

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
    return () => {
      stop();
      client?.close();
    };
  }, [target]);

  return <App connection={connection} />;
}
