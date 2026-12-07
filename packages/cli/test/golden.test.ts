// 새 CLI 가 옛 CLI(lib/cli.mjs)와 같은 명령에 같은 종료 코드·출력·docker/QEMU 인자로 답하는지.
// 대본(golden/session.ts)의 시나리오를 같은 가짜 실행 환경에서 새 main 으로 돌리고, 옛 main 으로 기록해 둔
// golden/cli-session.golden.json 과 비교한다. lib/ 가 남아 있는 동안은 옛 main 도 다시 돌려 기록이 옛 것에서 나왔음을 확인한다.
//
// 일부러 바꾼 것은 아래 CHANGES 에만 있다 (그 밖의 차이는 모두 실패):
// - Iris-EX APK 를 "최신 릴리스"가 아니라 목록에 고정한 판(0.2.0)의 주소에서 받고 SHA-256 으로 확인한다 (#13 리뷰).
//   그래서 도움말의 build 줄, build(APK 없이)의 받는 주소·안내, vm build(받아 둔 APK 지우기)의 안내가 바뀌었다.
// - logs 에 -f(흘려 읽기)를 더했고, vm 드라이버에 backup·restore 가 생겼다 (도움말 두 줄, vm backup·restore 의 안내).
// - IRIS_BOX_BIND 가 127.0.0.1 밖(0.0.0.0 등)이면 up 이 표준 오류에 경고하고, doctor 가 두 드라이버 모두에 [주의] 를 단다 (#13 리뷰).
// - Iris-EX 포트를 고정 값(3000)으로 적지 않고 처음 켤 때 빈 포트를 고른다: init 이 포트를 적지 않고, init·doctor·status 가
//   Iris-EX 주소를 한 줄로 알리고, doctor 의 두 드라이버에 "포트" 줄이 생기고, direct up 이 켜기 전에 켜져 있는지 묻는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { HELP } from '../src/main.ts';
import { main } from './helpers.ts';
import { legacyAvailable, legacyMain } from './golden/legacy.ts';
import { SCENARIOS, runAll, type Outcome } from './golden/session.ts';

// 옛 CLI 는 앱이 받는 QEMU·게스트 이미지를 몰랐다 (이미 설치된 QEMU 와 직접 만든 게스트 폴더만 썼다). 같은 조건에서
// 비교하려고 앱 목록의 vm 항목을 비운다. 목록에 있을 때 "처음 켤 때 받는다"는 core 의 test/driver/vm-tools.test.ts 가 본다.
vi.mock('../../core/src/artifacts/vm.ts', async (original) => ({
  ...(await original<object>()),
  QEMU_ARTIFACTS: [],
  GUEST_ARTIFACTS: [],
}));

const golden = JSON.parse(
  readFileSync(
    new URL('./golden/cli-session.golden.json', import.meta.url),
    'utf8'
  )
) as { recordedWith: string; outcomes: Outcome[] };

const OLD_BUILD_LINE =
  '  iris-box build [Iris-EX.apk]   이미지 만들기 (APK 를 주지 않으면 최신 릴리스를 받음)';
const NEW_BUILD_LINE =
  '  iris-box build [Iris-EX.apk]   이미지 만들기 (APK 를 주지 않으면 고정한 판을 받아 SHA-256 확인)';
// logs 에 -f(흘려 읽기)를 더했고, vm 드라이버에도 backup·restore 가 생겼다
const OLD_LOGS_LINE =
  '  iris-box logs [--android]      Iris-EX 로그 (--android 는 logcat)';
const NEW_LOGS_LINE =
  '  iris-box logs [--android] [-f] Iris-EX 로그 (--android 는 logcat, -f 는 새 줄을 이어서 — Ctrl+C 로 끝)';
const OLD_BACKUP_LINE =
  '  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너를 잠시 끕니다)';
const NEW_BACKUP_LINE =
  '  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너·VM 을 잠시 끕니다)';
