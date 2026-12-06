// MCP 의 stdio 전송 + JSON-RPC 처리. SDK 없이 우리가 쓰는 부분만 직접 구현한다 (이유: docs/MCP.md).
//
// 두 세대를 함께 받는다 (스펙 2026-07-28 "Versioning — dual-era server"):
// - modern (2026-07-28): 핸드셰이크 없음. 요청마다 params._meta 에 프로토콜 버전과 클라이언트 기능이 온다.
//   server/discover 로 지원 버전을 알린다. 결과에는 resultType 과 _meta.serverInfo 를 붙인다.
// - legacy (2025-11-25 이하): initialize → notifications/initialized 뒤에 요청을 받는다.
// 한 줄에 메시지 하나(줄바꿈으로 구분). 표준 출력에는 MCP 메시지 말고는 아무것도 쓰지 않는다.

export const MODERN_VERSIONS = ['2026-07-28'];
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SUPPORTED_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
/** 한 줄(메시지 하나)의 최대 크기. 이 서버가 받는 요청은 모두 작다. */
export const MAX_LINE_BYTES = 1024 * 1024;
/** tools/list·server/discover 결과를 클라이언트가 캐시해도 되는 시간 (도구 목록은 프로세스가 끝날 때까지 바뀌지 않는다) */
export const LIST_TTL_MS = 60_000;

const PV = 'io.modelcontextprotocol/protocolVersion';
const CAPS = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export const ERR = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  UNSUPPORTED_PROTOCOL_VERSION: -32022,
};

/** 프로토콜 수준 오류 (도구 실행 실패는 이것이 아니라 isError 결과로 돌려준다) */
export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/**
 * 바이트 조각을 받아 줄 단위로 넘긴다. 줄 하나가 max 바이트를 넘으면 그 줄은 버리고 onOversize 를 한 번 부른다
 * (끝없이 쌓아 두지 않는다).
 */
