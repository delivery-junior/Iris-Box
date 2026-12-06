// utilityProcess 진입 파일. 로직은 host.ts 에 있다.
import { createBackend } from '@iris-box/backend';
import { startBackendHost, type ParentPortLike } from './host.ts';

startBackendHost(
  (process as unknown as { parentPort: ParentPortLike }).parentPort,
  createBackend,
  (code) => process.exit(code)
);
