// 사용자에게 한 줄로 보여 주고 종료 코드 1 로 끝낼 오류. 그 밖의 오류(버그)는 그대로 던져 스택이 보이게 한다.
export class CliError extends Error {}
