// direct 드라이버의 백업 파일: 평범한 tar 하나. 맨 앞 항목이 메타데이터(iris-box-backup.json)이고, 그 뒤가 데이터 볼륨(/data)의
// 내용(`./…`)이다. `tar -tf` 로 들여다보거나 손으로 풀 수 있다.
//
// 만드는 순서: 이 프로세스가 메타데이터 항목을 먼저 쓰고('wx', 600), 도우미 컨테이너의 tar 가 볼륨 내용을 그 뒤에 덧붙인다.
// 끝나면 메타데이터 뒤의 바이트 전체의 SHA-256 을 메타데이터 안의 자리(0 64개)에 써 넣는다 — 크기가 같아 tar 머리는 그대로다.
// 되돌릴 때는 지우기 전에 이 SHA-256 과 환경(CPU 구조 · 안드로이드 바탕 이미지 · 기기 속성)을 확인한다 (vm 드라이버와 같은 세 가지).
// 이 형식 전의 백업(메타데이터 없음)은 확인할 것이 없으므로 경고만 하고 되돌린다.
import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  fstatSync,
  openSync,
  readSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { DEVICE_PROFILE } from '../api/driver.ts';
import { fail } from './config.ts';
import {
  META_NAME,
  padding,
  readHeader,
  tarEntry,
  type TarHeader,
} from './vm/backup.ts';

export const DIRECT_BACKUP_FORMAT = 'iris-box-direct-backup';
export const DIRECT_BACKUP_VERSION = 1;
const BLOCK = 512;
const META_MAX = 64 * 1024;
const UNSEALED = '0'.repeat(64);

export interface DirectBackupMeta {
  format: typeof DIRECT_BACKUP_FORMAT;
  version: typeof DIRECT_BACKUP_VERSION;
  driver: 'direct';
  createdAt: string;
  /** 안드로이드 이미지의 CPU 구조 (docker 의 amd64 · arm64). /data 에는 구조마다 다른 파일이 들어 있다 */
  arch: string;
  /** 이 데이터를 쓰던 안드로이드 바탕 이미지 (image/Dockerfile 의 고정 값) */
  androidImage: string;
  /** 기기 속성 (api/driver.ts 의 DEVICE_PROFILE) */
  device: Record<string, string | number>;
  /** 메타데이터 항목 뒤의 바이트 전체(볼륨 내용 tar)의 SHA-256 */
  data: { sha256: string };
}

export function directBackupMeta(
  arch: string,
  androidImage: string,
  now = new Date()
): DirectBackupMeta {
  return {
    format: DIRECT_BACKUP_FORMAT,
    version: DIRECT_BACKUP_VERSION,
    driver: 'direct',
    createdAt: now.toISOString(),
    arch,
    androidImage,
    device: { ...DEVICE_PROFILE },
    data: { sha256: UNSEALED },
  };
}

/** 백업 파일 안의 위치 */
export interface DirectBackupLayout {
  /** 볼륨 내용이 시작하는 바이트 위치 */
  dataOffset: number;
  /** SHA-256 을 써 넣을 자리 */
  shaOffset: number;
}

/** 메타데이터 항목만 든 새 파일을 만든다 (이미 있으면 실패 — 'wx'). 로그인 정보가 들어갈 파일이라 600 */
export function startDirectBackup(
  out: string,
  meta: DirectBackupMeta
): DirectBackupLayout {
  const json = Buffer.from(`${JSON.stringify(meta, null, 2)}\n`);
  const [header] = tarEntry(META_NAME, json.length) as [Buffer];
  writeFileSync(out, Buffer.concat([header, json, padding(json.length)]), {
    flag: 'wx',
    mode: 0o600,
  });
  return {
    dataOffset: BLOCK + json.length + padding(json.length).length,
    shaOffset: BLOCK + json.indexOf(UNSEALED),
  };
}

/** start 부터 끝까지의 SHA-256 */
export async function hashFrom(file: string, start: number): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, {
    start,
  }) as AsyncIterable<Buffer>)
    hash.update(chunk);
  return hash.digest('hex');
}

/** 덧붙인 볼륨 내용의 SHA-256 을 메타데이터 안의 자리에 써 넣는다 */
export async function sealDirectBackup(
  out: string,
  layout: DirectBackupLayout
): Promise<void> {
  const sha = await hashFrom(out, layout.dataOffset);
  const fd = openSync(out, 'r+');
  try {
    writeSync(fd, sha, layout.shaOffset, 'ascii');
  } finally {
    closeSync(fd);
  }
}

const BAD = '이 파일은 Iris-Box direct 방식의 백업이 아닙니다';

