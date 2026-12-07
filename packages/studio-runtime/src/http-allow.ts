// http 단계가 연결해도 되는 주소의 판정 — docs/STUDIO.md 2.6 "HTTP 단계의 허용 주소".
// address.ts 의 차단(이 컴퓨터·사설망·특수 용도) 위에 프로젝트의 허용 목록을 얹는다. 허용 목록은 막힌 주소 가운데
// 사설 대역만 열 수 있고(studio-core 의 같은 판정을 쓴다), 연결한 Iris 는 무엇을 적어도 열지 않는다.
//
// 이 판정은 연결 직전, 이름을 푼 뒤의 주소마다 부른다(node-environment.ts 의 guardedLookup · sendRequest).
// 연결은 검사한 그 주소로만 하므로 검사 뒤에 DNS 가 바뀌어도(재바인딩) 빠져나가지 못하고, 리디렉션은 따르지 않는다.
import { lookup } from 'node:dns/promises';
import type { ProjectNetwork } from '@iris-box/studio-core';
import {
  allowRules,
  allowsAddress,
  isIrisHost,
  urlHost,
  type AllowRule,
} from '@iris-box/studio-core/validate';
import { blockedReason } from './address.ts';

export const HTTP_ALLOW_MESSAGES = {
  iris: 'Iris 주소로는 요청할 수 없습니다',
} as const;

export interface HttpTargetPolicy {
  /** 프로젝트의 허용 목록에서 실제로 여는 줄 */
  rules: readonly AllowRule[];
  /** 연결한 Iris 의 이름과 그 이름이 풀린 주소 (`resolveIrisHosts`) */
  irisHosts: readonly string[];
}

/** 프로젝트 설정과 Iris 호스트로 판정 기준을 만든다. 프로젝트가 바뀌면 다시 만든다 */
export function httpTargetPolicy(
  network: ProjectNetwork | undefined,
  irisHosts: readonly string[]
): HttpTargetPolicy {
  return { rules: allowRules(network), irisHosts };
}

/**
 * 이 URL 로 요청할 때 연결할 주소 하나를 판정한다. 막으면 이유, 아니면 null.
 * sendRequest 의 `checkAddress` 자리에 그대로 넣는다 (URL 에 IP 를 적었으면 그 IP 로, 이름이면 풀린 주소마다 불린다).
 */
export function addressCheck(
  url: URL,
  policy: HttpTargetPolicy
): (address: string) => string | null {
  const irisName = isIrisHost(policy.irisHosts, urlHost(url));
  return (address) => {
    if (irisName || isIrisHost(policy.irisHosts, address))
      return HTTP_ALLOW_MESSAGES.iris;
    const reason = blockedReason(address);
    if (reason === null) return null;
    return allowsAddress(policy.rules, url, address) ? null : reason;
  };
}

/** 이름 하나를 풀어 주소 목록을 주는 함수 */
export type ResolveAll = (hostname: string) => Promise<string[]>;

/** 실제 봇 프로세스: 운영체제의 이름 풀이(getaddrinfo — hosts 파일·mDNS 포함), 나온 주소 전부 */
export const nodeResolveAll: ResolveAll = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * 연결한 Iris 의 호스트(이름 또는 IP)와 그 이름이 풀린 주소. 허용 목록의 다른 이름이 같은 기기로 풀려도 막으려는 것이다.
 * 이름을 풀지 못하면 이름만 둔다(그때도 주소가 사설·이 컴퓨터면 허용 목록에 없는 한 막힌다).
 */
export async function resolveIrisHosts(
  irisHost: string | null,
  resolve: ResolveAll = nodeResolveAll
): Promise<string[]> {
  if (irisHost === null || irisHost === '') return [];
  const host = irisHost.replace(/^\[(.*)\]$/, '$1');
  try {
    return [host, ...(await resolve(host))];
  } catch {
    return [host];
  }
}
