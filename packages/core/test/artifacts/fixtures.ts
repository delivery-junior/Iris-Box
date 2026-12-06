// 테스트용 압축 파일·HTTP 서버. 바이너리를 저장소에 넣지 않고 테스트 안에서 만든다.
import { mkdtemp, rm } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach } from 'vitest';

// ── 임시 폴더 ─────────────────────────────────────────────────────────────────

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0))
    await rm(dir, { recursive: true, force: true });
});

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'iris-box-artifacts-'));
  temps.push(dir);
  return dir;
}

// ── tar ───────────────────────────────────────────────────────────────────────

export interface TarEntry {
  name: string;
  /** '0' 파일, '5' 폴더, '1' 하드 링크, '2' 심볼릭 링크, 'L' GNU 긴 이름, 'x' pax, 'g' pax 전역 … */
  type?: string;
  data?: Buffer | string;
  /** ustar 의 prefix 칸 */
  prefix?: string;
  linkname?: string;
  /** 'ustar' (POSIX, 기본) 또는 'gnu' */
  magic?: 'ustar' | 'gnu';
  /** 크기 칸을 직접 (데이터 길이와 다르게) */
  sizeField?: Buffer | string;
  /** 검사합을 일부러 틀리게 */
  badChecksum?: boolean;
}

function field(block: Buffer, at: number, length: number, value: string) {
  Buffer.from(value, 'utf8').copy(block, at, 0, length);
}

export function tarHeader(entry: TarEntry, size: number): Buffer {
  const block = Buffer.alloc(512);
  field(block, 0, 100, entry.name);
  field(block, 100, 8, '0000644\0');
  field(block, 108, 8, '0000000\0');
  field(block, 116, 8, '0000000\0');
  if (Buffer.isBuffer(entry.sizeField)) entry.sizeField.copy(block, 124);
  else
    field(
      block,
      124,
      12,
      entry.sizeField ?? `${size.toString(8).padStart(11, '0')}\0`
    );
  field(block, 136, 12, '00000000000\0');
  block[156] = (entry.type ?? '0').charCodeAt(0);
  field(block, 157, 100, entry.linkname ?? '');
  if (entry.magic === 'gnu') field(block, 257, 8, 'ustar  \0');
  else field(block, 257, 8, 'ustar\u000000');
  if (entry.prefix) field(block, 345, 155, entry.prefix);
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  if (entry.badChecksum) sum += 1;
  field(block, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

export function tar(entries: TarEntry[], { end = true } = {}): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '');
    parts.push(tarHeader(entry, data.length), data);
    parts.push(Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  if (end) parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

export function paxRecords(records: Record<string, string>): string {
  let out = '';
  for (const [key, value] of Object.entries(records)) {
    const body = ` ${key}=${value}\n`;
    let length = body.length + 1;
    while (`${length}${body}`.length !== length) length += 1;
    out += `${length}${body}`;
  }
  return out;
}

// ── zip ───────────────────────────────────────────────────────────────────────

export interface ZipEntry {
  name: string;
  data?: Buffer | string;
  /** 0 저장, 8 deflate (기본) */
  method?: number;
  flags?: number;
  /** 상위 바이트 3 = Unix */
  madeBy?: number;
  external?: number;
  /** 중앙 목록의 값을 직접 */
  crc?: number;
  uncompressed?: number;
  compressed?: Buffer;
  /** 이름을 바이트로 직접 */
  rawName?: Buffer;
  localSignature?: number;
}

export interface ZipOptions {
  /** EOCD 의 값을 직접 */
  count?: number;
  disk?: number;
  cdDisk?: number;
  cdSize?: number;
  cdOffset?: number;
  centralSignature?: number;
  comment?: string;
}

export function zip(entries: ZipEntry[], options: ZipOptions = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = Buffer.from(entry.data ?? '');
    const method = entry.method ?? 8;
    const compressed =
      entry.compressed ?? (method === 8 ? deflateRawSync(data) : data);
    const name = entry.rawName ?? Buffer.from(entry.name, 'utf8');
    const flags = entry.flags ?? 0x800;
    const crc = entry.crc ?? crc32(data);
    const size = entry.uncompressed ?? data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(entry.localSignature ?? 0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(options.centralSignature ?? 0x02014b50, 0);
    central.writeUInt16LE(entry.madeBy ?? 0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(entry.external ?? (0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const comment = Buffer.from(options.comment ?? '');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(options.disk ?? 0, 4);
  eocd.writeUInt16LE(options.cdDisk ?? 0, 6);
  eocd.writeUInt16LE(options.count ?? entries.length, 8);
  eocd.writeUInt16LE(options.count ?? entries.length, 10);
  eocd.writeUInt32LE(options.cdSize ?? cd.length, 12);
  eocd.writeUInt32LE(options.cdOffset ?? offset, 16);
  eocd.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, cd, eocd, comment]);
}

// ── 127.0.0.1 HTTP 서버 ─────────────────────────────────────────────────────

export type Handler = (
  request: IncomingMessage,
  response: ServerResponse
) => void;

export interface FakeServer {
  /** https://artifacts.test/... 를 이 서버로 보내는 fetch */
  fetch: typeof globalThis.fetch;
  requests: { url: string; range?: string }[];
  close(): Promise<void>;
}

const servers: FakeServer[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

/** 진짜 HTTP 서버를 127.0.0.1 에만 연다. fetch 는 https://<아무 이름>/경로 → http://127.0.0.1:<포트>/경로 로 바꿔 보낸다 */
export async function fakeServer(handler: Handler): Promise<FakeServer> {
  const requests: FakeServer['requests'] = [];
  const server = createServer((request, response) => {
    requests.push({ url: request.url ?? '', range: request.headers.range });
    handler(request, response);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  const fake: FakeServer = {
    requests,
    fetch: (input, init) => {
      const url = new URL(String(input));
      if (url.protocol !== 'https:')
        throw new Error(`테스트 fetch 에 https 가 아닌 주소: ${url.href}`);
      return globalThis.fetch(
        `http://127.0.0.1:${port}${url.pathname}${url.search}`,
        init
      );
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  servers.push(fake);
  return fake;
}

/** 내용을 Range 까지 지원해 내준다 */
export function serveBytes(
  body: Buffer,
  options: { cutAfter?: number; ignoreRange?: boolean } = {}
): Handler {
  return (request, response) => {
    let start = 0;
    const range = /^bytes=(\d+)-$/.exec(request.headers.range ?? '');
    if (range && !options.ignoreRange) {
      start = Number(range[1]);
      response.writeHead(206, {
        'content-length': body.length - start,
        'content-range': `bytes ${start}-${body.length - 1}/${body.length}`,
      });
    } else {
      response.writeHead(200, { 'content-length': body.length });
    }
    const slice = body.subarray(start);
    if (options.cutAfter !== undefined && slice.length > options.cutAfter) {
      // 일부만 보내고 연결을 끊는다. 받는 쪽이 보낸 조각을 읽을 틈을 준다
      // (스트림이 오류로 끝나면 아직 읽지 않은 조각은 버려지므로)
      response.write(slice.subarray(0, options.cutAfter), () =>
        setTimeout(() => response.socket?.end(), 100)
      );
      return;
    }
    response.end(slice);
  };
}