// 화면 보기 명령이 생겼다
const SHELL_LINE = '  iris-box shell                 안드로이드 root 셸';
const SCREEN_LINE =
  '  iris-box screen                안드로이드 화면 보기 (scrcpy 창 — 보는 동안만 adb 를 127.0.0.1 에, Ctrl+C 로 끝)';
// 가상화 가속 명령이 생겼다
const DOCTOR_LINE =
  '  iris-box doctor                이 컴퓨터에서 돌릴 수 있는지 확인';
const ACCEL_LINE =
  '  iris-box accel [enable]        가상화 가속(KVM·WHPX·HVF) 상태 / Windows 에서 켜기 (관리자 권한 창이 뜹니다)';
// Windows 의 vm 제어 채널 허용 옵션이 생겼다
const INIT_LINE =
  '  iris-box init                  설정과 접속 토큰 만들기 (~/.iris-box)';
const TCP_CONTROL_LINE =
  '  iris-box init --tcp-control    Windows 의 vm 제어 채널(127.0.0.1 TCP, 인증 없음) 허용 — 혼자 쓰는 PC 에서만 (거두기: --no-tcp-control)';
const helpChanged = (o: Outcome): Outcome => ({
  ...o,
  out: o.out.map((l) =>
    l
      .replace(OLD_BUILD_LINE, NEW_BUILD_LINE)
      .replace(OLD_LOGS_LINE, NEW_LOGS_LINE)
      .replace(OLD_BACKUP_LINE, NEW_BACKUP_LINE)
      .replace(SHELL_LINE, `${SHELL_LINE}\n${SCREEN_LINE}`)
      .replace(DOCTOR_LINE, `${DOCTOR_LINE}\n${ACCEL_LINE}`)
      .replace(INIT_LINE, `${INIT_LINE}\n${TCP_CONTROL_LINE}\n${PORT_LINE}`)
  ),
});

// ── Iris-EX 포트를 켤 때 고른다 ──
const PORT_LINE =
  '  iris-box init --port <번호|auto>  Iris-EX 포트를 직접 정하기 / auto: 켤 때 빈 포트를 자동으로 고르기 (기본)';
const NO_PORT_YET =
  'Iris-EX 주소: 아직 없음 (처음 켤 때 빈 포트를 골라 설정에 적습니다)';
/** 대본의 설정(IRIS_BOX_PORT=3000, 목록 키 없음)은 예전 판이 적은 값이라 앱이 고른 포트로 본다 */
const LEGACY_ADDRESS =
  'Iris-EX 주소: http://127.0.0.1:3000 (자동으로 고른 포트)';
const portCheck = (detail: string) => `[확인] 포트 (Iris-EX): ${detail}`;
const firstTime = (bind: string) =>
  portCheck(`처음 켤 때 ${bind} 의 빈 포트를 골라 설정에 적습니다.`);
/** direct 점검 끝에 포트 줄 */
const directPort = (section: string, line: string) =>
  section.replace('\n\n실행', `\n${line}\n\n실행`);
/** vm 점검의 검증 상태·CPU 줄 앞에 포트 줄 (지원하지 않는 환경은 점검이 한 줄뿐이라 그대로) */
const vmPort = (section: string, line: string) => {
  const at = ['[주의] 검증 상태', '[주의] CPU'].find((m) =>
    section.includes(m)
  );
  return at ? section.replace(at, `${line}\n${at}`) : section;
};
/** doctor: 두 드라이버의 포트 줄, 권장 앞의 주소 한 줄 */
const doctorPorts =
  (bind = '127.0.0.1') =>
  (o: Outcome): Outcome => ({
    ...o,
    out: o.out.flatMap((section, i) => {
      if (i === 1) return [directPort(section, firstTime(bind))];
      if (i === 3) return [vmPort(section, firstTime(bind))];
      if (section.startsWith('\n권장:'))
        return [`\n${NO_PORT_YET}`, section.slice(1)];
      return [section];
    }),
  });
