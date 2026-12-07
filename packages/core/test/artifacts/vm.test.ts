import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MANIFEST,
  GUEST_ARTIFACTS,
  GUEST_TAG,
  GUEST_VERSION,
  PENDING,
  QEMU_ARTIFACTS,
  QEMU_BUILD,
  QEMU_REVISION,
  QEMU_TAG,
  QEMU_VERSION,
  createArtifactStore,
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

describe('QEMU 항목 (우리 CI 가 빌드해 올리는 것)', () => {
  it('판은 빌드 스크립트의 고정 값(vm/qemu/qemu.env)과 같다', () => {
    const env = qemuEnv();
    expect(QEMU_VERSION).toBe(env.QEMU_VERSION);
    expect(String(QEMU_REVISION)).toBe(env.IRISBOX_REVISION);
    expect(QEMU_BUILD).toBe(`${QEMU_VERSION}-irisbox.${QEMU_REVISION}`);
    expect(QEMU_TAG).toBe(`qemu-v${QEMU_BUILD}`);
    expect(env.QEMU_URL).toBe(
      `https://download.qemu.org/qemu-${QEMU_VERSION}.tar.xz`
    );
    expect(env.QEMU_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('macOS arm64·x64, Windows x64, Linux x64·arm64 마다 하나, 주소는 이 저장소의 릴리스', () => {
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
      expect(Object.isFrozen(e)).toBe(true);
    }
  });

  it('게스트 이미지는 CPU 구조마다 하나 (운영체제와 상관없음)', () => {
    expect(GUEST_ARTIFACTS.map((e) => [e.platform, e.arch])).toEqual([
      ['any', 'x64'],
      ['any', 'arm64'],
    ]);
    expect(GUEST_TAG).toBe(`guest-v${GUEST_VERSION}`);
    // vm/qemu/guest-pack.sh 가 묶음 이름에 쓰는 값과 같다
    expect(GUEST_VERSION).toBe(qemuEnv().GUEST_VERSION);
    for (const e of GUEST_ARTIFACTS) {
      const name = guestBundleName(e.arch === 'x64' ? 'x86_64' : 'aarch64');
      expect(e).toMatchObject({
        id: 'guest-image',
        version: GUEST_VERSION,
        url: `${RELEASES}/download/${GUEST_TAG}/${name}.tar.gz`,
        sourceUrl: `${RELEASES}/tag/${GUEST_TAG}`,
        format: 'tar.gz',
        stripPrefix: name,
        executables: [],
      });
      expect(e.notice).toMatch(/linux-lts 커널 GPL-2\.0/);
    }
  });

  it('릴리스를 공개하기 전이라 해시는 "미정" — 받지 않는다', async () => {
    for (const e of [...QEMU_ARTIFACTS, ...GUEST_ARTIFACTS]) {
      expect(e.sha256).toBe(PENDING);
      expect(e.bytes).toBe(0);
      expect(isPending(e)).toBe(true);
      expect(DEFAULT_MANIFEST).toContain(e);
    }
    const fetch = vi.fn<typeof globalThis.fetch>();
    const store = createArtifactStore({
      dir: '/nonexistent',
      platform: 'darwin',
      arch: 'arm64',
      fetch,
    });
    const qemu = store.entry('qemu')!;
    expect(qemu.stripPrefix).toBe(`qemu-${QEMU_BUILD}-darwin-arm64`);
    await expect(store.install(qemu)).rejects.toThrow(/아직 받을 곳과 해시/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
