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
  irisLogPoll,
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

it('irisLogPoll: 처음은 마지막 200줄, 같은 파일이면 다음 줄부터, 바뀌었으면 처음부터', () => {
  const first = irisLogPoll('', 0);
  assert.match(
    first,
    /^f=\/data\/iris-ex\/iris\.log; \[ -f "\$f" \] \|\| \{ echo none; exit 0; \};/
  );
  assert.match(first, /s=\$\(\(n > 200 \? n - 199 : 1\)\)/);
  const next = irisLogPoll('5231378', 23);
  assert.match(
    next,
    /s=\$\(if \[ "\$i" = 5231378 \] && \[ "\$n" -ge 23 \]; then echo 24; else echo 1; fi\)/
  );
  assert.match(
    next,
    /echo "\$i \$n"; if \[ "\$n" -ge "\$s" \]; then sed -n "\$s,\$n"p "\$f"; fi; exit 0$/
  );
});

it('followIrisLog: 없으면 안내를 한 번만, 생기면 새 줄만, 회전하면 새 파일을 처음부터', async () => {
  const s = scripted([
    'none',
    'none',
    '10 2\na\nb',
    '10 2',
    '10 3\nc',
    '11 1\nnew',
    'garbage',
  ]);
  assert.deepEqual(await all(followIrisLog(s.shell, s.options)), [
    NO_IRIS_LOG,
    'a',
    'b',
    'c',
    'new',
  ]);
  assert.equal(s.scripts[0], irisLogPoll('', 0));
  assert.equal(s.scripts[1], irisLogPoll('', 0));
  assert.equal(s.scripts[3], irisLogPoll('10', 2));
  assert.equal(s.scripts[5], irisLogPoll('10', 3));
  assert.equal(s.scripts[6], irisLogPoll('11', 1));
  assert.deepEqual(s.sleeps, [1000, 1000, 1000, 1000, 1000, 1000]);
});

it('followIrisLog: 줄을 내보내는 도중에 멈추면 거기서 끝난다', async () => {
  const stop = new AbortController();
  const lines = followIrisLog(async () => '1 3\na\nb\nc', {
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
