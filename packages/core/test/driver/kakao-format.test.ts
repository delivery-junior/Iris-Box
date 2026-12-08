// 카카오톡 설치 파일 읽기의 바닥: zip 읽개(kakao/zip.ts)와 바이너리 AndroidManifest.xml(kakao/axml.ts).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, onTestFinished } from 'vitest';
import { axml, manifestAttrs, zipOf } from '@iris-box/testkit';
import {
  looksLikeZip,
  ZipEncrypted,
  ZipError,
  ZipFile,
} from '../../src/driver/kakao/zip.ts';
import { ManifestError, parseManifest } from '../../src/driver/kakao/axml.ts';
import { zip } from '../artifacts/fixtures.ts';

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kakao-format-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function file(data: Buffer, name = 'a.zip'): string {
  const path = join(tempDir(), name);
  writeFileSync(path, data);
  return path;
}

const open = (data: Buffer, max = 100) => ZipFile.open(file(data), max);

describe('zip', () => {
  it('looksLikeZip: 로컬 헤더·빈 zip 끝 표시만', () => {
    assert.equal(looksLikeZip(Buffer.from('PK\u0003\u0004')), true);
    assert.equal(looksLikeZip(Buffer.from('PK\u0005\u0006')), true);
    assert.equal(looksLikeZip(Buffer.from('APKM')), false);
    assert.equal(looksLikeZip(Buffer.from('PK')), false);
  });

  it('항목을 읽고, 파일로 꺼내고, 이름으로 찾는다 (저장·deflate)', async () => {
    const z = await open(
      zipOf([
        { name: 'stored.apk', data: 'abc', method: 0 },
        { name: 'deflated.apk', data: 'x'.repeat(5000) },
      ])
    );
    assert.equal(z.find('nothing'), undefined);
    const [stored, deflated] = z.entries as [never, never];
    assert.equal((await z.read(stored, 10)).toString(), 'abc');
    assert.equal((await z.read(deflated, 5000)).length, 5000);
    const dir = tempDir();
    await z.extract(stored, join(dir, 's'), 10);
    await z.extract(deflated, join(dir, 'd'), 5000);
    assert.equal(readFileSync(join(dir, 's'), 'utf8'), 'abc');
    assert.equal(readFileSync(join(dir, 'd'), 'utf8'), 'x'.repeat(5000));
    // 이미 있는 경로에는 쓰지 않는다
    await assert.rejects(
      z.extract(stored, join(dir, 's'), 10),
      /압축을 풀 수 없습니다/
    );
    await z.close();
  });

  it('zip 이 아니거나 망가진 목록은 거절한다', async () => {
    const good = zipOf([{ name: 'a', data: 'a' }]);
    const cases: [Buffer, RegExp, number?][] = [
      [Buffer.from('not a zip at all, just text'), /zip 파일이 아닙니다/],
      [zip([{ name: 'a' }], { disk: 1 }), /여러 조각/],
      [zip([{ name: 'a' }], { cdDisk: 1 }), /여러 조각/],
      [zip([{ name: 'a' }], { count: 0xffff }), /zip64/],
      [zip([{ name: 'a' }], { cdSize: 0xffffffff }), /zip64/],
      [zip([{ name: 'a' }], { cdOffset: 0xffffffff }), /zip64/],
      [good, /항목이 너무 많습니다 \(한도 0개\)/, 0],
      [zip([{ name: 'a' }], { cdOffset: 10_000 }), /목록 위치/],
      [zip([{ name: 'a' }], { centralSignature: 1 }), /목록 항목/],
      [zip([{ name: 'a' }], { count: 2 }), /목록 항목/],
      [zip([{ name: 'a' }, { name: 'b' }], { cdSize: 50 }), /목록 항목/],
    ];
    for (const [data, message, max] of cases)
      await assert.rejects(open(data, max), message);
    // 목록 항목의 이름 길이가 목록 밖으로
    const longName = zipOf([{ name: 'a', data: 'a' }]);
    longName.writeUInt16LE(200, longName.length - 22 - 47 + 28);
    await assert.rejects(open(longName), /목록 항목/);
    const encrypted = open(zipOf([{ name: 'a', data: 'a', flags: 1 }]));
    await assert.rejects(encrypted, ZipEncrypted);
  });

  it('항목 단위의 거절: 압축 방식·크기·헤더·겹침·CRC·폭탄', async () => {
    const one = async (
      entry: Parameters<typeof zip>[0][number],
      max = 100
    ): Promise<[ZipFile, NonNullable<ZipFile['entries'][number]>, number]> => {
      const z = await open(zip([entry]));
      onTestFinished(() => z.close());
      return [z, z.entries[0]!, max];
    };
    const cases: [Parameters<typeof zip>[0][number], RegExp, number?][] = [
      [{ name: 'm', data: 'x', method: 12 }, /알 수 없는 압축 방식\(12\)/],
      [{ name: 'big', data: 'x'.repeat(200) }, /항목이 너무 큽니다/],
      [{ name: 'l', data: 'x', localSignature: 1 }, /항목 헤더/],
      [{ name: 'crc', data: 'abc', crc: 1 }, /손상된 항목/],
      [
        { name: 'len', data: 'abc', method: 0, uncompressed: 2 },
        /손상된 항목|압축을 풀 수 없습니다/,
      ],
      [
        { name: 'bad', data: 'x', compressed: Buffer.from([0xff, 0xff]) },
        /압축을 풀 수 없습니다/,
      ],
      // 선언보다 많이 풀린다 (압축 폭탄)
      [
        { name: 'bomb', data: 'y'.repeat(1000), uncompressed: 10 },
        /압축을 풀 수 없습니다|손상된 항목/,
      ],
    ];
    for (const [entry, message, max] of cases) {
      const [z, e, limit] = await one(entry, max);
      await assert.rejects(z.read(e, limit), message, entry.name);
      await assert.rejects(
        z.extract(e, join(tempDir(), 'out'), limit),
        message,
        entry.name
      );
    }
    // 항목이 목록 자리까지 이어진다고 적힌 것
    const overlap = zip([{ name: 'o', data: 'abc', method: 0 }]);
    overlap.writeUInt32LE(1000, 30 + 1 + 3 + 20);
    const z = await open(overlap);
    await assert.rejects(z.read(z.entries[0]!, 2000), /목록과 겹칩니다/);
    await z.close();
    // 로컬 헤더 위치가 파일 밖
    const far = zipOf([{ name: 'f', data: 'abc', method: 0 }]);
    far.writeUInt32LE(1_000_000, far.length - 22 - 47 + 42);
    const farZip = await open(far);
    await assert.rejects(farZip.read(farZip.entries[0]!, 10), /파일 범위/);
    await farZip.close();
    // 빈 항목은 꺼낼 수 없다 (빈 APK 는 쓸 수 없다)
    const empty = await open(zipOf([{ name: 'e', data: '', method: 0 }]));
    await assert.rejects(
      empty.extract(empty.entries[0]!, join(tempDir(), 'e'), 10),
      /압축을 풀 수 없습니다/
    );
    await empty.close();
    // 파일로 꺼내는 중에 선언보다 많이 나오면 멈춘다
    const more = await open(
      zip([{ name: 'more', data: 'z'.repeat(70_000), uncompressed: 3 }])
    );
    await assert.rejects(
      more.extract(more.entries[0]!, join(tempDir(), 'm'), 100),
      /압축을 풀 수 없습니다/
    );
    await more.close();
  });

  it('ZipError 는 이름과 까닭을 가진다', () => {
    const e = new ZipError('x');
    assert.equal(e.name, 'ZipError');
    assert.equal(new ZipEncrypted().name, 'ZipEncrypted');
    assert.ok(new ZipEncrypted() instanceof ZipError);
  });
});