/** status: 첫 줄(켜짐·꺼짐) 뒤에 주소 */
const statusAddress = (o: Outcome): Outcome => ({
  ...o,
  out: [o.out[0]!, LEGACY_ADDRESS, ...o.out.slice(1)],
});
/** init: "다음:" 앞에 주소 */
const initAddress =
  (line: string) =>
  (o: Outcome): Outcome => ({
    ...o,
    out: [...o.out.slice(0, -1), line, o.out.at(-1)!],
  });
/** direct up: 켜기 전에 켜져 있는지 묻는다 (꺼져 있으면 포트를 확인한다). 컨테이너 이름은 대본의 설정을 따른다 */
const upInspects =
  (name = 'box1') =>
  (o: Outcome): Outcome => ({
    ...o,
    calls: [
      ...o.calls.slice(0, 3),
      {
        kind: 'capture',
        cmd: 'docker',
        args: ['inspect', '-f', '{{.State.Running}}', name],
      },
      ...o.calls.slice(3),
    ],
  });
const then =
  (...fs: ((o: Outcome) => Outcome)[]) =>
  (o: Outcome): Outcome =>
    fs.reduce((x, f) => f(x), o);

const PINNED_APK =
  'https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.2.0/Iris-EX.apk';

const BIND_WARNING =
  'IRIS_BOX_BIND=0.0.0.0 — Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰 하나만 막고 있습니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1 로 되돌리세요.';
const bindWarned = (o: Outcome): Outcome => ({
  ...o,
  err: [`주의: ${BIND_WARNING}`, ...o.err],
});

const directRestoreRefused = (o: Outcome): Outcome => ({
  ...o,
  code: 1,
  out: [],
  err: [
    '오류: 이 파일은 Iris-Box direct 드라이버의 백업이 아닙니다: 파일이 너무 짧습니다',
  ],
  calls: [],
});

/** 일부러 바꾼 것: 옛 기록 → 새 기대값 */
const CHANGES: Record<string, (o: Outcome) => Outcome> = {
  help: helpChanged,
  'no args': helpChanged,
  '--yes only': helpChanged,
  'unknown command': helpChanged,
  'prototype name': helpChanged,
  'build without apk (download)': (o) => ({
    ...o,
    out: [`Iris-EX 0.2.0 을 받습니다: ${PINNED_APK}`],
    err: [
      '오류: 내려받지 못했습니다 (github.com, HTTP 404). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>',
    ],
    // 넘겨주기(redirect)는 따라가지 않고 직접 확인한다 (artifacts/download.ts)
    calls: [{ kind: 'fetch', url: PINNED_APK, redirect: 'manual' }],
  }),
  'up 0.0.0.0': then(bindWarned, upInspects('iris-box')),
  up: upInspects(),
  'up retries token': upInspects(),
  'up token fails': upInspects(),
  'up compose fails': upInspects(),
  'init fresh': (o) => ({
    ...initAddress(NO_PORT_YET)(o),
    files: {
      ...o.files,
      'home/.env:keys': (o.files!['home/.env:keys'] as string).replace(
        'IRIS_BOX_PORT\n',
        ''
      ),
    },
  }),
  'init keeps token, --driver vm': initAddress(
    'Iris-EX 주소: http://127.0.0.1:3100'
  ),
  'doctor direct ok': doctorPorts(),
  'doctor no docker': doctorPorts(),
  'doctor vm recommended': doctorPorts(),
  'doctor none': doctorPorts(),
  'status off': statusAddress,
  'status on': statusAddress,
  'status booting, iris 401': statusAddress,
  'vm status off': statusAddress,
  'vm status pulling': statusAddress,
  'vm status running': statusAddress,
  'vm up cannot': (o) => ({
    ...o,
    out: [
      vmPort(o.out[0]!, portCheck('127.0.0.1:3000 (자동으로 고른 포트)')),
      ...o.out.slice(1),
    ],
  }),
  'vm up 0.0.0.0': bindWarned,
  'doctor 0.0.0.0': (o) =>
    doctorPorts('0.0.0.0')({
      ...o,
      out: o.out.map((section, i) =>
        i === 1
          ? section.replace(
              '\n\n실행할 수 있습니다.',
              `\n[주의] 열린 주소: ${BIND_WARNING}\n\n실행할 수 있습니다.`
            )
          : i === 3
            ? section.replace(
                '[주의] CPU:',
                `[주의] 열린 주소: ${BIND_WARNING}\n[주의] CPU:`
              )
            : section
      ),
    }),
  // vm 의 backup·restore 가 생겼다 (대본의 VM 에는 데이터 디스크도, x.tar 도 없다)
  'vm backup': (o) => ({
    ...o,
    err: [
      '오류: 백업할 데이터 디스크(data.qcow2)가 없습니다. `iris-box up` 으로 한 번 켠 뒤에 백업하세요.',
    ],
  }),
  'vm restore': (o) => ({
    ...o,
    err: ['오류: 되돌릴 백업 파일을 지정하세요.'],
  }),
  // direct 백업에 메타데이터가 생겼다: 이미지의 CPU 구조를 묻고, 메타데이터를 이 프로세스가 먼저 쓴 파일에 볼륨 내용을 덧붙인다
  backup: (o) => ({
    ...o,
    calls: [
      o.calls[0]!,
      {
        kind: 'capture',
        cmd: 'docker',
        args: ['image', 'inspect', '-f', '{{.Architecture}}', 'iris-box:local'],
      },
      ...(o.calls.slice(1) as { kind: string; args?: string[] }[]).map((c) =>
        c.kind === 'run' && c.args?.[0] === 'run'
          ? {
              ...c,
              args: [
                ...c.args.slice(0, 9),
                'tar -cpf - --numeric-owner -C /data . >> "/backup/$1"',
                'sh',
                'b.tar',
              ],
            }
          : c
      ),
    ],
  }),
  // 대본의 백업 파일은 빈 파일이다 — 이제는 지우기 전에 백업인지 확인하고 거절한다 (예전에는 데이터를 지운 뒤 tar 가 실패했다)
  'restore --yes': directRestoreRefused,
  'restore create fails': directRestoreRefused,
  'vm build reset': (o) => ({
    ...o,
    out: [
      '받아 둔 Iris-EX APK 를 지웠습니다. 다음에 켤 때 고정한 판을 받습니다.',
      ...o.out.slice(1),
    ],
  }),
};