/**
 * 메타데이터가 없는 tar 의 머리를 처음부터 끝까지 따라간다. 모든 항목의 내용이 파일 안에 있고 끝 표시(0 블록)까지 있어야 한다.
 * busybox 의 tar -t 는 머리 경계에서 잘린 파일을 끝난 것으로 보고 성공하므로(실기에서 확인) 여기서 직접 본다.
 * 8GiB 를 넘는 항목(크기를 256진수나 pax 로 적음)은 따라가지 못해 거절된다 — 이때도 데이터는 그대로다.
 */
function walkLegacyTar(fd: number): null {
  const size = fstatSync(fd).size;
  const block = Buffer.alloc(BLOCK);
  for (let offset = 0; offset + BLOCK <= size;) {
    readSync(fd, block, 0, BLOCK, offset);
    let header: TarHeader | null;
    try {
      header = readHeader(block);
    } catch {
      return fail(
        `${BAD}: ${offset} 바이트 자리의 tar 헤더가 손상되었습니다`,
        'input'
      );
    }
    if (!header) return null;
    offset += BLOCK + header.size + padding(header.size).length;
  }
  return fail(
    `${BAD}: tar가 끝 표시 전에 끝납니다 (잘린 파일일 수 있습니다)`,
    'input'
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 읽은 JSON 이 이 판의 메타데이터 모양인가 (바깥에서 온 파일이라 하나하나 본다) */
function isDirectBackupMeta(value: unknown): value is DirectBackupMeta {
  return (
    isRecord(value) &&
    value.format === DIRECT_BACKUP_FORMAT &&
    value.version === DIRECT_BACKUP_VERSION &&
    value.driver === 'direct' &&
    typeof value.createdAt === 'string' &&
    typeof value.arch === 'string' &&
    typeof value.androidImage === 'string' &&
    isRecord(value.device) &&
    Object.values(value.device).every(
      (v) => typeof v === 'string' || typeof v === 'number'
    ) &&
    isRecord(value.data) &&
    typeof value.data.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(value.data.sha256)
  );
}

/**
 * 백업 파일의 메타데이터를 읽고 SHA-256 을 확인한다. 메타데이터가 없는(이 형식 전의) tar 면 null (첫 머리가 올바른 tar 일 때만).
 * 모양이 다르거나 깨졌으면 IrisBoxError('input') — 이때는 아무것도 지우지 않는다.
 */
export async function readDirectBackup(
  file: string
): Promise<DirectBackupMeta | null> {
  let parsed: unknown;
  let dataOffset: number;
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(BLOCK);
    if (readSync(fd, head, 0, BLOCK, 0) !== BLOCK)
      fail(`${BAD}: 파일이 너무 짧습니다`, 'input');
    // 옛 형식도 tar 여야 한다 — 아무 파일(0 으로 찬 파일 등)이나 받아 지금 데이터를 지운 뒤 빈 것을 풀지 않게
    let header: TarHeader | null;
    try {
      header = readHeader(head);
    } catch {
      return fail(`${BAD}: tar 파일이 아닙니다`, 'input');
    }
    if (!header) fail(`${BAD}: 빈 tar입니다`, 'input');
    // 옛 형식: 확인할 해시가 없으니 tar 머리를 끝까지 따라가 잘리거나 깨지지 않았는지 본다
    if (header.name !== META_NAME) return walkLegacyTar(fd);
    const { size } = header;
    if (!(size > 0 && size <= META_MAX))
      fail(`${BAD}: 메타데이터 크기가 이상합니다`, 'input');
    const json = Buffer.alloc(size);
    if (readSync(fd, json, 0, size, BLOCK) !== size)
      fail(`${BAD}: 파일이 중간에 잘렸습니다`, 'input');
    try {
      parsed = JSON.parse(json.toString('utf8')) as unknown;
    } catch {
      return fail(`${BAD}: 메타데이터를 읽지 못했습니다`, 'input');
    }
    dataOffset = BLOCK + size + padding(size).length;
  } finally {
    closeSync(fd);
  }
  if (!isDirectBackupMeta(parsed))
    fail(`${BAD}: 메타데이터가 이 버전의 형식과 다릅니다`, 'input');
  const meta = parsed;
  if (meta.data.sha256 === UNSEALED)
    fail(`${BAD}: 완성되지 않은 백업입니다`, 'input');
  if ((await hashFrom(file, dataOffset)) !== meta.data.sha256)
    fail(
      `${BAD}: 내용의 SHA-256이 메타데이터와 다릅니다 (파일이 손상되었을 수 있습니다)`,
      'input'
    );
  return meta;
}
