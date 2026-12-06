// iris-box 명령 로직. 바깥(자식 프로세스·네트워크·표준 출력)은 주입받은 sys 로만 건드린다 (lib/system.mjs).
// 지금 있는 명령은 "direct 드라이버" 시제품이다: 호스트 Linux 커널에 binder 가 있을 때 docker 로 redroid 를 직접 띄운다.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { checkHost, formatChecks } from './doctor.mjs';
import { chooseDriver, recommendDriver, takeDriverFlag } from './driver.mjs';
import { parseEnv, serializeEnv } from './envfile.mjs';
import { CliError } from './errors.mjs';
import { runMcp } from './mcp/command.mjs';
import { vmCommands } from './vm/commands.mjs';
import { createVmDriver } from './vm/driver.mjs';

export const IRIS_EX_RELEASE = 'https://github.com/delivery-junior/Iris-EX/releases/latest/download/Iris-EX.apk';
const VOLUME = 'iris-box_android-data';
// backup/restore 의 도우미 컨테이너. 태그가 아니라 digest(여러 CPU 구조를 담은 목록의 digest)로 고정한다.
// Dependabot 은 코드 안의 문자열을 따라가지 못하므로 손으로 올린다 — 방법은 docs/DESIGN.md 의 "5. 데이터는 named volume 하나".
export const HELPER_IMAGE = 'busybox:1.38.0@sha256:a46257e06c82ad85242d0d38077d0a52d9896389ca60a1a59d3463db586e5fa4';
// 안드로이드 init 은 docker 의 종료 신호(SIGTERM)를 무시한다. 그래서 끄기 전에 안드로이드에게 직접 종료를 요청하고,
// docker stop 이 먼저 시작되도록(그래야 restart 정책이 다시 켜지 않는다) 컨테이너 안에서 잠깐 기다렸다가 요청한다.
const SHUTDOWN_REQUEST = 'sleep 2; setprop sys.powerctl shutdown';
// 정상 종료를 기다리는 최대 시간(초). 넘으면 docker 가 강제로 끝낸다.
const SHUTDOWN_TIMEOUT_S = '30';
const KAKAO_PACKAGE = 'com.kakao.talk';
const IRIS_LOG = '/data/iris-ex/iris.log';
// `up` 직후 토큰을 넣을 때: 0.5초 간격으로 최대 30초.
const TOKEN_PUT_ATTEMPTS = 60;
const TOKEN_PUT_INTERVAL_MS = 500;

export const HELP = `Iris-Box — 카카오톡 봇 환경(안드로이드 + Iris-EX)을 명령 하나로
시제품: 아래 명령은 binder 가 있는 Linux 호스트용입니다. 확인된 범위는 docs/VERIFICATION.md 에 있습니다.

  iris-box doctor                이 컴퓨터에서 돌릴 수 있는지 확인
  iris-box init                  설정과 접속 토큰 만들기 (~/.iris-box)
  iris-box build [Iris-EX.apk]   이미지 만들기 (APK 를 주지 않으면 최신 릴리스를 받음)
  iris-box up | down | restart   안드로이드 컨테이너 켜기 / 끄기 / 다시 켜기
  iris-box status                부팅·카카오톡·Iris-EX 상태
  iris-box install-kakao <apk…>  카카오톡 APK 설치 (여러 파일이면 분할 APK 로 설치)
  iris-box open                  대시보드 주소 보기
  iris-box token                 접속 토큰 보기
  iris-box logs [--android]      Iris-EX 로그 (--android 는 logcat)
  iris-box shell                 안드로이드 root 셸
  iris-box iris-restart          Iris-EX 만 다시 시작
  iris-box backup <파일.tar>     로그인 상태 포함 전체 백업 (컨테이너를 잠시 끕니다)
  iris-box restore <파일.tar>    백업 되돌리기 (지금 데이터는 지워집니다)
  iris-box bot <폴더>            이 환경에 연결된 봇 프로젝트 만들기 (create-node-iris-app)
  iris-box mcp [옵션]            AI 도구용 MCP 서버 (stdio, 기본 읽기 전용 — iris-box mcp --help)

  --driver direct|vm             실행 방식. direct(기본): 이 컴퓨터의 Docker 로 바로 · vm(시제품): 작은 Linux VM 을 QEMU 로 띄워 그 안에서.
                                 iris-box init --driver vm 으로 정해 두거나 환경변수 IRIS_BOX_DRIVER 로 줄 수 있습니다.
`;

