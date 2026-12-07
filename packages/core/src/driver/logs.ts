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

/**
 * Iris-EX 의 표준 출력을 run-iris.sh 가 받아 두는 파일. Iris-EX 0.2.0 부터는 한 번 실행에 8 MiB 까지만 쓰이고
 * 그 뒤로는 안내 한 줄만 남으므로, 데몬 자신의 로그([IRIS_EX_WORK_LOG])가 없을 때만 읽는다.
 */
export const IRIS_LOG_PATH = '/data/iris-ex/iris.log';
/**
 * Iris-EX(0.2.0~)가 작업 폴더(run-iris.sh 의 IRIS_WORK_DIR)에 스스로 남기는 로그. 1 MiB 를 넘으면
 * iris.log.1 … iris.log.<IRIS_EX_LOG_FILES> 로 밀어내므로 오래 켜 두어도 새 줄이 계속 쌓인다 (Iris-EX ex/ExLog.kt).
 */
export const IRIS_EX_WORK_LOG = '/data/iris-ex/work/logs/iris.log';
/** 회전한 파일을 찾아보는 가장 큰 번호 — Iris-EX 의 IRIS_EX_LOG_FILES 최댓값 */
const MAX_ROTATED = 20;
/**
 * 작업 폴더의 로그가 표준 출력 파일보다 이만큼(초) 넘게 오래됐으면 표준 출력 파일을 읽는다 — 예전 Iris-EX 로 바꿨거나
 * IRIS_EX_LOG=off 라 작업 폴더의 로그가 멈췄을 때, 데몬이 로그를 열기 전에 끝나 표준 출력에만 오류가 남았을 때.
 * 정상일 때 Iris-EX 는 한 줄을 로그 파일에 쓴 바로 뒤 표준 출력에 넘기므로 두 시각은 1초 넘게 벌어지지 않는다.
 */
const STALE_S = 5;
/** 읽는 사이에 파일이 회전하면 다시 읽는 횟수 */
const RETRIES = 3;
export const NO_IRIS_LOG =
  '아직 Iris-EX 로그가 없습니다 (카카오톡 설치·로그인 후에 Iris-EX가 시작됩니다).';
/** 처음에 보여 주는 줄 수 (흘려 읽지 않을 때와 같다) */
export const IRIS_LOG_TAIL = 200;
export const LOGCAT_TAIL = 300;
const INTERVAL_MS = 1000;
const DIGITS = /^\d+$/;
// logcat -v year 의 줄 머리: 2026-12-07 10:07:00.380
const LOGCAT_TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}/;

/** 읽을 파일을 f 에 정한다: 작업 폴더의 로그가 있고 멈추지 않았으면 그것, 아니면 표준 출력 파일 */
const PICK = `W=${IRIS_EX_WORK_LOG}; S=${IRIS_LOG_PATH}; f=$S; src=s; if [ -f "$W" ] && { [ ! -f "$S" ] || [ $(stat -c %Y "$W") -ge $(($(stat -c %Y "$S") - ${STALE_S})) ]; }; then f=$W; src=w; fi`;

/** 회전한 파일(f.20 … f.1)의 마지막 200줄씩, 오래된 것부터 */
const ROTATED = `for k in ${Array.from({ length: MAX_ROTATED }, (_, k) => MAX_ROTATED - k).join(' ')}; do [ ! -f "$f.$k" ] || tail -n ${IRIS_LOG_TAIL} "$f.$k"; done`;

/** 지금 파일의 1~$n 줄 중 마지막 200줄 (n 은 앞에서 센 줄 수) */
const LAST_OF_N = `[ "$n" -lt 1 ] || sed -n "$((n > ${IRIS_LOG_TAIL} ? n - ${IRIS_LOG_TAIL - 1} : 1)),$n"p "$f"`;

/** Iris-EX 로그의 최근 200줄을 회전한 파일까지 거슬러 한 번 보여 주는 스크립트. 로그가 아직 없으면 안내 한 줄 */
export function irisLogTail(): string {
  return `${PICK}; if [ -f "$f" ]; then { ${ROTATED}; tail -n ${IRIS_LOG_TAIL} "$f"; } | tail -n ${IRIS_LOG_TAIL}; else echo "${NO_IRIS_LOG}"; fi`;
}

