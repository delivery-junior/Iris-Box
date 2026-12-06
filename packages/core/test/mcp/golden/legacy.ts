// 옛 구현(lib/mcp/server.mjs)을 대본의 MakeServer 로 감싼다. lib/ 가 있는 동안만 쓸 수 있다 (WP-02 가 lib/ 를 지운다).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MakeServer } from './session.ts';

const LEGACY_SERVER = new URL(
  '../../../../../lib/mcp/server.mjs',
  import.meta.url
);

export const legacyAvailable = (): boolean =>
  existsSync(fileURLToPath(LEGACY_SERVER));

export const legacyServer: MakeServer = async (config, deps) => {
  const { createMcpServer } = await import(LEGACY_SERVER.href);
  return createMcpServer(config, {
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    write: (message: unknown) => deps.write(JSON.stringify(message)),
    log: deps.log,
    now: deps.now,
  });
};
