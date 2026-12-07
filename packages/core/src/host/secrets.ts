// SecretStore 의 파일 구현 (api/config.ts). headless·CLI 용 — 데스크톱은 main 의 safeStorage 를 쓴다.
// 값은 암호화하지 않고 파일 권한(0600, 폴더 0700)에 기댄다: 지금 CLI 의 ~/.iris-box/.env 와 같은 수준이다.
// 값은 오류 메시지에 넣지 않는다. 오류는 정해진 한 문장뿐이다 (파일 경로도 넣지 않는다).
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import type { SecretStore } from '../api/config.ts';
import { IrisBoxError } from '../api/errors.ts';

/** 이름은 파일·로그에 적혀도 되는 글자만 (@iris-box/backend 의 SECRET_NAME, 데스크톱 main 과 같은 규칙) */
export const SECRET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
/** 값 하나의 최대 길이 (토큰·API 키) */
export const MAX_SECRET_VALUE = 16 * 1024;

const fail = (message: string): never => {
  throw new IrisBoxError('config', message);
};

function checkName(name: string): void {
  if (!SECRET_NAME_PATTERN.test(name))
    fail('비밀값 이름이 올바르지 않습니다 (영문·숫자·_ . - 만, 100자까지).');
}

type Entries = Record<string, string>;

/** <file>(보통 <설정 폴더>/secrets.json)에 { version: 1, entries } 로 둔다 */
export function createFileSecretStore(file: string): SecretStore {
  // 읽기·쓰기를 한 줄로 세운다 (동시에 온 set 두 개가 서로를 지우지 않게)
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };

  async function load(): Promise<Entries> {
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return Object.create(null) as Entries;
      return fail(
        '비밀값 파일을 읽지 못했습니다. 설정 폴더의 권한을 확인해 주세요.'
      );
    }
    let entries: unknown;
    try {
      entries = (JSON.parse(text) as { entries?: unknown } | null)?.entries;
    } catch {
      entries = undefined;
    }
    if (
      typeof entries !== 'object' ||
      entries === null ||
      Array.isArray(entries) ||
      !Object.entries(entries).every(
        ([name, value]) =>
          SECRET_NAME_PATTERN.test(name) && typeof value === 'string'
      )
    ) {
      // 덮어쓰지 않는다 — 사람이 고칠 수 있게 그대로 둔다
      fail(
        '비밀값 파일(secrets.json)을 읽을 수 없습니다. 파일을 옮기고 다시 시도해 주세요.'
      );
    }
    // 프로토타입이 없는 객체: 'constructor' 같은 이름이 상속된 값으로 읽히지 않게
    return Object.assign(Object.create(null) as Entries, entries);
  }

  async function save(entries: Entries): Promise<void> {
    // 매번 새 이름의 임시 파일을 'wx'(없을 때만 만듦, 링크를 따라가지 않음)·0600 으로 만들고, 실패하면 지운다
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const handle = await open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(
          `${JSON.stringify({ version: 1, entries }, null, 2)}\n`
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, file);
    } catch {
      await Promise.allSettled([rm(temp, { force: true })]);
      fail('비밀값 파일을 쓰지 못했습니다. 설정 폴더의 권한을 확인해 주세요.');
    }
  }

  return {
    get: (name) =>
      serial(async () => {
        checkName(name);
        const entries = await load();
        return Object.hasOwn(entries, name) ? entries[name] : undefined;
      }),
    set: (name, value) =>
      serial(async () => {
        checkName(name);
        if (value.length > MAX_SECRET_VALUE)
          fail('비밀값이 너무 깁니다 (16KB 까지).');
        const entries = await load();
        entries[name] = value;
        await save(entries);
      }),
    delete: (name) =>
      serial(async () => {
        checkName(name);
        const entries = await load();
        if (!Object.hasOwn(entries, name)) return;
        delete entries[name];
        await save(entries);
      }),
    list: () => serial(async () => Object.keys(await load()).sort()),
  };
}
