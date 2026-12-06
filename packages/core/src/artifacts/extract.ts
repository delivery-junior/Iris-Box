// 압축 풀기 (tar.gz · zip). 외부 라이브러리 없이 Node 내장 zlib 만 쓴다 — core 는 Node 내장 모듈만 쓸 수 있다
// (docs/ARCHITECTURE.md "의존 방향"). 받는 묶음의 형식이 정해져 있으므로(scrcpy: Windows 는 zip, 나머지는 tar.gz)
// 필요한 만큼만 읽고 나머지는 모두 거절한다.
//
// 거절하는 것: 묶음 폴더 밖으로 나가는 경로(`..`, 절대 경로), 심볼릭·하드 링크와 장치 파일, 같은 이름이 두 번 나오는 것,
// 암호화·zip64·모르는 압축 방식, 크기·항목 수 한도를 넘는 것(압축 폭탄), 헤더 검사합·CRC 가 맞지 않는 것.
// 실행 권한은 목록(`executables`)에 적힌 파일에만 준다. 이 함수는 해시를 확인한 묶음에만 부른다(store.ts).
import { createReadStream } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { createGunzip, crc32, inflateRawSync } from 'node:zlib';
import { IrisBoxError } from '../api/errors.ts';
import { entrySegments } from './paths.ts';

export const ARCHIVE_FORMATS = ['file', 'tar.gz', 'zip'] as const;
export type ArchiveFormat = (typeof ARCHIVE_FORMATS)[number];

export interface ExtractOptions {
  /** 모든 항목이 들어 있어야 하는 맨 위 폴더 이름. 떼고 푼다. 빈 글자면 떼지 않는다 */
  stripPrefix: string;
  /** 푼 파일 내용의 합 한도 (바이트) */
  maxBytes: number;
  /** 항목 수 한도 (tar 의 이름·속성 머리도 하나로 센다) */
  maxEntries: number;
  /** 실행 권한(0755)을 줄 파일. stripPrefix 를 뗀 `/` 구분 경로. 묶음에 없으면 실패한다 */
  executables?: readonly string[];
}

/** tar 의 긴 이름·속성 머리 한도 */
const MAX_META_BYTES = 64 * 1024;
/** 끝 표시 뒤에 허용하는 0 바이트 (tar 는 레코드 크기, 보통 10240 바이트까지 0 으로 채운다) */
const MAX_TRAILER_BYTES = 1024 * 1024;
const BLOCK = 512;

function bad(why: string): never {
  throw new IrisBoxError('download', `압축 파일이 올바르지 않습니다: ${why}`);
}

/** 풀어 놓을 폴더. 크기·항목 수를 세고, 같은 이름을 두 번 쓰지 않는다 */
class Sink {
  readonly #dest: string;
  readonly #options: ExtractOptions;
  readonly #executables: Set<string>;
  readonly #written = new Set<string>();
  #entries = 0;
  #bytes = 0;

  constructor(dest: string, options: ExtractOptions) {
    this.#dest = dest;
    this.#options = options;
    this.#executables = new Set(options.executables ?? []);
  }

