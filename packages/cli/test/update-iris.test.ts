import { expect, it } from 'vitest';
// iris-box update-iris [--check]: 새 판 확인, 받아 SHA-256 확인, 다시 시작 안내, 큰 변경은 --yes, 사용자 APK 는 건드리지 않는다.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactSpec } from '@iris-box/core';
import { IRIS_CHOICE_FILE, IRIS_EX_RELEASES_URL } from '@iris-box/core/driver';
import { fakeSys, main, writeConfig } from './helpers.ts';

const APK = 'NEW-IRIS-APK';
const SHA = createHash('sha256').update(APK).digest('hex');
const DOWNLOAD = 'https://github.com/delivery-junior/Iris-EX/releases/download';
const PIN = { version: '0.3.0' } as ArtifactSpec;

const release = (version: string) => ({
  tag_name: `ex-v${version}`,
  draft: false,
  prerelease: false,
  assets: [{ name: 'Iris-EX.apk', size: APK.length, digest: `sha256:${SHA}` }],
});

function sysWith(versions: string[]) {
  const routes = new Map<string, () => Response>([
    [
      IRIS_EX_RELEASES_URL,
      () => new Response(JSON.stringify(versions.map(release))),
    ],
  ]);
  for (const v of versions) {
    routes.set(
      `${DOWNLOAD}/ex-v${v}/Iris-EX.apk.SHA256`,
      () => new Response(`${SHA}  Iris-EX.apk\n`)
    );
    routes.set(`${DOWNLOAD}/ex-v${v}/Iris-EX.apk`, () => new Response(APK));
  }
  const sys = fakeSys({
    fetch: async (url) => {
      const route = routes.get(String(url));
      if (!route) throw new TypeError('fetch failed');
      return route();
    },
  });
  writeConfig(sys);
  return sys;
}

const run = (sys: ReturnType<typeof sysWith>, ...args: string[]) =>
  main(['update-iris', ...args], sys, { irisApk: PIN });

it('--check: 새 판을 알리기만 한다', async () => {
  const sys = sysWith(['0.3.1']);
  expect(await run(sys, '--check')).toBe(0);
  expect(sys.lines.out).toEqual([
    '사용할 Iris-EX: 0.3.0',
    '새 버전: 0.3.1. 릴리스 노트: https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.3.1',
  ]);
});

it('최신이면 그렇게 말한다', async () => {
  const sys = sysWith(['0.3.0']);
  expect(await run(sys)).toBe(0);
  expect(sys.lines.out.at(-1)).toBe('최신 버전입니다.');
});

it('받아 확인하고 고른 판을 남긴다 — direct 는 build·down·up, vm 은 restart 를 안내', async () => {
  const sys = sysWith(['0.3.1']);
  expect(await run(sys)).toBe(0);
  expect(readFileSync(join(sys.home, 'Iris-EX.apk'), 'utf8')).toBe(APK);
  expect(
    JSON.parse(readFileSync(join(sys.home, IRIS_CHOICE_FILE), 'utf8'))
  ).toMatchObject({ version: '0.3.1' });
  expect(sys.lines.out.at(-1)).toBe(
    'Iris-EX 0.3.1 버전을 다운로드하고 SHA-256을 확인했습니다. 안드로이드를 다시 시작하면 적용됩니다: `iris-box build`, `iris-box down`, `iris-box up`. 그동안 봇이 잠시 중지됩니다.'
  );

  const vm = sysWith(['0.3.1']);
  writeConfig(vm, 'IRIS_BOX_DRIVER=vm\n');
  expect(await run(vm)).toBe(0);
  expect(vm.lines.out.at(-1)).toContain('`iris-box restart`');
});

it('큰 변경은 --yes 가 있어야 받는다', async () => {
  const sys = sysWith(['0.4.0']);
  expect(await run(sys)).toBe(1);
  expect(sys.lines.out.at(-1)).toMatch(/--yes를 붙여/);
  expect(await main(['update-iris', '--yes'], sys, { irisApk: PIN })).toBe(0);
  expect(sys.lines.out.at(-1)).toMatch(/0\.4\.0 버전을 다운로드/);
});

it('직접 지정한 APK 를 쓰면 묻지 않는다', async () => {
  const sys = sysWith(['0.3.1']);
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(join(sys.home, 'Iris-EX.apk.mine'), '');
  expect(await run(sys)).toBe(0);
  expect(sys.lines.out).toEqual([
    '직접 지정한 Iris-EX APK(설정의 IRIS_BOX_IRIS_APK 또는 `iris-box build <파일>`)를 사용 중이라 업데이트하지 않습니다.',
  ]);
});

it('모르는 옵션·닿지 못함은 오류', async () => {
  const sys = sysWith([]);
  expect(await run(sys, '--force')).toBe(1);
  expect(sys.lines.err.at(-1)).toMatch(/알 수 없는 옵션입니다: --force/);
  const offline = fakeSys({
    fetch: async () => {
      throw new TypeError('fetch failed');
    },
  });
  writeConfig(offline);
  expect(await run(offline)).toBe(1);
  expect(offline.lines.err.at(-1)).toMatch(/인터넷 연결을 확인해 주세요/);
});

it('고정 판을 주지 않으면 앱의 고정 판으로 비교한다', async () => {
  const sys = sysWith([]);
  expect(await main(['update-iris', '--check'], sys)).toBe(0);
  expect(sys.lines.out.at(-1)).toBe('최신 버전입니다.');
});
