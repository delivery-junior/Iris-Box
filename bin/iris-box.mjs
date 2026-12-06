#!/usr/bin/env node
// iris-box — redroid + Iris-EX 를 docker 만으로 다루는 CLI. 의존성 없음 (Node 20+).
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHost, formatChecks } from '../lib/doctor.mjs';
import { parseEnv, serializeEnv } from '../lib/envfile.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOME = process.env.IRIS_BOX_HOME || join(process.env.HOME || process.env.USERPROFILE || '.', '.iris-box');
const ENV_FILE = join(HOME, '.env');
const COMPOSE = join(ROOT, 'compose.yaml');
const IRIS_EX_RELEASE = 'https://github.com/delivery-junior/Iris-EX/releases/latest/download/Iris-EX.apk';

const HELP = `iris-box — 카카오톡 봇 환경(redroid + Iris-EX)을 한 번에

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
`;

function fail(message) {
  console.error(`오류: ${message}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.error) fail(`${cmd} 를 실행하지 못했습니다: ${r.error.message}`);
  return r.status ?? 1;
}

function capture(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function loadEnv() {
  if (!existsSync(ENV_FILE)) fail('설정이 없습니다. 먼저 `iris-box init` 을 실행하세요.');
  return parseEnv(readFileSync(ENV_FILE, 'utf8'));
}

function compose(args, opts) {
  return run('docker', ['compose', '-f', COMPOSE, '--env-file', ENV_FILE, ...args], opts);
}

function containerName(env) {
  return env.IRIS_BOX_NAME || 'iris-box';
}

function android(env, shellCommand) {
  return capture('docker', ['exec', containerName(env), '/system/bin/sh', '-c', shellCommand]);
}

function requireRunning(env) {
  const r = capture('docker', ['inspect', '-f', '{{.State.Running}}', containerName(env)]);
  if (!r.ok || r.out !== 'true') fail('컨테이너가 꺼져 있습니다. `iris-box up` 으로 켜세요.');
}

const commands = {
  async doctor() {
    const checks = checkHost();
    console.log(formatChecks(checks));
    if (checks.some((c) => c.level === 'fail')) process.exit(1);
  },

  async init() {
    mkdirSync(HOME, { recursive: true, mode: 0o700 });
    const env = existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
    env.IRIS_BOX_IMAGE ||= 'iris-box:local';
    env.IRIS_BOX_NAME ||= 'iris-box';
    env.IRIS_BOX_BIND ||= '127.0.0.1';
    env.IRIS_BOX_PORT ||= '3000';
    env.IRIS_BOX_MEMORY ||= '4g';
    const created = !env.IRIS_TOKEN;
    env.IRIS_TOKEN ||= randomBytes(32).toString('hex');
    writeFileSync(ENV_FILE, serializeEnv(env), { mode: 0o600 });
    console.log(`설정: ${ENV_FILE}`);
    console.log(created ? '접속 토큰을 새로 만들었습니다 (`iris-box token` 으로 확인).' : '기존 접속 토큰을 유지했습니다.');
    console.log('다음: `iris-box doctor` → `iris-box build` → `iris-box up`');
  },

  async build(apkArg) {
    const env = loadEnv();
    const context = join(ROOT, 'image');
    const target = join(context, 'Iris-EX.apk');
    if (apkArg) {
      if (!existsSync(apkArg)) fail(`파일이 없습니다: ${apkArg}`);
      writeFileSync(target, readFileSync(apkArg));
    } else {
      console.log(`Iris-EX 최신 릴리스를 받습니다: ${IRIS_EX_RELEASE}`);
      const res = await fetch(IRIS_EX_RELEASE, { redirect: 'follow' });
      if (!res.ok) fail(`내려받지 못했습니다 (HTTP ${res.status}). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>`);
      writeFileSync(target, Buffer.from(await res.arrayBuffer()));
    }
    process.exit(run('docker', ['build', '-t', env.IRIS_BOX_IMAGE, context]));
  },

  async up() {
    const env = loadEnv();
    const checks = checkHost();
    if (checks.some((c) => c.level === 'fail')) {
      console.log(formatChecks(checks));
      fail('이 컴퓨터에서는 아직 실행할 수 없습니다. 위 항목을 해결하세요.');
    }
    if (compose(['up', '-d']) !== 0) process.exit(1);
    // Iris-EX 가 읽을 환경 파일을 넣는다 (토큰). 컨테이너 안의 /data 는 볼륨이라 남는다.
    const envText = `IRIS_TOKEN=${env.IRIS_TOKEN}\n`;
    const put = spawnSync(
      'docker',
      ['exec', '-i', containerName(env), '/system/bin/sh', '-c', 'mkdir -p /data/iris-ex && chmod 700 /data/iris-ex && cat > /data/iris-ex/env && chmod 600 /data/iris-ex/env'],
      { input: envText }
    );
    if (put.status !== 0) fail('토큰을 컨테이너에 넣지 못했습니다.');
    console.log('켰습니다. 부팅에 1~2분 걸립니다. `iris-box status` 로 확인하세요.');
  },

  async down() {
    loadEnv();
    process.exit(compose(['stop']));
  },

  async restart() {
    loadEnv();
    process.exit(compose(['restart']));
  },

  async status() {
    const env = loadEnv();
    const running = capture('docker', ['inspect', '-f', '{{.State.Running}}', containerName(env)]);
    if (!running.ok || running.out !== 'true') {
      console.log('컨테이너: 꺼짐');
      return;
    }
    const booted = android(env, 'getprop sys.boot_completed').out === '1';
    const kakao = android(env, 'dumpsys package com.kakao.talk | grep -m1 versionName').out.replace(/^\s*versionName=/, '');
    const loggedIn = android(env, 'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db').out !== '0';
    console.log(`컨테이너: 켜짐`);
    console.log(`안드로이드 부팅: ${booted ? '완료' : '진행 중'}`);
    console.log(`카카오톡: ${kakao ? `설치됨 (${kakao})` : '설치 안 됨 — iris-box install-kakao <apk>'}`);
    console.log(`카카오톡 DB: ${loggedIn ? '있음' : '없음 (로그인 전)'}`);
    const url = `http://${env.IRIS_BOX_BIND === '0.0.0.0' ? '127.0.0.1' : env.IRIS_BOX_BIND}:${env.IRIS_BOX_PORT}`;
    let iris = '응답 없음';
    try {
      const res = await fetch(`${url}/ex/info`, {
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
    console.log(`Iris-EX: ${iris}`);
  },

  async 'install-kakao'(...files) {
    const env = loadEnv();
    if (files.length === 0) fail('카카오톡 APK 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk');
    for (const f of files) if (!existsSync(f)) fail(`파일이 없습니다: ${f}`);
    requireRunning(env);
    const name = containerName(env);
    const pipeInto = (file, shellCommand) =>
      new Promise((done) => {
        const child = spawn('docker', ['exec', '-i', name, '/system/bin/sh', '-c', shellCommand], {
          stdio: ['pipe', 'inherit', 'inherit'],
        });
        createReadStream(file).pipe(child.stdin);
        child.on('close', (code) => done(code ?? 1));
      });

    if (files.length === 1) {
      const size = statSync(files[0]).size;
      const code = await pipeInto(files[0], `pm install -r -S ${size}`);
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
    console.log('카카오톡을 설치했습니다. 화면에서 로그인하세요 — 반드시 "서브로 사용하기"(보조 기기)를 고르세요.');
    console.log('그 선택지가 보이지 않으면 로그인하지 말고 멈추세요. 휴대폰의 카카오톡이 로그아웃될 수 있습니다.');
  },

  async open() {
    const env = loadEnv();
    const host = env.IRIS_BOX_BIND === '0.0.0.0' ? '127.0.0.1' : env.IRIS_BOX_BIND;
    console.log(`대시보드: http://${host}:${env.IRIS_BOX_PORT}/dashboard`);
    console.log('처음 열면 토큰을 묻습니다. `iris-box token` 의 값을 넣으세요.');
  },

  async token() {
    console.log(loadEnv().IRIS_TOKEN);
  },

  async logs(flag) {
    const env = loadEnv();
    requireRunning(env);
    const cmd = flag === '--android' ? 'logcat -d -t 300' : 'tail -n 200 /data/iris-ex/iris.log';
    process.exit(run('docker', ['exec', containerName(env), '/system/bin/sh', '-c', cmd]));
  },

  async shell() {
    const env = loadEnv();
    requireRunning(env);
    process.exit(run('docker', ['exec', '-it', containerName(env), '/system/bin/sh']));
  },

  async 'iris-restart'() {
    const env = loadEnv();
    requireRunning(env);
    const r = android(env, 'setprop ctl.restart iris-ex');
    if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    console.log('Iris-EX 를 다시 시작했습니다.');
  },

  async backup(file) {
    const env = loadEnv();
    if (!file) fail('백업 파일 이름을 지정하세요. 예: iris-box backup iris-box-backup.tar');
    const out = resolve(file);
    if (existsSync(out)) fail(`이미 있는 파일입니다: ${out}`);
    console.log('데이터가 바뀌지 않게 컨테이너를 잠시 끕니다.');
    compose(['stop']);
    const volume = 'iris-box_android-data';
    const code = run('docker', [
      'run', '--rm', '-v', `${volume}:/data:ro`, '-v', `${dirname(out)}:/backup`, 'busybox',
      'tar', '-cpf', `/backup/${out.split(/[\\/]/).pop()}`, '--numeric-owner', '-C', '/data', '.',
    ]);
    compose(['start']);
    if (code !== 0) fail('백업에 실패했습니다.');
    console.log(`백업: ${out}`);
    console.log('이 파일에는 카카오톡 로그인 정보가 그대로 들어 있습니다. 안전한 곳에 두세요.');
  },

  async restore(file) {
    const env = loadEnv();
    if (!file || !existsSync(file)) fail('되돌릴 백업 파일을 지정하세요.');
    if (!process.argv.includes('--yes')) {
      fail('지금 있는 안드로이드 데이터(로그인 포함)를 모두 지우고 백업으로 바꿉니다. 계속하려면 --yes 를 붙이세요.');
    }
    const src = resolve(file);
    compose(['stop']);
    const volume = 'iris-box_android-data';
    const code = run('docker', [
      'run', '--rm', '-v', `${volume}:/data`, '-v', `${dirname(src)}:/backup:ro`, 'busybox', 'sh', '-c',
      `find /data -mindepth 1 -delete && tar -xpf "/backup/${src.split(/[\\/]/).pop()}" --numeric-owner -C /data`,
    ]);
    if (code !== 0) fail('되돌리지 못했습니다. 컨테이너는 꺼 둔 상태입니다.');
    compose(['start']);
    console.log('되돌렸습니다. `iris-box status` 로 확인하세요.');
    void env;
  },

  async bot(dir) {
    const env = loadEnv();
    if (!dir) fail('봇 프로젝트를 만들 폴더 이름을 지정하세요. 예: iris-box bot my-bot');
    const code = run('npx', ['--yes', '@delivery-junior/create-node-iris-app@latest', dir], { shell: process.platform === 'win32' });
    if (code !== 0) process.exit(code);
    const host = env.IRIS_BOX_BIND === '0.0.0.0' ? '127.0.0.1' : env.IRIS_BOX_BIND;
    console.log(`\n이 환경의 Iris-EX 주소: ${host}:${env.IRIS_BOX_PORT}`);
    console.log('봇의 .env 에 IRIS_URL 과 IRIS_TOKEN(`iris-box token`)을 넣으세요.');
  },
};

const [name, ...args] = process.argv.slice(2).filter((a) => a !== '--yes');
if (!name || name === 'help' || name === '--help' || name === '-h') {
  console.log(HELP);
} else if (!Object.hasOwn(commands, name)) {
  console.error(`모르는 명령입니다: ${name}\n`);
  console.log(HELP);
  process.exit(1);
} else {
  await commands[name](...args);
}
