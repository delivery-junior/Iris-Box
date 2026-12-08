import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// iris-update.ts: Iris-EX 새 판 확인(릴리스 목록), SHA-256 두 곳 맞춰 보기, 받아 두고 고른 판 남기기, 고정 판과의 관계.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ArtifactSpec } from '../../src/index.ts';
import { acquireDriverLock } from '../../src/driver/lock.ts';
import {
  compareIrisVersions,
  createIrisUpdater,
  IRIS_CHOICE_FILE,
  IRIS_EX_RELEASES_URL,
  IRIS_UPDATE_KEY,
  irisApkSpecFor,
  irisReleaseSpec,
  irisReleases,
  irisUpdateMode,
  isMajorUpdate,
  latestIrisRelease,
  parseIrisVersion,
  pickIrisRelease,
  readIrisChoice,
  usesOwnIrisApk,
} from '../../src/driver/iris-update.ts';
import { irisApkSpec } from '../../src/driver/iris-apk.ts';

const APK = 'NEW-IRIS-EX-APK';
const SHA = createHash('sha256').update(APK).digest('hex');
const OTHER = 'a'.repeat(64);
const DOWNLOAD = 'https://github.com/delivery-junior/Iris-EX/releases/download';

const PIN: ArtifactSpec = {
  ...irisApkSpec(),
  version: '0.3.0',
};

interface ReleaseOptions {
  draft?: boolean;
  prerelease?: boolean;
  size?: unknown;
  digest?: unknown;
  assets?: unknown;
  tag?: unknown;
}

function release(version: string, o: ReleaseOptions = {}) {
  return {
    tag_name: o.tag ?? `ex-v${version}`,
    draft: o.draft ?? false,
    prerelease: o.prerelease ?? false,
    assets: o.assets ?? [
      { name: 'Iris-EX.apk.SHA256', size: 78, digest: `sha256:${OTHER}` },
      {
        name: 'Iris-EX.apk',
        size: o.size ?? APK.length,
        digest: o.digest ?? `sha256:${SHA}`,
      },
    ],
  };
}

type Routes = Record<string, () => Response | Promise<Response>>;

function fakeFetch(routes: Routes, seen: string[] = []) {
  return (async (input: string | URL) => {
    const url = String(input);
    seen.push(url);
    const route = new Map(Object.entries(routes)).get(url);
    if (!route) throw new TypeError(`fetch failed: ${url}`);
    return route();
  }) as typeof globalThis.fetch;
}

const json = (value: unknown) => () => new Response(JSON.stringify(value));
const sums = (version: string, text = `${SHA}  Iris-EX.apk\n`) => ({
  [`${DOWNLOAD}/ex-v${version}/Iris-EX.apk.SHA256`]: () => new Response(text),
});
const apk = (version: string, body = APK) => ({
  [`${DOWNLOAD}/ex-v${version}/Iris-EX.apk`]: () =>
    new Response(body, {
      headers: { 'content-length': String(Buffer.byteLength(body)) },
    }),
});

describe('판 번호', () => {
  it('parseIrisVersion: X.Y.Z 만 읽는다', () => {
    expect(parseIrisVersion('0.3.1')).toEqual([0, 3, 1]);
    expect(parseIrisVersion('1.0.0-rc.1')).toBeUndefined();
    expect(parseIrisVersion('01.0.0')).toBeUndefined();
    expect(parseIrisVersion('v1.0.0')).toBeUndefined();
  });

  it('compareIrisVersions: 앞에서부터 수로 비교한다', () => {
    expect(compareIrisVersions('0.3.1', '0.3.0')).toBeGreaterThan(0);
    expect(compareIrisVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareIrisVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareIrisVersions('1.0.0', '2.0.0')).toBeLessThan(0);
  });

  it('isMajorUpdate: major 가 다르거나 0.x 에서 minor 가 다르면 큰 변경', () => {
    expect(isMajorUpdate('0.3.0', '0.3.1')).toBe(false);
    expect(isMajorUpdate('0.3.0', '0.4.0')).toBe(true);
    expect(isMajorUpdate('0.3.0', '1.0.0')).toBe(true);
    expect(isMajorUpdate('1.2.0', '1.3.0')).toBe(false);
    expect(isMajorUpdate('1.2.0', '2.0.0')).toBe(true);
    expect(isMajorUpdate('custom', '1.0.0')).toBe(true);
  });

  it('irisUpdateMode: auto 일 때만 자동, 그 밖은 알림만', () => {
    expect(irisUpdateMode({ [IRIS_UPDATE_KEY]: 'auto' })).toBe('auto');
    expect(irisUpdateMode({ [IRIS_UPDATE_KEY]: 'yes' })).toBe('notify');
    expect(irisUpdateMode({})).toBe('notify');
  });
});

