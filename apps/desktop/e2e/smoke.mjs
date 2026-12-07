// 붙였을 때 도는지 한 번 본다: 진짜 Electron 을 띄워 창 → preload → MessagePort → utilityProcess 의 백엔드까지 왕복한다.
// 커버리지에는 들어가지 않는다 (단위 테스트만으로 100% 다). 화면이 없는 곳에서는 xvfb-run 으로 실행한다:
//   npm run build && npm run build -w @iris-box/desktop && xvfb-run -a npm run e2e -w @iris-box/desktop
// 운영체제가 Chromium sandbox 를 허용하지 않는 환경(일부 컨테이너·WSL)에서만 IRIS_BOX_E2E_NO_SANDBOX=1 을 준다.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

let passed = false;
const app = await electron.launch({ args, timeout: 30_000 });
try {
  const page = await app.firstWindow();
  page.on('console', (message) => console.log(`[renderer] ${message.text()}`));

  // 1. 화면이 뜨고, 백엔드와 왕복한 결과가 보인다
  await page
    .getByRole('heading', { name: '설계 단계' })
    .waitFor({ timeout: 15_000 });
  const state = page.getByTestId('backend-state');
  await state.filter({ hasText: '백엔드 연결됨' }).waitFor({ timeout: 15_000 });
  const version = await page.getByTestId('backend-version').textContent();
  assert.match(version ?? '', /^\d+\.\d+\.\d+/, '백엔드 버전이 보여야 합니다');
  console.log(`ok  app.ping 왕복 (backend ${version})`);

  // 1-1. 화면 틀: 사이드바로 화면을 옮기고(주소는 그대로) 홈으로 돌아온다
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByText('아직 만들지 않은 화면입니다').waitFor();
  assert.ok(page.url().startsWith('app://iris-box/index.html'));
  await page.getByRole('button', { name: '홈' }).click();
  await state.filter({ hasText: '백엔드 연결됨' }).waitFor({ timeout: 15_000 });
  console.log('ok  화면 틀: 사이드바로 화면을 옮긴다');

  // 2. 화면에는 Node 도 Electron 도 없다. 내놓은 것은 irisBox 의 네 함수뿐이다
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
    bridge: ['connect', 'onBackendState', 'pick', 'windowControl'],
    origin: 'app://iris-box',
  });
  console.log('ok  화면에 require / process 가 없다');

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
  await state
    .filter({ hasText: '백엔드 연결 중' })
    .waitFor({ timeout: 15_000 });
  console.log('ok  백엔드가 사라지면 화면이 연결 끊김을 보여 준다');
  await state.filter({ hasText: '백엔드 연결됨' }).waitFor({ timeout: 20_000 });
  const seen = await states.evaluate((list) => [...list]);
  assert.deepEqual(seen.slice(-2), ['restarting', 'ready'], `상태: ${seen}`);
  console.log('ok  main 이 백엔드를 다시 띄우고 화면이 다시 이어진다');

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
  }
  rmSync(userData, { recursive: true, force: true });
}
