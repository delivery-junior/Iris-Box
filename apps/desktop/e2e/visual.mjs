// 화면 비교: 부품 모음(packages/ui/test/gallery)과 실행 화면(apps/desktop/test/renderer/runtime/visual — 진짜 화면 틀에
// 고정된 가짜 백엔드 응답)을 Electron 의 Chromium 으로 밝은·어두운 테마에서 찍어 저장소의 기준 그림(e2e/visual/*.png)과
// 비교한다. 글꼴 렌더링이 운영체제마다 달라 CI 는 ubuntu 에서만 돌린다.
//
//   xvfb-run -a -s '-screen 0 1920x1080x24' node apps/desktop/e2e/visual.mjs   (부품 모음은 이 스크립트가 직접 묶는다)
//   … visual.mjs --update   기준 그림을 새로 쓴다
//
// 결정적으로 찍으려고: 창 크기·배율 고정, 글꼴은 packages/ui 에 든 것만(CSP 가 바깥 글꼴을 막는다), 움직임 끔(reduced motion +
// Playwright 의 animations: 'disabled'), 입력 커서 숨김. 그래도 운영체제·글꼴 래스터라이저 판이 다르면 가장자리가 조금 다르므로
// 화소마다 채널 차이 CHANNEL_TOLERANCE 까지는 같다고 보고, 다른 화소가 MAX_DIFF_RATIO 를 넘을 때만 실패한다.
// 실패하면 실제 그림과 차이 그림을 e2e/visual/.actual/ 에 남긴다 (CI 는 산출물로 올린다).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const CHANNEL_TOLERANCE = 32;
const MAX_DIFF_RATIO = 0.002;

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = fileURLToPath(new URL('../../..', import.meta.url));
const baselineDir = join(here, 'visual');
const actualDir = join(baselineDir, '.actual');
const update = process.argv.includes('--update');

const SCREENS = 'screens/index.html';

/**
 * 찍을 화면 — 각각 밝은·어두운 테마.
 * 부품 모음: 전체, 서랍을 연 것, 모달을 연 것.
 * 실행 화면(WP-12): 홈(정상·빈), 처음 설정 3단계(받을 것), 화면 보기, 설정. ready 는 그릴 것이 다 왔는지 기다리고,
 * 처음 설정은 홈의 "처음 설정 시작"에서 3단계까지 눌러 간다.
 */
const SHOTS = [
  { name: 'gallery', page: 'index.html', hash: '', fullPage: true },
  { name: 'drawer', page: 'index.html', hash: '#drawer' },
  { name: 'modal', page: 'index.html', hash: '#modal' },
  {
    name: 'home',
    page: SCREENS,
    hash: '#home',
    fullPage: true,
    ready: (page) => page.getByTestId('kpi-bot').waitFor(),
  },
  {
    name: 'home-empty',
    page: SCREENS,
    hash: '#home-empty',
    ready: (page) =>
      page.getByText('아직 안드로이드가 준비되지 않았습니다').waitFor(),
  },
  {
    name: 'setup-download',
    page: SCREENS,
    hash: '#setup',
    fullPage: true,
    ready: async (page) => {
      await page
        .getByRole('button', { name: '처음 설정 시작' })
        .first()
        .click();
      // 진짜 체크 상자는 모양 상자 아래에 있다 — 이름표를 누른다 (사람이 누르는 곳)
      await page
        .getByText('위 내용을 읽었고, 잃어도 되는 계정으로 시작합니다.')
        .click();
      const next = page.getByRole('button', { name: '다음' });
      await next.click();
      await page.getByText('이 컴퓨터는 vm 방식으로 실행합니다.').waitFor();
      await next.click();
      await page.getByRole('table', { name: '받을 것' }).waitFor();
      // 단계가 바뀌면 포커스가 제목으로 간다 — 포커스 테두리 없이 찍는다
      await page.evaluate(() => document.activeElement?.blur());
    },
  },
  {
    name: 'screen',
    page: SCREENS,
    hash: '#screen',
    ready: (page) => page.getByTestId('scrcpy-state').waitFor(),
  },
  {
    name: 'settings',
    page: SCREENS,
    hash: '#settings',
    fullPage: true,
    ready: (page) =>
      page.getByRole('radiogroup', { name: '편집기 고르기' }).waitFor(),
  },
];
const THEMES = ['light', 'dark'];