describe('릴리스 목록 읽기', () => {
  it('초안·시험판·다른 태그·APK 가 없거나 이상한 릴리스는 뺀다', () => {
    const body = JSON.stringify([
      release('0.3.1'),
      release('0.4.0', { draft: true }),
      release('0.5.0', { prerelease: true }),
      release('0.6.0', { tag: 'app-v0.6.0' }),
      release('0.6.1', { tag: 7 }),
      release('0.7.0-rc.1'),
      release('0.8.0', { assets: 'x' }),
      release('0.8.1', { assets: [null, { name: 'Iris-EX.apk' }] }),
      release('0.9.0', { size: 0 }),
      release('0.9.1', { size: 1.5 }),
      release('0.9.2', { size: 300 * 1024 * 1024 }),
      release('0.2.0', { digest: 'md5:x' }),
      release('0.1.0', { digest: 1 }),
      null,
    ]);
    expect(irisReleases(body)).toEqual([
      { version: '0.3.1', bytes: APK.length, digest: SHA },
      { version: '0.2.0', bytes: APK.length, digest: '' },
      { version: '0.1.0', bytes: APK.length, digest: '' },
    ]);
  });

  it('모양이 다르면 download 오류', () => {
    expect(() => irisReleases('{')).toThrow(/형식이 올바르지 않습니다/);
    expect(() => irisReleases('{}')).toThrow(/형식이 올바르지 않습니다/);
  });

  it('pickIrisRelease: after 보다 높은 것 중 가장 새 판', () => {
    const body = JSON.stringify([
      release('0.3.1'),
      release('0.4.0'),
      release('0.3.2'),
      release('0.2.0'),
    ]);
    expect(pickIrisRelease(body, '0.3.0')?.version).toBe('0.4.0');
    expect(pickIrisRelease(body)?.version).toBe('0.4.0');
    expect(pickIrisRelease(body, '0.4.0')).toBeNull();
  });

  it('latestIrisRelease: GitHub API 머리글로 묻고, 실패를 한 줄로', async () => {
    const seen: string[] = [];
    let headers: unknown;
    const ok = (async (url: string, init: RequestInit) => {
      seen.push(url);
      headers = init.headers;
      return new Response(JSON.stringify([release('0.3.1')]));
    }) as unknown as typeof globalThis.fetch;
    expect((await latestIrisRelease(ok, '0.3.0'))?.version).toBe('0.3.1');
    expect(seen).toEqual([IRIS_EX_RELEASES_URL]);
    expect(headers).toMatchObject({ accept: 'application/vnd.github+json' });

    await expect(latestIrisRelease(fakeFetch({}), '0.3.0')).rejects.toThrow(
      /인터넷 연결을 확인해 주세요/
    );
    await expect(
      latestIrisRelease(
        fakeFetch({
          [IRIS_EX_RELEASES_URL]: () => new Response('x', { status: 403 }),
        })
      )
    ).rejects.toThrow(/HTTP 403/);
    await expect(
      latestIrisRelease(
        fakeFetch({
          [IRIS_EX_RELEASES_URL]: () =>
            new Response('[]', { headers: { 'content-length': '9999999' } }),
        })
      )
    ).rejects.toThrow(/형식이 올바르지 않습니다/);
    await expect(
      latestIrisRelease(
        fakeFetch({
          [IRIS_EX_RELEASES_URL]: () => new Response('x'.repeat(2_000_001)),
        })
      )
    ).rejects.toThrow(/형식이 올바르지 않습니다/);
    // 본문이 없으면 빈 글 → JSON 이 아니다
    await expect(
      latestIrisRelease(
        fakeFetch({ [IRIS_EX_RELEASES_URL]: () => new Response(null) })
      )
    ).rejects.toThrow(/형식이 올바르지 않습니다/);
  });
});