describe('AndroidManifest.xml', () => {
  const kakao = manifestAttrs({
    package: 'com.kakao.talk',
    versionCode: 11_040_200,
    versionName: '11.4.2',
    split: 'config.arm64_v8a',
  });

  it('package · versionCode · versionName · split 을 읽는다 (UTF-16·UTF-8)', () => {
    for (const utf8 of [false, true])
      assert.deepEqual(parseManifest(axml(kakao, { utf8 })), {
        package: 'com.kakao.talk',
        versionCode: 11_040_200,
        versionName: '11.4.2',
        split: 'config.arm64_v8a',
      });
  });

  it('이름이 지워진 속성은 리소스 ID 로, 글자로 적힌 versionCode 도 읽는다', () => {
    const m = parseManifest(
      axml([
        { name: 'package', value: 'p' },
        { name: '', id: 0x0101021b, value: '42' },
        { name: 'versionName', value: '1.0', typedOnly: true },
      ])
    );
    assert.equal(m.versionCode, 42);
    assert.equal(m.versionName, '1.0');
    assert.equal(m.split, '');
    // 숫자가 아닌 글자·숫자로 적힌 이름·split 은 쓰지 않는다
    const odd = parseManifest(
      axml([
        { name: 'package', value: 'p' },
        { name: 'versionCode', value: 'abc' },
        { name: 'versionName', value: 3 },
        { name: 'split', value: 4 },
        { name: 'other', value: 'x' },
      ])
    );
    assert.deepEqual(odd, {
      package: 'p',
      versionCode: 0,
      versionName: '',
      split: '',
    });
  });

  it('리소스 참조(@string/…)처럼 글자도 숫자도 아닌 값은 비워 둔다', () => {
    const b = axml([
      { name: 'package', value: 'p' },
      { name: 'versionName', id: 0x0101021c, value: 5 },
    ]);
    // 마지막 속성의 dataType 을 TYPE_REFERENCE(0x01)로
    b[b.length - 5] = 0x01;
    assert.equal(parseManifest(b).versionName, '');
    // 16진수 정수(TYPE_INT_HEX)
    const hex = axml([
      { name: 'package', value: 'p' },
      { name: 'versionCode', id: 0x0101021b, value: 0x10 },
    ]);
    hex[hex.length - 5] = 0x11;
    assert.equal(parseManifest(hex).versionCode, 16);
  });

  it('바이너리 XML 이 아니거나 망가졌으면 ManifestError', () => {
    const good = axml(kakao);
    const patched = (at: number, value: number, bytes: 2 | 4 = 4) => {
      const b = Buffer.from(good);
      if (bytes === 2) b.writeUInt16LE(value, at);
      else b.writeUInt32LE(value, at);
      return b;
    };
    const cases: [Buffer, RegExp][] = [
      [Buffer.from('<manifest/>'), /바이너리 XML이 아닙니다/],
      [Buffer.from([3, 0]), /잘린 파일/],
      [good.subarray(0, 40), /잘린 파일|밖으로/],
      // 첫 조각(문자열 표)의 크기가 8 보다 작다
      [patched(8 + 4, 4), /조각 크기/],
      // 문자열 표가 파일 밖으로
      [patched(8 + 4, 0xffffff), /문자열 표가 파일 밖으로/],
      // 첫 문자열의 위치가 표 밖으로
      [patched(8 + 28, 0xfffff), /문자열이 표 밖으로/],
      [
        axml([{ name: 'package', value: 'p' }], { element: 'x' }),
        /<manifest>가 아닙니다/,
      ],
      [axml([{ name: 'versionName', value: 'v' }]), /패키지 이름이 없습니다/],
    ];
    for (const [data, message] of cases)
      assert.throws(() => parseManifest(data), message);
    // 조각 머리가 잘린 파일
    const cut = Buffer.alloc(12);
    cut.writeUInt16LE(3, 0);
    cut.writeUInt16LE(8, 2);
    cut.writeUInt16LE(1, 8);
    assert.throws(() => parseManifest(cut), /잘린 파일/);
    // 이름이 없는(NO_INDEX) 속성은 건너뛴다
    const noName = axml([
      { name: 'package', value: 'p' },
      { name: 'versionName', value: 'v' },
    ]);
    noName.writeUInt32LE(0xffffffff, noName.length - 20 + 4);
    assert.equal(parseManifest(noName).versionName, '');
    // 요소가 없는 파일
    const header = Buffer.alloc(8);
    header.writeUInt16LE(3, 0);
    header.writeUInt16LE(8, 2);
    header.writeUInt32LE(8, 4);
    assert.throws(() => parseManifest(header), /<manifest> 요소가 없습니다/);
    assert.ok(new ManifestError('x').message.includes('AndroidManifest.xml'));
  });

  it('문자열 길이가 표 밖으로 나가면 거절한다 (UTF-8·UTF-16)', () => {
    for (const utf8 of [false, true]) {
      const b = axml([{ name: 'package', value: 'p' }], { utf8 });
      const count = b.readUInt32LE(8 + 8);
      const stringsAt = 8 + b.readUInt32LE(8 + 20);
      // 첫 문자열의 길이를 아주 크게
      if (utf8) b[stringsAt + 1] = 0x7f;
      else b.writeUInt16LE(0x7fff, stringsAt);
      assert.ok(count > 0);
      assert.throws(() => parseManifest(b), /문자열이 표 밖으로/);
    }
    // 없는 문자열 번호를 가리키는 속성
    const b = axml([{ name: 'package', value: 'p' }]);
    b.writeUInt32LE(999, b.length - 16);
    assert.throws(() => parseManifest(b), /없는 문자열 번호/);
  });
});
