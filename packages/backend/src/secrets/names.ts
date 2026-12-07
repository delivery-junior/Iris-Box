// 비밀값 이름의 규칙. 이름은 프로젝트 파일·설정에 적히는 값이라 사람이 읽을 수 있고 경로·명령에 끼워도 안전한 글자만 받는다.
import { IrisBoxError } from '@iris-box/core';

export const SECRET_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

export function checkSecretName(name: string): void {
  if (!SECRET_NAME.test(name)) {
    throw new IrisBoxError(
      'input',
      '비밀값 이름은 영문·숫자·밑줄·점·하이픈으로 100자 이내로 입력해 주세요.'
    );
  }
}
