// 로그 흘려 읽기: 안드로이드 셸은 가짜(스크립트 → 출력), 호스트 파일은 임시 폴더의 진짜 파일.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, onTestFinished } from 'vitest';
import {
  checkedShell,
  followHostFile,
  followIrisLog,
  followLogcat,
  IRIS_EX_WORK_LOG,
  irisLogPoll,
  irisLogTail,
  NO_IRIS_LOG,
} from '../../src/driver/index.ts';

/** 정해 둔 답을 차례로 돌려주는 셸. 답이 떨어지면 멈춘다 (abort) */
function scripted(answers: string[]) {
  const stop = new AbortController();
  const scripts: string[] = [];
  const shell = async (script: string) => {
    scripts.push(script);
    const answer = answers.shift() as string;
    if (answers.length === 0) stop.abort();
    return answer;
  };
  const sleeps: number[] = [];
  const options = {
    signal: stop.signal,
    sleep: async (ms: number) => void sleeps.push(ms),
  };
  return { shell, scripts, sleeps, options, stop };
}

async function all(lines: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const line of lines) out.push(line);
  return out;
}

it('irisLogTail: 작업 폴더의 로그(회전한 파일까지 거슬러 200줄), 멈췄거나 없으면 표준 출력 파일, 둘 다 없으면 안내', () => {
  const tail = irisLogTail();
  assert.match(
    tail,
    /^W=\/data\/iris-ex\/work\/logs\/iris\.log; S=\/data\/iris-ex\/iris\.log; f=\$S; src=s; /
  );
  // 작업 폴더의 로그가 표준 출력 파일보다 5초 넘게 오래됐으면 표준 출력 파일
  assert.match(
    tail,
    /if \[ -f "\$W" \] && \{ \[ ! -f "\$S" \] \|\| \[ \$\(stat -c %Y "\$W"\) -ge \$\(\(\$\(stat -c %Y "\$S"\) - 5\)\) \]; \}; then f=\$W; src=w; fi/
  );
  // 파일 전체를 세지 않고 파일마다 tail 로 끝만 읽는다
  assert.match(
    tail,
    /then \{ for k in 20 19 18 .* 2 1; do \[ ! -f "\$f\.\$k" \] \|\| tail -n 200 "\$f\.\$k"; done; tail -n 200 "\$f"; \} \| tail -n 200; /
  );
  assert.doesNotMatch(tail, /wc -l/);
  assert.ok(tail.endsWith(`else echo "${NO_IRIS_LOG}"; fi`));
  assert.equal(IRIS_EX_WORK_LOG, '/data/iris-ex/work/logs/iris.log');
});

it('irisLogPoll: 처음은 거슬러 200줄, 도중에 새로 읽는 파일은 그 파일의 200줄, 같은 파일이면 다음 줄부터, 회전하면 f.1 의 남은 줄과 새 파일, 읽는 사이에 회전하면 다시', () => {
  const first = irisLogPoll({});
  assert.match(
    first,
    /if \[ "\$src" = w \]; then i0=; n0=0; h=1; else i0=; n0=0; h=1; fi/
  );
  assert.match(first, /\[ -f "\$f" \] \|\| \{ echo none; exit 0; \}/);
  assert.match(
    first,
    /out=\$\(if \[ -n "\$h" \]; then \{ for k in 20 .*; \[ "\$n" -lt 1 \] \|\| sed -n "\$\(\(n > 200 \? n - 199 : 1\)\),\$n"p "\$f"; \} \| tail -n 200; elif \[ -z "\$i0" \]; then \[ "\$n" -lt 1 \]/
  );
  // 읽은 뒤에도 inode 가 같은지 보고, 바뀌었으면 세 번까지 다시
  assert.match(
    first,
    /\); \[ "\$\(stat -c %i "\$f" 2>\/dev\/null\)" != "\$i" \] && \[ \$r -lt 3 \] \|\| break; r=\$\(\(r \+ 1\)\); done; echo "\$src \$i \$n"; \[ -z "\$out" \] \|\| printf '%s\\n' "\$out"; exit 0$/
  );
  const next = irisLogPoll({
    work: { inode: '5231378', lines: 23 },
    stdout: { inode: '77', lines: 4 },
  });
  assert.match(next, /then i0=5231378; n0=23; h=; else i0=77; n0=4; h=; fi/);
  assert.match(
    next,
    /elif \[ "\$i" = "\$i0" \] && \[ "\$n" -ge "\$n0" \]; then \[ "\$n" -le "\$n0" \] \|\| sed -n "\$\(\(n0 \+ 1\)\),\$n"p "\$f"; /
  );
  assert.match(
    next,
    /else \[ "\$\(stat -c %i "\$f\.1" 2>\/dev\/null\)" != "\$i0" \] \|\| tail -n \+\$\(\(n0 \+ 1\)\) "\$f\.1"; \[ "\$n" -lt 1 \] \|\| sed -n "1,\$n"p "\$f"; fi\)/
  );
  // 작업 폴더의 로그만 읽던 중이면 표준 출력 파일은 거슬러 읽지 않는다 (같은 줄을 다시 보여 주지 않게)
  assert.match(
    irisLogPoll({ work: { inode: '5', lines: 1 } }),
    /then i0=5; n0=1; h=; else i0=; n0=0; h=; fi/
  );
});

