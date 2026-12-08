// 붙였을 때 도는지 한 번 본다: 진짜 Electron 을 띄워 창 → preload → MessagePort → utilityProcess 의 백엔드까지 왕복한다.
// 커버리지에는 들어가지 않는다 (단위 테스트만으로 100% 다). 화면이 없는 곳에서는 xvfb-run 으로 실행한다:
//   npm run build && npm run build -w @iris-box/desktop && xvfb-run -a npm run e2e -w @iris-box/desktop
// 운영체제가 Chromium sandbox 를 허용하지 않는 환경(일부 컨테이너·WSL)에서만 IRIS_BOX_E2E_NO_SANDBOX=1 을 준다.
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import electronBinary from 'electron';
import { _electron as electron } from 'playwright-core';

// 끝의 구분자를 뗀다: Windows 에서는 `…\desktop\"` 의 `\"` 가 따옴표를 지우는 것으로 읽혀 인자가 깨진다
const appDir = fileURLToPath(new URL('..', import.meta.url)).replace(
  /[\\/]$/,
  ''
);
const userData = mkdtempSync(join(tmpdir(), 'iris-box-e2e-'));
const args = [appDir, `--user-data-dir=${userData}`];
if (process.env.IRIS_BOX_E2E_NO_SANDBOX === '1') args.push('--no-sandbox');

// 화면에서 넣는 접속 토큰(시험용 값). 어디에도 글자 그대로 남지 않아야 한다
const TOKEN = 'e2e-token-7f3a9c1d5b2e8f4a6c0d';
// 앱의 프로세스들이 낸 출력과 화면의 콘솔을 모두 모은다.
// stdout·stderr 는 조각을 이어 붙여 둔다 (토큰이 두 조각에 걸쳐 나와도 찾게)
const streams = { stdout: '', stderr: '' };
const output = [];

/** 마법사의 1단계를 기다린다. 못 그리면(상태를 읽지 못함 등) 그때 화면의 글을 함께 남긴다 */
async function firstStep(page) {
  try {
    await page
      .getByRole('heading', { name: '시작 전 안내' })
      .waitFor({ timeout: 90_000 });
  } catch (error) {
    console.log(
      `[smoke] 1단계를 기다리던 화면: ${
        (await page
          .locator('main')
          .textContent()
          .catch(() => '')) ?? ''
      }`
    );
    throw error;
  }
}

