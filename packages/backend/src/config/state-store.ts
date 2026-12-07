// 설정 폴더에 두는 작은 JSON 상태 파일 (예: 고른 편집기, 봇 자동 시작, 끝낼 때 VM 을 끌지).
// - 모양은 TypeBox 스키마로 정한다. 읽은 파일이 모양과 다르거나 깨져 있으면 기본값을 쓰고 경고를 남긴다 (앱이 뜨지 못하는 것보다 낫다).
// - 쓰기는 원자적이다 (BackendFiles.writeAtomic). 권한 0600.
// - 비밀값을 쓰지 않는다: 쓰기 전에 알고 있는 비밀값이 들어 있으면 거절한다. 비밀값은 SecretStore 에 두고 여기에는 이름만 적는다.
import { join } from 'node:path';
import { IrisBoxError } from '@iris-box/core';
import type { Static, TSchema } from 'typebox';
import { Value } from 'typebox/value';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import type { BackendFiles } from './files.ts';

/** 상태 파일 이름: 소문자·숫자·하이픈 + .json. 경로를 받지 않는다 */
export const STATE_FILE_NAME = /^[a-z0-9][a-z0-9-]{0,63}\.json$/;

export interface StateStoreOptions<S extends TSchema> {
  files: BackendFiles;
  /** 보통 BackendEnvironment.homeDir */
  dir: string;
  name: string;
  schema: S;
  defaults: Static<S>;
  redactor: Redactor;
  log: SourceLogger;
}

/** 값 안의 문자열(객체의 키 포함)에 기억한 비밀값이 들어 있는지. 스키마를 통과한 JSON 값만 받는다 */
function hasSecret(value: unknown, redactor: Redactor): boolean {
  if (typeof value === 'string') return redactor.contains(value);
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasSecret(item, redactor));
  }
  return Object.entries(value).some(
    ([key, item]) => redactor.contains(key) || hasSecret(item, redactor)
  );
}

export class JsonStateStore<S extends TSchema> {
  private readonly options: StateStoreOptions<S>;
  readonly path: string;

  constructor(options: StateStoreOptions<S>) {
    if (!STATE_FILE_NAME.test(options.name)) {
      throw new Error(`상태 파일 이름이 올바르지 않습니다: ${options.name}`);
    }
    this.options = options;
    this.path = join(options.dir, options.name);
  }

  read(): Static<S> {
    const { files, schema, defaults, log, name } = this.options;
    const text = files.read(this.path);
    if (text === undefined) return structuredClone(defaults);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      value = undefined;
    }
    if (!Value.Check(schema, value)) {
      log.warn(`설정 파일을 읽지 못해 기본값을 사용합니다: ${name}`);
      return structuredClone(defaults);
    }
    return value;
  }

  write(value: Static<S>): void {
    const { files, schema, redactor } = this.options;
    if (!Value.Check(schema, value)) {
      throw new IrisBoxError('input', '설정 값의 형식이 올바르지 않습니다.');
    }
    if (hasSecret(value, redactor)) {
      throw new IrisBoxError(
        'denied',
        '설정 파일에는 비밀값을 저장할 수 없습니다. 비밀값 저장소에 저장하고 이름만 입력해 주세요.'
      );
    }
    files.writeAtomic(this.path, `${JSON.stringify(value, null, 2)}\n`);
  }

  /** 읽고, 바꾸고, 쓴다. 쓴 값을 돌려준다 */
  update(change: (current: Static<S>) => Static<S>): Static<S> {
    const next = change(this.read());
    this.write(next);
    return next;
  }
}