function compare(actual: Outcome[], expected: Outcome[]): void {
  assert.equal(actual.length, expected.length);
  for (const [i, want] of expected.entries())
    assert.deepEqual(actual[i], want, want.name);
}

it('새 CLI: 기록과 같다 — 종료 코드, 표준 출력·오류, docker·QEMU 인자, 만든 파일 (일부러 바꾼 것만 다름)', async () => {
  const expected = golden.outcomes.map((o) =>
    (CHANGES[o.name] ?? ((x) => x))(o)
  );
  compare(await runAll(main), expected);
});

it('기록: 모든 시나리오가 있고, 일부러 바꾼 것은 정말 달라졌다', () => {
  assert.equal(golden.recordedWith, 'lib/cli.mjs');
  assert.deepEqual(
    golden.outcomes.map((o) => o.name),
    SCENARIOS.map((s) => s.name)
  );
  for (const [name, change] of Object.entries(CHANGES)) {
    const recorded = golden.outcomes.find((o) => o.name === name);
    assert.ok(recorded, name);
    assert.notDeepEqual(change(recorded), recorded, name);
  }
  for (const line of [
    NEW_BUILD_LINE,
    NEW_LOGS_LINE,
    NEW_BACKUP_LINE,
    SCREEN_LINE,
    TCP_CONTROL_LINE,
  ])
    assert.ok(HELP.includes(line), line);
  assert.ok(golden.outcomes[0]!.out[0]!.includes(OLD_BUILD_LINE));
});

it.runIf(legacyAvailable())(
  '옛 CLI(lib/cli.mjs): 같은 대본이 기록과 같다 — 기록이 옛 CLI 에서 나왔음을 확인',
  async () => {
    compare(await runAll(legacyMain), golden.outcomes);
  }
);
