// vm 드라이버를 쓸 때의 iris-box 명령. 드라이버(lib/vm/driver.mjs)를 부르고 결과를 사람이 읽을 글로 바꾸는 일만 한다.
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { CliError } from '../errors.mjs';
import { formatChecks } from '../doctor.mjs';
import { GUEST_ANDROID_EXEC } from './platform.mjs';

function fail(message) {
  throw new CliError(message);
}

const GUEST_TMP = '/var/lib/iris-box/tmp';
const KAKAO_PACKAGE = 'com.kakao.talk';
const sh = (script) => ['/system/bin/sh', '-c', script];

const STATE_TEXT = {
  booting: '게스트 부팅 중',
  preparing: '준비 중',
  building: 'Iris-EX 를 얹은 이미지를 만드는 중',
  starting: '안드로이드 부팅 중',
  running: '안드로이드 실행 중',
  stopping: '끄는 중',
};

/** 게스트가 적어 둔 진행 상태를 사람이 읽을 글로 */
export function describeState(state = '') {
  if (state.startsWith('pulling ')) return `안드로이드 이미지를 받는 중 (${state.slice('pulling '.length)}) — 처음 한 번, 수 분 걸립니다`;
  if (state.startsWith('error: ')) return `오류 — ${state.slice('error: '.length)}`;
  return STATE_TEXT[state] || state || '알 수 없음';
}

async function bringUp({ sys, driver }, env) {
  const checks = driver.detect(env);
  if (checks.some((c) => c.level === 'fail')) {
    sys.out(formatChecks(checks));
    fail('이 컴퓨터에서는 vm 드라이버로 실행할 수 없습니다. 위 항목을 해결하세요.');
  }
  // 켜져 있는 VM 이 쓰고 있는 디스크(OS 덧씌움, 넘길 파일)를 건드리지 않도록, 준비하기 전에 먼저 확인한다.
  if (await driver.isRunning(env)) return false;
  await driver.prepare(env);
  return driver.start(env);
}

const unsupported = (what, instead) => () => fail(`vm 드라이버 시제품에는 아직 ${what} 이(가) 없습니다. ${instead}`);

