// 붙였을 때 도는지 한 번 본다: 진짜 Electron 을 띄워 창 → preload → MessagePort → utilityProcess 의 백엔드까지 왕복한다.
// 커버리지에는 들어가지 않는다 (단위 테스트만으로 100% 다). 화면이 없는 곳에서는 xvfb-run 으로 실행한다:
//   npm run build && npm run build -w @iris-box/desktop && xvfb-run -a npm run e2e -w @iris-box/desktop
// 운영체제가 Chromium sandbox 를 허용하지 않는 환경(일부 컨테이너·WSL)에서만 IRIS_BOX_E2E_NO_SANDBOX=1 을 준다.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

// 끝의 구분자를 뗀다: Windows 에서는 `…\desktop\"` 의 `\"` 가 따옴표를 지우는 것으로 읽혀 인자가 깨진다
const appDir = fileURLToPath(new URL('..', import.meta.url)).replace(
  /[\\/]$/,
  ''
);
const userData = mkdtempSync(join(tmpdir(), 'iris-box-e2e-'));
const args = [appDir, `--user-data-dir=${userData}`];
if (process.env.IRIS_BOX_E2E_NO_SANDBOX === '1') args.push('--no-sandbox');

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

  // 2. 화면에는 Node 도 Electron 도 없다. 내놓은 것은 irisBox.connect 하나다
  const exposed = await page.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    module: typeof globalThis.module,
    bridge: Object.keys(globalThis.irisBox ?? {}),
    origin: location.origin,
  }));
  assert.deepEqual(exposed, {
    require: 'undefined',
    process: 'undefined',
    module: 'undefined',
    bridge: ['connect'],
    origin: 'app://iris-box',
  });
  console.log('ok  화면에 require / process 가 없다');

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

  // 5. 백엔드 프로세스가 사라지면 화면이 알아차린다 (다시 띄우는 것은 아직 없다 — docs/WORK-BREAKDOWN.md WP-11)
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
  assert.equal(await page.getByTestId('backend-version').count(), 0);
  console.log('ok  백엔드가 사라지면 화면이 연결 끊김을 보여 준다');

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
} finally {
  await app.close();
  rmSync(userData, { recursive: true, force: true });
}