let passed = false;
// 띄운 뒤 백엔드가 처음 답할 때까지의 시간 (느려지면 로그에서 바로 보이게)
const launchedAt = performance.now();
// IRIS_BOX_NO_ELEVATE=1: 가속 켜기가 관리자 권한 창(UAC)을 띄우지 않고 거절한다 — 실행기에서 UAC 가 뜨면 안 된다
const app = await electron.launch({
  args,
  timeout: 30_000,
  env: { ...process.env, IRIS_BOX_NO_ELEVATE: '1' },
});
for (const name of ['stdout', 'stderr']) {
  app.process()[name]?.on('data', (chunk) => {
    streams[name] += String(chunk);
  });
}
try {
  const page = await app.firstWindow();
  page.on('console', (message) => {
    output.push(message.text());
    console.log(`[renderer] ${message.text()}`);
  });

  // 0. 처음 실행: 홈 대신 초기 설정 마법사의 1단계가 먼저 보인다. 동의만 하고 "나중에 하기"로 홈에 간다
  //    (앱을 다시 열면 1단계부터 다시 보이는지는 맨 끝 8-2 에서 본다)
  //    마법사는 runtime.status 를 읽은 뒤 단계를 그린다 — 처음 상태 묻기는 실행 방식 점검을 함께 해서 실행기에서 느릴 수 있다
  await page
    .getByRole('heading', { name: '초기 설정', exact: true })
    .waitFor({ timeout: 15_000 });
  await firstStep(page);
  await page
    .getByText('위 내용을 읽었으며, 잃어도 되는 계정으로 시작합니다.')
    .click();
  await page.getByRole('button', { name: '나중에 하기' }).click();
  await page
    .getByText('초기 설정이 아직 완료되지 않았습니다')
    .waitFor({ timeout: 15_000 });
  console.log('ok  처음 실행: 마법사 1단계가 먼저, "나중에 하기"로 홈');

  // 1. 화면이 뜨고(홈), 백엔드와 왕복한 결과가 보인다
  await page
    .getByText('개발 중인 시제품입니다. 실제 운영에는 사용하지 마세요.')
    .waitFor({ timeout: 15_000 });
  const version = page.getByTestId('backend-version');
  await version.waitFor({ timeout: 15_000 });
  assert.match(
    (await version.textContent()) ?? '',
    /^\d+\.\d+\.\d+/,
    '백엔드 버전이 보여야 합니다'
  );
  console.log(
    `ok  app.ping 왕복 (backend ${await version.textContent()}, 띄운 뒤 ${Math.round(performance.now() - launchedAt)}ms)`
  );

  // 1-1. 화면 틀: 사이드바로 화면을 옮기고(주소는 그대로) 홈으로 돌아온다
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('heading', { name: '설정', exact: true }).waitFor();
  assert.ok(page.url().startsWith('app://iris-box/index.html'));
  // 1-1-1. 설정 → 앱 종료: main 의 설정(기본 묻기)을 읽어 보여 준다
  const quitChoice = page.getByRole('radiogroup', {
    name: '종료할 때 동작 선택',
  });
  await quitChoice.waitFor();
  assert.equal(
    await quitChoice
      .getByRole('radio', { name: '묻기' })
      .getAttribute('aria-checked'),
    'true'
  );
  console.log('ok  설정 → 앱 종료: 기본은 묻기');
  // 1-2. 설정 → 실행 방식의 가상화 가속 칸: 진짜 백엔드가 이 운영체제에서 가속을 물어 본 답 (단추는 누르지 않는다)
  const accel = page.getByTestId('accelerator');
  await accel.waitFor({ timeout: 60_000 });
  const accelState = await page.getByTestId('accel-state').textContent();
  const accelText = (await accel.textContent()) ?? '';
  assert.ok(accelState, '가속 상태 태그가 보여야 합니다');
  console.log(`ok  가상화 가속 칸: ${accelState} — ${accelText.slice(0, 300)}`);
  // 1-3. 제어 채널 칸: Windows 에서만 보인다. 체크 하나로 켜면 진짜 백엔드가 앱의 설정 폴더(userData)의 .env 에 남기고,
  //      풀면 지운다 — 사용자가 파일을 열거나 명령을 칠 일이 없는지 실제 Windows 실행기에서 본다
  const control = page.getByTestId('control-channel');
  const envFile = join(userData, '.env');
  const envText = () =>
    existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  if (process.platform === 'win32') {
    await control.waitFor({ timeout: 60_000 });
    // 진짜 체크 칸은 꾸민 상자 밑에 숨어 있다 — 사람이 하듯 글자(label)를 누른다
    const consent = page.getByText(
      '이 PC는 나 혼자 사용합니다 — 제어 채널 켜기',
      {
        exact: true,
      }
    );
    assert.equal(await page.getByTestId('control-state').textContent(), '꺼짐');
    await consent.click();
    await page
      .getByTestId('control-state')
      .filter({ hasText: '켜짐' })
      .waitFor({ timeout: 15_000 });
    assert.match(envText(), /^IRIS_BOX_VM_TCP_CONTROL=1$/m);
    await consent.click();
    await page
      .getByTestId('control-state')
      .filter({ hasText: '꺼짐' })
      .waitFor({ timeout: 15_000 });
    assert.doesNotMatch(envText(), /IRIS_BOX_VM_TCP_CONTROL/);
    console.log(
      'ok  제어 채널 칸: 체크로 켜고 끄면 앱의 설정(.env)에 남고 지워진다'
    );
  } else {
    assert.equal(
      await control.count(),
      0,
      '유닉스 소켓을 쓰는 운영체제에는 제어 채널 칸이 없어야 합니다'
    );
    console.log('ok  제어 채널 칸: 이 운영체제에는 없다');
  }
  await page.getByRole('button', { name: '홈', exact: true }).click();
  await version.waitFor({ timeout: 15_000 });
  // 같은 실행 안에서는 "나중에 하기"를 기억한다: 홈에 돌아와도 마법사가 아니라 진행 카드
  await page.getByText('초기 설정이 아직 완료되지 않았습니다').waitFor();
  console.log('ok  화면 틀: 사이드바로 화면을 옮긴다');

  // 2. 화면에는 Node 도 Electron 도 없다. 내놓은 것은 irisBox 의 여섯 함수뿐이다
  const exposed = await page.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    module: typeof globalThis.module,
    bridge: Object.keys(globalThis.irisBox ?? {}).sort(),
    origin: location.origin,
  }));
  assert.deepEqual(exposed, {
    require: 'undefined',
    process: 'undefined',
    module: 'undefined',
    bridge: [
      'connect',
      'onBackendState',
      'pick',
      'quitBehavior',
      'setQuitBehavior',
      'windowControl',
    ],
    origin: 'app://iris-box',
  });
  console.log('ok  화면에 require / process가 없다');

  // 2-1. 화면이 받는 백엔드 상태에는 상태와 "비밀값을 어떻게 지키는지"만 있다 (비밀값·이름은 화면으로 오지 않는다)
  const statePayload = await page.evaluate(
    () =>
      new Promise((resolve) => {
        // 이미 받은 상태가 있으면 onBackendState 가 곧바로 부른다
        globalThis.irisBox.onBackendState((payload) => {
          if (payload.state === 'ready') resolve(payload);
        });
      })
  );
  assert.deepEqual(Object.keys(statePayload).sort(), [
    'secretProtection',
    'state',
  ]);
  assert.ok(
    ['os', 'weak', 'unavailable'].includes(statePayload.secretProtection)
  );
  console.log(
    `ok  백엔드 상태 ready (비밀값 보호: ${statePayload.secretProtection})`
  );

  // 2-2. 고르기 창의 종류가 아닌 값은 main 이 거절한다
  const refused = await page.evaluate(() =>
    globalThis.irisBox.pick('../../etc').then(
      () => 'allowed',
      () => 'refused'
    )
  );
  assert.equal(refused, 'refused');
  console.log('ok  고르기 창은 정해진 종류만 받는다');

  // 2-3. 끝낼 때 동작 설정: 기본은 묻기, 정해진 값만 받는다. 설정 화면에 보인다
  const quit = await page.evaluate(async () => ({
    initial: await globalThis.irisBox.quitBehavior(),
    bad: await globalThis.irisBox.setQuitBehavior('never').then(
      () => 'allowed',
      () => 'refused'
    ),
    set: await globalThis.irisBox.setQuitBehavior('ask'),
  }));
  assert.deepEqual(quit, { initial: 'ask', bad: 'refused', set: 'ask' });
  console.log('ok  끝낼 때 동작 설정은 정해진 값만 받는다 (기본: 묻기)');

  // 3. CSP: 인라인 스크립트와 바깥 요청이 막힌다
  const blocked = await page.evaluate(async () => {
    const script = document.createElement('script');
    script.textContent = 'globalThis.__inline = true';
    document.head.append(script);
    let fetched = 'blocked';
    try {
      await fetch('https://example.com/');
      fetched = 'allowed';
    } catch {
      // 기대한 결과
    }
    return { inline: globalThis.__inline === true, fetched };
  });
  assert.deepEqual(blocked, { inline: false, fetched: 'blocked' });
  console.log('ok  인라인 스크립트와 바깥 요청이 막힌다');

  // 4. 창 설정이 문서의 값과 같다
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    const p = window.webContents.getLastWebPreferences();
    return {
      contextIsolation: p.contextIsolation,
      sandbox: p.sandbox,
      nodeIntegration: p.nodeIntegration,
      webSecurity: p.webSecurity,
      webviewTag: p.webviewTag,
    };
  });
  assert.deepEqual(preferences, {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
    webviewTag: false,
  });
  console.log('ok  창 보안 설정');

  // 4-1. 같은 설정 폴더로 두 번째 실행을 하면 그 프로세스는 곧바로 끝나고 창은 그대로 하나다
  const second = spawnSync(electronBinary, args, {
    timeout: 20_000,
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' },
  });
  assert.equal(second.status, 0, `두 번째 실행의 종료 코드: ${second.status}`);
  assert.equal(app.windows().length, 1);
  console.log('ok  앱은 하나만 뜬다 (두 번째 실행은 바로 끝난다)');

  // 5. 백엔드 프로세스가 사라지면 화면이 알아차리고, main 이 다시 띄워 다시 이어진다
  // 다시 뜬 백엔드와 이어질 새 포트를 시험 8 이 쓰도록 붙잡아 둔다 (화면의 클라이언트도 같은 포트를 쓴다)
  await page.evaluate(() => {
    globalThis.addEventListener('message', (event) => {
      if (event.data === 'iris-box:port' && event.ports[0]) {
        globalThis.__e2ePort = event.ports[0];
      }
    });
  });
  const states = await page.evaluateHandle(() => {
    const seen = [];
    globalThis.irisBox.onBackendState((payload) => seen.push(payload.state));
    return seen;
  });
  const killed = await app.evaluate(({ app: electronApp }) => {
    const backend = electronApp
      .getAppMetrics()
      .find(
        (metric) =>
          metric.type === 'Utility' && metric.name === 'iris-box-backend'
      );
    if (!backend) return false;
    process.kill(backend.pid);
    return true;
  });
  assert.equal(killed, true, '백엔드 프로세스를 찾아야 합니다');
  await page
    .getByText('백엔드에 연결하는 중입니다.')
    .waitFor({ timeout: 15_000 });
  console.log('ok  백엔드가 사라지면 화면이 연결 끊김을 보여 준다');
  await version.waitFor({ timeout: 20_000 });
  const seen = await states.evaluate((list) => [...list]);
  assert.deepEqual(seen.slice(-2), ['restarting', 'ready'], `상태: ${seen}`);
  console.log('ok  main이 백엔드를 다시 띄우고 화면이 다시 이어진다');

  // 8. 화면에서 넣은 접속 토큰은 백엔드 → main(safeStorage) 으로만 간다. 화면으로 돌아오지 않고 로그·파일에 글자 그대로 없다.
  //    비밀값을 암호화할 수 없는 컴퓨터(unavailable)에서는 저장하지 않고 정해진 한 문장(config 오류)으로 답한다.
  const saved = await page.evaluate(
    (token) =>
      new Promise((resolve, reject) => {
        const port = globalThis.__e2ePort;
        if (!port) return reject(new Error('포트를 받지 못했습니다'));
        const frames = [];
        const ID = 900_001;
        port.addEventListener('message', (event) => {
          frames.push(event.data);
          if (event.data?.t === 'res' && event.data.id === ID) {
            resolve({ frame: event.data, frames });
          }
        });
        port.start();
        port.postMessage({
          t: 'req',
          id: ID,
          method: 'iris.saveConnection',
          // 닫힌 포트: 저장 뒤 연결 상태는 unreachable
          params: { name: 'e2e', url: 'http://127.0.0.1:9', token },
        });
      }),
    TOKEN
  );
  const protection = statePayload.secretProtection;
  const secretsFile = join(userData, 'secrets.json');
  if (protection === 'unavailable') {
    assert.equal(saved.frame.ok, false);
    assert.deepEqual(saved.frame.error, {
      code: 'config',
      message: '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다.',
    });
    assert.equal(existsSync(secretsFile), false);
  } else {
    assert.equal(saved.frame.ok, true, JSON.stringify(saved.frame));
    assert.equal(saved.frame.result.saved, true);
    const { entries } = JSON.parse(readFileSync(secretsFile, 'utf8'));
    const name = `iris.${saved.frame.result.connection.profileId}.token`;
    // 넣은 접속 정보의 토큰 하나뿐이다. 홈 화면이 runtime.status·runtime.probe 를 물어도 이 앱이 띄울 인스턴스의
    // 토큰(iris.local.token)은 만들지 않는다 — 읽기만 하는 질문은 비밀값을 만들지 않고, 켜기(runtime.up)가 만든다
    const names = Object.keys(entries).sort();
    assert.deepEqual(names, [name], `비밀값: ${names}`);
    // safeStorage 로 암호화한 값만 있다. 넣은 토큰이 글자 그대로 없고, 읽을 수 있는 글자로만 되어 있지도 않다
    // (암호문에는 인쇄할 수 없는 바이트가 섞인다 — 평문 토큰은 모두 인쇄 가능)
    for (const key of names) {
      const bytes = Buffer.from(entries[key], 'base64');
      assert.ok(!bytes.toString('latin1').includes(TOKEN), key);
      assert.ok(
        bytes.some((byte) => byte < 0x20 || byte > 0x7e),
        `${key}가 평문처럼 보입니다`
      );
    }
  }
  assert.ok(
    !JSON.stringify(saved.frames).includes(TOKEN),
    '화면으로 돌아온 봉투'
  );
  const rendered = await page.evaluate(() =>
    JSON.stringify([
      new XMLSerializer().serializeToString(document),
      { ...localStorage },
      { ...sessionStorage },
    ])
  );
  assert.ok(!rendered.includes(TOKEN), '화면의 DOM·저장소');
  console.log(
    `ok  화면에서 넣은 토큰은 main의 safeStorage로만 간다 (${protection})`
  );

  // (이동을 시도하면 그 뒤에는 화면의 요소를 기다릴 수 없어서 맨 마지막에 둔다)
  // 6. 우리 화면 밖으로 이동하지 않고, 새 창이 열리지 않는다
  await page.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await page.waitForTimeout(500);
  assert.ok(
    page.url().startsWith('app://iris-box/'),
    `이동이 막혀야 합니다 (지금 주소: ${page.url()})`
  );
  await page.evaluate(() => void window.open('https://example.com/'));
  await page.waitForTimeout(500);
  assert.equal(app.windows().length, 1);
  console.log('ok  바깥 주소로 이동·새 창이 막힌다');
  passed = true;
} finally {
  await app.close();
  if (passed) {
    // 7. 끝낼 때 창 위치·크기를 설정 폴더에 남긴다
    const saved = JSON.parse(
      readFileSync(join(userData, 'window-state.json'), 'utf8')
    );
    assert.equal(typeof saved.width, 'number');
    // 실행기의 화면이 작으면(macOS) 창이 최대화로 보일 수 있다 — 값의 모양만 본다
    assert.equal(typeof saved.maximized, 'boolean');
    console.log('ok  창 위치·크기를 남긴다');

    // 8-1. 앱을 끝낸 뒤: 로그 폴더·설정 폴더의 글 파일·프로세스 출력·화면 콘솔 어디에도 토큰이 없다
    const logsDir = join(userData, 'logs');
    const texts = [
      ...(existsSync(logsDir) ? readdirSync(logsDir) : []).map((file) =>
        readFileSync(join(logsDir, file), 'utf8')
      ),
      ...['iris-connections.json', 'secrets.json']
        .map((file) => join(userData, file))
        .filter((file) => existsSync(file))
        .map((file) => readFileSync(file, 'latin1')),
      streams.stdout,
      streams.stderr,
      ...output,
    ];
    assert.ok(texts.length > 0);
    assert.ok(
      texts.every((text) => !text.includes(TOKEN)),
      '로그·파일·출력에 토큰이 있습니다'
    );
    console.log('ok  로그·파일·출력에 토큰이 없다');

    // 8-2. 설정을 마치지 않고 닫았으니, 같은 설정 폴더로 다시 열면 마법사가 다시 1단계부터 — 동의한 1단계는 "완료"로
    const again = await electron.launch({
      args,
      timeout: 30_000,
      env: { ...process.env, IRIS_BOX_NO_ELEVATE: '1' },
    });
    try {
      const reopened = await again.firstWindow();
      await firstStep(reopened);
      await reopened.getByText('1단계부터 다시 표시합니다').waitFor();
      // 완료 표시는 아이콘이다 (이름 "완료")
      const first = reopened
        .getByRole('list', { name: '설정 단계' })
        .getByRole('listitem')
        .first();
      assert.match((await first.textContent()) ?? '', /01시작 전 안내/);
      await first.getByRole('img', { name: '완료' }).waitFor();
      console.log('ok  설정을 마치지 않고 닫았다가 다시 열면 1단계부터');
    } finally {
      await again.close();
    }
  }
  rmSync(userData, { recursive: true, force: true });
}