export const vmCommands = {
  async up(ctx) {
    const env = ctx.loadEnv();
    const started = await bringUp(ctx, env);
    ctx.sys.out(started ? 'VM 을 켰습니다. 처음에는 안드로이드 이미지를 받느라 수 분 걸립니다. `iris-box status` 로 확인하세요.' : '이미 켜져 있습니다.');
    return 0;
  },

  async down({ sys, driver, loadEnv }) {
    const stopped = await driver.stop(loadEnv());
    sys.out(stopped ? 'VM 을 껐습니다.' : '이미 꺼져 있습니다.');
    return 0;
  },

  async restart(ctx) {
    const env = ctx.loadEnv();
    await ctx.driver.stop(env);
    await bringUp(ctx, env);
    ctx.sys.out('VM 을 다시 켰습니다. `iris-box status` 로 확인하세요.');
    return 0;
  },

  async status({ sys, driver, loadEnv, endpoint }) {
    const env = loadEnv();
    const status = await driver.status(env);
    if (!status.running) {
      sys.out('VM: 꺼짐');
      return 0;
    }
    sys.out('VM: 켜짐');
    sys.out(`상태: ${describeState(status.state)}`);
    if (status.state !== 'running') return 0;

    const android = async (script) => (await driver.exec(env, sh(script))).out;
    const booted = (await android('getprop sys.boot_completed')) === '1';
    const kakao = (await android(`dumpsys package ${KAKAO_PACKAGE} | grep -m1 versionName`)).replace(/^\s*versionName=/, '');
    const loggedIn = Number(await android(`ls /data/data/${KAKAO_PACKAGE}/databases 2>/dev/null | grep -c KakaoTalk.db`)) > 0;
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

  async logs({ sys, driver, loadEnv }, flag) {
    const r = await driver.exec(loadEnv(), sh(flag === '--android' ? 'logcat -d -t 300' : 'tail -n 200 /data/iris-ex/iris.log'));
    if (r.out) sys.out(r.out);
    if (r.err) sys.err(r.err);
    return r.code;
  },

  async 'iris-restart'({ sys, driver, loadEnv }) {
    const r = await driver.exec(loadEnv(), sh('setprop ctl.restart iris-ex'));
    if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    sys.out('Iris-EX 를 다시 시작했습니다.');
    return 0;
  },

  async 'install-kakao'({ sys, driver, loadEnv }, ...files) {
    const env = loadEnv();
    if (files.length === 0) fail('카카오톡 APK 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk');
    for (const f of files) if (!existsSync(f)) fail(`파일이 없습니다: ${f}`);
    const sizes = files.map((f) => statSync(f).size);
    // 파일을 게스트의 데이터 디스크로 올린 뒤, 게스트 안에서 컨테이너의 pm 에 흘려 넣는다.
    // 아래 셸 문자열에 들어가는 것은 우리가 정한 경로와 숫자(크기)뿐이다 — 사용자가 준 파일 이름은 넣지 않는다.
    await driver.guestExec(env, '/bin/mkdir', ['-p', GUEST_TMP]);
    const pm = (command, input = '') => `${GUEST_ANDROID_EXEC} /system/bin/sh -c '${command}'${input}`;
    const steps = [];
    for (const [i, f] of files.entries()) {
      sys.out(`올리는 중: ${f}`);
      await driver.upload(env, f, `${GUEST_TMP}/kakao-${i}.apk`);
    }
    if (files.length === 1) {
      steps.push(pm(`pm install -r -S ${sizes[0]}`, ` < ${GUEST_TMP}/kakao-0.apk`));
    } else {
      const total = sizes.reduce((a, b) => a + b, 0);
      steps.push(`session=$(${pm(`pm install-create -r -S ${total}`)} | sed -n 's/.*\\[\\([0-9]*\\)\\].*/\\1/p')`, '[ -n "$session" ]');
      for (const [i, size] of sizes.entries()) steps.push(pm(`pm install-write -S ${size} '"$session"' part${i}.apk -`, ` < ${GUEST_TMP}/kakao-${i}.apk`));
      steps.push(pm(`pm install-commit '"$session"'`));
    }
    const r = await driver.guestExec(env, '/bin/sh', ['-c', `${steps.join(' && ')}; rc=$?; rm -f ${GUEST_TMP}/kakao-*.apk; exit $rc`], { timeoutMs: 600_000 });
    if (!r.ok) fail(`설치에 실패했습니다: ${r.out || r.err}`);
    // pm 은 어떤 APK 든 설치한다. 카카오톡이 아닌 파일을 주었으면 "설치했습니다"라고 하지 않는다 (direct 와 같은 확인).
    const listed = await driver.exec(env, sh(`pm list packages ${KAKAO_PACKAGE}`));
    if (!listed.out.split('\n').includes(`package:${KAKAO_PACKAGE}`)) fail(`APK 는 설치됐지만 카카오톡(${KAKAO_PACKAGE})이 아닙니다. 파일을 확인하세요.`);
    sys.out('카카오톡을 설치했습니다. 화면에서 로그인하세요 — 반드시 "서브로 사용하기"(보조 기기)를 고르세요.');
    sys.out('그 선택지가 보이지 않으면 로그인하지 말고 멈추세요. 휴대폰의 카카오톡이 로그아웃될 수 있습니다.');
    return 0;
  },

  /** 이미지는 VM 이 켜질 때 그 안에서 만든다. 여기서는 얹을 Iris-EX APK 를 바꾸는 일만 한다. */
  async build({ sys, driver, home, loadEnv }, apkArg) {
    loadEnv();
    if (apkArg) {
      if (!existsSync(apkArg)) fail(`파일이 없습니다: ${apkArg}`);
      mkdirSync(home, { recursive: true });
      copyFileSync(apkArg, driver.paths.apk);
      sys.out(`Iris-EX APK 를 바꿨습니다: ${driver.paths.apk}`);
    } else {
      rmSync(driver.paths.apk, { force: true });
      sys.out('받아 둔 Iris-EX APK 를 지웠습니다. 다음에 켤 때 최신 릴리스를 받습니다.');
    }
    sys.out('이미지는 VM 이 켜질 때 그 안에서 만듭니다. `iris-box restart` 를 하면 반영됩니다.');
    return 0;
  },

  /**
   * 터미널이 아닐 때(파이프)만: 표준 입력을 안드로이드 root 셸 스크립트로 실행한다. direct 의 `echo … | iris-box shell` 과 같다.
   * 대화형 셸(터미널)은 아직 없다 — 게스트 에이전트는 한 번에 끝나는 명령만 실행한다.
   */
  async shell({ sys, driver, loadEnv }) {
    if (sys.isTTY) fail('vm 드라이버 시제품에는 아직 대화형 셸이 없습니다. 명령을 파이프로 넘기세요. 예: echo "getprop ro.product.model" | iris-box shell');
    const env = loadEnv();
    const chunks = [];
    for await (const chunk of sys.stdin) chunks.push(Buffer.from(chunk));
    // Windows PowerShell 이 파이프로 넘기는 줄 끝(CRLF)을 안드로이드 셸이 읽을 수 있게 LF 로 바꾼다.
    const script = Buffer.concat(chunks).toString('utf8').replaceAll('\r\n', '\n');
    const r = await driver.exec(env, ['/system/bin/sh'], { input: script });
    if (r.out) sys.out(r.out);
    if (r.err) sys.err(r.err);
    return r.code;
  },
  backup: unsupported('백업 명령', 'VM 을 끈 뒤(`iris-box down`) ~/.iris-box/vm/data.qcow2 파일을 복사해 두세요.'),
  restore: unsupported('복원 명령', 'VM 을 끈 뒤 복사해 둔 data.qcow2 를 ~/.iris-box/vm/ 에 되돌려 놓으세요.'),
};
