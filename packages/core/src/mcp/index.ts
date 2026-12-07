// MCP 서버 핵심 (api/mcp.ts 의 구현). lib/mcp/{jsonrpc,send,tools,server,stdio}.mjs 를 옮겼다.
// 인자 해석과 `iris-box mcp` 명령(lib/mcp/command.mjs)은 CLI 와 함께 옮긴다 (WP-02).
export * from './features.ts';
export * from './jsonrpc.ts';
export * from './send.ts';
export * from './server.ts';
export * from './stdio.ts';
export * from './tools.ts';
