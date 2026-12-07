// vm 드라이버의 백업 파일: tar(ustar) 하나에 메타데이터(iris-box-backup.json)와 데이터 디스크(data.qcow2)를 차례로 담는다.
// 평범한 tar 라서 `tar -tf` 로 들여다보거나 손으로 풀 수 있다. 디스크는 수 GB 이므로 메모리에 올리지 않고 흘려 쓴다.
// 크기가 8 GiB 를 넘으면 ustar 의 크기 칸(8진수 11자리)에 들어가지 않아 pax 확장 머리(size=…)를 앞에 붙인다.
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { DEVICE_PROFILE } from '../../api/driver.ts';
import { fail } from '../config.ts';

const BLOCK = 512;
const USTAR_MAX = 0o77777777777;
export const META_NAME = 'iris-box-backup.json';
export const DATA_NAME = 'data.qcow2';
const META_MAX = 64 * 1024;
export const BACKUP_FORMAT = 'iris-box-vm-backup';
export const BACKUP_VERSION = 1;

export interface VmBackupMeta {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  driver: 'vm';
  createdAt: string;
  /** 게스트 CPU 구조 (x86_64 · aarch64). 안드로이드 /data 에는 구조마다 다른 파일이 들어 있다 */
  arch: string;
  /** 이 데이터를 쓰던 안드로이드 바탕 이미지 (IRIS_BOX_VM_ANDROID_IMAGE 또는 image/Dockerfile 의 고정 값) */
  androidImage: string;
  /** 기기 속성 (api/driver.ts 의 DEVICE_PROFILE) */
  device: Record<string, string | number>;
  data: { name: typeof DATA_NAME; bytes: number; sha256: string };
}

/** 지금 환경에서 만들 백업의 메타데이터 (data 는 디스크를 다 읽은 뒤에 채운다) */
export function backupMeta(
  arch: string,
  androidImage: string,
  data: VmBackupMeta['data'],
  now = new Date()
): VmBackupMeta {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    driver: 'vm',
    createdAt: now.toISOString(),
    arch,
    androidImage,
    device: { ...DEVICE_PROFILE },
    data,
  };
}

/** 백업이 지금 환경과 맞지 않는 점 (맞으면 빈 배열). 한 줄씩 사용자에게 보여 준다. direct 드라이버의 백업도 같은 세 가지를 본다 */
export function backupMismatches(
  meta: Pick<VmBackupMeta, 'arch' | 'androidImage' | 'device'>,
  arch: string,
  androidImage: string
): string[] {
  const out: string[] = [];
  if (meta.arch !== arch)
    out.push(`CPU 구조가 다릅니다 (백업 ${meta.arch}, 현재 ${arch})`);
  if (meta.androidImage !== androidImage)
    out.push(
      `안드로이드 이미지가 다릅니다 (백업 ${meta.androidImage}, 현재 ${androidImage})`
    );
  const want = JSON.stringify(DEVICE_PROFILE);
  if (JSON.stringify(meta.device) !== want)
    out.push(
      `기기 속성이 다릅니다 (백업 ${JSON.stringify(meta.device)}, 현재 ${want})`
    );
  return out;
}

/** 파일의 SHA-256 과 크기 */
export async function hashFile(
  file: string
): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest('hex') };
}

const octal = (value: number, length: number) =>
  value.toString(8).padStart(length - 1, '0') + '\0';

function header(name: string, size: number, type = '0'): Buffer {
  const h = Buffer.alloc(BLOCK);
  h.write(name, 0, 100, 'utf8');
  h.write(octal(0o600, 8), 100);
  h.write(octal(0, 8), 108);
  h.write(octal(0, 8), 116);
  // 8 GiB 를 넘는 크기는 pax 머리(size=)가 대신 알린다. 여기에는 0 을 적는다 (pax 를 읽는 tar 는 pax 값을 쓴다)
  h.write(octal(size > USTAR_MAX ? 0 : size, 12), 124);
  h.write(octal(0, 12), 136);
  h.fill(' ', 148, 156);
  h.write(type, 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const byte of h) sum += byte;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}

export const padding = (size: number): Buffer =>
  Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** pax 레코드 한 줄: "<길이> key=value\n" (길이는 자기 자신을 포함한 바이트 수) */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (String(length).length + body.length !== length)
    length = String(length).length + body.length;
  return `${length}${body}`;
}

export function tarEntry(name: string, size: number): Buffer[] {
  if (size <= USTAR_MAX) return [header(name, size)];
  const pax = Buffer.from(paxRecord('size', String(size)));
  return [
    header(`PaxHeaders/${name}`, pax.length, 'x'),
    pax,
    padding(pax.length),
    header(name, size),
  ];
}

/**
 * 백업 파일을 만든다 (이미 있으면 쓰지 않는다 — 'wx'). 로그인 정보가 들어 있으므로 만든 사람만 읽게(600) 둔다.
 * 디스크를 다 쓴 뒤 크기가 메타데이터와 다르면(쓰는 도중 바뀜) 실패하고 만들다 만 파일을 지운다.
 */