describe('irisReleaseSpec: SHA-256 두 곳이 같아야 한다', () => {
  const r = { version: '0.3.1', bytes: APK.length, digest: SHA };

  it('같으면 판 번호로 만든 주소의 목록 항목', async () => {
    const spec = await irisReleaseSpec(fakeFetch(sums('0.3.1')), r);
    expect(spec).toMatchObject({
      id: 'iris-ex-apk',
      version: '0.3.1',
      url: `${DOWNLOAD}/ex-v0.3.1/Iris-EX.apk`,
      sha256: SHA,
      bytes: APK.length,
    });
    // sha256sum -b 모양(*파일 이름)도 읽는다
    await expect(
      irisReleaseSpec(fakeFetch(sums('0.3.1', `${SHA} *Iris-EX.apk`)), r)
    ).resolves.toMatchObject({ sha256: SHA });
  });

  it('SHA256 파일이 없거나 모양이 다르면 거절', async () => {
    await expect(irisReleaseSpec(fakeFetch({}), r)).rejects.toThrow(
      /가져오지 못했습니다/
    );
    await expect(
      irisReleaseSpec(fakeFetch(sums('0.3.1', `${SHA}  other.apk`)), r)
    ).rejects.toThrow(/SHA-256 값이 없어/);
  });

  it('GitHub digest 가 없거나 다르면 거절', async () => {
    await expect(
      irisReleaseSpec(fakeFetch(sums('0.3.1')), { ...r, digest: '' })
    ).rejects.toThrow(/서로 달라/);
    await expect(
      irisReleaseSpec(fakeFetch(sums('0.3.1')), { ...r, digest: OTHER })
    ).rejects.toThrow(/서로 달라/);
  });
});

describe('고른 판과 고정 판', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'iris-update-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });
  const choose = (value: unknown) =>
    writeFileSync(join(home, IRIS_CHOICE_FILE), JSON.stringify(value));

  it('readIrisChoice: 모양이 맞을 때만', () => {
    expect(readIrisChoice(home)).toBeUndefined();
    choose({ version: '0.3.1', sha256: SHA, bytes: 10 });
    expect(readIrisChoice(home)).toEqual({
      version: '0.3.1',
      sha256: SHA,
      bytes: 10,
    });
    for (const bad of [
      null,
      { version: 'x', sha256: SHA, bytes: 10 },
      { version: 1, sha256: SHA, bytes: 10 },
      { version: '0.3.1', sha256: 'zz', bytes: 10 },
      { version: '0.3.1', sha256: 1, bytes: 10 },
      { version: '0.3.1', sha256: SHA, bytes: '10' },
      { version: '0.3.1', sha256: SHA, bytes: 1.5 },
      { version: '0.3.1', sha256: SHA, bytes: 0 },
    ]) {
      choose(bad);
      expect(readIrisChoice(home)).toBeUndefined();
    }
  });

  it('irisApkSpecFor: 고른 판이 고정 판보다 높을 때만 그 판', () => {
    expect(irisApkSpecFor(home, PIN)).toBe(PIN);
    choose({ version: '0.3.1', sha256: SHA, bytes: 10 });
    expect(irisApkSpecFor(home, PIN)).toMatchObject({
      version: '0.3.1',
      sha256: SHA,
      bytes: 10,
      url: `${DOWNLOAD}/ex-v0.3.1/Iris-EX.apk`,
    });
    // 앱을 업데이트해 고정 판이 같거나 높아지면 고정 판
    const newer = { ...PIN, version: '0.3.1' };
    expect(irisApkSpecFor(home, newer)).toBe(newer);
    // 고정 판이 "미정"이면 고정 판 그대로
    const pending = { ...PIN, version: '미정' };
    expect(irisApkSpecFor(home, pending)).toBe(pending);
    // 기본은 앱의 고정 판
    expect(irisApkSpecFor(home).version).toBe('0.3.1');
  });

  it('usesOwnIrisApk: 설정의 APK 나 직접 넣은 표시', () => {
    expect(usesOwnIrisApk(home)).toBe(false);
    expect(usesOwnIrisApk(home, { IRIS_BOX_IRIS_APK: '/x.apk' })).toBe(true);
    writeFileSync(join(home, 'Iris-EX.apk.mine'), '');
    expect(usesOwnIrisApk(home)).toBe(true);
  });
});

