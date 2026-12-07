import { describe, expect, it, vi } from 'vitest';
import { ARTIFACT_IDS, IrisBoxError } from '@iris-box/core';
import {
  DEFAULT_MANIFEST,
  IRIS_EX_ARTIFACT,
  IRIS_EX_VERSION,
  PENDING,
  SCRCPY_ARTIFACTS,
  SCRCPY_VERSION,
  createArtifactStore,
  isPending,
} from '@iris-box/core/artifacts';

describe('앱에 든 목록', () => {
  it('scrcpy 는 공식 릴리스 v5.0.1 의 값으로 고정되어 있다', () => {
    expect(SCRCPY_VERSION).toBe('5.0.1');
    expect(
      SCRCPY_ARTIFACTS.map((e) => [
        e.platform,
        e.arch,
        e.url,
        e.bytes,
        e.sha256,
      ])
    ).toEqual([
      [
        'linux',
        'x64',
        'https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-linux-x86_64-v5.0.1.tar.gz',
        17_883_742,
        '9f969d30cc574816077edecda65719c1c70b0aee1df1ba5fa00779ac07b8fd6e',
      ],
      [
        'darwin',
        'arm64',
        'https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-macos-aarch64-v5.0.1.tar.gz',
        12_565_912,
        '33611e51977a8289e2e124b220f727895181ef2eb9060e0987a4dc2db9cf0d6b',
      ],
      [
        'darwin',
        'x64',
        'https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-macos-x86_64-v5.0.1.tar.gz',
        13_478_118,
        '31a5467a9e907f162b093267cbbab1276b15c6e709c2ea8159566a8d165beb50',
      ],
      [
        'win32',
        'x64',
        'https://github.com/Genymobile/scrcpy/releases/download/v5.0.1/scrcpy-win64-v5.0.1.zip',
        11_264_634,
        'b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5',
      ],
    ]);
    for (const e of SCRCPY_ARTIFACTS) {
      expect(e.license).toBe('Apache-2.0');
      expect(e.sourceUrl).toBe(
        'https://github.com/Genymobile/scrcpy/tree/v5.0.1'
      );
      expect(e.url.endsWith(`/${e.stripPrefix}.${e.format}`)).toBe(true);
      const exe = e.platform === 'win32' ? '.exe' : '';
      expect(e.executables).toEqual([`scrcpy${exe}`, `adb${exe}`]);
      expect(isPending(e)).toBe(false);
    }
  });

  it('Iris-EX APK 는 릴리스 ex-v0.1.0 의 값으로 고정되어 있다', () => {
    expect(IRIS_EX_VERSION).toBe('0.1.0');
    expect(IRIS_EX_ARTIFACT).toMatchObject({
      id: 'iris-ex-apk',
      version: '0.1.0',
      platform: 'any',
      arch: 'any',
      url: 'https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.1.0/Iris-EX.apk',
      sha256:
        'e9ab1c5efcc79cd010780d9bb2b5eecd2307858bb1795c8fc3ffaafb502e8d70',
      bytes: 20_336_713,
      license: 'MIT',
      sourceUrl: 'https://github.com/delivery-junior/Iris-EX/tree/ex-v0.1.0',
      format: 'file',
      stripPrefix: 'Iris-EX.apk',
      executables: [],
    });
    expect(isPending(IRIS_EX_ARTIFACT)).toBe(false);
    expect(Object.isFrozen(IRIS_EX_ARTIFACT)).toBe(true);
    expect(DEFAULT_MANIFEST.filter((e) => e.id === 'iris-ex-apk')).toEqual([
      IRIS_EX_ARTIFACT,
    ]);
  });

  it('정하지 않은 것은 "미정" 으로 두고, 카카오톡 APK 는 없다', () => {
    expect(PENDING).toBe('미정');
    // 아직 "미정"인 것: 공개 전 릴리스의 QEMU·게스트 이미지 (artifacts/vm.ts, test/artifacts/vm.test.ts)
    expect([
      ...new Set(DEFAULT_MANIFEST.filter(isPending).map((e) => e.id)),
    ]).toEqual(['qemu', 'guest-image']);
    expect(new Set(DEFAULT_MANIFEST.map((e) => e.id))).toEqual(
      new Set(ARTIFACT_IDS)
    );
    expect(isPending({ ...SCRCPY_ARTIFACTS[0]!, version: PENDING })).toBe(true);
  });

  it.each([
    ['linux', 'x64', 'scrcpy-linux-x86_64-v5.0.1'],
    ['darwin', 'arm64', 'scrcpy-macos-aarch64-v5.0.1'],
    ['darwin', 'x64', 'scrcpy-macos-x86_64-v5.0.1'],
    ['win32', 'x64', 'scrcpy-win64-v5.0.1'],
    // 공식 미리 빌드가 없다 → PATH 의 scrcpy 를 쓴다
    ['linux', 'arm64', undefined],
  ] as const)('%s %s 의 scrcpy 는 %s', (platform, arch, prefix) => {
    const store = createArtifactStore({
      dir: '/nonexistent',
      platform,
      arch,
      fetch: vi.fn(),
    });
    expect(store.entry('scrcpy')?.stripPrefix).toBe(prefix);
    expect(store.required().map((e) => e.id)).toEqual(
      prefix
        ? ['scrcpy', 'qemu', 'guest-image', 'iris-ex-apk']
        : ['qemu', 'guest-image', 'iris-ex-apk']
    );
  });

  it.each([
    // 앱의 대상이 아니다. QEMU 도 없고, Windows ARM64 는 vm 드라이버가 받지 않지만 게스트 이미지 항목은 CPU 구조로만 고른다
    ['win32', 'arm64', ['guest-image', 'iris-ex-apk']],
    ['win32', 'ia32', ['iris-ex-apk']],
  ] as const)('%s %s 에는 scrcpy·QEMU 가 없다', (platform, arch, ids) => {
    const store = createArtifactStore({
      dir: '/nonexistent',
      platform,
      arch,
      fetch: vi.fn(),
    });
    expect(store.entry('scrcpy')).toBeUndefined();
    expect(store.entry('qemu')).toBeUndefined();
    expect(store.required().map((e) => e.id)).toEqual(ids);
  });

  it('기본 목록의 "미정" 항목은 내려받기를 시작하지 않는다', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const store = createArtifactStore({
      dir: '/nonexistent',
      platform: 'linux',
      arch: 'x64',
      fetch,
    });
    for (const id of ['qemu', 'guest-image'] as const) {
      const spec = store.entry(id)!;
      await expect(store.install(spec)).rejects.toThrow(IrisBoxError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
