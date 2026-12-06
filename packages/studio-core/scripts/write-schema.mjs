// schema/*.schema.json 을 src/model.ts 에서 다시 만든다: `npm run schema:write`
// Node 의 TypeScript 지원(형 지우기)으로 원본을 바로 읽는다 — Node 22.18 이상 또는 24.
import { mkdirSync, writeFileSync } from 'node:fs';
import { SCHEMA_FILES, renderSchemaFile } from '../src/api/model.ts';

const dir = new URL('../schema/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(SCHEMA_FILES)) {
  writeFileSync(new URL(name, dir), renderSchemaFile(name));
  console.log(`schema/${name}`);
}