describe('createIrisUpdater', () => {
  let home: string;
  let out: string[];
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'iris-updater-'));
    out = [];
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });
  const updater = (routes: Routes, seen?: string[]) =>
    createIrisUpdater(
      { out: (line) => out.push(line), fetch: fakeFetch(routes, seen) },
      home,
      { pin: PIN }
    );
  const list = (...releases: unknown[]) => ({
    [IRIS_EX_RELEASES_URL]: json(releases),
  });

  it('installed · mode · setMode', () => {
    const u = updater({});
    expect(u.installed()).toEqual({ version: '0.3.0', own: false });
    expect(u.mode()).toBe('notify');
    expect(u.setMode('auto')).toBe('auto');
    expect(readFileSync(join(home, '.env'), 'utf8')).toContain(
      `${IRIS_UPDATE_KEY}=auto`
    );
    expect(u.mode()).toBe('auto');
    expect(u.setMode('notify')).toBe('notify');
    expect(readFileSync(join(home, '.env'), 'utf8')).not.toContain(
      IRIS_UPDATE_KEY
    );
    writeFileSync(join(home, 'Iris-EX.apk.mine'), '');
    expect(u.installed()).toEqual({ version: null, own: true });
  });

  it('기본 고정 판·주소로도 만든다', () => {
    const u = createIrisUpdater({ out: () => {}, fetch: fakeFetch({}) }, home);
    expect(u.installed().version).toBe(irisApkSpec().version);
  });

  it('check: 새 판·큰 변경·없음·사용자 APK', async () => {
    expect(
      await updater(list(release('0.3.1'), release('0.2.0'))).check()
    ).toEqual({
      version: '0.3.1',
      major: false,
      url: 'https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.3.1',
    });
    expect(await updater(list(release('0.4.0'))).check()).toMatchObject({
      version: '0.4.0',
      major: true,
    });
    expect(await updater(list(release('0.3.0'))).check()).toBeNull();
    writeFileSync(join(home, 'Iris-EX.apk.mine'), '');
    const seen: string[] = [];
    expect(await updater(list(release('0.4.0')), seen).check()).toBeNull();
    expect(seen).toEqual([]);
  });

  it('check: 고정 판이 "미정"이면 묻지 않는다', async () => {
    const u = createIrisUpdater({ out: () => {}, fetch: fakeFetch({}) }, home, {
      pin: { ...PIN, version: '미정' },
    });
    expect(await u.check()).toBeNull();
  });

  it('install: 받아 확인하고 고른 판을 남긴다 — 다음 시작부터 그 판', async () => {
    const u = updater({
      ...list(release('0.3.1')),
      ...sums('0.3.1'),
      ...apk('0.3.1'),
    });
    const spec = await u.install('0.3.1');
    expect(spec.version).toBe('0.3.1');
    expect(readFileSync(join(home, 'Iris-EX.apk'), 'utf8')).toBe(APK);
    expect(readIrisChoice(home)).toEqual({
      version: '0.3.1',
      sha256: SHA,
      bytes: APK.length,
    });
    expect(u.installed()).toEqual({ version: '0.3.1', own: false });
    expect(out.join('\n')).toContain('Iris-EX 0.3.1을 다운로드합니다');
  });

  it('install: 다른 작업이 드라이버를 잡고 있으면 APK 를 바꾸지 않는다', async () => {
    const u = updater({
      ...list(release('0.3.1')),
      ...sums('0.3.1'),
      ...apk('0.3.1'),
    });
    const lock = acquireDriverLock(home, 'prepare');
    try {
      await expect(u.install('0.3.1')).rejects.toThrow(/prepare|준비/);
    } finally {
      lock.release();
    }
    expect(existsSync(join(home, 'Iris-EX.apk'))).toBe(false);
    expect(existsSync(join(home, IRIS_CHOICE_FILE))).toBe(false);
  });

  it('install: 받은 파일의 해시가 다르면 아무것도 바꾸지 않는다', async () => {
    const u = updater({
      ...list(release('0.3.1')),
      ...sums('0.3.1'),
      ...apk('0.3.1', 'TAMPERED-APK-XX'),
    });
    await expect(u.install('0.3.1')).rejects.toThrow(/SHA-256/);
    expect(existsSync(join(home, 'Iris-EX.apk'))).toBe(false);
    expect(existsSync(join(home, IRIS_CHOICE_FILE))).toBe(false);
  });

  it('install: 거절하는 경우', async () => {
    const u = updater(list(release('0.3.1')));
    await expect(u.install('0.3.0')).rejects.toThrow(
      /현재 버전보다 높지 않습니다/
    );
    await expect(u.install('latest')).rejects.toThrow(
      /현재 버전보다 높지 않습니다/
    );
    await expect(u.install('0.3.2')).rejects.toThrow(/찾지 못했습니다/);
    writeFileSync(join(home, 'Iris-EX.apk.mine'), '');
    await expect(u.install('0.3.1')).rejects.toThrow(/직접 지정한/);
  });
});
