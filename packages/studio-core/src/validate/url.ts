// F012: http 단계의 주소. 저장할 때 막을 수 있는 것만 막는다 — 실행할 때(이름 풀이 뒤)의 사설망 차단은 런타임이 한 번 더 한다.
// 사설 대역(IP 로 적은 것)은 프로젝트의 허용 목록(docs/STUDIO.md 2.6)에 맞으면 통과, Iris 주소는 언제나 막는다.
// 주소에 쓴 `{config.이름}` 은 프로젝트 상수로 바꿔 본다. 그 밖의 변수가 서버 이름 자리까지 들어가면 막는다.
import { lookup } from '../template/engine.ts';
import { parseTemplate } from '../template/parse.ts';
import { REASONS } from './messages.ts';
import {
  allowsAddress,
  allowsAddressOnOtherPort,
  classifyAddress,
  isIrisHost,
  parseIp,
  urlHost,
  urlPort,
  type AllowRule,
} from './network.ts';

/** 허용 목록 · Iris 주소 (검증할 때 프로젝트와 백엔드에서 받는다) */
export interface UrlPolicy {
  rules: readonly AllowRule[];
  irisHosts: readonly string[];
}

const NO_POLICY: UrlPolicy = { rules: [], irisHosts: [] };

/** 막힌 사설 주소: 허용 목록에 맞으면 null, 줄은 있는데 포트가 없으면 그 이유 */
function privateProblem(url: URL, policy: UrlPolicy): string | null {
  const address = urlHost(url);
  if (allowsAddress(policy.rules, url, address)) return null;
  if (allowsAddressOnOtherPort(policy.rules, url, address))
    return REASONS.urlPortNotAllowed(urlPort(url));
  return REASONS.urlPrivate;
}

function hostProblem(url: URL, policy: UrlPolicy): string | null {
  const host = urlHost(url);
  if (isIrisHost(policy.irisHosts, host)) return REASONS.urlIris;
  if (host === 'localhost' || host.endsWith('.localhost'))
    return REASONS.urlLocal;
  // URL 은 IPv4 를 점 넷의 10진수로 바꿔 둔다 (예: http://2130706433/ → 127.0.0.1)
  const address = parseIp(host);
  if (address === null) return null;
  switch (classifyAddress(address)) {
    case 'local':
      return REASONS.urlLocal;
    case 'private':
      return privateProblem(url, policy);
    case 'reserved':
      return REASONS.urlReserved;
    case 'public':
      return null;
  }
}

/**
 * 주소를 쓸 수 없는 이유. 문제가 없으면 null.
 * @param url 단계에 적힌 주소(변수 포함)
 * @param config 프로젝트 상수 (`{config.이름}` 을 바꿔 본다)
 * @param policy 허용 목록과 Iris 주소 (없으면 사설 대역을 모두 막는다)
 */
export function urlProblem(
  url: string,
  config: Readonly<Record<string, string>>,
  policy: UrlPolicy = NO_POLICY
): string | null {
  // config 변수는 값으로 바꾸고, 다른 변수는 표시로 남긴다
  const MARK = '\u0000';
  let text = '';
  for (const part of parseTemplate(url).parts) {
    if (part.kind === 'text') text += part.text;
    else if (part.path[0] === 'config' && part.filters.length === 0)
      text += String(lookup(config, part.path.slice(1)) ?? MARK);
    else text += MARK;
  }
  const authorityEnd = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(text);
  const head = authorityEnd === null ? text : authorityEnd[0];
  if (head.includes(MARK)) return REASONS.urlVariableHost;
  let parsed: URL;
  let other: URL;
  try {
    parsed = new URL(text.replaceAll(MARK, 'x'));
    other = new URL(text.replaceAll(MARK, 'y'));
  } catch {
    return REASONS.urlInvalid;
  }
  // 실제 요청과 같은 규칙(WHATWG URL)으로 읽어, 변수 자리의 값에 따라 서버가 달라지면 막는다.
  // 예: https:///{args} 는 서버 자리가 비어 있어 변수 값이 서버 이름이 된다
  if (parsed.host !== other.host) return REASONS.urlVariableHost;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    return REASONS.urlScheme;
  if (parsed.username !== '' || parsed.password !== '')
    return REASONS.urlCredentials;
  return hostProblem(parsed, policy);
}
