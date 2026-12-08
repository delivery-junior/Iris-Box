// 고른 카카오톡 설치 파일 → 설치할 APK 목록 (kakao/bundle.ts): APK·분할 APK·묶음(APKM·XAPK·APKS·zip), 분할 고르기, 거절.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, it, onTestFinished } from 'vitest';
import { fakeApk, fakeKakaoApk, zipOf, type ZipItem } from '@iris-box/testkit';
import {
  chooseSplits,
  configOf,
  DEFAULT_LIMITS,
  ENCRYPTED_MESSAGE,
  prepareApks,
  type ApkPart,
  type DeviceProfile,
} from '../../src/driver/kakao/bundle.ts';
import { isIrisBoxError } from '../../src/index.ts';

const ARM: DeviceProfile = {
  abis: ['arm64-v8a'],
  density: 240,
  languages: ['ko'],
};
const UNKNOWN: DeviceProfile = { abis: [], density: 0, languages: [] };

const ROOT = tmpdir();
let dir: string;
let temp: string;
beforeEach(() => {
  dir = mkdtempSync(join(ROOT, 'kakao-bundle-'));
  // 묶음을 푸는 임시 폴더(os.tmpdir)를 이 테스트의 폴더로 — 다 지웠는지 확인한다
  temp = join(dir, 'tmp');
  mkdirSync(temp);
  const before = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  onTestFinished(() => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(dir, { recursive: true, force: true });
  });
});

function put(name: string, data: Buffer | string): string {
  const path = join(dir, name);
  writeFileSync(path, data);
  return path;
}

const leftovers = () => readdirSync(temp);

const split = (name: string, pkg = 'com.kakao.talk') =>
  fakeApk({ package: pkg, versionCode: 1, versionName: '1', split: name });

const SPLITS = [
  'config.arm64_v8a',
  'config.x86_64',
  'config.armeabi_v7a',
  'config.hdpi',
  'config.xxhdpi',
  'config.xxxhdpi',
  'config.ko',
  'config.en',
  'config.ja',
  'config.fr',
  'feature_call',
  'feature_call.config.arm64_v8a',
  'feature_call.config.x86_64',
  'config.night',
];

/** base.apk + 위 분할을 담은 묶음 항목 */
function bundleItems(extra: ZipItem[] = []): ZipItem[] {
  return [
    { name: 'base.apk', data: fakeKakaoApk(11_040_200, '11.4.2'), method: 0 },
    ...SPLITS.map((s) => ({ name: `split_${s}.apk`, data: split(s) })),
    ...extra,
  ];
}

async function rejects(p: Promise<unknown>, message: RegExp | string) {
  await assert.rejects(p, (e) => {
    assert.ok(isIrisBoxError(e));
    assert.equal(e.code, 'input');
    if (typeof message === 'string') assert.equal(e.message, message);
    else assert.match(e.message, message);
    return true;
  });
}