function fail(message) {
  throw new CliError(message);
}

/** 설정 폴더. IRIS_BOX_HOME 이 있으면 그것, 없으면 홈 폴더 아래 .iris-box */
export function resolveHome(env) {
  return env.IRIS_BOX_HOME || join(env.HOME || env.USERPROFILE || '.', '.iris-box');
}

/** 이 컴퓨터에서 Iris-EX 에 접속할 주소. 모든 인터페이스(0.0.0.0)에 열었어도 접속은 127.0.0.1 로 안내한다. */
export function endpoint(env) {
  const bind = env.IRIS_BOX_BIND || '127.0.0.1';
  return { host: bind === '0.0.0.0' ? '127.0.0.1' : bind, port: env.IRIS_BOX_PORT || '3000' };
}

function context(sys, yes) {
  const home = resolveHome(sys.env);
  const envFile = join(home, '.env');
  const composeFile = join(sys.root, 'compose.yaml');

  const ctx = {
    sys,
    yes,
    home,
    envFile,
    endpoint,
    imageDir: join(sys.root, 'image'),
    vm: createVmDriver(sys, home, { irisRelease: IRIS_EX_RELEASE, endpoint }),
    /** 설정이 있으면 읽고 없으면 빈 값 (init 전에도 되는 명령용) */
    peekEnv: () => (existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}),
    loadEnv() {
      if (!existsSync(envFile)) fail('설정이 없습니다. 먼저 `iris-box init` 을 실행하세요.');
      return parseEnv(readFileSync(envFile, 'utf8'));
    },
    compose: (args) => sys.run('docker', ['compose', '-f', composeFile, '--env-file', envFile, ...args]),
    containerName: (env) => env.IRIS_BOX_NAME || 'iris-box',
    android: (env, shellCommand) => sys.capture('docker', ['exec', ctx.containerName(env), '/system/bin/sh', '-c', shellCommand]),
    requireRunning(env) {
      if (!ctx.isRunning(env)) fail('컨테이너가 꺼져 있습니다. `iris-box up` 으로 켜세요.');
    },
    isRunning(env) {
      const r = sys.capture('docker', ['inspect', '-f', '{{.State.Running}}', ctx.containerName(env)]);
      return r.ok && r.out === 'true';
    },
    /**
     * 안드로이드를 정상 종료(/data 를 정리하고 내림)시키며 끈다. 요청을 넣지 못하면 그냥 docker 로 끈다.
     * 켜져 있지 않으면 compose stop 만 한다 (없는 컨테이너도 오류가 아님).
     */
    stopCleanly(env) {
      if (!ctx.isRunning(env)) return ctx.compose(['stop']);
      const req = sys.capture('docker', ['exec', '-d', ctx.containerName(env), '/system/bin/sh', '-c', SHUTDOWN_REQUEST]);
      if (!req.ok) {
        sys.err('안드로이드에 종료를 요청하지 못해 docker 로 끕니다 (약 10초).');
        return ctx.compose(['stop']);
      }
      sys.out(`안드로이드를 정상 종료합니다 (최대 ${SHUTDOWN_TIMEOUT_S}초).`);
      return ctx.compose(['stop', '-t', SHUTDOWN_TIMEOUT_S]);
    },
  };
  return ctx;
}