export function lineSplitter(max, onLine, onOversize) {
  let parts = [];
  let size = 0;
  let skipping = false;
  return {
    push(buf) {
      let start = 0;
      for (;;) {
        const nl = buf.indexOf(10, start);
        const end = nl === -1 ? buf.length : nl;
        if (!skipping) {
          size += end - start;
          if (size > max) {
            skipping = true;
            parts = [];
            onOversize();
          } else {
            parts.push(buf.subarray(start, end));
          }
        }
        if (nl === -1) return;
        if (!skipping) onLine(Buffer.concat(parts).toString('utf8'));
        parts = [];
        size = 0;
        skipping = false;
        start = nl + 1;
      }
    },
    end() {
      if (!skipping && size > 0) onLine(Buffer.concat(parts).toString('utf8'));
    },
  };
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const validId = (id) => typeof id === 'string' || Number.isInteger(id);

/**
 * MCP 메시지 처리기. 바이트 스트림을 모른다 — 줄(메시지 하나)을 받고 write 로 내보낸다. stdio 연결은 stdio.mjs.
 * @param {{
 *   serverInfo: { name: string, version: string },
 *   instructions: string,
 *   tools: import('./tools.mjs').ToolSet,
 *   write(message: object): void,
 *   log(line: string): void,
 * }} opts
 * @returns {{ handleLine(line: string): void, oversize(): void, drain(): Promise<void> }}
 */
export function createRpcServer({ serverInfo, instructions, tools, write, log }) {
  let initialized = false;
  /** 처리 중인 요청: id → AbortController. notifications/cancelled 로 멈춘다. */
  const pending = new Map();
  const running = new Set();

  const reply = (id, result) => write({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message, data) =>
    write({ jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } });

  const capabilities = { tools: { listChanged: false } };

  function discover() {
    return { supportedVersions: SUPPORTED_VERSIONS, capabilities, instructions, ttlMs: LIST_TTL_MS, cacheScope: 'private' };
  }

  async function callTool(params, signal) {
    if (typeof params.name !== 'string') throw new RpcError(ERR.INVALID_PARAMS, 'tools/call: name 이 필요합니다');
    const args = params.arguments ?? {};
    if (!isObject(args)) throw new RpcError(ERR.INVALID_PARAMS, 'tools/call: arguments 는 객체여야 합니다');
    if (!tools.list().some((t) => t.name === params.name)) throw new RpcError(ERR.INVALID_PARAMS, `Unknown tool: ${params.name}`);
    return tools.call(params.name, args, { signal });
  }

  /** 두 세대가 함께 쓰는 메서드. legacy 는 initialize 뒤에만 부를 수 있다. */
  async function dispatch(method, params, signal, modern) {
    switch (method) {
      case 'ping':
        return {};
      case 'tools/list':
        return modern ? { tools: tools.list(), ttlMs: LIST_TTL_MS, cacheScope: 'private' } : { tools: tools.list() };
      case 'tools/call':
        return callTool(params, signal);
      case 'server/discover':
        return discover();
      default:
        throw new RpcError(ERR.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }

  async function handleRequest(msg) {
    const params = msg.params ?? {};
    if (!isObject(params)) throw new RpcError(ERR.INVALID_PARAMS, 'params 는 객체여야 합니다');

    if (msg.method === 'initialize') {
      // legacy 핸드셰이크. 요청한 버전을 지원하면 그대로, 아니면 지원하는 가장 새 legacy 버전으로 답한다.
      const asked = params.protocolVersion;
      const protocolVersion = LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0];
      initialized = true;
      return { protocolVersion, capabilities, serverInfo, instructions };
    }

    const meta = isObject(params._meta) ? params._meta : {};
    if (Object.hasOwn(meta, PV)) {
      const version = meta[PV];
      if (!MODERN_VERSIONS.includes(version)) {
        throw new RpcError(ERR.UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', {
          supported: SUPPORTED_VERSIONS,
          requested: String(version),
        });
      }
      if (!isObject(meta[CAPS])) throw new RpcError(ERR.INVALID_PARAMS, `_meta 에 ${CAPS} 가 없습니다`);
      const result = await dispatch(msg.method, params, pending.get(msg.id).signal, true);
      return { ...result, resultType: 'complete', _meta: { [SERVER_INFO]: serverInfo } };
    }

    if (msg.method === 'server/discover') throw new RpcError(ERR.INVALID_PARAMS, `server/discover 에는 _meta.${PV} 가 필요합니다`);
    if (!initialized && msg.method !== 'ping') {
      throw new RpcError(ERR.INVALID_REQUEST, `initialize 를 먼저 보내거나 요청마다 _meta.${PV} 를 넣으세요`);
    }
    return dispatch(msg.method, params, pending.get(msg.id).signal, false);
  }

  function handleNotification(msg) {
    // notifications/initialized 등은 할 일이 없다. 모르는 알림은 무시한다 (JSON-RPC 규칙).
    if (msg.method !== 'notifications/cancelled' || !isObject(msg.params)) return;
    const ctl = pending.get(msg.params.requestId);
    if (ctl) ctl.abort();
  }

  async function runRequest(msg) {
    const ctl = new AbortController();
    pending.set(msg.id, ctl);
    try {
      const result = await handleRequest(msg);
      if (!ctl.signal.aborted) reply(msg.id, result);
    } catch (e) {
      // 취소된 요청에는 아무것도 보내지 않는다 (스펙: cancellation)
      if (ctl.signal.aborted) return;
      if (e instanceof RpcError) fail(msg.id, e.code, e.message, e.data);
      else {
        log(`iris-box mcp: 처리하지 못한 오류 (${msg.method}): ${e}`);
        fail(msg.id, ERR.INTERNAL, 'Internal error');
      }
    } finally {
      if (pending.get(msg.id) === ctl) pending.delete(msg.id);
    }
  }

  return {
    /** 줄 하나를 처리한다. 응답은 write 로 나간다. */
    handleLine(line) {
      const text = line.trim();
      if (!text) return;
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        fail(null, ERR.PARSE, 'Parse error');
        return;
      }
      if (Array.isArray(msg)) {
        fail(null, ERR.INVALID_REQUEST, 'Batch requests are not supported');
        return;
      }
      if (!isObject(msg) || msg.jsonrpc !== '2.0') {
        fail(isObject(msg) && validId(msg.id) ? msg.id : null, ERR.INVALID_REQUEST, 'Invalid Request');
        return;
      }
      // 클라이언트가 보낸 응답(우리는 요청을 보내지 않으므로 올 일이 없다)은 무시한다.
      if (!Object.hasOwn(msg, 'method')) return;
      const isRequest = Object.hasOwn(msg, 'id');
      if (typeof msg.method !== 'string' || (isRequest && !validId(msg.id))) {
        fail(isRequest && validId(msg.id) ? msg.id : null, ERR.INVALID_REQUEST, 'Invalid Request');
        return;
      }
      if (!isRequest) {
        handleNotification(msg);
        return;
      }
      const p = runRequest(msg);
      running.add(p);
      p.finally(() => running.delete(p));
    },
    /** 한 줄이 너무 길 때 */
    oversize() {
      fail(null, ERR.INVALID_REQUEST, `Message too large (max ${MAX_LINE_BYTES} bytes)`);
    },
    /** 처리 중인 요청이 모두 끝날 때까지 기다린다 */
    async drain() {
      while (running.size) await Promise.all([...running]);
    },
  };
}
