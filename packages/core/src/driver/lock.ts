// 드라이버 작업 잠금: 같은 설정 폴더(~/.iris-box)에서 상태를 바꾸는 일(켜기·끄기·백업·되돌리기·설치 …)은 CLI·데스크톱을 통틀어
// 한 번에 하나만 한다 (api/driver.ts 의 RuntimeDriver 설명). 백업 중에 다른 창에서 `up` 을 하면 꺼 둔 안드로이드가 켜져
// 깨진 백업이 되는 것 같은 일을 막는다.
//
// 잠금은 설정 폴더의 driver.lock 파일 하나다. 안에 pid · 작업 · 시작 시각 · 무작위 표시를 적는다.
// 옆 임시 파일에 다 쓴 뒤 하드 링크로 내놓는다 — 이미 있으면 링크가 실패하므로 둘이 함께 가질 수 없고, 반쯤 쓴 잠금은 보이지 않는다.
// 그 pid 가 살아 있지 않으면(강제 종료, 컴퓨터가 꺼짐) 남은 잠금으로 보고 치운다. 기다리지 않고 바로 거절한다.
//
// 남은 잠금 치우기는 "본 그 내용일 때만 지운다"를 driver.lock.reclaim(같은 방식의 작은 잠금) 안에서 한다 —
// 둘이 같은 남은 잠금을 보고 동시에 치우다 한쪽이 다른 쪽이 새로 잡은 잠금을 지우는 일을 막는다.
// reclaim 은 몇 밀리초만 쥐며, 쥔 프로세스가 죽었으면 그것도 치운다.
import { randomBytes } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fail } from './config.ts';

export const LOCK_FILE = 'driver.lock';
/** 남은 잠금을 치우는 동안만 쥐는 잠금 */
const RECLAIM_FILE = `${LOCK_FILE}.reclaim`;
const ATTEMPTS = 4;

/** 사람에게 보여 줄 작업 이름 */
const OPERATION_TEXT: Readonly<Record<string, string>> = {
  build: '이미지 만들기',
  prepare: '준비',
  up: '시작',
  down: '중지',
  restart: '다시 시작',
  'iris-restart': 'Iris-EX 다시 시작',
  'update-iris': 'Iris-EX 업데이트',
  'install-kakao': '카카오톡 설치',
  backup: '백업',
  restore: '복원',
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

/** text 를 다 쓴 file 을 내놓는다. 이미 있으면 false (임시 파일은 늘 지운다) */
function publish(file: string, text: string): boolean {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, text, { flag: 'wx', mode: 0o600 });
    linkSync(temp, file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  } finally {
    rmSync(temp, { force: true });
  }
}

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
  const stamp = (what: string) =>
    `${JSON.stringify({
      pid,
      op: what,
      startedAt: now().toISOString(),
      nonce: randomBytes(8).toString('hex'),
    } satisfies Holder)}\n`;
  const text = stamp(op);
  mkdirSync(home, { recursive: true, mode: 0o700 });

  /** 남은 잠금(seen)을 치운다. reclaim 을 다른 프로세스가 쥐고 있으면 거절 */
  const reclaim = (seen: string) => {
    const guard = join(home, RECLAIM_FILE);
    if (!publish(guard, stamp('reclaim'))) {
      const other = readText(guard);
      // 그 사이 풀렸으면 다음 시도에
      if (other === undefined) return;
      const holder = parse(other);
      if (holder && isAlive(holder.pid))
        fail('다른 작업이 방금 시작되었습니다. 잠시 후 다시 시도하세요.');
      // 치우던 프로세스가 죽었다 (또는 읽을 수 없음) — 본 그대로일 때만 지운다
      if (readText(guard) === other) rmSync(guard, { force: true });
      return;
    }
    try {
      if (readText(file) === seen) rmSync(file, { force: true });
    } finally {
      rmSync(guard, { force: true });
    }
  };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (publish(file, text)) {
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          if (readText(file) === text) rmSync(file, { force: true });
        },
      };
    }
    const seen = readText(file);
    // 그 사이 풀렸다 — 다시 해 본다
    if (seen === undefined) continue;
    const holder = parse(seen);
    if (holder && isAlive(holder.pid)) {
      fail(
        `다른 작업(${operationText(holder.op)}, pid ${holder.pid}, ${holder.startedAt} 시작)이 진행 중입니다. 완료된 뒤 다시 시도하세요. ` +
          `진행 중인 작업이 없는데 이 메시지가 계속 나타나면 ${file}을 삭제하세요.`
      );
    }
    // 죽은 pid, 또는 읽을 수 없는 잠금(다 쓴 뒤에만 내놓으므로 깨진 것) — 치우고 다시 해 본다
    reclaim(seen);
  }
  fail(
    `작업 잠금(${file})을 얻지 못했습니다. 다른 iris-box가 실행 중이지 않은지 확인하세요.`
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
