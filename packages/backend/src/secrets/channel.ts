// 요청 하나를 보내고 답 하나를 받는 통로(예: utilityProcess 의 parentPort → main 의 safeStorage)를 SecretStore 로 바꾼다.
// 통로를 실제로 잇는 것은 apps/desktop 의 backend-host 와 main 이다. 여기는 요청의 모양과 답의 검사만 한다.
// 답은 다른 프로세스에서 왔으므로 요청마다 정해진 모양(아래 주석, 그 밖의 키는 없음)인지 확인하고, 틀리면 값을 쓰지 않고 오류로 알린다 (값은 오류 메시지에 넣지 않는다).
import { IrisBoxError, type SecretStore } from '@iris-box/core';

/** backend → main 으로 가는 요청. main 의 답은 아래 각 줄의 주석 모양이다 */
export type SecretRequest =
  /** → { value?: string } */
  | { op: 'get'; name: string }
  /** → {} */
  | { op: 'set'; name: string; value: string }
  /** → {} */
  | { op: 'delete'; name: string }
  /** → { names: string[] } */
  | { op: 'list' };

function broken(): never {
  throw new IrisBoxError(
    'config',
    '비밀값 저장소의 응답이 올바르지 않습니다. 앱을 다시 시작해 주세요.'
  );
}

/** 답이 배열이 아닌 객체이고, 키가 allowed 안에만 있는지 확인한다 ({ error } 같은 답은 성공이 아니다) */
function answerOf(
  answer: unknown,
  allowed: readonly string[]
): Record<string, unknown> {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    broken();
  }
  if (!Object.keys(answer).every((key) => allowed.includes(key))) broken();
  return answer as Record<string, unknown>;
}

export function channelSecretStore(
  request: (message: SecretRequest) => Promise<unknown>
): SecretStore {
  return {
    async get(name) {
      const { value } = answerOf(await request({ op: 'get', name }), ['value']);
      if (value === undefined) return undefined;
      if (typeof value !== 'string') broken();
      return value;
    },
    async set(name, value) {
      answerOf(await request({ op: 'set', name, value }), []);
    },
    async delete(name) {
      answerOf(await request({ op: 'delete', name }), []);
    },
    async list() {
      const { names } = answerOf(await request({ op: 'list' }), ['names']);
      if (
        !Array.isArray(names) ||
        !names.every((name) => typeof name === 'string')
      ) {
        broken();
      }
      return names as string[];
    },
  };
}
