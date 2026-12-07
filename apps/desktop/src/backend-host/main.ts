// utilityProcess 진입 파일. 로직은 host.ts 에 있다.
//
// 비밀값 통로(services.requestSecret)와 고른 경로(services.resolveGrant)는 host 가 이미 준비한다. 백엔드에 넘기는 것은
// @iris-box/backend 가 그 자리(createBackend 의 secrets 옵션, channelSecretStore)를 main 에 내놓은 뒤에 한 줄로 잇는다:
//   createBackend(environment, { secrets: channelSecretStore(services.requestSecret) })
import { createBackend } from '@iris-box/backend';
import { startBackendHost, type ParentPortLike } from './host.ts';

startBackendHost(
  (process as unknown as { parentPort: ParentPortLike }).parentPort,
  (environment) => createBackend(environment),
  (code) => process.exit(code)
);
