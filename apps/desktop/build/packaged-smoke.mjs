#!/usr/bin/env node
// 확인 도구 (CI 의 Release 워크플로와 개발자용 — 앱에는 들어가지 않는다). 포장한 앱을 한 번 띄워 본다: 창이 app:// 로 화면을 읽고, 화면이 백엔드(utilityProcess)와 왕복해 백엔드 판이 보인다.
//
//   node apps/desktop/build/packaged-smoke.mjs <실행 파일> [기대하는 판]
//   예) xvfb-run -a node apps/desktop/build/packaged-smoke.mjs apps/desktop/out/release/linux-unpacked/iris-box 0.1.0
//       xvfb-run -a node packaged-smoke.mjs /opt/Iris-Box/iris-box     (deb 로 설치한 앱)
//
// Playwright 의 _electron.launch 는 쓰지 않는다 — 포장한 앱은 fuse 로 --inspect 를 끊어서(EnableNodeCliInspectArguments)
// Playwright 가 main 에 붙지 못한다. 대신 Chromium 의 --remote-debugging-port 로 화면에만 붙는다 (127.0.0.1, 빈 포트).
// 설정 폴더는 임시 폴더를 쓰고 끝나면 지운다. Chromium sandbox 는 끄지 않는다 (IRIS_BOX_E2E_NO_SANDBOX=1 일 때만 — WSL 등).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [executable, expectedVersion] = process.argv.slice(2);
if (!executable) {
  console.error('쓰는 법: node packaged-smoke.mjs <실행 파일> [기대하는 판]');
  process.exit(2);
}

const userData = mkdtempSync(join(tmpdir(), 'iris-box-packaged-'));
const args = [
  `--user-data-dir=${userData}`,
  '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1',
];
if (process.env.IRIS_BOX_E2E_NO_SANDBOX === '1') args.push('--no-sandbox');

const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
const endpoint = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error('60초 안에 DevTools 주소가 나오지 않았습니다')),
    60_000
  );
  const onData = (chunk) => {
    output += chunk;
    const m = output.match(
      /DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/\S+)/
    );
    if (m) {
      clearTimeout(timer);
      resolve(`http://127.0.0.1:${m[2]}`);
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) =>
    reject(new Error(`앱이 먼저 끝났습니다 (종료 코드 ${code})`))
  );
});

let passed = false;
let browser;
try {
  browser = await chromium.connectOverCDP(await endpoint, { timeout: 30_000 });
  const context = browser.contexts()[0];
  const deadline = Date.now() + 30_000;
  let page;
  while (!page && Date.now() < deadline) {
    page = context.pages().find((p) => p.url().startsWith('app://iris-box/'));
    if (!page) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(page, '30초 안에 app://iris-box/ 화면이 열려야 합니다');
  console.log(`ok  화면을 app:// 로 읽음 (${page.url()})`);

  // 새 설정 폴더로 띄우면 홈 대신 초기 설정 1단계가 먼저 보인다 (#137). 동의만 하고 "나중에 하기"로 홈에 간다
  // (e2e/smoke.mjs 와 같은 순서 — 마법사는 runtime.status 를 읽은 뒤 단계를 그려서 실행기에서 느릴 수 있다)
  await page
    .getByRole('heading', { name: '시작 전 안내' })
    .waitFor({ timeout: 90_000 });
  await page
    .getByText('위 내용을 읽었으며, 잃어도 되는 계정으로 시작합니다.')
    .click();
  await page.getByRole('button', { name: '나중에 하기' }).click();
  console.log('ok  처음 실행: 초기 설정 1단계가 먼저, "나중에 하기"로 홈');

  // 백엔드 판(backend-version)은 app.ping 왕복이 끝나야 화면에 나온다 (e2e/smoke.mjs 와 같은 기준)
  const versionText = page.getByTestId('backend-version');
  await versionText.waitFor({ timeout: 30_000 });
  const version = (await versionText.textContent())?.trim() ?? '';
  assert.match(version, /^\d+\.\d+\.\d+/, '백엔드 판이 보여야 합니다');
  if (expectedVersion)
    assert.equal(
      version,
      expectedVersion,
      '백엔드가 알려 준 판이 설치 파일의 판과 같아야 합니다'
    );
  console.log(`ok  백엔드 연결됨 — app.ping 왕복 (판 ${version})`);

  const exposed = await page.evaluate(() => ({
    require: typeof globalThis.require,
    process: typeof globalThis.process,
    origin: location.origin,
  }));
  assert.deepEqual(exposed, {
    require: 'undefined',
    process: 'undefined',
    origin: 'app://iris-box',
  });
  console.log('ok  화면에 require / process 가 없다');
  passed = true;
} catch (error) {
  console.error(`실패: ${error.message}`);
  console.error('--- 앱 출력 (마지막 40줄) ---');
  console.error(output.split('\n').slice(-40).join('\n'));
} finally {
  await browser?.close().catch(() => {});
  // 끝날 때까지 기다린 뒤 지운다 (macOS 에서는 끝나는 동안 앱이 설정 폴더에 쓰고 있어 바로 지우면 ENOTEMPTY)
  const exited =
    child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve()
      : new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  const timeout = new Promise((r) => setTimeout(r, 10_000, 'timeout'));
  if ((await Promise.race([exited, timeout])) === 'timeout') {
    child.kill('SIGKILL');
    await exited;
  }
  try {
    rmSync(userData, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 500,
    });
  } catch (error) {
    // 확인 결과와 상관없는 정리 실패 — 알리기만 한다
    console.error(
      `임시 설정 폴더를 지우지 못했습니다: ${userData} (${error.message})`
    );
  }
}
console.log(passed ? '포장한 앱 확인 통과' : '포장한 앱 확인 실패');
process.exit(passed ? 0 : 1);
