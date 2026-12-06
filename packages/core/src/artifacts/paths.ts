// 압축 안 항목 이름을 풀 위치 안의 상대 경로로 바꾼다. 조금이라도 이상하면 거절한다.
// 받은 묶음은 해시를 확인한 뒤에만 풀지만, 묶음을 만든 쪽(업스트림)도 완전히 믿지는 않는다.
import { IrisBoxError } from '../api/errors.ts';

/** 운영체제마다 뜻이 달라지는 글자: 역슬래시(Windows 구분자), 콜론(드라이브·NTFS 스트림), 제어 문자(U+0000–U+001F, U+007F) */
function hasForbiddenChar(name: string): boolean {
  for (const char of name) {
    const code = char.charCodeAt(0);
    if (char === '\\' || char === ':' || code < 0x20 || code === 0x7f)
      return true;
  }
  return false;
}

function reject(name: string, why: string): never {
  throw new IrisBoxError(
    'download',
    `압축 파일에 허용하지 않는 항목이 있습니다 (${why}): ${JSON.stringify(name)}`
  );
}

/**
 * 항목 이름에서 맨 앞의 묶음 폴더(`stripPrefix`, 예: `scrcpy-linux-x86_64-v5.0.1/`)를 떼고 나머지 경로 조각을 돌려준다.
 * 묶음 폴더 자체이면 빈 배열. `..`·`.`·빈 조각·절대 경로·묶음 폴더 밖의 항목은 거절한다.
 */
export function entrySegments(name: string, stripPrefix: string): string[] {
  if (hasForbiddenChar(name)) reject(name, '허용하지 않는 글자');
  if (name.startsWith('/')) reject(name, '절대 경로');
  const trimmed = name.endsWith('/') ? name.slice(0, -1) : name;
  const prefix = stripPrefix.endsWith('/')
    ? stripPrefix.slice(0, -1)
    : stripPrefix;
  let rest: string;
  if (prefix === '') rest = trimmed;
  else if (trimmed === prefix) return [];
  else if (trimmed.startsWith(`${prefix}/`))
    rest = trimmed.slice(prefix.length + 1);
  else return reject(name, '묶음 폴더 밖');
  const segments = rest.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..')
      reject(name, '경로 조각');
  }
  return segments;
}
