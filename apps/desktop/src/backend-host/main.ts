// utilityProcess 진입 파일. 로직은 host.ts(제어 통로)와 assemble.ts(꽂을 구현)에 있다.
import { fileURLToPath } from 'node:url';
import { createBackend } from '@iris-box/backend';
import { backendOptions, botRunner, systemRoot } from './assemble.ts';
import { startBackendHost, type ParentPortLike } from './host.ts';

// 포장 전 실행(src/backend-host/main.ts, out/backend-host/main.js 모두)에서 저장소의 최상위 폴더
const devRoot = fileURLToPath(new URL('../../../../', import.meta.url));

startBackendHost(
  (process as unknown as { parentPort: ParentPortLike }).parentPort,
  (environment, services) =>
    createBackend(
      environment,
      backendOptions(environment, services, {
        proc: process,
        root: systemRoot(environment.resourcesDir, devRoot),
        runner: botRunner({
          execPath: process.execPath,
          resourcesDir: environment.resourcesDir,
          platform: environment.platform,
          env: process.env,
        }),
      })
    ),
  (code) => process.exit(code)
);
