// 저장소가 주입되지 않았을 때의 기본값. 조용히 메모리에 두거나 파일로 쓰지 않고, 쓰려고 하면 한 줄 오류로 알린다.
import { IrisBoxError, type SecretStore } from '@iris-box/core';

function unavailable(): never {
  throw new IrisBoxError(
    'config',
    '비밀값 저장소가 연결되지 않았습니다. 앱을 다시 시작해 주세요.'
  );
}

export const unavailableSecretStore: SecretStore = {
  get: async () => unavailable(),
  set: async () => unavailable(),
  delete: async () => unavailable(),
  list: async () => unavailable(),
};
