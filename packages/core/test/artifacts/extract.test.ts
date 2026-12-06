import { lstat, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import {
  entrySegments,
  extractArchive,
  type ExtractOptions,
} from '@iris-box/core/artifacts';
import {
  paxRecords,
  tar,
  tempDir,
  zip,
  type TarEntry,
  type ZipEntry,
} from './fixtures.ts';

const OPTIONS: ExtractOptions = {
  stripPrefix: 'pkg',
  maxBytes: 1024 * 1024,
  maxEntries: 32,
  executables: ['bin/tool'],
};

async function writeArchive(bytes: Buffer, name: string): Promise<string> {
  const dir = await tempDir();
  const path = join(dir, name);
  await writeFile(path, bytes);
  return path;
}

async function untarTo(
  entries: TarEntry[],
  options: Partial<ExtractOptions> = {},
  gz = gzipSync(tar(entries))
): Promise<string> {
  const archive = await writeArchive(gz, 'a.tar.gz');
  const dest = join(await tempDir(), 'out');
  await extractArchive('tar.gz', archive, dest, { ...OPTIONS, ...options });
  return dest;
}

async function unzipTo(
  entries: ZipEntry[],
  options: Partial<ExtractOptions> = {},
  bytes?: Buffer
): Promise<string> {
  const archive = await writeArchive(bytes ?? zip(entries), 'a.zip');
  const dest = join(await tempDir(), 'out');
  await extractArchive('zip', archive, dest, { ...OPTIONS, ...options });
  return dest;
}

const GOOD_TAR: TarEntry[] = [
  { name: 'pkg/', type: '5' },
  { name: 'pkg/README', data: 'hello' },
  { name: 'pkg/bin/', type: '5' },
  { name: 'pkg/bin/tool', data: '#!/bin/sh\n' },
];

const GOOD_ZIP: ZipEntry[] = [
  { name: 'pkg/', external: (0o040755 << 16) >>> 0 },
  { name: 'pkg/README', data: 'hello' },
  { name: 'pkg/bin/tool', data: 'tool', method: 0 },
];

async function rejects(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(IrisBoxError);
  expect((error as IrisBoxError).code).toBe('download');
  expect((error as IrisBoxError).message).toMatch(pattern);
}

describe('entrySegments — 항목 이름', () => {
  it.each([
    ['pkg/a/b', 'pkg', ['a', 'b']],
    ['pkg/a/', 'pkg/', ['a']],
    ['pkg/', 'pkg', []],
    ['pkg', 'pkg', []],
    ['a/b', '', ['a', 'b']],
  ])('%s (묶음 폴더 %s) → %j', (name, prefix, expected) => {
    expect(entrySegments(name, prefix)).toEqual(expected);
  });

  it.each([
    ['../evil', 'pkg', '묶음 폴더 밖'],
    ['pkg/../evil', 'pkg', '경로 조각'],
    ['pkg/a/../../evil', 'pkg', '경로 조각'],
    ['pkg/./a', 'pkg', '경로 조각'],
    ['pkg//a', 'pkg', '경로 조각'],
    ['/etc/passwd', '', '절대 경로'],
    ['C:/Windows/evil', '', '허용하지 않는 글자'],
    ['pkg\\..\\evil', 'pkg', '허용하지 않는 글자'],
    ['pkg/a\u0000b', 'pkg', '허용하지 않는 글자'],
    ['other/a', 'pkg', '묶음 폴더 밖'],
    ['pkgx/a', 'pkg', '묶음 폴더 밖'],
    ['', '', '경로 조각'],
  ])('%j 는 거절한다', (name, prefix, why) => {
    expect(() => entrySegments(name, prefix)).toThrow(why);
  });
});

describe('tar.gz', () => {
  it('묶음 폴더를 떼고 풀며, 목록의 실행 파일에만 실행 권한을 준다', async () => {
    const dest = await untarTo(GOOD_TAR);
    expect(await readFile(join(dest, 'README'), 'utf8')).toBe('hello');
    expect((await stat(join(dest, 'bin/tool'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(dest, 'README'))).mode & 0o777).toBe(0o644);
  });

  it('GNU 긴 이름(L), pax 경로(x), pax 전역(g), ustar prefix, 하드 링크 아닌 "7" 형식을 읽는다', async () => {
    const long = `pkg/${'d'.repeat(120)}/file`;
    const dest = await untarTo(
      [
        { name: '././@LongLink', type: 'L', data: `${long}\0` },
        { name: 'ignored', data: 'long' },
        {
          name: 'PaxHeaders/x',
          type: 'x',
          data: paxRecords({ mtime: '1', path: 'pkg/pax-name' }),
        },
        { name: 'short-name', data: 'pax' },
        { name: 'PaxHeaders/y', type: 'x', data: paxRecords({ mtime: '1' }) },
        { name: 'pkg/no-path', data: 'np' },
        { name: 'global', type: 'g', data: paxRecords({ comment: 'hi' }) },
        { name: 'in-prefix', prefix: 'pkg/sub', data: 'prefixed' },
        { name: 'pkg/gnu', magic: 'gnu', prefix: 'junk', data: 'gnu' },
        { name: 'pkg/contig', type: '7', data: 'c' },
        { name: 'pkg/nul-type', type: '\0', data: 'n' },
        { name: 'pkg/bin/tool', data: 't' },
        { name: 'pkg/emptydir/', type: '5', sizeField: '' },
        // 이름 칸(100바이트)을 NUL 없이 꽉 채운 이름
        { name: `pkg/${'n'.repeat(96)}`, data: 'full' },
      ],
      { maxEntries: 14 }
    );
    expect(await readFile(join(dest, 'd'.repeat(120), 'file'), 'utf8')).toBe(
      'long'
    );
    expect(await readFile(join(dest, 'pax-name'), 'utf8')).toBe('pax');
    expect(await readFile(join(dest, 'no-path'), 'utf8')).toBe('np');
    expect(await readFile(join(dest, 'sub/in-prefix'), 'utf8')).toBe(
      'prefixed'
    );
    expect(await readFile(join(dest, 'gnu'), 'utf8')).toBe('gnu');
    expect(await readFile(join(dest, 'contig'), 'utf8')).toBe('c');
    expect(await readFile(join(dest, 'nul-type'), 'utf8')).toBe('n');
    expect((await stat(join(dest, 'emptydir'))).isDirectory()).toBe(true);
    expect(await readFile(join(dest, 'n'.repeat(96)), 'utf8')).toBe('full');
  });

  it('실행 파일 목록이 없으면 모두 0644 로 푼다', async () => {
    const dest = await untarTo([{ name: 'pkg/a', data: 'x' }], {
      executables: undefined,
    });
    expect((await stat(join(dest, 'a'))).mode & 0o777).toBe(0o644);
  });

  it('큰 파일을 여러 조각으로 받아도 그대로 푼다', async () => {
    const big = Buffer.alloc(300_000, 7);
    const dest = await untarTo([
      { name: 'pkg/big', data: big },
      { name: 'pkg/bin/tool', data: 't' },
    ]);
    expect((await readFile(join(dest, 'big'))).equals(big)).toBe(true);
  });

  it.each<[string, TarEntry[], RegExp]>([
    [
      '../ 로 나가는 항목',
      [{ name: 'pkg/../../evil', data: 'x' }],
      /경로 조각/,
    ],
    ['절대 경로', [{ name: '/tmp/evil', data: 'x' }], /절대 경로/],
    [
      'pax 경로로 나가는 항목',
      [
        { name: 'x', type: 'x', data: paxRecords({ path: '../evil' }) },
        { name: 'pkg/fine', data: 'x' },
      ],
      /묶음 폴더 밖/,
    ],
    [
      '심볼릭 링크',
      [{ name: 'pkg/link', type: '2', linkname: '/etc/passwd' }],
      /링크는 풀지 않습니다/,
    ],
    [
      '하드 링크',
      [{ name: 'pkg/link', type: '1', linkname: 'pkg/README' }],
      /링크는 풀지 않습니다/,
    ],
    ['장치 파일', [{ name: 'pkg/dev', type: '3' }], /지원하지 않는 항목 종류/],
    [
      '같은 이름 두 번',
      [
        { name: 'pkg/a', data: '1' },
        { name: 'pkg/a', data: '2' },
      ],
      /압축을 풀지 못했습니다/,
    ],
    [
      '파일 아래에 파일',
      [
        { name: 'pkg/a', data: '1' },
        { name: 'pkg/a/b', data: '2' },
      ],
      /압축을 풀지 못했습니다/,
    ],
    ['묶음 폴더 자리에 파일', [{ name: 'pkg', data: 'x' }], /묶음 폴더 자리/],
    [
      '헤더 검사합 틀림',
      [{ name: 'pkg/a', data: 'x', badChecksum: true }],
      /검사합/,
    ],
    [
      'base-256 크기',
      [{ name: 'pkg/a', sizeField: Buffer.from([0x80, 0, 0, 0]) }],
      /크기 표기/,
    ],
    [
      '8진수가 아닌 크기',
      [{ name: 'pkg/a', sizeField: '9999\0' }],
      /숫자가 올바르지/,
    ],
    [
      'pax size 덮어쓰기',
      [{ name: 'x', type: 'x', data: paxRecords({ size: '99999999' }) }],
      /pax 항목 size/,
    ],
    [
      'pax linkpath',
      [{ name: 'x', type: 'x', data: paxRecords({ linkpath: '/etc' }) }],
      /pax 항목 linkpath/,
    ],
    [
      '망가진 pax 길이',
      [{ name: 'x', type: 'x', data: 'abc path=x\n' }],
      /pax 머리가 올바르지/,
    ],
    [
      '너무 긴 이름 머리',
      [{ name: 'L', type: 'L', data: 'a'.repeat(70_000) }],
      /머리가 너무 깁니다/,
    ],
    ['실행 파일이 없는 묶음', [{ name: 'pkg/README', data: 'x' }], /실행 파일/],
  ])('%s → 거절', async (_title, entries, pattern) => {
    await rejects(untarTo(entries), pattern);
  });

  it('pax 길이가 숫자가 아니면 거절한다', async () => {
    await rejects(
      untarTo([{ name: 'x', type: 'x', data: ' path=x\n' }]),
      /pax 머리/
    );
  });

  it('압축 폭탄: 풀린 크기 한도를 헤더에서 먼저 막고, 쓰는 중에도 센다', async () => {
    await rejects(
      untarTo([{ name: 'pkg/big', data: Buffer.alloc(2048) }], {
        maxBytes: 1024,
      }),
      /한도를 넘습니다/
    );
    // 여러 파일의 합으로 넘는 경우 (헤더 검사는 남은 예산 기준)
    await rejects(
      untarTo(
        [
          { name: 'pkg/a', data: Buffer.alloc(800) },
          { name: 'pkg/b', data: Buffer.alloc(800) },
        ],
        { maxBytes: 1024 }
      ),
      /한도를 넘습니다/
    );
  });

  it('항목 수 한도를 넘으면 거절한다', async () => {
    await rejects(
      untarTo(
        Array.from({ length: 5 }, (_, i) => ({ name: `pkg/f${i}`, data: 'x' })),
        { maxEntries: 4 }
      ),
      /항목이 너무 많습니다/
    );
  });

  it('잘린 tar 와 망가진 gzip 은 거절한다', async () => {
    const whole = tar(GOOD_TAR, { end: false });
    await rejects(
      untarTo([], {}, gzipSync(whole.subarray(0, whole.length - 600))),
      /끝이 잘렸습니다/
    );
    await rejects(
      untarTo([], {}, gzipSync(whole.subarray(0, 700))),
      /끝이 잘렸습니다/
    );
    const big = tar([{ name: 'pkg/big', data: Buffer.alloc(5000) }], {
      end: false,
    });
    await rejects(
      untarTo([], {}, gzipSync(big.subarray(0, 2000))),
      /끝이 잘렸습니다/
    );
    await rejects(
      untarTo([], {}, Buffer.from('not gzip at all')),
      /압축을 풀지 못했습니다/
    );
  });

  it('끝 표시 뒤에는 0 바이트만, 1MiB 까지만 받는다', async () => {
    const body = tar(GOOD_TAR);
    // 레코드 크기(10240)까지 0 으로 채운 것은 정상
    const padded = Buffer.concat([body, Buffer.alloc(10240)]);
    expect(
      await readFile(
        join(await untarTo([], {}, gzipSync(padded)), 'README'),
        'utf8'
      )
    ).toBe('hello');
    // 끝 표시 하나 뒤에 다른 항목을 숨긴 것
    const hidden = Buffer.concat([
      tar(GOOD_TAR.slice(0, 2), { end: false }),
      Buffer.alloc(512),
      tar([{ name: 'pkg/hidden', data: 'x' }]),
    ]);
    await rejects(
      untarTo([], {}, gzipSync(hidden)),
      /끝 표시 뒤에 내용이 있습니다/
    );
    // 0 이라도 끝없이 이어지면 (압축하면 아주 작다)
    const zeros = Buffer.concat([body, Buffer.alloc(2 * 1024 * 1024)]);
    await rejects(
      untarTo([], {}, gzipSync(zeros)),
      /끝 표시 뒤에 내용이 너무 깁니다/
    );
  });

  it('폴더 항목에 내용이 있다고 적혀 있으면 거절한다 (한도를 피해 풀기만 시키는 묶음)', async () => {
    await rejects(
      untarTo([{ name: 'pkg/', type: '5', data: Buffer.alloc(4096) }]),
      /폴더 항목에 내용이 있습니다/
    );
  });

  it('묶음 파일을 읽지 못하면 처리되지 않은 오류 없이 거절한다', async () => {
    const dest = join(await tempDir(), 'out');
    await rejects(
      extractArchive('tar.gz', join(dest, 'missing.tar.gz'), dest, OPTIONS),
      /압축을 풀지 못했습니다: .*ENOENT/
    );
  });

  it('실패해도 풀 위치 밖에는 아무것도 생기지 않는다', async () => {
    const archive = await writeArchive(
      gzipSync(tar([{ name: 'pkg/../../escaped', data: 'x' }])),
      'a.tar.gz'
    );
    const parent = await tempDir();
    await rejects(
      extractArchive('tar.gz', archive, join(parent, 'out'), OPTIONS),
      /경로 조각/
    );
    expect(await readdir(parent)).toEqual(['out']);
    expect(await readdir(join(parent, 'out'))).toEqual([]);
  });
});

describe('zip', () => {
  it('저장·deflate 항목을 풀고 실행 권한은 목록의 파일에만 준다', async () => {
    const dest = await unzipTo(GOOD_ZIP);
    expect(await readFile(join(dest, 'README'), 'utf8')).toBe('hello');
    expect(await readFile(join(dest, 'bin/tool'), 'utf8')).toBe('tool');
    expect((await stat(join(dest, 'bin/tool'))).mode & 0o777).toBe(0o755);
    expect((await stat(join(dest, 'README'))).mode & 0o777).toBe(0o644);
  });

  it('Windows 에서 만든 zip(외부 속성이 DOS)과 ASCII 이름(UTF-8 표시 없음), 빈 파일, 주석을 읽는다', async () => {
    const dest = await unzipTo(
      [],
      {},
      zip(
        [
          { name: 'pkg/a.txt', data: 'a', madeBy: 0x0014, external: 0x20 },
          { name: 'pkg/empty', data: '', flags: 0 },
          { name: 'pkg/zero-mode', data: 'z', external: 0 },
          { name: 'pkg/bin/tool', data: 't' },
        ],
        { comment: 'zip comment' }
      )
    );
    expect(await readFile(join(dest, 'a.txt'), 'utf8')).toBe('a');
    expect(await readFile(join(dest, 'empty'), 'utf8')).toBe('');
    expect(await readFile(join(dest, 'zero-mode'), 'utf8')).toBe('z');
  });

  it('UTF-8 표시가 있는 한글 이름을 읽는다', async () => {
    const dest = await unzipTo([
      { name: 'pkg/한글.txt', data: '가' },
      { name: 'pkg/bin/tool', data: 't' },
    ]);
    expect(await readFile(join(dest, '한글.txt'), 'utf8')).toBe('가');
  });

  it.each<[string, ZipEntry[], RegExp]>([
    [
      '../ 로 나가는 항목',
      [{ name: 'pkg/../../evil', data: 'x' }],
      /경로 조각/,
    ],
    ['절대 경로', [{ name: '/etc/evil', data: 'x' }], /절대 경로/],
    ['역슬래시 경로', [{ name: 'pkg\\..\\evil', data: 'x' }], /글자/],
    ['드라이브 문자', [{ name: 'C:/evil', data: 'x' }], /글자/],
    [
      '심볼릭 링크 (Unix 외부 속성)',
      [
        {
          name: 'pkg/link',
          data: '/etc/passwd',
          external: (0o120777 << 16) >>> 0,
        },
      ],
      /링크·특수 파일/,
    ],
    [
      '암호화된 항목',
      [{ name: 'pkg/a', data: 'x', flags: 0x801 }],
      /암호화된 항목/,
    ],
    [
      '모르는 압축 방식',
      [{ name: 'pkg/a', data: 'x', method: 12 }],
      /압축 방식/,
    ],
    ['CRC 틀림', [{ name: 'pkg/a', data: 'x', crc: 1 }], /크기 또는 CRC/],
    [
      '저장 방식인데 크기가 다름',
      [{ name: 'pkg/a', data: 'xx', method: 0, uncompressed: 1 }],
      /크기 또는 CRC/,
    ],
    [
      '선언보다 많이 풀리는 deflate (압축 폭탄)',
      [{ name: 'pkg/a', data: Buffer.alloc(100_000), uncompressed: 10 }],
      /풀 수 없는 항목/,
    ],
    [
      '망가진 deflate',
      [
        {
          name: 'pkg/a',
          compressed: Buffer.from([0xff, 0xff]),
          uncompressed: 4,
        },
      ],
      /풀 수 없는 항목/,
    ],
    [
      'UTF-8 표시 없이 ASCII 밖의 이름',
      [{ name: 'x', rawName: Buffer.from('pkg/\xe9', 'latin1'), flags: 0 }],
      /UTF-8 이 아닌 이름/,
    ],
    [
      'UTF-8 표시는 있지만 잘못된 바이트',
      [{ name: 'x', rawName: Buffer.from([0x70, 0x6b, 0x67, 0x2f, 0xff]) }],
      /UTF-8 이 아닌 이름/,
    ],
    [
      '같은 이름 두 번',
      [
        { name: 'pkg/a', data: '1' },
        { name: 'pkg/a', data: '2' },
      ],
      /압축을 풀지 못했습니다/,
    ],
    [
      '항목 머리 서명 틀림',
      [{ name: 'pkg/a', data: 'x', localSignature: 0x12345678 }],
      /항목 머리/,
    ],
    ['실행 파일이 없는 묶음', [{ name: 'pkg/README', data: 'x' }], /실행 파일/],
  ])('%s → 거절', async (_title, entries, pattern) => {
    await rejects(unzipTo(entries), pattern);
  });

  it('압축 폭탄: 선언한 크기의 합이 한도를 넘으면 풀기 전에 거절한다', async () => {
    await rejects(
      unzipTo(
        [
          { name: 'pkg/a', data: Buffer.alloc(800) },
          { name: 'pkg/b', data: Buffer.alloc(800) },
        ],
        { maxBytes: 1024 }
      ),
      /한도를 넘습니다/
    );
  });

  it('항목 수 한도를 넘으면 목록을 읽기 전에 거절한다', async () => {
    await rejects(
      unzipTo(
        Array.from({ length: 5 }, (_, i) => ({ name: `pkg/f${i}`, data: 'x' })),
        { maxEntries: 4 }
      ),
      /항목이 너무 많습니다/
    );
  });

  it.each<[string, () => Buffer, RegExp]>([
    ['끝 표시 없음', () => Buffer.from('PK\u0003\u0004 not really'), /끝 표시/],
    ['빈 파일', () => Buffer.alloc(0), /끝 표시/],
    ['여러 조각', () => zip(GOOD_ZIP, { disk: 1 }), /여러 조각/],
    ['중앙 목록 디스크', () => zip(GOOD_ZIP, { cdDisk: 1 }), /여러 조각/],
    ['zip64 개수', () => zip(GOOD_ZIP, { count: 0xffff }), /zip64/],
    ['zip64 크기', () => zip(GOOD_ZIP, { cdSize: 0xffffffff }), /zip64/],
    ['zip64 위치', () => zip(GOOD_ZIP, { cdOffset: 0xffffffff }), /zip64/],
    [
      '중앙 목록이 끝 표시를 넘음',
      () => zip(GOOD_ZIP, { cdSize: 100_000 }),
      /중앙 목록 위치/,
    ],
    [
      '중앙 목록 서명 틀림',
      () => zip(GOOD_ZIP, { centralSignature: 0x01020304 }),
      /중앙 목록 항목/,
    ],
    [
      '중앙 목록이 개수보다 짧음',
      () => zip(GOOD_ZIP, { count: 4 }),
      /중앙 목록 항목/,
    ],
    [
      '이름이 목록 밖으로',
      () => {
        const bytes = zip([{ name: 'pkg/a', data: 'x' }]);
        const cd = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        bytes.writeUInt16LE(500, cd + 28);
        return bytes;
      },
      /이름이 목록 밖/,
    ],
    [
      '항목이 중앙 목록과 겹침',
      () => {
        const bytes = zip([{ name: 'pkg/a', data: 'x' }]);
        const cd = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        bytes.writeUInt32LE(5000, cd + 20);
        return bytes;
      },
      /겹칩니다/,
    ],
    [
      '항목 위치가 파일 밖',
      () => {
        const bytes = zip([{ name: 'pkg/a', data: 'x' }]);
        const cd = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        bytes.writeUInt32LE(0x7ffffff0, cd + 42);
        return bytes;
      },
      /범위를 벗어난/,
    ],
  ])('%s → 거절', async (_title, build, pattern) => {
    await rejects(unzipTo([], {}, build()), pattern);
  });

  it('실패하면 풀 위치에 심볼릭 링크가 생기지 않는다', async () => {
    const parent = await tempDir();
    const archive = await writeArchive(
      zip([
        {
          name: 'pkg/link',
          data: '../../etc',
          external: (0o120777 << 16) >>> 0,
        },
      ]),
      'a.zip'
    );
    await rejects(
      extractArchive('zip', archive, join(parent, 'out'), OPTIONS),
      /링크/
    );
    await expect(lstat(join(parent, 'out', 'link'))).rejects.toThrow();
  });
});
