import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MANIFEST,
  GUEST_ARTIFACTS,
  GUEST_VERSION,
  PENDING,
  QEMU_ARTIFACTS,
  QEMU_BUILD,
  QEMU_REVISION,
  QEMU_TAG,
  QEMU_VERSION,
  VM_SOURCE_URL,
  guestBundleName,
  isPending,
  qemuBundleName,
} from '@iris-box/core/artifacts';

/** vm/qemu/qemu.env 의 KEY=값 */
function qemuEnv(): Record<string, string> {
  const text = readFileSync(
    new URL('../../../../vm/qemu/qemu.env', import.meta.url),
    'utf8'
  );
  return Object.fromEntries(
    text
      .split('\n')
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => l.split('=', 2) as [string, string])
  );
}

const RELEASES = 'https://github.com/delivery-junior/Iris-Box/releases';

describe('QEMU 항목 (우리 CI가 빌드해 올리는 것)', () => {
  it('판은 빌드 스크립트의 고정 값(vm/qemu/qemu.env)과 같다 — 새 릴리스를 공개하기 전에는 개정 하나 뒤', () => {
    const env = qemuEnv();
    expect(QEMU_VERSION).toBe(env.QEMU_VERSION);
    // 목록은 공개된 릴리스만 가리킨다. qemu.env 는 다음 릴리스(초안)를 만들려고 먼저 하나 올라가 있을 수 있다 (vm/qemu/README.md)
    expect(Number(env.IRISBOX_REVISION) - QEMU_REVISION).toBeGreaterThanOrEqual(
      0
    );
    expect(Number(env.IRISBOX_REVISION) - QEMU_REVISION).toBeLessThanOrEqual(1);
    expect(QEMU_BUILD).toBe(`${QEMU_VERSION}-irisbox.${QEMU_REVISION}`);
    expect(QEMU_TAG).toBe(`qemu-v${QEMU_BUILD}`);
    expect(env.QEMU_URL).toBe(
      `https://download.qemu.org/qemu-${QEMU_VERSION}.tar.xz`
    );
    expect(env.QEMU_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('macOS arm64·x64, Windows x64, Linux x64·arm64마다 하나, 주소는 이 저장소의 릴리스', () => {
    expect(QEMU_ARTIFACTS.map((e) => `${e.platform}-${e.arch}`)).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'win32-x64',
      'linux-x64',
      'linux-arm64',
    ]);
    for (const e of QEMU_ARTIFACTS) {
      const name = qemuBundleName(e.platform, e.arch);
      expect(name).toBe(`qemu-${QEMU_BUILD}-${e.platform}-${e.arch}`);
      expect(e).toMatchObject({
        id: 'qemu',
        version: QEMU_BUILD,
        url: `${RELEASES}/download/${QEMU_TAG}/${name}.tar.gz`,
        sourceUrl: `${RELEASES}/tag/${QEMU_TAG}`,
        license: 'GPL-2.0-only',
        format: 'tar.gz',
        stripPrefix: name,
      });
      const target = e.arch === 'x64' ? 'x86_64' : 'aarch64';
      const exe = e.platform === 'win32' ? '.exe' : '';
      expect(e.executables).toEqual([
        `bin/qemu-system-${target}${exe}`,
        `bin/qemu-img${exe}`,
      ]);
      expect(e.notice).toMatch(/GPL-2\.0.*소스 묶음과 빌드 스크립트/);
      expect(e.notice).toContain(e.sourceUrl);
      expect(Object.isFrozen(e)).toBe(true);
    }
  });

  it('게스트 이미지는 CPU 구조마다 하나 (운영체제와 상관없음), QEMU와 같은 릴리스에 있다', () => {
    expect(GUEST_ARTIFACTS.map((e) => [e.platform, e.arch])).toEqual([
      ['any', 'x64'],
      ['any', 'arm64'],
    ]);
    expect(VM_SOURCE_URL).toBe(`${RELEASES}/tag/${QEMU_TAG}`);
    // vm/qemu/guest-pack.sh 가 묶음 이름에 쓰는 값과 같다 (새 릴리스를 공개하기 전에는 하나 뒤일 수 있다 — 위와 같은 이유)
    const env = qemuEnv();
    const ahead = Number(env.GUEST_VERSION) - Number(GUEST_VERSION);
    expect(ahead).toBeGreaterThanOrEqual(0);
    expect(ahead).toBeLessThanOrEqual(1);
    // 게스트만 올라가고 릴리스 개정이 그대로면 새 게스트를 올릴 릴리스가 없다
    if (ahead) expect(Number(env.IRISBOX_REVISION)).toBe(QEMU_REVISION + 1);
    for (const e of GUEST_ARTIFACTS) {
      const name = guestBundleName(e.arch === 'x64' ? 'x86_64' : 'aarch64');
      expect(e).toMatchObject({
        id: 'guest-image',
        version: GUEST_VERSION,
        url: `${RELEASES}/download/${QEMU_TAG}/${name}.tar.gz`,
        sourceUrl: VM_SOURCE_URL,
        license: 'GPL-2.0-only',
        format: 'tar.gz',
        stripPrefix: name,
        executables: [],
      });
      expect(e.notice).toMatch(/GPL 패키지\(linux-lts 커널 GPL-2\.0/);
      expect(e.notice).toContain(e.sourceUrl);
    }
  });

  it('공개된 릴리스(SHA256SUMS·자산 크기)의 값 — "미정"이 남지 않았다', () => {
    const published = Object.fromEntries(
      [...QEMU_ARTIFACTS, ...GUEST_ARTIFACTS].map((e) => [
        e.url.slice(e.url.lastIndexOf('/') + 1),
        [e.bytes, e.sha256],
      ])
    );
    expect(published).toEqual({
      'qemu-11.1.4-irisbox.1-darwin-arm64.tar.gz': [
        7_789_726,
        '9599ac9e85b0e31cb6e655bd00a13d8b399c8cbaca58aca31207313585238f27',
      ],
      'qemu-11.1.4-irisbox.1-darwin-x64.tar.gz': [
        6_320_585,
        '7dfe5c1d588a1a1123589f92dc14f29213e046f29f5c2ff5b4357b2f09da4ee8',
      ],
      'qemu-11.1.4-irisbox.1-win32-x64.tar.gz': [
        30_494_037,
        '5c2b6db739950e72dceda8d4e7ff730976748ecb0bd89e1d116f4f9d04d31f73',
      ],
      'qemu-11.1.4-irisbox.1-linux-x64.tar.gz': [
        30_651_568,
        'd8224b37c9a1f8471585adbb5defd4f09020389a1adc947b875a17824d73aa93',
      ],
      'qemu-11.1.4-irisbox.1-linux-arm64.tar.gz': [
        43_973_464,
        '519867ae2d430d1cbe5947473780d6aa29f6bd46e75c4ba4d50db148c98894dd',
      ],
      'iris-box-guest-1-x86_64.tar.gz': [
        87_681_970,
        'f0624a4c780549e97924b1d882a5272ea638753545bc085d540349ce6ac2aa62',
      ],
      'iris-box-guest-1-aarch64.tar.gz': [
        78_726_223,
        '462058e05ddaad212d7d0e0276ef5a049d4a7ece02bf6211f435a4a3f7a34a97',
      ],
    });
    // 앱에 든 목록 전체에 "미정"이 하나도 없다 — 모든 항목이 고정된 주소·해시·크기로 받는다
    for (const e of DEFAULT_MANIFEST) {
      expect(isPending(e)).toBe(false);
      expect(JSON.stringify(e)).not.toContain(PENDING);
      expect(e.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(e.bytes).toBeGreaterThan(0);
      // 화면·CLI 가 보여 줄 고지(runtime.artifacts 의 notice)에 소스 주소가 들어 있다
      expect(e.notice).toContain(e.sourceUrl);
    }
  });
});