describe('prepareApks', () => {
  it('APK 하나: 그 파일을 그대로 쓴다', async () => {
    const apk = put('KakaoTalk.apk', fakeKakaoApk());
    const p = await prepareApks([apk], ARM);
    assert.equal(p.format, 'apk');
    assert.deepEqual(p.base, {
      package: 'com.kakao.talk',
      versionCode: 11_040_200,
      versionName: '11.4.2',
      split: '',
    });
    assert.deepEqual(
      p.parts.map((x) => [x.path, x.label]),
      [[apk, 'KakaoTalk.apk']]
    );
    assert.ok(p.parts[0]!.size > 0);
    await p.cleanup();
    assert.ok(existsSync(apk), '사용자가 고른 파일은 지우지 않는다');
  });

  it('분할 APK 여러 개: 이 기기에 맞는 것만 고른다', async () => {
    const files = [
      put('base.apk', fakeKakaoApk()),
      ...SPLITS.map((s) => put(`split_${s}.apk`, split(s))),
    ];
    const p = await prepareApks(files, ARM);
    assert.equal(p.format, 'split');
    assert.deepEqual(
      p.parts.map((x) => x.manifest.split),
      [
        '',
        'config.arm64_v8a',
        'config.hdpi',
        'config.ko',
        'config.en',
        'feature_call',
        'feature_call.config.arm64_v8a',
        'config.night',
      ]
    );
    assert.deepEqual(p.skipped, [
      'config.x86_64',
      'config.armeabi_v7a',
      'config.xxhdpi',
      'config.xxxhdpi',
      'config.ja',
      'config.fr',
      'feature_call.config.x86_64',
    ]);
  });

  for (const [format, name] of [
    ['apkm', 'KakaoTalk.apkm'],
    ['xapk', 'KakaoTalk.XAPK'],
    ['apks', 'KakaoTalk.apks'],
    ['zip', 'KakaoTalk.zip'],
    ['zip', 'KakaoTalk.bin'],
  ] as const) {
    it(`묶음 ${name}: 임시 폴더에 풀어 고르고, cleanup 이 지운다`, async () => {
      const file = put(
        name,
        zipOf(
          bundleItems([
            { name: 'info.json', data: '{}' },
            { name: 'manifest.json', data: '{"split_apks":[]}' },
            { name: 'icon.png', data: 'png' },
            { name: 'Android/obb/com.kakao.talk/main.1.obb', data: 'obb' },
          ])
        )
      );
      const p = await prepareApks([file], {
        abis: ['x86_64', 'x86'],
        density: 480,
        languages: ['ja'],
      });
      assert.equal(p.format, format);
      assert.equal(p.base.versionName, '11.4.2');
      assert.deepEqual(
        p.parts.map((x) => x.label),
        [
          'base.apk',
          'split_config.x86_64.apk',
          'split_config.xxhdpi.apk',
          'split_config.ko.apk',
          'split_config.en.apk',
          'split_config.ja.apk',
          'split_feature_call.apk',
          'split_feature_call.config.x86_64.apk',
          'split_config.night.apk',
        ]
      );
      for (const part of p.parts) assert.ok(part.path.startsWith(temp));
      assert.equal(leftovers().length, 1);
      await p.cleanup();
      assert.deepEqual(leftovers(), []);
    });
  }

  it('묶음 안의 이름은 경로로 쓰지 않는다 (zip-slip)', async () => {
    const file = put(
      'evil.apks',
      zipOf([
        { name: '../../../escaped.apk', data: fakeKakaoApk() },
        { name: '/abs/split.apk', data: split('config.ko') },
      ])
    );
    const p = await prepareApks([file], ARM);
    assert.deepEqual(
      p.parts.map((x) => x.label),
      ['../../../escaped.apk', '/abs/split.apk']
    );
    for (const part of p.parts) assert.match(part.path, /part-\d\.apk$/);
    assert.equal(existsSync(join(dir, 'escaped.apk')), false);
    assert.equal(existsSync(join(temp, '..', '..', 'escaped.apk')), false);
    await p.cleanup();
  });

  it('암호화된 파일은 알아보고 분명하게 알린다', async () => {
    // 새 APKMirror 의 APKM: zip 이 아닌 암호문
    await rejects(
      prepareApks([put('k.apkm', Buffer.from('\u0001encrypted payload'))], ARM),
      ENCRYPTED_MESSAGE
    );
    // 겉은 zip 이고 안의 APK 가 암호문인 APKM
    await rejects(
      prepareApks(
        [
          put(
            'k.apkm',
            zipOf([
              { name: 'info.json', data: '{}' },
              { name: 'base.apk', data: 'ciphertext' },
            ])
          ),
        ],
        ARM
      ),
      ENCRYPTED_MESSAGE
    );
    // zip 의 암호화 표시
    await rejects(
      prepareApks(
        [put('k.xapk', zipOf([{ name: 'base.apk', data: 'x', flags: 1 }]))],
        ARM
      ),
      ENCRYPTED_MESSAGE
    );
    assert.deepEqual(leftovers(), []);
  });

  it('APK·묶음이 아니거나 읽을 수 없는 파일', async () => {
    await rejects(
      prepareApks([put('notes.apk', 'hello')], ARM),
      'APK나 묶음 파일(APKM·XAPK·APKS·zip)이 아닙니다: notes.apk'
    );
    await rejects(prepareApks([put('empty.apk', '')], ARM), /APK나 묶음 파일/);
    await rejects(
      prepareApks([put('cut.apk', fakeKakaoApk().subarray(0, 60))], ARM),
      /설치 파일을 읽을 수 없습니다 \(cut\.apk\): zip 파일이 아닙니다/
    );
    // 묶음 안의 APK 가 zip 이 아님 (암호화된 APKM 이 아닌 형식)
    await rejects(
      prepareApks(
        [put('k.xapk', zipOf([{ name: 'base.apk', data: 'nope' }]))],
        ARM
      ),
      'APK나 묶음 파일(APKM·XAPK·APKS·zip)이 아닙니다: base.apk'
    );
    // 묶음 안의 APK 에 AndroidManifest.xml 이 없음
    await rejects(
      prepareApks(
        [
          put(
            'k.apks',
            zipOf([
              { name: 'base.apk', data: zipOf([{ name: 'a', data: 'a' }]) },
            ])
          ),
        ],
        ARM
      ),
      'APK 파일이 아닙니다: base.apk'
    );
    // AndroidManifest.xml 이 망가짐
    await rejects(
      prepareApks(
        [
          put(
            'bad.apk',
            zipOf([{ name: 'AndroidManifest.xml', data: 'not binary xml' }])
          ),
        ],
        ARM
      ),
      /설치 파일을 읽을 수 없습니다 \(bad\.apk\): AndroidManifest\.xml을 읽을 수 없습니다/
    );
    // 묶음 안의 항목이 망가짐 (CRC)
    const broken = zipOf(bundleItems());
    const at = broken.indexOf('base.apk') + 'base.apk'.length + 40;
    broken[at] = (broken[at] as number) ^ 0xff;
    await rejects(
      prepareApks([put('broken.apks', broken)], ARM),
      /설치 파일을 읽을 수 없습니다 \(broken\.apks\): 손상된 항목입니다: base\.apk/
    );
    await rejects(
      prepareApks(
        [put('none.zip', zipOf([{ name: 'readme', data: 'x' }]))],
        ARM
      ),
      '묶음 안에 APK가 없습니다: none.zip'
    );
    assert.deepEqual(leftovers(), []);
  });

  it('묶음은 다른 파일 없이 하나만, 한도 안에서', async () => {
    const bundle = put('k.apks', zipOf(bundleItems()));
    const apk = put('base.apk', fakeKakaoApk());
    await rejects(
      prepareApks([apk, bundle], ARM),
      '묶음 파일(APKM·XAPK·APKS·zip)은 다른 파일 없이 하나만 선택하세요.'
    );
    await rejects(
      prepareApks([bundle], ARM, 'com.kakao.talk', {
        ...DEFAULT_LIMITS,
        maxApks: 3,
      }),
      '묶음 안의 APK가 너무 많습니다 (한도 3개)'
    );
    await rejects(
      prepareApks([bundle], ARM, 'com.kakao.talk', {
        ...DEFAULT_LIMITS,
        maxTotalBytes: 1000,
      }),
      /^묶음이 너무 큽니다 \(한도 0MB\)$/
    );
    // 항목 수
    const many = put(
      'many.zip',
      zipOf(Array.from({ length: 5 }, (_, i) => ({ name: `f${i}`, data: 'x' })))
    );
    await rejects(
      prepareApks([many], ARM, 'com.kakao.talk', {
        ...DEFAULT_LIMITS,
        maxBundleEntries: 4,
      }),
      '묶음의 항목이 너무 많습니다 (한도 4개)'
    );
    assert.deepEqual(leftovers(), []);
  });

  it('카카오톡이 아니면 설치하기 전에 거절한다', async () => {
    await rejects(
      prepareApks([put('other.apk', fakeApk({ package: 'org.example' }))], ARM),
      '카카오톡(com.kakao.talk) 설치 파일이 아닙니다 (이 파일: org.example). 파일을 확인하세요.'
    );
  });
});