const commands = {
  /** 두 드라이버를 모두 점검하고 어느 쪽을 쓸 수 있는지 알려 준다. 둘 다 안 되면 1. */
  async doctor({ sys, vm, peekEnv }) {
    const direct = checkHost(sys);
    const viaVm = vm.detect(peekEnv());
    const pick = recommendDriver({ direct, vm: viaVm });
    sys.out('■ direct 드라이버 — 이 컴퓨터의 Docker 로 안드로이드 컨테이너를 바로 실행');
    sys.out(formatChecks(direct));
    sys.out('\n■ vm 드라이버 (시제품) — 작은 Linux VM 을 QEMU 로 띄워 그 안에서 실행');
    sys.out(formatChecks(viaVm));
    sys.out(`\n권장: ${pick.driver ?? '없음'} — ${pick.reason}`);
    if (pick.driver === 'vm') sys.out('vm 드라이버는 직접 골라야 켜집니다: `iris-box init --driver vm` 뒤 `iris-box up`');
    return pick.driver ? 0 : 1;
  },

  async init({ sys, home, envFile, driverFlag }) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
    // `iris-box init --driver vm` 처럼 고르면 설정에 남겨 다음 명령부터 그 드라이버를 쓴다.
    if (driverFlag) env.IRIS_BOX_DRIVER = driverFlag;
    env.IRIS_BOX_IMAGE ||= 'iris-box:local';
    env.IRIS_BOX_NAME ||= 'iris-box';
    env.IRIS_BOX_BIND ||= '127.0.0.1';
    env.IRIS_BOX_PORT ||= '3000';
    env.IRIS_BOX_MEMORY ||= '4g';
    const created = !env.IRIS_TOKEN;
    env.IRIS_TOKEN ||= randomBytes(32).toString('hex');
    writeFileSync(envFile, serializeEnv(env), { mode: 0o600 });
    sys.out(`설정: ${envFile}`);
    sys.out(created ? '접속 토큰을 새로 만들었습니다 (`iris-box token` 으로 확인).' : '기존 접속 토큰을 유지했습니다.');
    sys.out('다음: `iris-box doctor` → `iris-box build` → `iris-box up`');
    return 0;
  },

  async build({ sys, loadEnv, imageDir }, apkArg) {
    const env = loadEnv();
    const target = join(imageDir, 'Iris-EX.apk');
    if (apkArg) {
      if (!existsSync(apkArg)) fail(`파일이 없습니다: ${apkArg}`);
      writeFileSync(target, readFileSync(apkArg));
    } else {
      sys.out(`Iris-EX 최신 릴리스를 받습니다: ${IRIS_EX_RELEASE}`);
      const res = await sys.fetch(IRIS_EX_RELEASE, { redirect: 'follow' });
      if (!res.ok) fail(`내려받지 못했습니다 (HTTP ${res.status}). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>`);
      writeFileSync(target, Buffer.from(await res.arrayBuffer()));
    }
    return sys.run('docker', ['build', '-t', env.IRIS_BOX_IMAGE || 'iris-box:local', imageDir]);
  },

  async up({ sys, loadEnv, compose, containerName }) {
    const env = loadEnv();
    if (!env.IRIS_TOKEN) fail('설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.');
    const checks = checkHost(sys);
    if (checks.some((c) => c.level === 'fail')) {
      sys.out(formatChecks(checks));
      fail('이 컴퓨터에서는 아직 실행할 수 없습니다. 위 항목을 해결하세요.');
    }
    if (compose(['up', '-d']) !== 0) return 1;
    // Iris-EX 가 읽을 환경 파일을 넣는다 (토큰). 컨테이너 안의 /data 는 볼륨이라 남는다.
    // 컨테이너가 막 켜진 직후에는 안드로이드가 /system/bin/sh 를 실행할 준비(apex 마운트)를 마치지 않아
    // `exec … no such file or directory` 로 실패한다 (redroid 14 에서 약 0.3초). 될 때까지 잠깐씩 다시 해 본다.
    let put;
    for (let attempt = 0; attempt < TOKEN_PUT_ATTEMPTS; attempt++) {
      if (attempt > 0) await sys.sleep(TOKEN_PUT_INTERVAL_MS);
      put = sys.capture(
        'docker',
        ['exec', '-i', containerName(env), '/system/bin/sh', '-c', 'mkdir -p /data/iris-ex && chmod 700 /data/iris-ex && cat > /data/iris-ex/env && chmod 600 /data/iris-ex/env'],
        { input: `IRIS_TOKEN=${env.IRIS_TOKEN}\n` }
      );
      if (put.ok) break;
    }
    if (!put.ok) fail(`토큰을 컨테이너에 넣지 못했습니다${put.err ? `: ${put.err.split('\n')[0]}` : '.'}`);
    sys.out('켰습니다. 부팅에는 보통 10초에서 1분쯤 걸립니다. `iris-box status` 로 확인하세요.');
    return 0;
  },

  async down({ loadEnv, stopCleanly }) {
    return stopCleanly(loadEnv());
  },

  async restart({ loadEnv, compose, stopCleanly }) {
    const env = loadEnv();
    const code = stopCleanly(env);
    return code === 0 ? compose(['start']) : code;
  },

  async status({ sys, loadEnv, android, isRunning }) {
    const env = loadEnv();
    if (!isRunning(env)) {
      sys.out('컨테이너: 꺼짐');
      return 0;
    }
    const booted = android(env, 'getprop sys.boot_completed').out === '1';
    const kakao = android(env, 'dumpsys package com.kakao.talk | grep -m1 versionName').out.replace(/^\s*versionName=/, '');
    // grep -c 는 개수를 찍는다. 명령이 실패해 출력이 비었을 때 "있음"으로 잘못 읽지 않도록 숫자로 판단한다.
    const loggedIn = Number(android(env, 'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db').out) > 0;
    sys.out('컨테이너: 켜짐');
    sys.out(`안드로이드 부팅: ${booted ? '완료' : '진행 중'}`);
    sys.out(`카카오톡: ${kakao ? `설치됨 (${kakao})` : '설치 안 됨 — iris-box install-kakao <apk>'}`);
    sys.out(`카카오톡 DB: ${loggedIn ? '있음' : '없음 (로그인 전)'}`);
    const { host, port } = endpoint(env);
    let iris = '응답 없음';
    try {
      const res = await sys.fetch(`http://${host}:${port}/ex/info`, {
        headers: { Authorization: `Bearer ${env.IRIS_TOKEN}` },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const info = await res.json();
        iris = `${info.name} ${info.version} · 감지 방식 ${info.realtime?.mode}`;
      } else {
        iris = `HTTP ${res.status}`;
      }
    } catch {
      // 카카오톡 로그인 전에는 Iris-EX 가 기다리는 중이라 응답이 없다.
    }
    sys.out(`Iris-EX: ${iris}`);
    return 0;
  },

  async 'install-kakao'({ sys, loadEnv, android, containerName, requireRunning }, ...files) {
    const env = loadEnv();
    if (files.length === 0) fail('카카오톡 APK 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk');
    for (const f of files) if (!existsSync(f)) fail(`파일이 없습니다: ${f}`);
    requireRunning(env);
    const pipeInto = (file, shellCommand) =>
      sys.pipeFile(file, 'docker', ['exec', '-i', containerName(env), '/system/bin/sh', '-c', shellCommand]);

    if (files.length === 1) {
      const code = await pipeInto(files[0], `pm install -r -S ${statSync(files[0]).size}`);
      if (code !== 0) fail('설치에 실패했습니다.');
    } else {
      const total = files.reduce((n, f) => n + statSync(f).size, 0);
      const created = android(env, `pm install-create -r -S ${total}`);
      const session = /\[(\d+)\]/.exec(created.out)?.[1];
      if (!session) fail(`설치 세션을 만들지 못했습니다: ${created.out || created.err}`);
      for (const [i, f] of files.entries()) {
        const code = await pipeInto(f, `pm install-write -S ${statSync(f).size} ${session} part${i}.apk -`);
        if (code !== 0) fail(`${f} 를 올리지 못했습니다.`);
      }
      const commit = android(env, `pm install-commit ${session}`);
      if (!commit.ok) fail(`설치에 실패했습니다: ${commit.out || commit.err}`);
    }
    // 설치는 성공했어도 다른 앱의 APK 였을 수 있다.
    if (!android(env, `pm list packages ${KAKAO_PACKAGE}`).out.split('\n').includes(`package:${KAKAO_PACKAGE}`)) {
      fail(`APK 는 설치됐지만 카카오톡(${KAKAO_PACKAGE})이 아닙니다. 파일을 확인하세요.`);
    }
    sys.out('카카오톡을 설치했습니다. 화면에서 로그인하세요 — 반드시 "서브로 사용하기"(보조 기기)를 고르세요.');
    sys.out('그 선택지가 보이지 않으면 로그인하지 말고 멈추세요. 휴대폰의 카카오톡이 로그아웃될 수 있습니다.');
    return 0;
  },

  async open({ sys, loadEnv }) {
    const { host, port } = endpoint(loadEnv());
    sys.out(`대시보드: http://${host}:${port}/dashboard`);
    sys.out('처음 열면 토큰을 묻습니다. `iris-box token` 의 값을 넣으세요.');
    return 0;
  },

  async token({ sys, loadEnv }) {
    const env = loadEnv();
    if (!env.IRIS_TOKEN) fail('설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.');
    sys.out(env.IRIS_TOKEN);
    return 0;
  },

  async logs({ sys, loadEnv, containerName, requireRunning }, flag) {
    const env = loadEnv();
    requireRunning(env);
    // Iris-EX 는 카카오톡 DB 가 생긴 뒤에야 뜨므로, 그 전에는 로그 파일이 없다.
    const cmd = flag === '--android'
      ? 'logcat -d -t 300'
      : `if [ -f ${IRIS_LOG} ]; then tail -n 200 ${IRIS_LOG}; else echo "아직 Iris-EX 로그가 없습니다 (카카오톡 설치·로그인 뒤에 Iris-EX 가 뜹니다)."; fi`;
    return sys.run('docker', ['exec', containerName(env), '/system/bin/sh', '-c', cmd]);
  },

  async shell({ sys, loadEnv, containerName, requireRunning }) {
    const env = loadEnv();
    requireRunning(env);
    // 터미널이 아닐 때(파이프, ssh 명령)는 -t 를 빼야 docker 가 "the input device is not a TTY" 로 거절하지 않는다.
    return sys.run('docker', ['exec', sys.isTTY ? '-it' : '-i', containerName(env), '/system/bin/sh']);
  },

  async 'iris-restart'({ sys, loadEnv, android, requireRunning }) {
    const env = loadEnv();
    requireRunning(env);
    const r = android(env, 'setprop ctl.restart iris-ex');
    if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    sys.out('Iris-EX 를 다시 시작했습니다.');
    return 0;
  },

  async backup({ sys, loadEnv, compose, isRunning, stopCleanly }, file) {
    const env = loadEnv();
    if (!file) fail('백업 파일 이름을 지정하세요. 예: iris-box backup iris-box-backup.tar');
    const out = resolve(file);
    if (existsSync(out)) fail(`이미 있는 파일입니다: ${out}`);
    // 볼륨이 없을 때 docker run -v 는 빈 볼륨을 새로 만든다. 빈 백업을 만들고, Compose 가 만들지 않은 볼륨을 남기지 않게 먼저 확인한다.
    if (!sys.capture('docker', ['volume', 'inspect', VOLUME]).ok) {
      fail(`백업할 데이터 볼륨(${VOLUME})이 없습니다. \`iris-box up\` 으로 한 번 켠 뒤에 백업하세요.`);
    }
    const wasRunning = isRunning(env);
    if (wasRunning) {
      sys.out('데이터가 바뀌지 않게 컨테이너를 잠시 끕니다.');
      stopCleanly(env);
      // 끄지 못한 채 묶으면 안드로이드가 쓰고 있는 /data 를 담게 된다(깨진 백업). 묶지 않고 멈춘다 — 컨테이너는 켜진 그대로.
      if (isRunning(env)) {
        fail('컨테이너를 끄지 못해 백업하지 않았습니다 (켜진 채로 묶으면 깨진 백업이 됩니다). `iris-box down` 으로 끈 뒤 다시 시도하세요.');
      }
    }
    // 백업에는 로그인 정보가 들어 있다. 만든 사람만 읽게(600) 하고, root 가 아니라 실행한 사용자의 파일로 둔다.
    // 파일 이름·소유자는 셸 문자열에 끼워 넣지 않고 인자($1, $2)로 넘긴다.
    const code = sys.run('docker', [
      'run', '--rm', '-v', `${VOLUME}:/data:ro`, '-v', `${dirname(out)}:/backup`, HELPER_IMAGE, 'sh', '-c',
      'umask 077 && tar -cpf "/backup/$1" --numeric-owner -C /data . && chown "$2" "/backup/$1"', 'sh', basename(out), sys.owner,
    ]);
    if (wasRunning) compose(['start']);
    if (code !== 0) fail('백업에 실패했습니다.');
    sys.out(`백업: ${out}`);
    sys.out('이 파일에는 카카오톡 로그인 정보가 그대로 들어 있습니다. 안전한 곳에 두세요.');
    return 0;
  },

  async restore({ sys, yes, loadEnv, compose }, file) {
    loadEnv();
    if (!file || !existsSync(file)) fail('되돌릴 백업 파일을 지정하세요.');
    if (!yes) {
      fail('지금 있는 안드로이드 데이터(로그인 포함)를 모두 지우고 백업으로 바꿉니다. 계속하려면 --yes 를 붙이세요.');
    }
    const src = resolve(file);
    compose(['stop']);
    // 볼륨이 없으면(지운 뒤, 새 컴퓨터) 아래 docker run -v 가 라벨 없는 볼륨을 만들고, 그 뒤로 Compose 가 켤 때마다
    // "volume … already exists but was not created by Docker Compose" 경고를 낸다. Compose 로 먼저 만들어 둔다
    // (이미 있으면 아무것도 바꾸지 않는다). 이미지가 없으면 여기서 실패하므로 데이터를 지우기 전에 멈춘다.
    if (compose(['create']) !== 0) {
      fail('컨테이너와 볼륨을 만들지 못했습니다. 이미지가 없으면 `iris-box build` 를 먼저 실행하세요. 데이터는 그대로입니다.');
    }
    // 파일 이름은 셸 문자열에 끼워 넣지 않고 인자($1)로 넘긴다 (이름에 따옴표·$ 가 있어도 명령으로 해석되지 않게).
    const code = sys.run('docker', [
      'run', '--rm', '-v', `${VOLUME}:/data`, '-v', `${dirname(src)}:/backup:ro`, HELPER_IMAGE, 'sh', '-c',
      'find /data -mindepth 1 -delete && tar -xpf "/backup/$1" --numeric-owner -C /data', 'sh', basename(src),
    ]);
    if (code !== 0) fail('되돌리지 못했습니다. 컨테이너는 꺼 둔 상태입니다.');
    // 컨테이너를 지운 뒤(새 컴퓨터, 볼륨만 남은 경우)에도 되돌릴 수 있게 start 가 아니라 up 으로 켠다.
    if (compose(['up', '-d']) !== 0) fail('데이터는 되돌렸지만 컨테이너를 켜지 못했습니다. `iris-box up` 을 실행해 보세요.');
    sys.out('되돌렸습니다. `iris-box status` 로 확인하세요.');
    return 0;
  },

  async bot({ sys, loadEnv }, dir) {
    const env = loadEnv();
    if (!dir) fail('봇 프로젝트를 만들 폴더 이름을 지정하세요. 예: iris-box bot my-bot');
    const code = sys.run('npx', ['--yes', '@delivery-junior/create-node-iris-app@latest', dir], { shell: sys.platform === 'win32' });
    if (code !== 0) return code;
    const { host, port } = endpoint(env);
    sys.out(`\n이 환경의 Iris-EX 주소: ${host}:${port}`);
    sys.out('봇의 .env 에 IRIS_URL 과 IRIS_TOKEN(`iris-box token`)을 넣으세요.');
    return 0;
  },

  mcp: (ctx, ...args) => runMcp(ctx, args),
};

