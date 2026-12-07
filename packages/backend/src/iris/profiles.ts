// 접속 프로필 파일(<설정 폴더>/iris-connections.json). 토큰 값은 여기 없다 — SecretStore 에 tokenSecret 이름으로 둔다.
import { IrisBoxError, type ConnectionProfile } from '@iris-box/core';
import { Type } from 'typebox';

export const CONNECTIONS_FILE = 'iris-connections.json';
export const MAX_PROFILES = 50;

/** 프로필 id: 비밀값 이름·파일에 그대로 끼워도 안전한 글자만 */
export const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const ProfileSchema = Type.Object(
  {
    id: Type.String({ pattern: PROFILE_ID.source }),
    name: Type.String({ minLength: 1, maxLength: 40 }),
    kind: Type.Enum(['local', 'remote']),
    url: Type.String({ minLength: 1, maxLength: 300 }),
    tlsFingerprint: Type.Optional(Type.String({ maxLength: 100 })),
    tokenSecret: Type.String({ minLength: 1, maxLength: 100 }),
  },
  { additionalProperties: false }
);

export const ConnectionsSchema = Type.Object(
  { profiles: Type.Array(ProfileSchema, { maxItems: MAX_PROFILES }) },
  { additionalProperties: false }
);

export const NO_CONNECTIONS = { profiles: [] as ConnectionProfile[] };

/** 프로필의 토큰을 두는 비밀값 이름 */
export const tokenSecretOf = (profileId: string) => `iris.${profileId}.token`;

/**
 * Iris-EX 주소를 검사하고 맞춘 꼴로 돌려준다: http(s) 만, 사용자 정보·쿼리·조각 없이, 끝의 / 없이.
 * 문구에 받은 주소를 그대로 넣지 않는다 (사용자가 토큰을 주소에 붙여 넣었을 수 있다).
 */
export function normalizeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IrisBoxError('input', 'Iris-EX 주소가 올바르지 않습니다.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new IrisBoxError(
      'input',
      'Iris-EX 주소는 http:// 또는 https://로 시작해야 합니다.'
    );
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new IrisBoxError(
      'input',
      'Iris-EX 주소에 사용자 정보나 쿼리(?token= 등)를 포함하지 마세요. 토큰은 따로 입력합니다.'
    );
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}

/** 저장할 주소 글자 (끝의 / 없이) */
export const urlText = (url: URL) => url.href.replace(/\/+$/, '');
