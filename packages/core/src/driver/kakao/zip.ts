// 카카오톡 설치 파일(APK, 묶음 APKM·XAPK·APKS·zip)을 읽는 작은 zip 읽개. Node 내장 zlib 만 쓴다.
// artifacts/extract.ts 와 달리 폴더로 풀지 않는다 — 항목 하나를 메모리로 읽거나(AndroidManifest.xml),
// 우리가 정한 경로의 파일 하나로 옮긴다(묶음 안의 APK). 항목 이름은 경로로 쓰지 않으므로 zip-slip 이 생기지 않는다.
//
// 거절하는 것: zip 이 아닌 파일, 여러 조각·zip64, 암호화된 항목(ZipEncrypted), 모르는 압축 방식,
// 선언한 크기보다 많이 풀리는 항목(압축 폭탄), CRC 가 맞지 않는 항목, 파일 범위를 벗어난 위치.
import { createReadStream, createWriteStream } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw, inflateRawSync } from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;

/** zip 으로 읽을 수 없음. why 는 사용자에게 보여 줄 한국어 */
export class ZipError extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'ZipError';
  }
}

/** 암호화된 항목이 있음 (APKMirror 의 암호화된 APKM 등) */
export class ZipEncrypted extends ZipError {
  constructor() {
    super('암호화된 항목이 있습니다');
    this.name = 'ZipEncrypted';
  }
}

const bad = (why: string): never => {
  throw new ZipError(why);
};

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  /** 로컬 헤더의 위치 */
  offset: number;
}

/** 파일 앞 4바이트가 zip 의 로컬 헤더(또는 빈 zip 의 끝 표시)인가 */
export function looksLikeZip(head: Uint8Array): boolean {
  if (head.length < 4) return false;
  const signature = Buffer.from(head).readUInt32LE(0);
  return signature === LOCAL_SIGNATURE || signature === EOCD_SIGNATURE;
}

/** 열린 zip 하나. 다 쓰면 close */
export class ZipFile {
  readonly entries: readonly ZipEntry[];
  readonly #handle: FileHandle;
  readonly #path: string;
  readonly #size: number;
  readonly #cdOffset: number;

  private constructor(
    path: string,
    handle: FileHandle,
    size: number,
    cdOffset: number,
    entries: ZipEntry[]
  ) {
    this.#path = path;
    this.#handle = handle;
    this.#size = size;
    this.#cdOffset = cdOffset;
    this.entries = entries;
  }