export async function writeBackup(
  out: string,
  meta: VmBackupMeta,
  dataFile: string
): Promise<void> {
  const json = Buffer.from(`${JSON.stringify(meta, null, 2)}\n`);
  const size = meta.data.bytes;
  let written = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, done) {
      written += chunk.length;
      done(null, chunk);
    },
  });
  const file = createWriteStream(out, { flags: 'wx', mode: 0o600 });
  // 실패하면 만들다 만 파일을 지운다. 열지 못했으면(이미 있음 — 우리 파일이 아님) 건드리지 않는다
  let opened = false;
  file.once('open', () => {
    opened = true;
  });
  async function* body() {
    yield* tarEntry(META_NAME, json.length);
    yield json;
    yield padding(json.length);
    yield* tarEntry(DATA_NAME, size);
    for await (const chunk of createReadStream(dataFile).pipe(
      counter
    ) as AsyncIterable<Buffer>)
      yield chunk;
    if (written !== size)
      throw new Error(
        `데이터 디스크의 크기가 바뀌었습니다 (${size} → ${written} 바이트)`
      );
    yield padding(size);
    yield Buffer.alloc(BLOCK * 2);
  }
  try {
    await pipeline(body, file);
  } catch (e) {
    if (opened) rmSync(out, { force: true });
    throw e;
  }
}

export interface TarHeader {
  name: string;
  size: number;
  type: string;
}

export function readHeader(block: Buffer): TarHeader | null {
  if (block.every((b) => b === 0)) return null;
  const text = (from: number, len: number) =>
    block
      .subarray(from, from + len)
      .toString('utf8')
      .replace(/\0.*$/s, '');
  const stored = parseInt(text(148, 8).trim(), 8);
  const copy = Buffer.from(block);
  copy.fill(' ', 148, 156);
  let sum = 0;
  for (const byte of copy) sum += byte;
  const size = text(124, 12).trim();
  if (
    stored !== sum ||
    !text(257, 6).startsWith('ustar') ||
    !/^[0-7]+$/.test(size)
  )
    throw new Error('tar 헤더가 손상되었습니다');
  return { name: text(0, 100), size: parseInt(size, 8), type: text(156, 1) };
}

export interface BackupContents {
  meta: VmBackupMeta;
  /** 데이터 디스크가 시작하는 바이트 위치와 크기 */
  dataOffset: number;
  dataBytes: number;
}

const BAD = '이 파일은 Iris-Box vm 방식의 백업이 아닙니다';

/** 백업 파일의 메타데이터와 데이터 디스크 위치를 읽는다. 모양이 다르면 IrisBoxError('input') */
export function readBackup(file: string): BackupContents {
  const fd = openSync(file, 'r');
  const read = (offset: number, length: number) => {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    if (n !== length) throw new Error('파일이 중간에 잘렸습니다');
    return buf;
  };
  try {
    const total = statSync(file).size;
    let offset = 0;
    let paxSize: number | undefined;
    let meta: VmBackupMeta | undefined;
    for (;;) {
      const h = readHeader(read(offset, BLOCK));
      if (!h) throw new Error('데이터 디스크가 없습니다');
      offset += BLOCK;
      const size = paxSize ?? h.size;
      paxSize = undefined;
      if (h.type === 'x') {
        if (size > META_MAX) throw new Error('pax 헤더가 너무 큽니다');
        const records = read(offset, size).toString('utf8');
        const m = /(?:^|\n)\d+ size=(\d+)\n/.exec(records);
        if (m) paxSize = Number(m[1]);
      } else if (h.type !== '0') {
        throw new Error(`알 수 없는 항목: ${h.name}`);
      } else if (h.name === META_NAME && !meta) {
        if (size > META_MAX) throw new Error('메타데이터가 너무 큽니다');
        meta = JSON.parse(read(offset, size).toString('utf8')) as VmBackupMeta;
      } else if (h.name === DATA_NAME && meta) {
        if (size === 0) throw new Error('데이터 디스크가 비어 있습니다');
        if (offset + size > total) throw new Error('파일이 중간에 잘렸습니다');
        if (
          meta.format !== BACKUP_FORMAT ||
          meta.version !== BACKUP_VERSION ||
          meta.driver !== 'vm' ||
          meta.data?.bytes !== size
        )
          throw new Error('메타데이터가 이 버전의 형식과 다릅니다');
        return { meta, dataOffset: offset, dataBytes: size };
      } else {
        throw new Error(`알 수 없는 항목: ${h.name}`);
      }
      offset += size + padding(size).length;
    }
  } catch (e) {
    return fail(`${BAD}: ${(e as Error).message}`, 'input');
  } finally {
    closeSync(fd);
  }
}

/** 백업에서 데이터 디스크를 꺼내 dest 에 쓰고(이미 있으면 실패) SHA-256 을 확인한다 */
export async function extractData(
  file: string,
  contents: BackupContents,
  dest: string
): Promise<void> {
  const hash = createHash('sha256');
  const hasher = new Transform({
    transform(chunk: Buffer, _enc, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(
    createReadStream(file, {
      start: contents.dataOffset,
      end: contents.dataOffset + contents.dataBytes - 1,
    }),
    hasher,
    createWriteStream(dest, { flags: 'wx', mode: 0o600 })
  );
  if (hash.digest('hex') !== contents.meta.data.sha256)
    fail(
      `${BAD}: 데이터 디스크의 SHA-256이 메타데이터와 다릅니다 (파일이 손상되었을 수 있습니다)`,
      'input'
    );
}
