// 가짜 APK·묶음 도우미의 테스트: core 의 읽개로 다시 읽어 같은 값이 나오는지.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, onTestFinished } from 'vitest';
import { parseManifest, ZipFile } from '@iris-box/core/driver';
import {
  axml,
  fakeApk,
  fakeKakaoApk,
  manifestAttrs,
  zipOf,
} from '../src/index.ts';

function tempFile(data: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'testkit-apk-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.zip');
  writeFileSync(file, data);
  return file;
}

it('axml: UTF-16·UTF-8 문자열 표, 긴 문자열, 숫자·TYPE_STRING 값을 core 가 그대로 읽는다', () => {
  const long8 = 'v'.repeat(200);
  const long16 = 'w'.repeat(0x8001);
  for (const [utf8, name] of [
    [true, long8],
    [false, long16],
  ] as const) {
    const m = parseManifest(
      axml(
        [
          { name: 'package', value: 'com.kakao.talk' },
          { name: 'versionCode', id: 0x0101021b, value: 7 },
          { name: 'versionName', id: 0x0101021c, value: name },
          { name: 'split', value: 'config.ko', typedOnly: true },
        ],
        { utf8 }
      )
    );
    assert.deepEqual(m, {
      package: 'com.kakao.talk',
      versionCode: 7,
      versionName: name,
      split: 'config.ko',
    });
  }
  assert.throws(
    () =>
      parseManifest(
        axml([{ name: 'package', value: 'x' }], { element: 'other' })
      ),
    /manifest/
  );
});

it('manifestAttrs: 주지 않은 값은 속성을 만들지 않는다', () => {
  assert.deepEqual(manifestAttrs({ package: 'p' }), [
    { name: 'package', value: 'p' },
  ]);
  assert.equal(manifestAttrs({ package: 'p', split: 's' }).length, 2);
});

it('zipOf · fakeApk: 저장·deflate 항목과 암호화 표시', async () => {
  const z = zipOf([
    { name: 'a.txt', data: 'hello', method: 0 },
    { name: 'b.txt', data: Buffer.from('world') },
  ]);
  const zip = await ZipFile.open(tempFile(z), 10);
  assert.deepEqual(
    zip.entries.map((e) => [e.name, e.method]),
    [
      ['a.txt', 0],
      ['b.txt', 8],
    ]
  );
  assert.equal((await zip.read(zip.entries[1]!, 100)).toString(), 'world');
  await zip.close();
  await assert.rejects(
    ZipFile.open(tempFile(zipOf([{ name: 'x.apk', data: 'x', flags: 1 }])), 10),
    /암호화/
  );

  for (const apk of [
    fakeApk({ package: 'org.example' }),
    fakeKakaoApk(),
    fakeKakaoApk(1, '1.0', 'config.ko'),
  ]) {
    const opened = await ZipFile.open(tempFile(apk), 10);
    const manifest = opened.find('AndroidManifest.xml')!;
    assert.ok(manifest);
    parseManifest(await opened.read(manifest, 1 << 20));
    await opened.close();
  }
});
