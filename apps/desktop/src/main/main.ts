// Electron main 진입 파일. 로직은 app.ts 에 있다.
import { fileURLToPath } from 'node:url';
import * as electron from 'electron';
import { startMain, type ElectronLike } from './app.ts';

const at = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

startMain(electron as unknown as ElectronLike, {
  rendererDir: at('../renderer/'),
  preloadFile: at('../preload/preload.cjs'),
  backendEntry: at('../backend-host/main.js'),
  environment: {
    version: electron.app.getVersion(),
    homeDir: electron.app.getPath('userData'),
    resourcesDir: process.resourcesPath,
    platform: process.platform,
    arch: process.arch,
  },
});
