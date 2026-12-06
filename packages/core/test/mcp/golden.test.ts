// 새 MCP 서버가 옛 서버(lib/mcp, 실제 Claude Code 클라이언트로 확인한 것)와 글자 하나까지 같게 답하는지.
// 대본(golden/session.ts)을 새 구현에 흘려 보내고, 옛 구현으로 기록해 둔 golden/session.golden.json 과 비교한다:
// 표준 출력의 JSON-RPC 줄(바이트 그대로 — tools/list 의 이름·설명·스키마, 오류 코드·문구, 결과 모양), 진단 줄,
// Iris-EX 로 나간 요청(경로·쿼리·본문, 금지 경로 없음), 감사 로그 줄.
// lib/ 가 남아 있는 동안은 옛 구현도 같은 대본으로 다시 돌려 기록이 옛 구현과 맞는지 함께 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { IRIS_FORBIDDEN_ROUTES } from '@iris-box/core';
import { createMcpServer, type McpSendOptions } from '@iris-box/core/mcp';
import { legacyAvailable, legacyServer } from './golden/legacy.ts';
import {
  runSession,
  type MakeServer,
  type SessionRecord,
} from './golden/session.ts';

const golden = JSON.parse(
  readFileSync(new URL('./golden/session.golden.json', import.meta.url), 'utf8')
) as SessionRecord & { recordedWith: string };

/** 옛 서버의 serverInfo.version 은 저장소 package.json 의 판 번호였다 */
const VERSION = '0.0.1';

const newServer: MakeServer = (config, deps) =>
  createMcpServer(
    {
      connection: { url: config.url, token: config.token },
      readRooms: config.readRooms,
      redact: config.redact,
      send: config.send as McpSendOptions | null,
    },
    { version: VERSION, ...deps }
  );

function compare(actual: SessionRecord): void {
  assert.equal(actual.variants.length, golden.variants.length);
  for (const [i, want] of golden.variants.entries()) {
    const got = actual.variants[i];
    assert.equal(got?.name, want.name);
    // 줄 단위로 먼저 비교해 어긋난 곳을 바로 보이게 한다
    for (const [n, line] of want.out.entries())
      assert.equal(got?.out[n], line, `${want.name} 의 ${n + 1}번째 줄`);
    assert.deepEqual(got, want);
  }
}

test('새 구현: 기록과 글자 하나까지 같다 (tools/list, 세션, Iris-EX 요청, 감사 로그)', async () => {
  compare(await runSession(newServer));
});

test('기록에는 세 설정의 tools/list 가 있고, 금지 경로로 나간 요청이 없다', () => {
  const names = golden.variants.map((v) => {
    const list = v.out
      .map((l) => JSON.parse(l))
      .find((m) => m.result?.tools && m.result.resultType === undefined);
    return list.result.tools.map((t: { name: string }) => t.name).join(',');
  });
  const read =
    'get_status,list_rooms,get_room,get_room_members,read_messages,get_message_context,search_messages,wait_for_message';
  assert.deepEqual(names, [read, read, `${read},send_message`]);
  const forbidden = IRIS_FORBIDDEN_ROUTES.map((r) => r.split(' ')[1]);
  for (const v of golden.variants) {
    assert.ok(v.iris.length > 0);
    for (const r of v.iris) {
      assert.equal(r.token, true, `${r.method} ${r.path}`);
      assert.ok(!forbidden.includes(r.path), r.path);
      assert.notEqual(r.method, 'DELETE');
    }
  }
});

test.runIf(legacyAvailable())(
  '옛 구현(lib/mcp): 같은 대본이 기록과 같다 — 기록이 옛 구현에서 나왔음을 확인',
  async () => {
    compare(await runSession(legacyServer));
  }
);
