// HTTP 본문과 문구 문법. 본문은 문구라서 JSON 의 중괄호를 {{ }} 로 적어야 한다 (`{"a": 1}` 는 F002).
// 사람이 보통의 JSON 을 붙여 넣으면 변수 자리({이름})만 남기고 나머지 중괄호를 바꿔 준다.
import { parseTemplate } from '@iris-box/studio-core/template';

/** `{` 에서 시작하는 변수 하나(`{args}`, `{now|date:"M월"}`)의 끝(닫는 중괄호 다음 위치). 변수가 아니면 -1 */
function variableEnd(text: string, start: number): number {
  const next = text[start + 1];
  // JSON 의 객체는 `{` 뒤에 따옴표 · 공백 · 닫는 중괄호가 온다. 변수 이름은 글자로 시작한다
  if (next === undefined || /[\s"{}[\]]/.test(next)) return -1;
  const close = text.indexOf('}', start);
  if (close === -1) return -1;
  const candidate = text.slice(start, close + 1);
  const { parts, errors } = parseTemplate(candidate);
  return errors.length === 0 &&
    parts.length === 1 &&
    (parts[0] as { kind: string }).kind === 'var'
    ? close + 1
    : -1;
}

/**
 * 보통의 글(JSON)을 본문 문구로: 변수 자리는 그대로 두고, 나머지 `{` `}` 는 `{{` `}}` 로.
 * 결과를 render 하면 붙여 넣은 글에 변수 값이 들어간 것과 같다.
 */
export function escapeBody(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch === '{') {
      const end = variableEnd(text, i);
      if (end !== -1) {
        out += text.slice(i, end);
        i = end;
        continue;
      }
      out += '{{';
    } else if (ch === '}') {
      out += '}}';
    } else {
      out += ch;
    }
    i += 1;
  }
  return out;
}

/**
 * 본문이 보낼 때 JSON 모양인지. 변수 자리에 0 을 넣어 읽어 본다 (따옴표 안이면 "0", 밖이면 숫자 0).
 * 문구 문법이 틀렸으면 'template' (그 오류는 F002 로 따로 보인다)
 */
export function bodyShape(body: string): 'json' | 'not-json' | 'template' {
  const { parts, errors } = parseTemplate(body);
  if (errors.length > 0) return 'template';
  const filled = parts
    .map((part) => (part.kind === 'text' ? part.text : '0'))
    .join('');
  try {
    JSON.parse(filled);
    return 'json';
  } catch {
    return 'not-json';
  }
}
