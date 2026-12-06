// 옛 구현으로 대본을 실행해 session.golden.json 을 다시 만든다. 대본(session.ts)을 바꿨을 때만 손으로 실행한다:
//   node --conditions=@iris-box/source packages/core/test/mcp/golden/record.ts && npx prettier --write packages/core/test/mcp/golden
// lib/ 가 지워진 뒤(WP-02)에는 기록을 바꿀 수 없다 — 그때부터 기록이 곧 약속이다.
import { writeFileSync } from 'node:fs';
import { legacyServer } from './legacy.ts';
import { runSession } from './session.ts';

const record = await runSession(legacyServer);
writeFileSync(
  new URL('./session.golden.json', import.meta.url),
  `${JSON.stringify({ recordedWith: 'lib/mcp/server.mjs', ...record }, null, 2)}\n`
);
console.log(
  record.variants.map((v) => `${v.name}: ${v.out.length}줄`).join(', ')
);
