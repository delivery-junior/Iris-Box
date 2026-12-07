// 옛 CLI 로 대본을 돌려 cli-session.golden.json 을 다시 만든다. 대본(session.ts)을 바꿨을 때만 손으로 실행한다:
//   node --conditions=@iris-box/source packages/cli/test/golden/record.ts && npx prettier --write packages/cli/test/golden
// lib/ 가 지워진 뒤에는 기록을 바꿀 수 없다 — 그때부터 기록이 곧 약속이다.
import { writeFileSync } from 'node:fs';
import { legacyMain } from './legacy.ts';
import { runAll } from './session.ts';

const outcomes = await runAll(legacyMain);
writeFileSync(
  new URL('./cli-session.golden.json', import.meta.url),
  `${JSON.stringify({ recordedWith: 'lib/cli.mjs', outcomes }, null, 2)}\n`
);
console.log(`${outcomes.length}개 시나리오를 기록했습니다.`);
