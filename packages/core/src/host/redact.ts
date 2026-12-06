// 로그·오류 글에서 비밀값(접속 토큰 등)을 가린다. 화면·파일에 남기기 전에 부른다.

export const REDACTED = '[가림]';

/**
 * text 안의 secrets 값을 모두 REDACTED 로 바꾼다. 긴 값부터 바꿔서, 한 값이 다른 값의 일부여도 남는 조각이 없다.
 * 4자보다 짧은 값은 가리지 않는다 — 흔한 글자까지 지워 글을 읽을 수 없게 되기 때문이다(그런 값은 비밀값으로 쓰지 않는다).
 */
export function redact(
  text: string,
  secrets: Iterable<string | undefined>
): string {
  const values = [...new Set(secrets)]
    .filter((s): s is string => typeof s === 'string' && s.length >= 4)
    .sort((a, b) => b.length - a.length);
  let out = text;
  for (const value of values) out = out.split(value).join(REDACTED);
  return out;
}
