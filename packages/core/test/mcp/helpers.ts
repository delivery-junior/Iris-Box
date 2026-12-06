// test/mcp/*: 옛 test/mcp-*.test.mjs 를 옮긴 테스트들이 함께 쓰는 것.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import {
  startFakeIris,
  type FakeIrisServer,
  type RouteHandler,
} from '@iris-box/testkit';

export const never = (): AbortSignal => new AbortController().signal;

/** 테스트가 끝나면 닫히는 가짜 Iris-EX (127.0.0.1) */
export async function fakeIris(
  routes: Record<string, RouteHandler> = {}
): Promise<FakeIrisServer> {
  const fake = await startFakeIris({ routes });
  onTestFinished(() => fake.close());
  return fake;
}

/** 테스트가 끝나면 지워지는 임시 폴더 */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-mcp-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * JSON 으로 오가는 값을 깊이 들여다볼 때 쓴다 (JSON.parse 의 결과처럼 형을 묻지 않는다).
 * 옛 테스트가 결과 객체의 필드를 바로 읽던 단언을 그대로 옮기려는 것이다.
 */
export function json(value: unknown): ReturnType<typeof JSON.parse> {
  return JSON.parse(JSON.stringify(value));
}
