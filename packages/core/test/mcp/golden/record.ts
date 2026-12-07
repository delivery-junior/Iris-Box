// 대본을 실행해 session.golden.json 을 다시 만든다. 도구의 이름·설명·결과 모양을 일부러 바꿨을 때만 손으로 실행한다:
//   node --conditions=@iris-box/source packages/core/test/mcp/golden/record.ts && npx prettier --write packages/core/test/mcp/golden
// 처음 기록은 옛 구현(lib/mcp/server.mjs)으로 만들었고, lib/ 가 지워진 뒤에는 기록이 곧 약속이다.
// 그래서 새 구현으로 다시 기록할 때는 PR 에서 golden 의 차이(무엇이 왜 바뀌었는지)를 함께 보인다.
// 2026-12-08: Iris-EX 0.2·0.3 도구(list_all_rooms, get_send_health, confirmed_by, features)를 더하며 새 구현으로 다시 기록했다.
import { writeFileSync } from 'node:fs';
import { createMcpServer, type McpSendOptions } from '@iris-box/core/mcp';
import { runSession, type MakeServer } from './session.ts';

/** 옛 서버의 serverInfo.version 은 저장소 package.json 의 판 번호였다 — 기록과 맞추려고 그대로 둔다 */
export const GOLDEN_VERSION = '0.0.1';

export const newServer: MakeServer = (config, deps) =>
  createMcpServer(
    {
      connection: { url: config.url, token: config.token },
      readRooms: config.readRooms,
      redact: config.redact,
      send: config.send as McpSendOptions | null,
    },
    { version: GOLDEN_VERSION, ...deps }
  );

if (process.argv[1]?.endsWith('record.ts')) {
  const record = await runSession(newServer);
  writeFileSync(
    new URL('./session.golden.json', import.meta.url),
    `${JSON.stringify({ recordedWith: '@iris-box/core/mcp (2026-12-08, Iris-EX 0.2·0.3 도구)', ...record }, null, 2)}\n`
  );
  console.log(
    record.variants.map((v) => `${v.name}: ${v.out.length}줄`).join(', ')
  );
}