/** 흘려 읽는 동안 파일마다 기억하는 자리: inode 와 이미 읽은 줄 수 */
export interface LogMark {
  inode: string;
  lines: number;
}

/** 두 파일(작업 폴더의 로그, 표준 출력 파일)의 자리. 아직 읽지 않은 파일은 없다 */
export interface IrisLogMarks {
  work?: LogMark;
  stdout?: LogMark;
}

/** i0·n0: 그 파일의 자리. h=1: 처음 읽는 파일이고 흘려 읽기도 처음이다 — 회전한 파일까지 거슬러 보여 준다 */
const markVars = (mark: LogMark | undefined, first: boolean) =>
  mark
    ? `i0=${mark.inode}; n0=${mark.lines}; h=`
    : `i0=; n0=0; h=${first ? 1 : ''}`;

/**
 * 아직 읽지 않은 줄을 꺼내는 스크립트. 첫 줄에 "w|s inode 줄수"(어느 파일인지)를, 파일이 없으면 none 을 찍는다.
 * 흘려 읽기를 시작할 때는 회전한 파일까지 거슬러 마지막 200줄, 도중에 다른 파일로 넘어가면 그 파일의 마지막 200줄,
 * 같은 파일이면 읽은 다음 줄부터. 파일이 바뀌었으면(회전) 앞 파일이 f.1 로 밀려났는지 inode 로 보고 거기 남은 줄을 먼저,
 * 그다음 새 파일을 처음부터. 잘렸으면(같은 inode, 줄 수가 줄어듦) 처음부터.
 * inode·줄 수를 센 뒤 줄을 읽는 사이에 파일이 회전하면 세 번까지 다시 센다 (읽은 뒤에 inode 가 그대로인지 본다).
 * 끼워 넣는 값은 모두 우리가 센 숫자다.
 */
export function irisLogPoll(marks: IrisLogMarks): string {
  const first = !marks.work && !marks.stdout;
  return [
    PICK,
    `if [ "$src" = w ]; then ${markVars(marks.work, first)}; else ${markVars(marks.stdout, first)}; fi`,
    '[ -f "$f" ] || { echo none; exit 0; }',
    'r=0',
    'while :; do i=$(stat -c %i "$f" 2>/dev/null); n=$(wc -l < "$f" 2>/dev/null); out=$(' +
      [
        `if [ -n "$h" ]; then { ${ROTATED}; ${LAST_OF_N}; } | tail -n ${IRIS_LOG_TAIL}`,
        `elif [ -z "$i0" ]; then ${LAST_OF_N}`,
        'elif [ "$i" = "$i0" ] && [ "$n" -ge "$n0" ]; then [ "$n" -le "$n0" ] || sed -n "$((n0 + 1)),$n"p "$f"',
        'else [ "$(stat -c %i "$f.1" 2>/dev/null)" != "$i0" ] || tail -n +$((n0 + 1)) "$f.1"; [ "$n" -lt 1 ] || sed -n "1,$n"p "$f"; fi',
      ].join('; ') +
      `); [ "$(stat -c %i "$f" 2>/dev/null)" != "$i" ] && [ $r -lt ${RETRIES} ] || break; r=$((r + 1)); done`,
    'echo "$src $i $n"',
    '[ -z "$out" ] || printf \'%s\\n\' "$out"',
    'exit 0',
  ].join('; ');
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

/**
 * Iris-EX 로그를 흘려 읽는다 — 작업 폴더의 로그(회전해도 이어 읽음), 없으면 표준 출력 파일.
 * 파일이 아직 없으면 안내를 한 번 보여 주고 생기기를 기다린다.
 */
export function followIrisLog(
  shell: AndroidShell,
  options: FollowOptions
): AsyncGenerator<string> {
  const marks: IrisLogMarks = {};
  let told = false;
  return paced(options, async () => {
    const [head = '', ...rest] = (await shell(irisLogPoll(marks))).split('\n');
    const [which = '', inode = '', n = ''] = head.trim().split(/\s+/);
    if (!/^[ws]$/.test(which) || !DIGITS.test(inode) || !DIGITS.test(n)) {
      if (told) return [];
      told = true;
      return [NO_IRIS_LOG];
    }
    marks[which === 'w' ? 'work' : 'stdout'] = { inode, lines: Number(n) };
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