/**
 * 명령을 실행하고 종료 코드를 돌려준다.
 * @param {string[]} argv `process.argv.slice(2)`
 * @param {ReturnType<typeof import('./system.mjs').createSystem>} sys
 * @returns {Promise<number>}
 */
export async function main(argv, sys) {
  const yes = argv.includes('--yes');
  let name, args, driverFlag;
  try {
    const rest = argv.filter((a) => a !== '--yes');
    // mcp 는 드라이버와 상관없는 명령이고 자기 옵션을 스스로 읽는다. 그 인자는 건드리지 않고 그대로 넘긴다.
    const taken = rest[0] === 'mcp' ? { driver: null, rest } : takeDriverFlag(rest);
    driverFlag = taken.driver;
    [name, ...args] = taken.rest;
  } catch (e) {
    sys.err(`오류: ${e.message}`);
    return 1;
  }
  if (!name || name === 'help' || name === '--help' || name === '-h') {
    sys.out(HELP);
    return 0;
  }
  if (!Object.hasOwn(commands, name)) {
    sys.err(`모르는 명령입니다: ${name}\n`);
    sys.out(HELP);
    return 1;
  }
  try {
    const ctx = { ...context(sys, yes), driverFlag };
    // vm 드라이버를 골랐고 그 드라이버에 같은 이름의 명령이 있으면 그쪽으로 보낸다. 나머지(init, token, mcp …)는 공통이다.
    if (chooseDriver(driverFlag, sys.env, ctx.peekEnv()) === 'vm' && Object.hasOwn(vmCommands, name)) {
      return await vmCommands[name]({ ...ctx, driver: ctx.vm }, ...args);
    }
    return await commands[name](ctx, ...args);
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    sys.err(`오류: ${e.message}`);
    return 1;
  }
}
