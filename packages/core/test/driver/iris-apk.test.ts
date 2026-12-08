import { it } from 'vitest';
// iris-apk.ts: 둔 APK 가 고정 판(크기·SHA-256)과 같은지 맞춰 본다. 내려받기는 vm-driver·cli 테스트가 본다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArtifactSpec } from '../../src/index.ts';
import { ensureIrisApk, matchesIrisApk } from '../../src/driver/iris-apk.ts';

const BODY = 'IRIS-EX';
const SPEC: ArtifactSpec = {
  id: 'iris-ex-apk',
  version: '0.3.0',
  platform: 'any',
  arch: 'any',
  url: 'https://example.invalid/Iris-EX.apk',
  sha256: createHash('sha256').update(BODY).digest('hex'),
  bytes: BODY.length,
  license: 'MIT',
  sourceUrl: 'https://example.invalid/src',
  notice: '시험용 고지',
};

it('matchesIrisApk: 크기와 SHA-256이 모두 같을 때만 true, 없으면 false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-apk-'));
  const file = join(dir, 'Iris-EX.apk');
  assert.equal(await matchesIrisApk(file, SPEC), false);
  writeFileSync(file, BODY);
  assert.equal(await matchesIrisApk(file, SPEC), true);
  writeFileSync(file, 'IRIS-EY');
  assert.equal(await matchesIrisApk(file, SPEC), false);
  writeFileSync(file, 'OLD');
  assert.equal(await matchesIrisApk(file, SPEC), false);
  rmSync(dir, { recursive: true, force: true });
});

it('ensureIrisApk: 확인해 둔 파일(seed)이 같으면 받지 않고 복사한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-apk-'));
  const seed = join(dir, 'seed.apk');
  const target = join(dir, 'Iris-EX.apk');
  const lines: string[] = [];
  const sys = {
    out: (line: string) => lines.push(line),
    fetch: (() => {
      throw new Error('받으면 안 된다');
    }) as unknown as typeof globalThis.fetch,
  };
  writeFileSync(seed, BODY);
  assert.equal(await ensureIrisApk(sys, SPEC, target, seed), 'downloaded');
  assert.equal(readFileSync(target, 'utf8'), BODY);
  writeFileSync(target, 'OLD');
  assert.equal(await ensureIrisApk(sys, SPEC, target, seed), 'updated');
  assert.equal(readFileSync(target, 'utf8'), BODY);
  assert.equal(await ensureIrisApk(sys, SPEC, target, seed), 'kept');
  assert.deepEqual(lines, ['Iris-EX를 0.3.0 버전으로 업데이트했습니다.']);
  rmSync(dir, { recursive: true, force: true });
});
