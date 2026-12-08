// 새 CLI 가 옛 CLI(lib/cli.mjs)와 같은 명령에 같은 종료 코드·출력·docker/QEMU 인자로 답하는지.
// 대본(golden/session.ts)의 시나리오를 같은 가짜 실행 환경에서 새 main 으로 돌리고, 옛 main 으로 기록해 둔
// golden/cli-session.golden.json 과 비교한다. lib/ 가 남아 있는 동안은 옛 main 도 다시 돌려 기록이 옛 것에서 나왔음을 확인한다.
//
// 일부러 바꾼 것은 아래 CHANGES 에만 있다 (그 밖의 차이는 모두 실패):
// - Iris-EX APK 를 "최신 릴리스"가 아니라 목록에 고정한 판(0.3.0)의 주소에서 받고 SHA-256 으로 확인한다 (#13 리뷰).
//   그래서 도움말의 build 줄, build(APK 없이)의 받는 주소·안내, vm build(받아 둔 APK 지우기)의 안내가 바뀌었다.
// - logs 에 -f(흘려 읽기)를 더했고, vm 드라이버에 backup·restore 가 생겼다 (도움말 두 줄, vm backup·restore 의 안내).
// - IRIS_BOX_BIND 가 127.0.0.1 밖(0.0.0.0 등)이면 up 이 표준 오류에 경고하고, doctor 가 두 드라이버 모두에 [주의] 를 단다 (#13 리뷰).
// - 화면·명령줄 문구를 다듬었다 (docs/COPY.md): 조사를 붙여 쓰고 표준 용어로. 달라진 줄은 COPY_LINES 에 한 줄씩 있다.
// - Iris-EX 포트를 고정 값(3000)으로 적지 않고 처음 켤 때 빈 포트를 고른다: init 이 포트를 적지 않고, init·doctor·status 가
//   Iris-EX 주소를 한 줄로 알리고, doctor 의 두 드라이버에 "포트" 줄이 생기고, direct up 이 켜기 전에 켜져 있는지 묻는다.
// - logs 가 표준 출력 파일(iris.log, 한 번 실행에 8 MiB 까지) 대신 Iris-EX 가 스스로 돌리는 작업 폴더의 로그를 읽는다 (irisLogTail).
// - install-kakao 가 설치하기 전에 설치 파일을 읽는다 (패키지·버전 확인, 묶음 파일, 분할 고르기). 대본의 파일은 APK 가 아닌
//   가짜 글이라, 기기 값을 물은 뒤 "APK나 묶음 파일이 아닙니다"로 멈춘다. 설치가 되는 흐름은 cli.test.ts · vm-commands.test.ts 가 본다.
// - bot 의 npx 가 사용자의 ~/.npm 대신 설정 폴더의 npm-cache/ 를 쓰고(환경 변수), 실패하면 흔한 원인을 한 줄 알린다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { irisLogTail } from '@iris-box/core/driver';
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
// Iris-EX 업데이트 명령이 생겼다
const IRIS_RESTART_LINE =
  '  iris-box iris-restart          Iris-EX 만 다시 시작';
const UPDATE_IRIS_LINE =
  '  iris-box update-iris [--check] Iris-EX 새 버전 확인(--check) / 다운로드해 SHA-256 확인 (다시 시작하면 적용)';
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
      .replace(IRIS_RESTART_LINE, `${IRIS_RESTART_LINE}\n${UPDATE_IRIS_LINE}`)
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
  'https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.3.0/Iris-EX.apk';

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

/** bot 의 npx 는 사용자의 ~/.npm 대신 설정 폴더의 npm 캐시를 쓴다 (core/host/npm.ts) */
const NPX_ENV = {
  IRIS_BOX_HOME: '<base>/home',
  npm_config_cache: '<base>/home/npm-cache',
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  npm_config_audit: 'false',
};
const npxAppCache = (o: Outcome): Outcome => ({
  ...o,
  calls: (o.calls as { options?: object }[]).map((c) => ({
    ...c,
    options: { ...c.options, env: NPX_ENV },
  })) as Outcome['calls'],
});

