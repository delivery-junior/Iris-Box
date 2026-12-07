// 전송 계층: 계약의 봉투를 NestJS 처리기에 잇는다.
// 왕복(req/res)과 구독(sub/evt/unsub/end), 입력 검사, 개발 빌드의 출력 검사, 오류 바꾸기,
// 같은 이름의 처리기 두 번 등록 찾기. 시작할 때의 "모든 이름에 처리기 하나씩" 확인은 create-backend.ts 가 한다.
export {
  INTERNAL,
  RPC_MESSAGES,
  RpcFailure,
  notImplemented,
  toRpcError,
} from './errors.ts';
export { PassThroughFilter } from './pass-through.filter.ts';
export {
  CONTRACT_NAMES,
  PortServer,
  type PortServerOptions,
} from './port-server.ts';