const work = mkdtempSync(join(tmpdir(), 'iris-box-visual-'));
const galleryDir = join(work, 'gallery');
const userData = join(work, 'user-data');
execFileSync(
  process.execPath,
  [join(repo, 'packages/ui/test/gallery/build.mjs'), galleryDir],
  { stdio: 'inherit' }
);
execFileSync(
  process.execPath,
  [
    join(repo, 'apps/desktop/test/renderer/runtime/visual/build.mjs'),
    join(galleryDir, 'screens'),
  ],
  { stdio: 'inherit' }
);

const args = [
  join(here, 'visual-host.mjs'),
  `--user-data-dir=${userData}`,
  '--force-device-scale-factor=1',
  '--font-render-hinting=none',
  '--disable-lcd-text',
];
if (process.env.IRIS_BOX_E2E_NO_SANDBOX === '1') args.push('--no-sandbox');

const app = await electron.launch({
  args,
  env: { ...process.env, IRIS_BOX_GALLERY_DIR: galleryDir },
  timeout: 30_000,
});
const failures = [];
try {
  const page = await app.firstWindow();
  page.on('console', (m) => console.log(`[gallery] ${m.text()}`));
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const shot of SHOTS) {
    for (const theme of THEMES) {
      const file = `${shot.name}-${theme}.png`;
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      // 주소의 # 만 바뀌면 다시 읽지 않으므로 빈 화면을 거친다
      await page.goto('about:blank');
      await page.goto(`gallery://gallery/${shot.page}${shot.hash}`);
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.locator('.dj-shell').first().waitFor({ timeout: 15_000 });
      await shot.ready?.(page);
      await page.evaluate(() => document.fonts.ready);
      const png = await page.screenshot({
        fullPage: shot.fullPage === true,
        animations: 'disabled',
        caret: 'hide',
      });
      const baseline = join(baselineDir, file);
      if (update || !existsSync(baseline)) {
        mkdirSync(baselineDir, { recursive: true });
        writeFileSync(baseline, png);
        console.log(`${update ? 'wrote' : 'new '} ${file}`);
        if (!update)
          failures.push(`${file}: 기준 그림이 없어 새로 만들었습니다`);
        continue;
      }
      const result = await app.evaluate(
        (_electron, [expected, actual, tolerance]) =>
          globalThis.compareScreenshots(expected, actual, tolerance),
        [
          readFileSync(baseline).toString('base64'),
          png.toString('base64'),
          CHANNEL_TOLERANCE,
        ]
      );
      const keep = (diffPng) => {
        mkdirSync(actualDir, { recursive: true });
        writeFileSync(join(actualDir, file), png);
        if (diffPng) {
          writeFileSync(
            join(actualDir, file.replace(/\.png$/, '.diff.png')),
            Buffer.from(diffPng, 'base64')
          );
        }
      };
      if (!result.sameSize) {
        keep();
        failures.push(
          `${file}: 크기가 다릅니다 (기준 ${result.expected.width}x${result.expected.height}, 지금 ${result.actual.width}x${result.actual.height})`
        );
        continue;
      }
      const ratio = result.differing / result.total;
      const line = `${file}: 다른 화소 ${result.differing}/${result.total} (${(ratio * 100).toFixed(3)}%)`;
      if (ratio > MAX_DIFF_RATIO) {
        keep(result.diffPng);
        failures.push(line);
      } else {
        console.log(`ok  ${line}`);
      }
    }
  }
} finally {
  await app.close();
  rmSync(work, { recursive: true, force: true });
}
assert.deepEqual(
  failures,
  [],
  `화면이 기준 그림과 다릅니다. 실제·차이 그림: ${actualDir}\n의도한 변화라면 apps/desktop/e2e/visual/README.md 대로 기준 그림을 고칩니다.`
);
