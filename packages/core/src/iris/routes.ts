// 경로 정책: 누가 쓰느냐(api/iris-ex.ts 의 IrisRoutePolicy)에 따라 부를 수 있는 Iris-EX 경로 전부.
// 여기에 없는 경로는 요청을 만들기 전에 거절한다. IRIS_FORBIDDEN_ROUTES(/aot, /query, /decrypt, DELETE /chat/logs,
// /process-command)는 어느 정책에도 넣지 않는다 — 테스트가 확인한다.
import type { IrisRoutePolicy } from '../api/iris-ex.ts';

/** HTTP 메서드, 또는 /ws 연결을 뜻하는 'WS' */
export type IrisRouteMethod = 'GET' | 'POST' | 'WS';
export type IrisRoute = readonly [IrisRouteMethod, RegExp];

/**
 * MCP 서버가 부를 수 있는 경로. lib/mcp/iris.mjs 의 ALLOWED_ROUTES 에 Iris-EX 0.2.0 의 읽기 경로 둘을 더했다
 * (보낸 결과, /healthz). 설정 쓰기(POST /config/*)·데몬 로그(/ex/logs)는 넣지 않는다.
 */
export const MCP_ROUTES: readonly IrisRoute[] = [
  ['GET', /^\/process-status$/],
  ['GET', /^\/ex\/info$/],
  ['GET', /^\/rooms$/],
  ['GET', /^\/room\/-?\d{1,20}$/],
  ['GET', /^\/room\/-?\d{1,20}\/members$/],
  ['GET', /^\/chat\/-?\d{1,20}$/],
  ['GET', /^\/chat\/-?\d{1,20}\/messages$/],
  ['POST', /^\/search$/],
  ['POST', /^\/reply$/],
  ['WS', /^\/ws$/],
  // Iris-EX 0.2.0: 살아 있는지·보내는 길 상태(/healthz?deep=1, 인증 없음), 보낸 결과(ex_request_id 는 영문·숫자·._-)
  ['GET', /^\/healthz$/],
  ['GET', /^\/ex\/reply\/[A-Za-z0-9._-]{1,64}$/],
];

/**
 * 데스크톱 Studio: MCP 의 경로 + 삭제된 메시지 원문, 설정 읽기, 데몬 로그(/ex/logs, 읽기 전용),
 * 닉네임 변경 이벤트 켜기·끄기(POST /config/memberevents). 다른 설정 쓰기(POST /config/*)는 넣지 않는다 —
 * 필요해지면 그 메서드와 함께 이름별로 더한다.
 */
export const STUDIO_ROUTES: readonly IrisRoute[] = [
  ...MCP_ROUTES,
  ['GET', /^\/chat\/-?\d{1,20}\/deleted$/],
  ['GET', /^\/config$/],
  ['GET', /^\/ex\/logs$/],
  ['POST', /^\/config\/memberevents$/],
];

const POLICIES: Record<IrisRoutePolicy, readonly IrisRoute[]> = {
  mcp: MCP_ROUTES,
  studio: STUDIO_ROUTES,
};

/** lib/mcp/iris.mjs 의 ALLOWED_ROUTES 와 같은 이름 (MCP 정책) */
export const ALLOWED_ROUTES = MCP_ROUTES;

export function routesFor(policy: IrisRoutePolicy): readonly IrisRoute[] {
  return POLICIES[policy];
}

export function isAllowedRoute(
  method: string,
  path: string,
  policy: IrisRoutePolicy = 'mcp'
): boolean {
  return routesFor(policy).some(([m, re]) => m === method && re.test(path));
}
