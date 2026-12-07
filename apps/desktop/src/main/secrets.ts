// 비밀값 저장소: Electron safeStorage 로 암호화해 <설정 폴더>/secrets.json(0600)에 둔다.
// 백엔드 프로세스의 요청(제어 통로)에만 답한다 — 화면으로 가는 채널은 이 파일을 모른다 (docs/ARCHITECTURE.md "비밀값이 사는 곳").
// 값은 로그·오류 메시지에 넣지 않는다. 오류는 정해진 한 문장뿐이다.
import { join } from 'node:path';
import type { SecretRequest } from '../backend-host/protocol.ts';
import type { SmallFiles } from './files.ts';

/** Electron safeStorage 가운데 쓰는 부분 */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux 에서만 있다. basic_text 면 진짜 키체인이 아니다 */
  getSelectedStorageBackend?(): string;
}

/**
 * os: 운영체제 키체인 · weak: Linux 의 basic_text 처럼 파일 권한(0600)에만 기댐 · unavailable: 암호화할 수 없음
 * (화면에는 이 세 값만 간다. 값·이름은 가지 않는다)
 */
export type SecretProtection = 'os' | 'weak' | 'unavailable';

export const SECRETS_FILE = 'secrets.json';

/** @iris-box/backend 의 SECRET_NAME 과 같은 규칙. 이름은 파일·로그에 적혀도 되는 글자만 */
const SECRET_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
/** 값 하나의 최대 길이 (토큰·API 키) */
const MAX_VALUE = 16 * 1024;

export class SecretAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretAnswerError';
  }
}

export function secretProtection(storage: SafeStorageLike): SecretProtection {
  if (!storage.isEncryptionAvailable()) return 'unavailable';
  const backend = storage.getSelectedStorageBackend?.();
  return backend === 'basic_text' || backend === 'unknown' ? 'weak' : 'os';
}

/** 다른 프로세스에서 온 값이 요청 모양인지 확인한다 (그 밖의 키는 받지 않는다) */
export function parseSecretRequest(value: unknown): SecretRequest | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const request = value as Record<string, unknown>;
  const keys = Object.keys(request).sort().join(',');
  const named =
    typeof request.name === 'string' && SECRET_NAME.test(request.name);
  if (request.op === 'list' && keys === 'op') return { op: 'list' };
  if (
    (request.op === 'get' || request.op === 'delete') &&
    keys === 'name,op' &&
    named
  ) {
    return { op: request.op, name: request.name as string };
  }
  if (
    request.op === 'set' &&
    keys === 'name,op,value' &&
    named &&
    typeof request.value === 'string' &&
    request.value.length <= MAX_VALUE
  ) {
    return { op: 'set', name: request.name as string, value: request.value };
  }
  return undefined;
}

export class SafeStorageSecrets {
  private readonly file: string;
  /** 읽기·쓰기를 한 줄로 세운다 (동시에 온 set 두 개가 서로를 지우지 않게) */
  private queue: Promise<unknown> = Promise.resolve();

  private readonly storage: SafeStorageLike;
  private readonly files: SmallFiles;

  constructor(homeDir: string, storage: SafeStorageLike, files: SmallFiles) {
    this.storage = storage;
    this.files = files;
    this.file = join(homeDir, SECRETS_FILE);
  }

  /** 백엔드의 요청 하나에 답한다. 실패하면 SecretAnswerError (값이 들어 있지 않은 문장) */
  answer(raw: unknown): Promise<unknown> {
    const run = this.queue
      .then(() => this.run(raw))
      .catch((error: unknown) => {
        // 파일 오류 등의 원래 글(경로가 들어 있을 수 있다)은 넘기지 않는다
        throw error instanceof SecretAnswerError
          ? error
          : new SecretAnswerError(
              '비밀값 파일을 읽거나 쓰지 못했습니다. 설정 폴더의 권한을 확인해 주세요.'
            );
      });
    this.queue = run.catch(() => {});
    return run;
  }

  private async run(raw: unknown): Promise<unknown> {
    const request = parseSecretRequest(raw);
    if (!request)
      throw new SecretAnswerError('비밀값 요청 형식이 올바르지 않습니다.');
    if (!this.storage.isEncryptionAvailable()) {
      throw new SecretAnswerError(
        '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다.'
      );
    }
    const entries = await this.load();
    switch (request.op) {
      case 'list':
        return { names: Object.keys(entries).sort() };
      case 'get': {
        const stored = Object.hasOwn(entries, request.name)
          ? entries[request.name]
          : undefined;
        if (stored === undefined) return {};
        try {
          return {
            value: this.storage.decryptString(Buffer.from(stored, 'base64')),
          };
        } catch {
          throw new SecretAnswerError(
            '저장된 비밀값을 복호화할 수 없습니다. 설정에서 값을 다시 입력해 주세요.'
          );
        }
      }
      case 'set':
        entries[request.name] = this.storage
          .encryptString(request.value)
          .toString('base64');
        await this.save(entries);
        return {};
      case 'delete':
        if (Object.hasOwn(entries, request.name)) {
          delete entries[request.name];
          await this.save(entries);
        }
        return {};
    }
  }

  private async load(): Promise<Record<string, string>> {
    const text = await this.files.read(this.file);
    // 프로토타입이 없는 객체: 'constructor' 같은 이름이 상속된 값으로 읽히지 않게
    if (text === undefined)
      return Object.create(null) as Record<string, string>;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const entries = (parsed as { entries?: unknown } | undefined)?.entries;
    if (
      typeof entries !== 'object' ||
      entries === null ||
      Array.isArray(entries) ||
      !Object.entries(entries).every(
        ([name, value]) => SECRET_NAME.test(name) && typeof value === 'string'
      )
    ) {
      // 덮어쓰지 않는다 — 사람이 고칠 수 있게 그대로 둔다
      throw new SecretAnswerError(
        '비밀값 파일(secrets.json)을 읽을 수 없습니다. 파일을 다른 곳으로 옮긴 뒤 다시 시도해 주세요.'
      );
    }
    return Object.assign(
      Object.create(null) as Record<string, string>,
      entries
    );
  }

  private save(entries: Record<string, string>): Promise<void> {
    return this.files.write(
      this.file,
      `${JSON.stringify({ version: 1, entries }, null, 2)}\n`
    );
  }
}
