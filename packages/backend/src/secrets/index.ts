// 비밀값을 다루는 길. 저장소의 모양은 @iris-box/core 의 SecretStore 이고, 진짜 저장소(OS 키체인, Electron safeStorage)는
// main 프로세스에 있다. 백엔드는 그 모양을 주입받아 쓰기만 한다 — 이 폴더는 비밀값을 파일·로그에 쓰지 않는다.
//
//   main(safeStorage) ⇄ backend-host(channelSecretStore) → rememberSecrets(가림에 등록) → 영역 코드
//
// 영역 코드는 TOKENS.secrets 로 주입받은 저장소만 쓴다. 그 저장소는 읽고 쓴 값을 로그 가림에 자동으로 등록한다.
export { channelSecretStore, type SecretRequest } from './channel.ts';
export { MemorySecretStore } from './memory.ts';
export { checkSecretName, SECRET_NAME } from './names.ts';
export { rememberSecrets } from './remembering.ts';
export { unavailableSecretStore } from './unavailable.ts';