it('followIrisLog: 없으면 안내를 한 번만, 생기면 새 줄만, 파일마다 자리를 따로 기억한다', async () => {
  const s = scripted([
    'none',
    'none',
    's 10 2\na\nb',
    's 10 2',
    'w 5 1\nw1',
    's 10 3\nc',
    'w 6 1\nrest\nnew',
    'garbage',
    'x 1 1',
  ]);
  assert.deepEqual(await all(followIrisLog(s.shell, s.options)), [
    NO_IRIS_LOG,
    'a',
    'b',
    'w1',
    'c',
    'rest',
    'new',
  ]);
  assert.equal(s.scripts[0], irisLogPoll({}));
  assert.equal(s.scripts[1], irisLogPoll({}));
  assert.equal(
    s.scripts[3],
    irisLogPoll({ stdout: { inode: '10', lines: 2 } })
  );
  assert.equal(
    s.scripts[5],
    irisLogPoll({
      work: { inode: '5', lines: 1 },
      stdout: { inode: '10', lines: 2 },
    })
  );
  assert.equal(
    s.scripts[8],
    irisLogPoll({
      work: { inode: '6', lines: 1 },
      stdout: { inode: '10', lines: 3 },
    })
  );
  assert.equal(s.sleeps.length, 8);
});

it('followIrisLog: 줄을 내보내는 도중에 멈추면 거기서 끝난다', async () => {
  const stop = new AbortController();
  const lines = followIrisLog(async () => 'w 1 3\na\nb\nc', {
    signal: stop.signal,
    sleep: async () => {},
    intervalMs: 5,
  });
  assert.deepEqual(await lines.next(), { value: 'a', done: false });
  stop.abort();
  assert.deepEqual(await lines.next(), { value: undefined, done: true });
  // 이미 멈춘 signal 이면 묻지도 않는다
  let asked = 0;
  await all(
    followIrisLog(
      async () => {
        asked++;
        return '';
      },
      { signal: stop.signal, sleep: async () => {} }
    )
  );
  assert.equal(asked, 0);
});

it('followLogcat: 처음은 마지막 300줄, 그다음은 마지막 시각부터 — 같은 시각에 이미 본 줄과 머리 줄은 건너뛴다', async () => {
  const t1 = '2026-12-07 10:07:00.003    90    90 D hw: a';
  const t1b = '2026-12-07 10:07:00.003    90    91 D hw: b';
  const t2 = '2026-12-07 10:07:01.000    90    90 D hw: c';
  const old = '2026-12-07 10:06:59.000    90    90 D hw: old';
  const s = scripted([
    `--------- beginning of main\n${t1}`,
    `--------- beginning of main\n${t1}\n${t1b}`,
    '',
    `${old}\n${t1}\n${t1b}\n${t2}`,
    `${t2}`,
  ]);
  assert.deepEqual(await all(followLogcat(s.shell, s.options)), [
    '--------- beginning of main',
    t1,
    t1b,
    t2,
  ]);
  assert.deepEqual(s.scripts, [
    'logcat -d -v year -t 300',
    "logcat -d -v year -t '2026-12-07 10:07:00.003'",
    "logcat -d -v year -t '2026-12-07 10:07:00.003'",
    "logcat -d -v year -t '2026-12-07 10:07:00.003'",
    "logcat -d -v year -t '2026-12-07 10:07:01.000'",
  ]);
});

it('followLogcat: 같은 시각에 글까지 같은 줄이 여러 개면 모두 내보내고, 다음 물음에서는 그 개수만큼만 건너뛴다', async () => {
  const a = '2026-12-07 10:07:00.003    90    90 D hw: same';
  const b = '2026-12-07 10:07:00.004    90    90 D hw: next';
  const s = scripted([
    `${a}\n${a}`,
    `${a}\n${a}\n${a}`,
    `${a}\n${a}\n${a}\n${b}\n${b}`,
    b,
  ]);
  assert.deepEqual(await all(followLogcat(s.shell, s.options)), [
    a,
    a,
    a,
    b,
    b,
  ]);
});

it('checkedShell: 안드로이드에 묻지 못하면 빈 결과로 넘기지 않고 멈춘다', async () => {
  const shell = checkedShell(async (script) =>
    script === 'ok'
      ? { ok: true, out: 'fine', err: '' }
      : script === 'quiet'
        ? { ok: false, out: '', err: '' }
        : { ok: false, out: '', err: 'Error: container is not running\nmore' }
  );
  assert.equal(await shell('ok'), 'fine');
  await assert.rejects(
    shell('bad'),
    /^IrisBoxError: 로그를 읽지 못했습니다: Error: container is not running$/
  );
  await assert.rejects(shell('quiet'), /로그를 읽지 못했습니다\.$/);
});

it('followHostFile: 처음은 마지막 줄들, 이어 붙은 줄만, 끝나지 않은 줄은 기다리고, 줄어들면 처음부터', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-logs-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'console.log');
  const stop = new AbortController();
  writeFileSync(file, 'c1\nc2\nc3\nhal');
  const steps: (() => void)[] = [
    () => appendFileSync(file, 'f 한'),
    () => appendFileSync(file, '글\n'),
    () => writeFileSync(file, 'r\n'),
    () => stop.abort(),
  ];
  const out = await all(
    followHostFile(file, 2, {
      signal: stop.signal,
      sleep: async () => (steps.shift() as () => void)(),
    })
  );
  assert.deepEqual(out, ['c2', 'c3', 'half 한글', 'r']);

  // 아직 파일이 없으면(켜기 전) 기다렸다가 생긴 줄을 모두 보여 준다
  const later = join(dir, 'later.log');
  const stop2 = new AbortController();
  const steps2: (() => void)[] = [
    () => writeFileSync(later, 'x1\nx2\nx3\n'),
    () => stop2.abort(),
  ];
  assert.deepEqual(
    await all(
      followHostFile(later, 1, {
        signal: stop2.signal,
        sleep: async () => (steps2.shift() as () => void)(),
      })
    ),
    ['x1', 'x2', 'x3']
  );
});
