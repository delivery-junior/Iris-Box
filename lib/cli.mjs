// iris-box 명령 로직. 바깥(자식 프로세스·네트워크·표준 출력)은 주입받은 sys 로만 건드린다 (lib/system.mjs).
// 지금 있는 명령은 "direct 드라이버" 시제품이다: 호스트 Linux 커널에 binder 가 있을 때 docker 로 redroid 를 직접 띄운다.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { checkHost, formatChecks } from './doctor.mjs';
import { parseEnv, serializeEnv } from './envfile.mjs';
import { CliError } from './errors.mjs';
import { runMcp } from './mcp/command.mjs';

export const IRIS_EX_RELEASE = 'https://github.com/delivery-junior/Iris-EX/releases/latest/download/Iris-EX.apk';
const VOLUME = 'iris-box_android-data';

export const HELP = `Iris-Box — 카카오톡 봇 환경(안드로이드 + Iris-EX)을 명령 하나로
설계 단계: 아래 명령은 Linux 호스트용 시제품이고 실제 환경에서는 아직 확인하지 않았습니다.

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
    imageDir: join(sys.root, 'image'),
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
  };
  return ctx;
}

const commands = {
  async doctor({ sys }) {
    const checks = checkHost(sys);
    sys.out(formatChecks(checks));
    return checks.some((c) => c.level === 'fail') ? 1 : 0;
  },

  async init({ sys, home, envFile }) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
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
    const put = sys.capture(
      'docker',
      ['exec', '-i', containerName(env), '/system/bin/sh', '-c', 'mkdir -p /data/iris-ex && chmod 700 /data/iris-ex && cat > /data/iris-ex/env && chmod 600 /data/iris-ex/env'],
      { input: `IRIS_TOKEN=${env.IRIS_TOKEN}\n` }
    );
    if (!put.ok) fail('토큰을 컨테이너에 넣지 못했습니다.');
    sys.out('켰습니다. 부팅에 1~2분 걸립니다. `iris-box status` 로 확인하세요.');
    return 0;
  },

  async down({ loadEnv, compose }) {
    loadEnv();
    return compose(['stop']);
  },

  async restart({ loadEnv, compose }) {
    loadEnv();
    return compose(['restart']);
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
    const cmd = flag === '--android' ? 'logcat -d -t 300' : 'tail -n 200 /data/iris-ex/iris.log';
    return sys.run('docker', ['exec', containerName(env), '/system/bin/sh', '-c', cmd]);
  },

  async shell({ sys, loadEnv, containerName, requireRunning }) {
    const env = loadEnv();
    requireRunning(env);
    return sys.run('docker', ['exec', '-it', containerName(env), '/system/bin/sh']);
  },

  async 'iris-restart'({ sys, loadEnv, android, requireRunning }) {
    const env = loadEnv();
    requireRunning(env);
    const r = android(env, 'setprop ctl.restart iris-ex');
    if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    sys.out('Iris-EX 를 다시 시작했습니다.');
    return 0;
  },

  async backup({ sys, loadEnv, compose }, file) {
    loadEnv();
    if (!file) fail('백업 파일 이름을 지정하세요. 예: iris-box backup iris-box-backup.tar');
    const out = resolve(file);
    if (existsSync(out)) fail(`이미 있는 파일입니다: ${out}`);
    sys.out('데이터가 바뀌지 않게 컨테이너를 잠시 끕니다.');
    compose(['stop']);
    const code = sys.run('docker', [
      'run', '--rm', '-v', `${VOLUME}:/data:ro`, '-v', `${dirname(out)}:/backup`, 'busybox',
      'tar', '-cpf', `/backup/${basename(out)}`, '--numeric-owner', '-C', '/data', '.',
    ]);
    compose(['start']);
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
    // 파일 이름은 셸 문자열에 끼워 넣지 않고 인자($1)로 넘긴다 (이름에 따옴표·$ 가 있어도 명령으로 해석되지 않게).
    const code = sys.run('docker', [
      'run', '--rm', '-v', `${VOLUME}:/data`, '-v', `${dirname(src)}:/backup:ro`, 'busybox', 'sh', '-c',
      'find /data -mindepth 1 -delete && tar -xpf "/backup/$1" --numeric-owner -C /data', 'sh', basename(src),
    ]);
    if (code !== 0) fail('되돌리지 못했습니다. 컨테이너는 꺼 둔 상태입니다.');
    compose(['start']);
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

  mcp: (ctx, ...args) => runMcp({ ...ctx, endpoint }, args),
};

/**
 * 명령을 실행하고 종료 코드를 돌려준다.
 * @param {string[]} argv `process.argv.slice(2)`
 * @param {ReturnType<typeof import('./system.mjs').createSystem>} sys
 * @returns {Promise<number>}
 */
export async function main(argv, sys) {
  const yes = argv.includes('--yes');
  const [name, ...args] = argv.filter((a) => a !== '--yes');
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
    return await commands[name](context(sys, yes), ...args);
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    sys.err(`오류: ${e.message}`);
    return 1;
  }
}
