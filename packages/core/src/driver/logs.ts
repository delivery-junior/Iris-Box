// 로그 흘려 읽기 (follow). 드라이버마다 따로 만들지 않고, "안드로이드 셸에서 스크립트 하나 실행"만 받아 쓴다.
// 계속 떠 있는 프로세스(`tail -f`, `logcat`)를 두지 않고 1초마다 새로 생긴 줄만 물어본다:
// direct 는 docker exec, vm 은 게스트 에이전트(한 번에 끝나는 명령만 실행)를 거치므로 두 드라이버가 같은 방식을 쓸 수 있고,
// 읽기를 멈추면(signal) 안드로이드 쪽에 남는 것이 없다.
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

/** 안드로이드 root 셸에서 스크립트를 실행하고 표준 출력을 돌려준다 (앞뒤 공백은 잘려도 된다) */
export type AndroidShell = (script: string) => Promise<string>;

export interface FollowOptions {
  signal: AbortSignal;
  sleep(ms: number): Promise<void>;
  /** 새 줄을 물어보는 간격 (기본 1초) */
  intervalMs?: number;
}

export const IRIS_LOG_PATH = '/data/iris-ex/iris.log';
export const NO_IRIS_LOG =
  '아직 Iris-EX 로그가 없습니다 (카카오톡 설치·로그인 후에 Iris-EX가 시작됩니다).';
/** 처음에 보여 주는 줄 수 (흘려 읽지 않을 때와 같다) */
export const IRIS_LOG_TAIL = 200;
export const LOGCAT_TAIL = 300;
const INTERVAL_MS = 1000;
const DIGITS = /^\d+$/;
// logcat -v year 의 줄 머리: 2026-12-07 10:07:00.380
const LOGCAT_TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}/;

/**
 * iris.log 에서 아직 읽지 않은 줄을 꺼내는 스크립트. 첫 줄에 "inode 줄수" 를, 파일이 없으면 none 을 찍는다.
 * 처음(inode 를 모를 때)은 마지막 200줄, 같은 파일이면 읽은 다음 줄부터, 파일이 바뀌었으면(로그 회전·잘림) 처음부터.
 * 끼워 넣는 값은 모두 우리가 센 숫자다.
 */
export function irisLogPoll(inode: string, lines: number): string {
  const start =
    inode === ''
      ? `$((n > ${IRIS_LOG_TAIL} ? n - ${IRIS_LOG_TAIL - 1} : 1))`
      : `$(if [ "$i" = ${inode} ] && [ "$n" -ge ${lines} ]; then echo ${lines + 1}; else echo 1; fi)`;
  return `f=${IRIS_LOG_PATH}; [ -f "$f" ] || { echo none; exit 0; }; i=$(stat -c %i "$f"); n=$(wc -l < "$f"); s=${start}; echo "$i $n"; if [ "$n" -ge "$s" ]; then sed -n "$s,$n"p "$f"; fi; exit 0`;
}

async function* paced(
  { signal, sleep, intervalMs = INTERVAL_MS }: FollowOptions,
  poll: () => Promise<string[]>
): AsyncGenerator<string> {
  while (!signal.aborted) {
    for (const line of await poll()) {
      if (signal.aborted) return;
      yield line;
    }
    if (signal.aborted) return;
    await sleep(intervalMs);
  }
}

/** Iris-EX 로그(iris.log)를 흘려 읽는다. 파일이 아직 없으면 안내를 한 번 보여 주고 생기기를 기다린다 */
export function followIrisLog(
  shell: AndroidShell,
  options: FollowOptions
): AsyncGenerator<string> {
  let inode = '';
  let lines = 0;
  let told = false;
  return paced(options, async () => {
    const [head = '', ...rest] = (await shell(irisLogPoll(inode, lines))).split(
      '\n'
    );
    const [i = '', n = ''] = head.trim().split(/\s+/);
    if (!DIGITS.test(i) || !DIGITS.test(n)) {
      if (told) return [];
      told = true;
      return [NO_IRIS_LOG];
    }
    inode = i;
    lines = Number(n);
    return rest;
  });
}

/**
 * logcat 을 흘려 읽는다. 처음은 마지막 300줄, 그다음부터는 마지막으로 본 시각 이후의 줄 (`logcat -d -t '<시각>'`).
 * 마지막 시각의 줄은 다음 물음에 다시 나오므로, 그 시각에 이미 내보낸 만큼(같은 글의 줄이 여러 개면 그 개수만큼)은 건너뛴다.
 */
export function followLogcat(
  shell: AndroidShell,
  options: FollowOptions
): AsyncGenerator<string> {
  let last = '';
  /** 마지막 시각에 이미 내보낸 줄과 그 개수 */
  let sent = new Map<string, number>();
  return paced(options, async () => {
    const out = await shell(
      `logcat -d -v year -t ${last ? `'${last}'` : LOGCAT_TAIL}`
    );
    const fresh: string[] = [];
    /** 이번 물음에서 마지막 시각에 본 줄과 그 개수 */
    let now = new Map<string, number>();
    for (const line of out ? out.split('\n') : []) {
      const time = LOGCAT_TIME.exec(line)?.[0];
      if (!time) {
        // "--------- beginning of main" 같은 머리 줄은 물을 때마다 다시 나온다. 처음에만 보여 준다
        if (!last) fresh.push(line);
        continue;
      }
      if (time < last) continue;
      if (time > last) {
        last = time;
        sent = new Map();
        now = new Map();
      }
      const count = (now.get(line) ?? 0) + 1;
      now.set(line, count);
      if (count <= (sent.get(line) ?? 0)) continue;
      sent.set(line, count);
      fresh.push(line);
    }
    return fresh;
  });
}

/** 이 컴퓨터의 파일(vm 의 게스트 콘솔)을 흘려 읽는다. 처음은 마지막 tail 줄. 파일이 줄어들면(새로 켬) 처음부터 */
export function followHostFile(
  file: string,
  tail: number,
  options: FollowOptions
): AsyncGenerator<string> {
  let offset = 0;
  let pending = Buffer.alloc(0);
  let first = true;
  return paced(options, async () => {
    const size = existsSync(file) ? statSync(file).size : 0;
    if (size < offset) {
      offset = 0;
      pending = Buffer.alloc(0);
    }
    if (size > offset) {
      const chunk = Buffer.alloc(size - offset);
      const fd = openSync(file, 'r');
      try {
        readSync(fd, chunk, 0, chunk.length, offset);
      } finally {
        closeSync(fd);
      }
      offset = size;
      pending = Buffer.concat([pending, chunk]);
    }
    // 끝나지 않은 줄(줄바꿈 전)은 다음 번에 이어 붙인다. 바이트로 자르므로 한글이 중간에서 깨지지 않는다
    const end = pending.lastIndexOf(0x0a);
    const lines =
      end < 0 ? [] : pending.subarray(0, end).toString('utf8').split('\n');
    if (end >= 0) pending = pending.subarray(end + 1);
    const out = first ? lines.slice(-tail) : lines;
    first = false;
    return out;
  });
}
