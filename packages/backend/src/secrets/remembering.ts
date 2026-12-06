// 저장소를 감싸 읽고 쓴 값을 로그 가림(Redactor)에 기억시킨다.
// 영역 코드가 비밀값을 실수로 로그에 넣어도 파일·화면에는 *** 로 나간다.
// 지운 값도 계속 기억한다 — 지우기 전에 메모리 어딘가(봇의 환경 변수, 오류 메시지)에 남았을 수 있다.
import type { SecretStore } from '@iris-box/core';
import type { Redactor } from '../logging/redact.ts';
import { checkSecretName } from './names.ts';

export function rememberSecrets(
  inner: SecretStore,
  redactor: Redactor
): SecretStore {
  return {
    async get(name) {
      checkSecretName(name);
      const value = await inner.get(name);
      if (value !== undefined) redactor.remember(value);
      return value;
    },
    async set(name, value) {
      checkSecretName(name);
      redactor.remember(value);
      await inner.set(name, value);
    },
    async delete(name) {
      checkSecretName(name);
      await inner.delete(name);
    },
    list: () => inner.list(),
  };
}