  /** 중앙 목록까지 읽는다. 항목이 maxEntries 보다 많으면 거절 */
  static async open(path: string, maxEntries: number): Promise<ZipFile> {
    const handle = await open(path, 'r');
    try {
      const { size } = await handle.stat();
      const read = readerOf(handle, size);
      const tailLength = Math.min(size, EOCD_SIZE + MAX_COMMENT);
      const tail = await read(size - tailLength, tailLength);
      let at = -1;
      for (let i = tail.length - EOCD_SIZE; i >= 0; i -= 1) {
        if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
          at = i;
          break;
        }
      }
      if (at === -1) bad('zip 파일이 아닙니다');
      const count = tail.readUInt16LE(at + 10);
      const cdSize = tail.readUInt32LE(at + 12);
      const cdOffset = tail.readUInt32LE(at + 16);
      if (tail.readUInt16LE(at + 4) !== 0 || tail.readUInt16LE(at + 6) !== 0)
        bad('여러 조각으로 나뉜 zip은 지원하지 않습니다');
      if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
        bad('zip64 형식은 지원하지 않습니다');
      if (count > maxEntries)
        bad(`항목이 너무 많습니다 (한도 ${maxEntries}개)`);
      if (cdOffset + cdSize > size - tailLength + at)
        bad('zip 목록 위치가 올바르지 않습니다');
      const cd = await read(cdOffset, cdSize);
      const entries: ZipEntry[] = [];
      let p = 0;
      for (let n = 0; n < count; n += 1) {
        if (p + 46 > cd.length || cd.readUInt32LE(p) !== CENTRAL_SIGNATURE)
          bad('zip 목록 항목이 올바르지 않습니다');
        const flags = cd.readUInt16LE(p + 8);
        const nameLength = cd.readUInt16LE(p + 28);
        if (p + 46 + nameLength > cd.length)
          bad('zip 목록 항목이 올바르지 않습니다');
        if (flags & 0x1) throw new ZipEncrypted();
        entries.push({
          // 이름은 고르기(.apk 로 끝나는가)와 안내에만 쓴다 — 경로로 쓰지 않는다
          name: cd.subarray(p + 46, p + 46 + nameLength).toString('utf8'),
          method: cd.readUInt16LE(p + 10),
          crc: cd.readUInt32LE(p + 16),
          compressed: cd.readUInt32LE(p + 20),
          size: cd.readUInt32LE(p + 24),
          offset: cd.readUInt32LE(p + 42),
        });
        p +=
          46 + nameLength + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
      }
      return new ZipFile(path, handle, size, cdOffset, entries);
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  find(name: string): ZipEntry | undefined {
    return this.entries.find((e) => e.name === name);
  }

  /** 항목 데이터가 시작하는 위치와 압축된 크기 */
  async #dataAt(entry: ZipEntry, maxSize: number): Promise<number> {
    if (entry.method !== 0 && entry.method !== 8)
      bad(`알 수 없는 압축 방식(${entry.method}): ${entry.name}`);
    if (entry.size > maxSize) bad(`항목이 너무 큽니다: ${entry.name}`);
    const local = await readerOf(this.#handle, this.#size)(entry.offset, 30);
    if (local.readUInt32LE(0) !== LOCAL_SIGNATURE)
      bad('zip 항목 헤더가 올바르지 않습니다');
    const at =
      entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    if (at + entry.compressed > this.#cdOffset)
      bad('zip 항목이 목록과 겹칩니다');
    return at;
  }

  /** 항목 하나를 메모리로. 풀린 크기가 maxSize 를 넘으면 거절 */
  async read(entry: ZipEntry, maxSize: number): Promise<Buffer> {
    const at = await this.#dataAt(entry, maxSize);
    const raw = await readerOf(this.#handle, this.#size)(at, entry.compressed);
    let data: Buffer;
    if (entry.method === 0) data = raw;
    else {
      try {
        // 선언한 크기보다 많이 풀리면 zlib 이 멈춘다 (압축 폭탄)
        data = inflateRawSync(raw, {
          maxOutputLength: Math.max(entry.size, 1),
        });
      } catch {
        return bad(`압축을 풀 수 없습니다: ${entry.name}`);
      }
    }
    check(entry, data.length, crc32(data));
    return data;
  }

  /** 항목 하나를 dest 파일로 옮긴다 (dest 는 우리가 정한 새 경로). 풀린 크기가 maxSize 를 넘으면 거절 */
  async extract(entry: ZipEntry, dest: string, maxSize: number): Promise<void> {
    const at = await this.#dataAt(entry, maxSize);
    let written = 0;
    let crc = 0;
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done: TransformCallback) {
        written += chunk.length;
        crc = crc32(chunk, crc);
        if (written > entry.size) done(new ZipError('size'));
        else done(null, chunk);
      },
    });
    try {
      // 빈 항목은 읽을 범위가 없어 createReadStream 이 던진다 — 빈 APK 는 어차피 쓸 수 없으므로 함께 거절한다
      const source = createReadStream(this.#path, {
        start: at,
        end: at + entry.compressed - 1,
      });
      const out = createWriteStream(dest, { flags: 'wx' });
      await (entry.method === 0
        ? pipeline(source, count, out)
        : pipeline(source, createInflateRaw(), count, out));
    } catch {
      bad(`압축을 풀 수 없습니다: ${entry.name}`);
    }
    check(entry, written, crc);
  }

  close(): Promise<void> {
    return this.#handle.close();
  }
}

function check(entry: ZipEntry, length: number, crc: number): void {
  if (length !== entry.size || crc !== entry.crc)
    bad(`손상된 항목입니다: ${entry.name}`);
}

function readerOf(handle: FileHandle, size: number) {
  return async (position: number, length: number): Promise<Buffer> => {
    if (position < 0 || position + length > size)
      bad('파일 범위를 벗어난 위치');
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, position);
    return buffer;
  };
}
