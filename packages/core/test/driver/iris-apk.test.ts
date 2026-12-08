import { it } from 'vitest';
// iris-apk.ts: 둔 APK 가 고정 판(크기·SHA-256)과 같은지 맞춰 본다. 내려받기는 vm-driver·cli 테스트가 본다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArtifactSpec } from '../../src/index.ts';
import { matchesIrisApk } from '../../src/driver/iris-apk.ts';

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