describe('chooseSplits', () => {
  const part = (split: string, pkg = 'com.kakao.talk'): ApkPart => ({
    path: `/x/${split || 'base'}.apk`,
    label: `${split || 'base'}.apk`,
    size: 1,
    manifest: { package: pkg, versionCode: 1, versionName: '1', split },
  });

  it('기본 APK가 없거나 둘이면, 섞이거나 겹치면 거절한다', () => {
    const cases: [ApkPart[], RegExp][] = [
      [[part('config.ko')], /기본 APK\(base\.apk\)가 없습니다/],
      [[part(''), part('')], /기본 APK가 둘 이상입니다/],
      [
        [part(''), part('config.ko', 'org.other')],
        /다른 앱의 APK가 섞여 있습니다: config\.ko\.apk/,
      ],
      [
        [part(''), part('config.ko'), part('config.ko')],
        /같은 분할 APK가 두 번 있습니다/,
      ],
    ];
    for (const [parts, message] of cases)
      assert.throws(() => chooseSplits(parts, ARM, 'com.kakao.talk'), message);
  });

  it('이 기기의 CPU에 맞는 분할이 없으면 거절한다', () => {
    assert.throws(
      () =>
        chooseSplits([part(''), part('config.x86_64')], ARM, 'com.kakao.talk'),
      /이 기기\(arm64-v8a\)에 맞는 분할 APK가 없습니다\. arm64-v8a용 설치 파일을 다운로드해 주세요\./
    );
  });

  it('기기 값을 모르면 그 종류는 모두 넣는다', () => {
    const all = [
      part(''),
      part('config.arm64_v8a'),
      part('config.x86_64'),
      part('config.hdpi'),
      part('config.xxhdpi'),
      part('config.de'),
    ];
    const r = chooseSplits(all, UNKNOWN, 'com.kakao.talk');
    assert.deepEqual(
      r.parts.map((p) => p.manifest.split),
      ['', 'config.arm64_v8a', 'config.x86_64', 'config.hdpi', 'config.xxhdpi']
    );
    assert.deepEqual(r.skipped, ['config.de']);
  });

  it('화면 밀도: 기기 값 이상 중 가장 작은 것, 없으면 가장 큰 것', () => {
    const parts = [part(''), part('config.hdpi'), part('config.xhdpi')];
    const pick = (density: number) =>
      chooseSplits(parts, { ...ARM, density }, 'com.kakao.talk').parts.map(
        (p) => p.manifest.split
      );
    assert.deepEqual(pick(160), ['', 'config.hdpi']);
    assert.deepEqual(pick(300), ['', 'config.xhdpi']);
    assert.deepEqual(pick(640), ['', 'config.xhdpi']);
  });
});

describe('configOf', () => {
  it('설정 분할의 종류', () => {
    assert.equal(configOf('feature_call'), undefined);
    assert.deepEqual(configOf('config.arm64_v8a'), {
      kind: 'abi',
      value: 'arm64_v8a',
    });
    assert.deepEqual(configOf('f.config.xxhdpi'), {
      kind: 'density',
      value: 'xxhdpi',
    });
    assert.deepEqual(configOf('config.pt_BR'), {
      kind: 'language',
      value: 'pt',
    });
    assert.deepEqual(configOf('config.b+sr+Latn'), {
      kind: 'language',
      value: 'sr',
    });
    assert.deepEqual(configOf('config.anydpi'), {
      kind: 'other',
      value: 'anydpi',
    });
  });
});