  countEntry(): void {
    this.#entries += 1;
    if (this.#entries > this.#options.maxEntries)
      bad(`항목이 너무 많습니다 (한도 ${this.#options.maxEntries}개)`);
  }

  /** 아직 쓰지 않은 크기 예산 */
  get remaining(): number {
    return this.#options.maxBytes - this.#bytes;
  }

  async dir(segments: readonly string[]): Promise<void> {
    await mkdir(join(this.#dest, ...segments), { recursive: true });
  }

  async file(
    segments: readonly string[],
    body: AsyncIterable<Uint8Array>
  ): Promise<void> {
    if (segments.length === 0) bad('묶음 폴더 자리에 파일이 있습니다');
    const relative = segments.join('/');
    if (segments.length > 1) await this.dir(segments.slice(0, -1));
    const mode = this.#executables.has(relative) ? 0o755 : 0o644;
    // wx: 이미 있으면 실패한다 — 같은 이름이 두 번 나오거나(대소문자만 다른 경우 포함) 무엇인가를 덮어쓰려는 묶음
    const handle = await open(join(this.#dest, ...segments), 'wx', mode);
    try {
      // 크기 한도는 부르는 쪽이 헤더의 크기로 먼저 확인한다(remaining). 여기서는 쓴 만큼 센다
      for await (const chunk of body) {
        this.#bytes += chunk.length;
        // writeFile 은 짧게 쓰인 경우에도 끝까지 다시 쓴다 (write 는 한 번만 쓴다)
        await handle.writeFile(chunk);
      }
      await handle.chmod(mode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    this.#written.add(relative);
  }

  finish(): void {
    for (const exe of this.#executables) {
      if (!this.#written.has(exe)) bad(`실행 파일 ${exe} 이(가) 없습니다`);
    }
  }
}

/** 비동기로 오는 조각을 원하는 길이만큼 잘라 읽는다 */
class ChunkReader {
  readonly #source: AsyncIterator<Uint8Array>;
  #buffer: Buffer = Buffer.alloc(0);

  constructor(source: AsyncIterable<Uint8Array>) {
    this.#source = source[Symbol.asyncIterator]();
  }

  async #more(): Promise<void> {
    const next = await this.#source.next();
    if (next.done) bad('끝이 잘렸습니다');
    this.#buffer = Buffer.concat([this.#buffer, next.value]);
  }

  async exact(length: number): Promise<Buffer> {
    while (this.#buffer.length < length) await this.#more();
    const out = this.#buffer.subarray(0, length);
    this.#buffer = this.#buffer.subarray(length);
    return out;
  }

  async *range(length: number): AsyncGenerator<Buffer> {
    let left = length;
    while (left > 0) {
      if (this.#buffer.length === 0) await this.#more();
      const take = Math.min(left, this.#buffer.length);
      yield this.#buffer.subarray(0, take);
      this.#buffer = this.#buffer.subarray(take);
      left -= take;
    }
  }

  async skip(length: number): Promise<void> {
    const chunks = this.range(length);
    while (!(await chunks.next()).done);
  }

  /** 남은 것이 모두 0 바이트이고 limit 이하인지 확인한다 (끝 표시 뒤에 숨긴 내용 거절) */
  async zerosToEnd(limit: number): Promise<void> {
    let total = 0;
    for (let chunk: Uint8Array | undefined = this.#buffer; chunk;) {
      total += chunk.length;
      if (total > limit) bad('끝 표시 뒤에 내용이 너무 깁니다');
      if (chunk.some((byte) => byte !== 0)) bad('끝 표시 뒤에 내용이 있습니다');
      const next = await this.#source.next();
      chunk = next.done ? undefined : next.value;
    }
    this.#buffer = Buffer.alloc(0);
  }
}

function cString(block: Buffer, start: number, end: number): string {
  const field = block.subarray(start, end);
  const nul = field.indexOf(0);
  return field.subarray(0, nul === -1 ? field.length : nul).toString('utf8');
}

function octal(block: Buffer, start: number, end: number): number {
  // 첫 바이트의 최상위 비트가 켜져 있으면 base-256 (8GB 넘는 크기) — 우리가 받는 묶음에는 없다
  if ((block[start] as number) & 0x80) bad('지원하지 않는 크기 표기');
  const text = cString(block, start, end).trim();
  if (!/^[0-7]*$/.test(text)) bad('헤더의 숫자가 올바르지 않습니다');
  return text === '' ? 0 : parseInt(text, 8);
}

function checksumOk(block: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1)
    sum += i >= 148 && i < 156 ? 0x20 : (block[i] as number);
  return sum === octal(block, 148, 156);
}

/** pax 확장 머리에서 path 만 쓴다. size 처럼 크기를 바꾸는 키는 거절한다 */
function paxPath(data: Buffer): string | undefined {
  let path: string | undefined;
  let rest = data.toString('utf8');
  while (rest.length > 0) {
    const space = rest.indexOf(' ');
    const length = Number(rest.slice(0, space));
    if (space <= 0 || !Number.isInteger(length) || length <= space)
      bad('pax 머리가 올바르지 않습니다');
    const record = rest.slice(space + 1, length - 1);
    rest = rest.slice(length);
    const eq = record.indexOf('=');
    const key = record.slice(0, eq);
    if (key === 'path') path = record.slice(eq + 1);
    else if (key === 'size' || key === 'linkpath')
      bad(`지원하지 않는 pax 항목 ${key}`);
  }
  return path;
}

const padding = (size: number): number => (BLOCK - (size % BLOCK)) % BLOCK;

async function readMeta(reader: ChunkReader, size: number): Promise<Buffer> {
  if (size > MAX_META_BYTES) bad('이름·속성 머리가 너무 깁니다');
  const data = await reader.exact(size);
  await reader.skip(padding(size));
  return Buffer.from(data);
}

async function untar(
  source: AsyncIterable<Uint8Array>,
  sink: Sink,
  stripPrefix: string
): Promise<void> {
  const reader = new ChunkReader(source);
  let longName: string | undefined;
  for (;;) {
    const block = await reader.exact(BLOCK);
    if (block.every((byte) => byte === 0)) {
      await reader.zerosToEnd(MAX_TRAILER_BYTES);
      return;
    }
    if (!checksumOk(block)) bad('헤더 검사합이 맞지 않습니다');
    sink.countEntry();
    const type = String.fromCharCode(block[156] as number);
    const size = octal(block, 124, 136);
    if (type === 'L') {
      longName = cString(await readMeta(reader, size), 0, size);
      continue;
    }
    if (type === 'x') {
      longName = paxPath(await readMeta(reader, size)) ?? longName;
      continue;
    }
    if (type === 'g') {
      await readMeta(reader, size);
      continue;
    }
    // ustar 는 이름 앞부분을 prefix 칸에 따로 둔다. GNU 형식("ustar  ")은 그 칸을 다른 데 쓰므로 보지 않는다
    const magic = block.subarray(257, 265).toString('latin1');
    const prefix = magic === 'ustar\u000000' ? cString(block, 345, 500) : '';
    const header = cString(block, 0, 100);
    const name = longName ?? (prefix === '' ? header : `${prefix}/${header}`);
    longName = undefined;
    const segments = entrySegments(name, stripPrefix);
    if (type === '5') {
      // 폴더에 내용이 있다고 적힌 것은 크기 한도를 피해 풀기만 시키는 묶음이다
      if (size !== 0)
        bad(`폴더 항목에 내용이 있습니다: ${JSON.stringify(name)}`);
      await sink.dir(segments);
    } else if (type === '0' || type === '\u0000' || type === '7') {
      if (size > sink.remaining)
        bad(`풀린 크기가 한도를 넘습니다: ${JSON.stringify(name)}`);
      await sink.file(segments, reader.range(size));
      await reader.skip(padding(size));
    } else if (type === '1' || type === '2') {
      bad(`링크는 풀지 않습니다: ${JSON.stringify(name)}`);
    } else {
      bad(`지원하지 않는 항목 종류(${JSON.stringify(type)})`);
    }
  }
}

/** tar.gz 를 풀어 dest 에 둔다. dest 는 비어 있는 새 폴더여야 한다 */
export async function extractTarGz(
  archive: string,
  dest: string,
  options: ExtractOptions
): Promise<void> {
  const sink = new Sink(dest, options);
  const file = createReadStream(archive);
  const gunzip = createGunzip();
  // pipe 는 읽는 쪽의 오류를 넘기지 않는다. 넘기지 않으면 처리되지 않은 오류로 프로세스가 죽을 수 있다
  file.on('error', (error) => gunzip.destroy(error));
  file.pipe(gunzip);
  try {
    await untar(gunzip, sink, options.stripPrefix);
  } finally {
    // 실패한 뒤의 나머지는 읽지 않고 닫는다
    gunzip.destroy();
    file.destroy();
  }
  sink.finish();
}

// ── zip ───────────────────────────────────────────────────────────────────────

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
const UNIX_HOST = 3;

const utf8 = new TextDecoder('utf-8', { fatal: true });

function zipName(raw: Buffer, flags: number): string {
  // 11번 비트(UTF-8)가 없으면 CP437 이다. 그 경우 ASCII 만 받는다
  if ((flags & 0x800) === 0 && raw.some((byte) => byte > 0x7f))
    bad('UTF-8 이 아닌 이름');
  try {
    return utf8.decode(raw);
  } catch {
    return bad('UTF-8 이 아닌 이름');
  }
}

/** zip 을 풀어 dest 에 둔다. dest 는 비어 있는 새 폴더여야 한다 */
export async function extractZip(
  archive: string,
  dest: string,
  options: ExtractOptions
): Promise<void> {
  const sink = new Sink(dest, options);
  const handle = await open(archive, 'r');
  try {
    const { size } = await handle.stat();
    const read = async (position: number, length: number): Promise<Buffer> => {
      if (position < 0 || length < 0 || position + length > size)
        bad('파일 범위를 벗어난 위치');
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, position);
      return buffer;
    };

    const tailLength = Math.min(size, EOCD_SIZE + MAX_COMMENT);
    const tail = await read(size - tailLength, tailLength);
    let at = -1;
    for (let i = tail.length - EOCD_SIZE; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        at = i;
        break;
      }
    }
    if (at === -1) bad('zip 끝 표시가 없습니다');
    const disk = tail.readUInt16LE(at + 4);
    const cdDisk = tail.readUInt16LE(at + 6);
    const count = tail.readUInt16LE(at + 10);
    const cdSize = tail.readUInt32LE(at + 12);
    const cdOffset = tail.readUInt32LE(at + 16);
    if (disk !== 0 || cdDisk !== 0) bad('여러 조각으로 나뉜 zip');
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
      bad('zip64 는 지원하지 않습니다');
    if (count > options.maxEntries)
      bad(`항목이 너무 많습니다 (한도 ${options.maxEntries}개)`);
    const eocdAt = size - tailLength + at;
    if (cdOffset + cdSize > eocdAt) bad('중앙 목록 위치가 올바르지 않습니다');
    const cd = await read(cdOffset, cdSize);

    let p = 0;
    for (let n = 0; n < count; n += 1) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIGNATURE)
        bad('중앙 목록 항목이 올바르지 않습니다');
      const madeBy = cd.readUInt16LE(p + 4);
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      const compressed = cd.readUInt32LE(p + 20);
      const uncompressed = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28);
      const extraLength = cd.readUInt16LE(p + 30);
      const commentLength = cd.readUInt16LE(p + 32);
      const external = cd.readUInt32LE(p + 38);
      const localOffset = cd.readUInt32LE(p + 42);
      if (p + 46 + nameLength > cd.length) bad('이름이 목록 밖으로 나갑니다');
      const name = zipName(cd.subarray(p + 46, p + 46 + nameLength), flags);
      p += 46 + nameLength + extraLength + commentLength;

      sink.countEntry();
      if (flags & 0x1) bad(`암호화된 항목: ${JSON.stringify(name)}`);
      const unixType = (external >>> 16) & S_IFMT;
      if (
        madeBy >> 8 === UNIX_HOST &&
        unixType !== 0 &&
        unixType !== S_IFREG &&
        unixType !== S_IFDIR
      )
        bad(`링크·특수 파일은 풀지 않습니다: ${JSON.stringify(name)}`);
      const segments = entrySegments(name, options.stripPrefix);
      if (name.endsWith('/')) {
        await sink.dir(segments);
        continue;
      }
      if (method !== 0 && method !== 8)
        bad(`모르는 압축 방식(${method}): ${JSON.stringify(name)}`);
      if (uncompressed > sink.remaining)
        bad(`풀린 크기가 한도를 넘습니다: ${JSON.stringify(name)}`);

      const local = await read(localOffset, 30);
      if (local.readUInt32LE(0) !== LOCAL_SIGNATURE)
        bad('항목 머리가 올바르지 않습니다');
      const dataAt =
        localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      if (dataAt + compressed > cdOffset) bad('항목이 중앙 목록과 겹칩니다');
      const raw = await read(dataAt, compressed);
      let data: Buffer;
      if (method === 0) {
        data = raw;
      } else {
        try {
          // 선언한 크기보다 많이 나오면 zlib 이 멈춘다 (압축 폭탄)
          data = inflateRawSync(raw, {
            maxOutputLength: Math.max(uncompressed, 1),
          });
        } catch (error) {
          throw new IrisBoxError(
            'download',
            `압축 파일이 올바르지 않습니다: 풀 수 없는 항목 ${JSON.stringify(name)}`,
            { cause: error }
          );
        }
      }
      if (data.length !== uncompressed || crc32(data) !== crc)
        bad(`크기 또는 CRC 가 맞지 않습니다: ${JSON.stringify(name)}`);
      await sink.file(
        segments,
        (async function* () {
          yield data;
        })()
      );
    }
  } finally {
    await handle.close();
  }
  sink.finish();
}

/** 형식에 맞게 푼다. 'file' 은 압축이 아니므로 여기 오지 않는다 */
export async function extractArchive(
  format: Exclude<ArchiveFormat, 'file'>,
  archive: string,
  dest: string,
  options: ExtractOptions
): Promise<void> {
  await mkdir(dest, { recursive: true });
  try {
    if (format === 'zip') await extractZip(archive, dest, options);
    else await extractTarGz(archive, dest, options);
  } catch (error) {
    if (error instanceof IrisBoxError) throw error;
    throw new IrisBoxError(
      'download',
      `압축을 풀지 못했습니다: ${(error as Error).message}`,
      { cause: error }
    );
  }
}
