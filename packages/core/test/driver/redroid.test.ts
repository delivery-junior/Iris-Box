import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { redroidBuildArgs, redroidImage } from '../../src/driver/redroid.ts';

const BOTH = [
  '# x',
  'ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:aaa',
  'ARG REDROID_IMAGE_ARM64=redroid/redroid:14.0.0_64only-latest@sha256:bbb',
  'FROM ${REDROID_IMAGE}',
].join('\n');
const DEFAULT_ONLY =
  'ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:aaa\n';

it('redroidImage: ARM64(arm64 · aarch64)는 64비트 전용 이미지, 그 밖은 기본값. 없으면 기본값, 둘 다 없으면 빈 값', () => {
  for (const arch of ['x64', 'x86_64'])
    assert.equal(
      redroidImage(BOTH, arch),
      'redroid/redroid:14.0.0-latest@sha256:aaa'
    );
  for (const arch of ['arm64', 'aarch64'])
    assert.equal(
      redroidImage(BOTH, arch),
      'redroid/redroid:14.0.0_64only-latest@sha256:bbb'
    );
  assert.equal(
    redroidImage(DEFAULT_ONLY, 'arm64'),
    'redroid/redroid:14.0.0-latest@sha256:aaa'
  );
  assert.equal(redroidImage('FROM x\n', 'arm64'), '');
  // 값 뒤의 공백·주석은 값이 아니다. 값이 비어 있으면 없는 것으로
  assert.equal(
    redroidImage(
      'ARG REDROID_IMAGE=a:1 # x\nARG REDROID_IMAGE_ARM64=\n',
      'arm64'
    ),
    'a:1'
  );
});

it('redroidBuildArgs: 기본값과 다른 이미지를 쓸 때만 --build-arg (x86_64 의 build 명령은 그대로)', () => {
  assert.deepEqual(redroidBuildArgs(BOTH, 'x64'), []);
  assert.deepEqual(redroidBuildArgs(BOTH, 'arm64'), [
    '--build-arg',
    'REDROID_IMAGE=redroid/redroid:14.0.0_64only-latest@sha256:bbb',
  ]);
  assert.deepEqual(redroidBuildArgs(DEFAULT_ONLY, 'arm64'), []);
  assert.deepEqual(redroidBuildArgs('', 'arm64'), []);
});

it('저장소의 image/Dockerfile: 두 값 모두 digest 로 고정하고, ARM64 는 64비트 전용(_64only) 이미지', () => {
  const dockerfile = readFileSync(
    new URL('../../../../image/Dockerfile', import.meta.url),
    'utf8'
  );
  assert.match(
    redroidImage(dockerfile, 'x64'),
    /^redroid\/redroid:14\.0\.0-latest@sha256:[0-9a-f]{64}$/
  );
  assert.match(
    redroidImage(dockerfile, 'arm64'),
    /^redroid\/redroid:14\.0\.0_64only-latest@sha256:[0-9a-f]{64}$/
  );
});
