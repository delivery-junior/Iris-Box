// Electron main 진입 파일. 로직은 app.ts 에 있다.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as electron from 'electron';
import { startMain, type ElectronLike } from './app.ts';
import { settleUserData } from './user-data.ts';

// 설정 폴더(userData)를 "Iris-Box" 로 정하고 옛 폴더(@iris-box/desktop)를 옮긴다 — 앱이 준비되기 전, 앱 하나만 잠금보다 먼저 (user-data.ts)
const userData = settleUserData(electron.app);

const at = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

startMain(electron as unknown as ElectronLike, {
  rendererDir: at('../renderer/'),
  preloadFile: at('../preload/preload.cjs'),
  backendEntry: at('../backend-host/main.js'),
  // 포장한 앱의 resources/tray (electron-builder.yml). 포장 전 실행에는 없으므로 기본 그림을 쓴다
  trayDir: join(process.resourcesPath, 'tray'),
  // 새 버전 확인(GitHub Releases 조회)은 포장한 앱에서만
  checkForUpdates: electron.app.isPackaged,
  // 새 봇 프로젝트를 둘 곳의 기본값 (폴더 고르기 창이 처음 여는 곳)
  projectsDir: join(electron.app.getPath('documents'), 'Iris-Box'),
  environment: {
    version: electron.app.getVersion(),
    homeDir: userData,
    resourcesDir: process.resourcesPath,
    platform: process.platform,
    arch: process.arch,
  },
});
