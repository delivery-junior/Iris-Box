// 로그·오류 글에서 비밀값(접속 토큰 등)을 가린다. 화면·파일에 남기기 전에 부른다.

export const REDACTED = '[가림]';

/**
 * text 안의 secrets 값을 모두 REDACTED 로 바꾼다. 원래 글에서 모든 값의 자리를 먼저 찾고 겹치거나 맞닿은 자리를 하나로
 * 합친 뒤 바꾼다 — 두 값이 서로 걸쳐 있어도(하나가 다른 것의 일부여도) 어느 쪽의 조각도 남지 않는다.
 * 4자보다 짧은 값은 가리지 않는다 — 흔한 글자까지 지워 글을 읽을 수 없게 되기 때문이다(그런 값은 비밀값으로 쓰지 않는다).
 */
export function redact(
  text: string,
  secrets: Iterable<string | undefined>
): string {
  const ranges: [number, number][] = [];
  for (const value of new Set(secrets)) {
    if (typeof value !== 'string' || value.length < 4) continue;
    for (
      let at = text.indexOf(value);
      at >= 0;
      at = text.indexOf(value, at + 1)
    )
      ranges.push([at, at + value.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of ranges) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  let out = '';
  let from = 0;
  for (const [start, end] of merged) {
    out += text.slice(from, start) + REDACTED;
    from = end;
  }
  return out + text.slice(from);
}
