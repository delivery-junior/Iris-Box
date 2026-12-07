// 드라이버 작업 잠금: 같은 설정 폴더(~/.iris-box)에서 상태를 바꾸는 일(켜기·끄기·백업·되돌리기·설치 …)은 CLI·데스크톱을 통틀어
// 한 번에 하나만 한다 (api/driver.ts 의 RuntimeDriver 설명). 백업 중에 다른 창에서 `up` 을 하면 꺼 둔 안드로이드가 켜져
// 깨진 백업이 되는 것 같은 일을 막는다.
//
// 잠금은 설정 폴더의 driver.lock 파일 하나다 ('wx' 로 만들어 둘이 함께 가질 수 없다). 안에 pid · 작업 · 시작 시각 · 무작위 표시를 적는다.
// 그 pid 가 살아 있지 않으면(강제 종료, 컴퓨터가 꺼짐) 남은 잠금으로 보고 치운다. 기다리지 않고 바로 거절한다.
import { randomBytes } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fail } from './config.ts';

export const LOCK_FILE = 'driver.lock';
/** 막 만들어져 아직 내용을 쓰지 못한 잠금 파일을 남은 것으로 보지 않는 시간 */
const FRESH_MS = 5000;
const ATTEMPTS = 3;

/** 사람에게 보여 줄 작업 이름 */
const OPERATION_TEXT: Readonly<Record<string, string>> = {
  build: '이미지 만들기',
  prepare: '준비',
  up: '켜기',
  down: '끄기',
  restart: '다시 켜기',
  'install-kakao': '카카오톡 설치',
  backup: '백업',
  restore: '되돌리기',
};

export const operationText = (op: string): string =>
  (Object.hasOwn(OPERATION_TEXT, op) && OPERATION_TEXT[op]) || op;

interface Holder {
  pid: number;
  op: string;
  startedAt: string;
  nonce: string;
}

export interface DriverLockOptions {
  /** 이 프로세스의 pid (테스트에서 바꾼다) */
  pid?: number;
  /** 그 pid 의 프로세스가 살아 있는가 */
  isAlive?: (pid: number) => boolean;
  now?: () => Date;
}

export interface DriverLock {
  /** 잠금을 푼다. 여러 번 불러도 되고, 그 사이 남의 잠금이 됐으면 건드리지 않는다 */
  release(): void;
}

function defaultIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: 살아 있지만 다른 사용자의 프로세스
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parse(text: string): Holder | undefined {
  try {
    const value = JSON.parse(text) as Partial<Holder>;
    if (
      Number.isInteger(value.pid) &&
      (value.pid as number) > 0 &&
      typeof value.op === 'string' &&
      typeof value.startedAt === 'string' &&
      typeof value.nonce === 'string'
    )
      return value as Holder;
  } catch {
    // 아래에서 undefined
  }
  return undefined;
}

const readText = (file: string): string | undefined => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** 잠금을 얻는다. 다른 작업이 하고 있으면 IrisBoxError('runtime') */
export function acquireDriverLock(
  home: string,
  op: string,
  options: DriverLockOptions = {}
): DriverLock {
  const file = join(home, LOCK_FILE);
  const pid = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? defaultIsAlive;
  const now = options.now ?? (() => new Date());
  const mine: Holder = {
    pid,
    op,
    startedAt: now().toISOString(),
    nonce: randomBytes(8).toString('hex'),
  };
  const text = `${JSON.stringify(mine)}\n`;
  mkdirSync(home, { recursive: true, mode: 0o700 });

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          if (readText(file) === text) rmSync(file, { force: true });
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const seen = readText(file);
    // 그 사이 풀렸다 — 다시 해 본다
    if (seen === undefined) continue;
    const holder = parse(seen);
    if (holder && isAlive(holder.pid)) {
      fail(
        `다른 작업(${operationText(holder.op)}, pid ${holder.pid}, ${holder.startedAt} 시작)이 진행 중입니다. 끝난 뒤 다시 시도하세요. ` +
          `진행 중인 작업이 없는데 이 안내가 계속되면 ${file} 을 지우세요.`
      );
    }
    if (!holder) {
      // 막 만들어져 아직 내용이 없는 잠금일 수 있다 (다른 프로세스가 쓰는 중)
      let age = Infinity;
      try {
        age = now().getTime() - statSync(file).mtimeMs;
      } catch {
        continue;
      }
      if (age < FRESH_MS)
        fail('다른 작업이 막 시작되었습니다. 잠시 뒤 다시 시도하세요.');
    }
    // 남은 잠금: 우리가 본 그 내용일 때만 치운다 (그 사이 다른 프로세스가 새로 잡았으면 두고 다시 본다)
    if (readText(file) === seen) rmSync(file, { force: true });
  }
  fail(
    `작업 잠금(${file})을 얻지 못했습니다. 다른 iris-box 가 돌고 있지 않은지 확인하세요.`
  );
}

/** 잠금을 얻고 fn 을 실행한 뒤 푼다 (fn 이 실패해도) */
export async function withDriverLock<T>(
  home: string,
  op: string,
  fn: () => T | Promise<T>,
  options?: DriverLockOptions
): Promise<T> {
  const lock = acquireDriverLock(home, op, options);
  try {
    return await fn();
  } finally {
    lock.release();
  }
}
