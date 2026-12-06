// 전송 계층: 계약의 봉투를 NestJS 처리기에 잇는다.
// 지금 있는 것: 왕복(req/res)과 구독(sub/evt/unsub/end), 입력 검사, 오류 바꾸기.
// 남은 것(docs/WORK-BREAKDOWN.md WP-07): 개발 빌드에서 출력 검사, 모든 영역이 채워진 뒤 missing() 이 비어 있는지 시작할 때 확인.
export { PassThroughFilter } from './pass-through.filter.ts';
export { PortServer } from './port-server.ts';