/** install-kakao 가 기기 값(분할 고르기)을 물은 뒤 설치 파일을 읽고 거절한다 (대본의 파일은 APK 가 아니다) */
const notApk =
  (file: string) =>
  (o: Outcome): Outcome => ({
    ...o,
    code: 1,
    out: [],
    err: [`오류: APK나 묶음 파일(APKM·XAPK·APKS·zip)이 아닙니다: ${file}`],
    calls: [
      o.calls[0]!,
      ...((o.calls[0] as { kind: string }).kind === 'connect'
        ? []
        : [
            {
              kind: 'capture',
              cmd: 'docker',
              args: [
                'exec',
                'box1',
                '/system/bin/sh',
                '-c',
                'getprop ro.product.cpu.abilist; getprop ro.sf.lcd_density; getprop persist.sys.locale',
              ],
            },
          ]),
    ] as Outcome['calls'],
  });

/** 일부러 바꾼 것: 옛 기록 → 새 기대값 */
const CHANGES: Record<string, (o: Outcome) => Outcome> = {
  'install-kakao single': notApk('k.apk'),
  'install-kakao split': notApk('a.apk'),
  'install-kakao not kakao': notApk('k.apk'),
  'install-kakao pm fails': notApk('k.apk'),
  'vm install-kakao': notApk('k.apk'),
  'install-kakao no files': (o) => ({
    ...o,
    err: [
      '오류: 카카오톡 설치 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk',
    ],
  }),
  bot: npxAppCache,
  'bot fails': (o) => ({
    ...npxAppCache(o),
    err: [
      '봇 프로젝트를 만들지 못했습니다(종료 코드 9). 위에 표시된 npm 오류를 확인해 주세요: 인터넷 연결과 프록시 설정, 디스크 공간, 폴더 권한(EACCES)이 흔한 원인입니다.',
    ],
  }),
  help: helpChanged,
  'no args': helpChanged,
  '--yes only': helpChanged,
  'unknown command': helpChanged,
  'prototype name': helpChanged,
  'build without apk (download)': (o) => ({
    ...o,
    out: [`Iris-EX 0.3.0 을 받습니다: ${PINNED_APK}`],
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
  // Iris-EX 로그는 작업 폴더의 회전 로그를 먼저 읽는다 (안내 문구는 polished 가 다듬은 것과 같다)
  logs: (o) => ({
    ...o,
    calls: (o.calls as { args?: string[] }[]).map((c) =>
      c.args?.at(-1)?.startsWith('if [ -f /data/iris-ex/iris.log ]')
        ? { ...c, args: [...c.args.slice(0, -1), irisLogTail()] }
        : c
    ) as Outcome['calls'],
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

// ── 문구 다듬기 (docs/COPY.md) ──
// 조사를 앞말에 붙이고("QEMU 가" → "QEMU가") 표준 용어로 바꿨다(켜기·끄기 → 시작·중지, 받기 → 다운로드, [확인]·[불가] → [정상]·[실패] …).
// 동작은 그대로이고 글만 달라졌다. 달라진 줄은 아래 표에 한 줄씩 적는다: [옛 줄(위의 일부러 바꾼 것까지 적용한 뒤), 새 줄].
// 표에 없는 줄이 달라지면 실패한다.
const COPY_LINES = new Map<string, string>([
  [
    '시제품: 아래 명령은 binder 가 있는 Linux 호스트용입니다. 확인된 범위는 docs/VERIFICATION.md 에 있습니다.',
    '시제품: 아래 명령은 binder가 있는 Linux 호스트용입니다. 확인된 범위는 docs/VERIFICATION.md에 있습니다.',
  ],
  [
    '  iris-box doctor                이 컴퓨터에서 돌릴 수 있는지 확인',
    '  iris-box doctor                이 컴퓨터에서 실행할 수 있는지 확인',
  ],
  [
    '  iris-box accel [enable]        가상화 가속(KVM·WHPX·HVF) 상태 / Windows 에서 켜기 (관리자 권한 창이 뜹니다)',
    '  iris-box accel [enable]        가상화 가속(KVM·WHPX·HVF) 상태 / Windows에서 켜기 (관리자 권한 창이 뜹니다)',
  ],
  [
    '  iris-box init --tcp-control    Windows 의 vm 제어 채널(127.0.0.1 TCP, 인증 없음) 허용 — 혼자 쓰는 PC 에서만 (거두기: --no-tcp-control)',
    '  iris-box init --tcp-control    Windows의 vm 제어 채널(127.0.0.1 TCP, 인증 없음) 허용 — 혼자 사용하는 PC에서만 (해제: --no-tcp-control)',
  ],
  [
    '  iris-box init --port <번호|auto>  Iris-EX 포트를 직접 정하기 / auto: 켤 때 빈 포트를 자동으로 고르기 (기본)',
    '  iris-box init --port <번호|auto>  Iris-EX 포트를 직접 지정 / auto: 시작할 때 빈 포트 자동 선택 (기본)',
  ],
  [
    '  iris-box build [Iris-EX.apk]   이미지 만들기 (APK 를 주지 않으면 고정한 판을 받아 SHA-256 확인)',
    '  iris-box build [Iris-EX.apk]   이미지 만들기 (APK를 지정하지 않으면 고정 버전을 다운로드해 SHA-256 확인)',
  ],
  [
    '  iris-box up | down | restart   안드로이드 컨테이너 켜기 / 끄기 / 다시 켜기',
    '  iris-box up | down | restart   안드로이드 컨테이너 시작 / 중지 / 다시 시작',
  ],
  [
    '  iris-box install-kakao <apk…>  카카오톡 APK 설치 (여러 파일이면 분할 APK 로 설치)',
    // 묶음 파일과 버전 바꾸기(낮은 버전은 --yes)가 생겼다
    [
      '  iris-box install-kakao <파일…> 카카오톡 설치·버전 변경 (APK, 분할 APK 여러 개, 묶음 파일 APKM·XAPK·APKS)',
      '                                 낮은 버전은 삭제한 뒤 다시 설치하므로 --yes가 필요합니다 (카카오톡 데이터가 삭제됩니다)',
    ].join('\n'),
  ],
  [
    '  iris-box logs [--android] [-f] Iris-EX 로그 (--android 는 logcat, -f 는 새 줄을 이어서 — Ctrl+C 로 끝)',
    '  iris-box logs [--android] [-f] Iris-EX 로그 (--android는 logcat, -f는 새 줄을 이어서 — Ctrl+C로 종료)',
  ],
  [
    '  iris-box screen                안드로이드 화면 보기 (scrcpy 창 — 보는 동안만 adb 를 127.0.0.1 에, Ctrl+C 로 끝)',
    '  iris-box screen                안드로이드 화면 보기 (scrcpy 창 — 보는 동안만 adb를 127.0.0.1에, Ctrl+C로 종료)',
  ],
  [
    '  iris-box iris-restart          Iris-EX 만 다시 시작',
    '  iris-box iris-restart          Iris-EX만 다시 시작',
  ],
  [
    '  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너·VM 을 잠시 끕니다)',
    '  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너·VM을 잠시 중지합니다)',
  ],
  [
    '  iris-box restore <파일.tar>    백업 되돌리기 (지금 데이터는 지워집니다)',
    '  iris-box restore <파일.tar>    백업 복원 (현재 데이터는 삭제됩니다)',
  ],
  [
    '  --driver direct|vm             실행 방식. direct(기본): 이 컴퓨터의 Docker 로 바로 · vm(시제품): 작은 Linux VM 을 QEMU 로 띄워 그 안에서.',
    '  --driver direct|vm             실행 방식. direct(기본): 이 컴퓨터의 Docker로 바로 · vm(시제품): 작은 Linux VM을 QEMU로 실행해 그 안에서.',
  ],
  [
    '                                 iris-box init --driver vm 으로 정해 두거나 환경변수 IRIS_BOX_DRIVER 로 줄 수 있습니다.',
    '                                 iris-box init --driver vm으로 지정해 두거나 환경변수 IRIS_BOX_DRIVER로 지정할 수 있습니다.',
  ],
  ['모르는 명령입니다: nope', '알 수 없는 명령입니다: nope'],
  ['모르는 명령입니다: constructor', '알 수 없는 명령입니다: constructor'],
  [
    '오류: 모르는 드라이버입니다: docker. 쓸 수 있는 값: direct, vm',
    '오류: 알 수 없는 실행 방식입니다: docker. 사용할 수 있는 값: direct, vm',
  ],
  [
    '오류: 모르는 드라이버입니다: (빈 값). 쓸 수 있는 값: direct, vm',
    '오류: 알 수 없는 실행 방식입니다: (빈 값). 사용할 수 있는 값: direct, vm',
  ],
  [
    '오류: 모르는 드라이버입니다: qemu. 쓸 수 있는 값: direct, vm',
    '오류: 알 수 없는 실행 방식입니다: qemu. 사용할 수 있는 값: direct, vm',
  ],
  [
    '오류: 설정이 없습니다. 먼저 `iris-box init` 을 실행하세요.',
    '오류: 설정이 없습니다. 먼저 `iris-box init`을 실행하세요.',
  ],
  [
    '접속 토큰을 새로 만들었습니다 (`iris-box token` 으로 확인).',
    '접속 토큰을 새로 만들었습니다 (`iris-box token`으로 확인).',
  ],
  [
    'Iris-EX 주소: 아직 없음 (처음 켤 때 빈 포트를 골라 설정에 적습니다)',
    'Iris-EX 주소: 아직 없음 (처음 시작할 때 빈 포트를 선택해 설정에 저장합니다)',
  ],
  [
    '오류: 설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.',
    '오류: 설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init`을 다시 실행하세요.',
  ],
  [
    '처음 열면 토큰을 묻습니다. `iris-box token` 의 값을 넣으세요.',
    '처음 열면 토큰을 묻습니다. `iris-box token`의 값을 입력하세요.',
  ],
  [
    '봇의 .env 에 IRIS_URL 과 IRIS_TOKEN(`iris-box token`)을 넣으세요.',
    '봇의 .env에 IRIS_URL과 IRIS_TOKEN(`iris-box token`)을 입력하세요.',
  ],
  [
    'iris-box mcp — Iris-EX 를 MCP(Model Context Protocol) 서버로 (stdio)',
    'iris-box mcp — Iris-EX를 MCP(Model Context Protocol) 서버로 (stdio)',
  ],
  [
    '  --url <주소>          Iris-EX 주소 (기본: 환경 변수 IRIS_URL, 없으면 ~/.iris-box/.env 의 IRIS_BOX_BIND·IRIS_BOX_PORT)',
    '  --url <주소>          Iris-EX 주소 (기본: 환경 변수 IRIS_URL, 없으면 ~/.iris-box/.env의 IRIS_BOX_BIND·IRIS_BOX_PORT)',
  ],
  [
    '  --room <방 ID>        읽기 도구를 이 방으로 제한 (여러 번 쓸 수 있음)',
    '  --room <방 ID>        읽기 도구를 이 방으로 제한 (여러 번 사용 가능)',
  ],
  [
    '  --redact              돌려주는 본문에서 전화번호·이메일을 가림',
    '  --redact              반환하는 본문에서 전화번호·이메일을 가림',
  ],
  [
    '  --allow-send          send_message 도구 켜기 (--send-room 이 하나 이상 있어야 함)',
    '  --allow-send          send_message 도구 켜기 (--send-room이 하나 이상 있어야 함)',
  ],
  [
    '토큰은 명령줄에 넣지 않습니다 (--token 없음). 자세한 내용: docs/MCP.md',
    '토큰은 명령줄에 입력하지 않습니다 (--token 없음). 자세한 내용: docs/MCP.md',
  ],
  [
    '오류: Iris-EX 주소를 모릅니다. `iris-box init` 을 하거나 --url / IRIS_URL 을 주세요.',
    '오류: Iris-EX 주소를 알 수 없습니다. `iris-box init`을 실행하거나 --url / IRIS_URL을 지정하세요.',
  ],
  [
    '오류: 토큰을 명령줄에 넣지 마세요 (다른 사용자에게 프로세스 목록으로 보입니다). --token-file 이나 IRIS_TOKEN 환경 변수를 쓰세요.',
    '오류: 토큰을 명령줄에 입력하지 마세요 (다른 사용자에게 프로세스 목록으로 보입니다). --token-file이나 IRIS_TOKEN 환경 변수를 사용하세요.',
  ],
  [
    '오류: 모르는 옵션입니다: --driver (iris-box mcp --help)',
    '오류: 알 수 없는 옵션입니다: --driver (iris-box mcp --help)',
  ],
  [
    '■ direct 드라이버 — 이 컴퓨터의 Docker 로 안드로이드 컨테이너를 바로 실행',
    '■ direct 방식 — 이 컴퓨터의 Docker로 안드로이드 컨테이너를 바로 실행',
  ],
  [
    '[확인] Docker: Ubuntu 24.04 · 커널 6.8.0 · aarch64',
    '[정상] Docker: Ubuntu 24.04 · 커널 6.8.0 · aarch64',
  ],
  ['[확인] binder: binderfs 사용 가능', '[정상] binder: binderfs 사용 가능'],
  ['[확인] 메모리 페이지: 4KB', '[정상] 메모리 페이지: 4KB'],
  [
    '[확인] 포트 (Iris-EX): 처음 켤 때 127.0.0.1 의 빈 포트를 골라 설정에 적습니다.',
    '[정상] 포트 (Iris-EX): 처음 시작할 때 127.0.0.1의 빈 포트를 선택해 설정에 저장합니다.',
  ],
  [
    '■ vm 드라이버 (시제품) — 작은 Linux VM 을 QEMU 로 띄워 그 안에서 실행',
    '■ vm 방식 (시제품) — 작은 Linux VM을 QEMU로 실행해 그 안에서 실행',
  ],
  ['[확인] QEMU: true', '[정상] QEMU: true'],
  [
    '[불가] 가상화 가속: /dev/kvm 이 없습니다. BIOS 에서 가상화(VT-x/AMD-V)를 켜야 하고, 클라우드 서버라면 중첩 가상화를 지원하는 종류여야 합니다.',
    '[실패] 가상화 가속: /dev/kvm이 없습니다. BIOS에서 가상화(VT-x/AMD-V)를 켜야 하고, 클라우드 서버라면 중첩 가상화를 지원하는 종류여야 합니다.',
  ],
  [
    '[불가] 게스트 이미지: <base>/home/vm/guest 에 vmlinuz, initramfs, rootfs.qcow2 이(가) 없습니다. 아직 배포하는 이미지가 없으므로 Linux 에서 `vm/guest/build.sh` 로 만든 폴더를 IRIS_BOX_VM_GUEST 로 지정하세요 (docs/DESIGN.md).',
    '[실패] 게스트 이미지: <base>/home/vm/guest에 vmlinuz, initramfs, rootfs.qcow2이(가) 없습니다. 아직 배포하는 이미지가 없으므로 Linux에서 `vm/guest/build.sh`로 만든 폴더를 IRIS_BOX_VM_GUEST로 지정하세요 (docs/DESIGN.md).',
  ],
  [
    '[주의] 검증 상태: vm 드라이버는 지금까지 Linux x86_64 + KVM 에서만 실제로 돌려 보았습니다. linux arm64 는 미검증입니다 (docs/VERIFICATION.md).',
    '[주의] 검증 상태: vm 방식은 지금까지 Linux x86_64 + KVM에서만 실제로 실행해 보았습니다. linux arm64는 미검증입니다 (docs/VERIFICATION.md).',
  ],
  [
    '권장: direct — 호스트 커널에 binder 가 있어 안드로이드 컨테이너를 바로 띄울 수 있습니다 (가장 가볍습니다).',
    '권장: direct — 호스트 커널에 binder가 있어 안드로이드 컨테이너를 바로 실행할 수 있습니다 (가장 가볍습니다).',
  ],
  [
    '[불가] Docker: docker 명령이 없습니다. Docker Engine 을 설치하세요.',
    '[실패] Docker: docker 명령이 없습니다. Docker Engine을 설치하세요.',
  ],
  [
    '[불가] QEMU: qemu-system-aarch64 명령이 없습니다. QEMU 를 설치하세요. Ubuntu·Debian: `sudo apt install qemu-system-x86 qemu-utils` (ARM64 는 qemu-system-arm)',
    '[실패] QEMU: qemu-system-aarch64 명령이 없습니다. QEMU를 설치하세요. Ubuntu·Debian: `sudo apt install qemu-system-x86 qemu-utils` (ARM64는 qemu-system-arm)',
  ],
  [
    '권장: 없음 — 호스트에서 바로 띄울 수도, VM 을 띄울 수도 없습니다. 위의 [불가] 항목 중 한쪽을 해결하세요.',
    '권장: 없음 — 호스트에서 바로 실행할 수도, VM을 시작할 수도 없습니다. 위의 [실패] 항목 중 한쪽을 해결하세요.',
  ],
  [
    '[불가] binder: 커널에 binder 가 없습니다. Ubuntu: `sudo apt install linux-modules-extra-$(uname -r) && sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"`',
    '[실패] binder: 커널에 binder가 없습니다. Ubuntu: `sudo apt install linux-modules-extra-$(uname -r) && sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"`',
  ],
  [
    '[주의] 화면 인코더: /dev/dma_heap/system 이 없습니다. 화면 미러링(scrcpy 계열)이 동작하지 않을 수 있습니다. Iris-EX 와 봇에는 영향이 없습니다.',
    '[주의] 화면 인코더: /dev/dma_heap/system이 없습니다. 화면 미러링(scrcpy 계열)이 동작하지 않을 수 있습니다. Iris-EX와 봇에는 영향이 없습니다.',
  ],
  [
    '[확인] QEMU: qemu-system-x86_64 version 8.2.2',
    '[정상] QEMU: qemu-system-x86_64 version 8.2.2',
  ],
  ['[확인] 가상화 가속: KVM', '[정상] 가상화 가속: KVM'],
  [
    '[확인] 게스트 이미지: <base>/home/vm/guest',
    '[정상] 게스트 이미지: <base>/home/vm/guest',
  ],
  [
    '[주의] CPU: x86_64 에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.',
    '[주의] CPU: x86_64에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.',
  ],
  [
    '권장: vm — 호스트에서 바로 띄울 수는 없지만, 작은 Linux VM 을 띄워 그 안에서 실행할 수 있습니다.',
    '권장: vm — 호스트에서 바로 실행할 수는 없지만, 작은 Linux VM을 시작해 그 안에서 실행할 수 있습니다.',
  ],
  [
    'vm 드라이버는 직접 골라야 켜집니다: `iris-box init --driver vm` 뒤 `iris-box up`',
    'vm 방식은 직접 선택해야 사용됩니다: `iris-box init --driver vm` 뒤 `iris-box up`',
  ],
  [
    '[불가] VM: vm 드라이버는 이 환경(freebsd x64)을 아직 지원하지 않습니다.',
    '[실패] VM: vm 방식은 이 환경(freebsd x64)을 아직 지원하지 않습니다.',
  ],
  [
    'Iris-EX 0.3.0 을 받습니다: https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.3.0/Iris-EX.apk',
    'Iris-EX 0.3.0을 다운로드합니다: https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.3.0/Iris-EX.apk',
  ],
  [
    '오류: 내려받지 못했습니다 (github.com, HTTP 404). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>',
    '오류: 다운로드하지 못했습니다 (github.com, HTTP 404). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>',
  ],
  [
    '켰습니다. 부팅에는 보통 10초에서 1분쯤 걸립니다. `iris-box status` 로 확인하세요.',
    '시작했습니다. 부팅에는 보통 10초에서 1분쯤 걸립니다. `iris-box status`로 확인하세요.',
  ],
  [
    '오류: 토큰을 컨테이너에 넣지 못했습니다.',
    '오류: 토큰을 컨테이너에 전달하지 못했습니다.',
  ],
  [
    '[불가] Docker: docker 에 접속하지 못했습니다 (Cannot connect to the Docker daemon). Docker 가 켜져 있는지, 내 계정이 docker 그룹에 있는지 확인하세요.',
    '[실패] Docker: docker에 접속하지 못했습니다 (Cannot connect to the Docker daemon). Docker가 실행 중인지, 현재 계정이 docker 그룹에 있는지 확인하세요.',
  ],
  [
    '주의: IRIS_BOX_BIND=0.0.0.0 — Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰 하나만 막고 있습니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1 로 되돌리세요.',
    '주의: IRIS_BOX_BIND=0.0.0.0 설정 때문에 Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰만으로 보호됩니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1로 되돌리세요.',
  ],
  [
    '[주의] 열린 주소: IRIS_BOX_BIND=0.0.0.0 — Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰 하나만 막고 있습니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1 로 되돌리세요.',
    '[주의] 열린 주소: IRIS_BOX_BIND=0.0.0.0 설정 때문에 Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰만으로 보호됩니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1로 되돌리세요.',
  ],
  [
    '[확인] 포트 (Iris-EX): 처음 켤 때 0.0.0.0 의 빈 포트를 골라 설정에 적습니다.',
    '[정상] 포트 (Iris-EX): 처음 시작할 때 0.0.0.0의 빈 포트를 선택해 설정에 저장합니다.',
  ],
  [
    '안드로이드에 종료를 요청하지 못해 docker 로 끕니다 (약 10초).',
    '안드로이드에 종료를 요청하지 못해 docker로 중지합니다 (약 10초).',
  ],
  ['컨테이너: 꺼짐', '컨테이너: 중지됨'],
  [
    'Iris-EX 주소: http://127.0.0.1:3000 (자동으로 고른 포트)',
    'Iris-EX 주소: http://127.0.0.1:3000 (자동 선택된 포트)',
  ],
  ['컨테이너: 켜짐', '컨테이너: 실행 중'],
  [
    '카카오톡: 설치 안 됨 — iris-box install-kakao <apk>',
    '카카오톡: 미설치 (iris-box install-kakao <apk>로 설치)',
  ],
  ['카카오톡 DB: 없음 (로그인 전)', '카카오톡 DB: 없음 (로그인 필요)'],
  [
    '오류: 컨테이너가 꺼져 있습니다. `iris-box up` 으로 켜세요.',
    '오류: 컨테이너가 중지되어 있습니다. `iris-box up`으로 시작하세요.',
  ],
  ['Iris-EX 를 다시 시작했습니다.', 'Iris-EX를 다시 시작했습니다.'],
  [
    '데이터가 바뀌지 않게 컨테이너를 잠시 끕니다.',
    '데이터가 바뀌지 않게 컨테이너를 잠시 중지합니다.',
  ],
  [
    '오류: 백업할 데이터 볼륨(iris-box_android-data)이 없습니다. `iris-box up` 으로 한 번 켠 뒤에 백업하세요.',
    '오류: 백업할 데이터 볼륨(iris-box_android-data)이 없습니다. `iris-box up`으로 한 번 시작한 뒤에 백업하세요.',
  ],
  [
    '오류: 지금 있는 안드로이드 데이터(로그인 포함)를 모두 지우고 백업으로 바꿉니다. 계속하려면 --yes 를 붙이세요.',
    '오류: 현재 안드로이드 데이터(로그인 포함)를 모두 삭제하고 백업으로 교체합니다. 계속하려면 --yes를 붙이세요.',
  ],
  [
    '오류: 이 파일은 Iris-Box direct 드라이버의 백업이 아닙니다: 파일이 너무 짧습니다',
    '오류: 이 파일은 Iris-Box direct 방식의 백업이 아닙니다: 파일이 너무 짧습니다',
  ],
  [
    'VM 을 켰습니다. 처음에는 안드로이드 이미지를 받느라 수 분 걸립니다. `iris-box status` 로 확인하세요.',
    'VM을 시작했습니다. 처음에는 안드로이드 이미지를 다운로드하느라 몇 분 걸립니다. `iris-box status`로 확인하세요.',
  ],
  ['이미 켜져 있습니다.', '이미 실행 중입니다.'],
  [
    '[확인] 포트 (Iris-EX): 127.0.0.1:3000 (자동으로 고른 포트)',
    '[정상] 포트 (Iris-EX): 127.0.0.1:3000 (자동 선택된 포트)',
  ],
  [
    '오류: 이 컴퓨터에서는 vm 드라이버로 실행할 수 없습니다. 위 항목을 해결하세요.',
    '오류: 이 컴퓨터에서는 vm 방식으로 실행할 수 없습니다. 위 항목을 해결하세요.',
  ],
  ['VM: 켜짐', 'VM: 실행 중'],
  [
    '상태: 안드로이드 이미지를 받는 중 (redroid/redroid:14.0.0-latest) — 처음 한 번, 수 분 걸립니다',
    '상태: 안드로이드 이미지를 다운로드하는 중 (redroid/redroid:14.0.0-latest). 처음 한 번만 하며 몇 분 걸립니다',
  ],
  ['VM: 꺼짐', 'VM: 중지됨'],
  ['VM 을 껐습니다.', 'VM을 중지했습니다.'],
  [
    '오류: vm 드라이버 시제품에는 아직 대화형 셸이 없습니다. 명령을 파이프로 넘기세요. 예: echo "getprop ro.product.model" | iris-box shell',
    '오류: vm 방식 시제품에는 아직 대화형 셸이 없습니다. 명령을 파이프로 전달하세요. 예: echo "getprop ro.product.model" | iris-box shell',
  ],
  [
    'Iris-EX APK 를 바꿨습니다: <base>/home/Iris-EX.apk',
    'Iris-EX APK를 교체했습니다: <base>/home/Iris-EX.apk',
  ],
  [
    '이미지는 VM 이 켜질 때 그 안에서 만듭니다. `iris-box restart` 를 하면 반영됩니다.',
    '이미지는 VM이 시작될 때 그 안에서 만듭니다. `iris-box restart`를 하면 반영됩니다.',
  ],
  [
    '받아 둔 Iris-EX APK 를 지웠습니다. 다음에 켤 때 고정한 판을 받습니다.',
    '다운로드한 Iris-EX APK를 삭제했습니다. 다음에 시작할 때 고정 버전을 다운로드합니다.',
  ],
  [
    '오류: 백업할 데이터 디스크(data.qcow2)가 없습니다. `iris-box up` 으로 한 번 켠 뒤에 백업하세요.',
    '오류: 백업할 데이터 디스크(data.qcow2)가 없습니다. `iris-box up`으로 한 번 시작한 뒤에 백업하세요.',
  ],
  [
    '오류: 되돌릴 백업 파일을 지정하세요.',
    '오류: 복원할 백업 파일을 지정하세요.',
  ],
  [
    'VM 을 다시 켰습니다. `iris-box status` 로 확인하세요.',
    'VM을 다시 시작했습니다. `iris-box status`로 확인하세요.',
  ],
]);
const polishText = (text: string): string =>
  text
    .split('\n')
    .map((line) => COPY_LINES.get(line) ?? line)
    .join('\n');
/** logs 는 로그가 없을 때의 안내를 안드로이드 안의 셸 명령(echo)에 넣어 보낸다 — 그 글도 같이 다듬었다 */
const OLD_NO_LOG =
  '아직 Iris-EX 로그가 없습니다 (카카오톡 설치·로그인 뒤에 Iris-EX 가 뜹니다).';
const NEW_NO_LOG =
  '아직 Iris-EX 로그가 없습니다 (카카오톡 설치·로그인 후에 Iris-EX가 시작됩니다).';
const polished = (o: Outcome): Outcome => ({
  ...o,
  out: o.out.map(polishText),
  err: o.err.map(polishText),
  calls: (o.calls as { args?: string[] }[]).map((c) =>
    c.args
      ? { ...c, args: c.args.map((a) => a.replace(OLD_NO_LOG, NEW_NO_LOG)) }
      : c
  ) as Outcome['calls'],
});

function compare(actual: Outcome[], expected: Outcome[]): void {
  assert.equal(actual.length, expected.length);
  for (const [i, want] of expected.entries())
    assert.deepEqual(actual[i], want, want.name);
}

it('새 CLI: 기록과 같다 — 종료 코드, 표준 출력·오류, docker·QEMU 인자, 만든 파일 (일부러 바꾼 것만 다름)', async () => {
  const expected = golden.outcomes.map((o) =>
    polished((CHANGES[o.name] ?? ((x) => x))(o))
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
  // 다듬은 글의 표: 옛 줄과 새 줄이 정말 다르고, 옛 줄은 기록(이나 일부러 바꾼 것)에 실제로 나온다
  const before = new Set(
    golden.outcomes
      .map((o) => (CHANGES[o.name] ?? ((x) => x))(o))
      .flatMap((o) => [...o.out, ...o.err])
      .flatMap((text) => text.split('\n'))
  );
  for (const [old, now] of COPY_LINES) {
    assert.notEqual(old, now);
    assert.ok(before.has(old), old);
  }
  for (const line of [
    NEW_BUILD_LINE,
    NEW_LOGS_LINE,
    NEW_BACKUP_LINE,
    SCREEN_LINE,
    TCP_CONTROL_LINE,
    UPDATE_IRIS_LINE,
  ])
    assert.ok(HELP.includes(polishText(line)), line);
  assert.ok(golden.outcomes[0]!.out[0]!.includes(OLD_BUILD_LINE));
});

it.runIf(legacyAvailable())(
  '옛 CLI(lib/cli.mjs): 같은 대본이 기록과 같다 — 기록이 옛 CLI 에서 나왔음을 확인',
  async () => {
    compare(await runAll(legacyMain), golden.outcomes);
  }
);
