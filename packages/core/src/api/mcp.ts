// MCP 서버 핵심의 모양. 구현은 진행 중인 lib/mcp/ (createMcpServer) 를 옮긴다 (docs/WORK-BREAKDOWN.md WP-03).
// 전송 계층(stdio)과 분리되어 있어 CLI(`iris-box mcp`)와 데스크톱 백엔드가 같은 서버를 쓴다.
import type { IrisConnection, SendPolicy } from './iris-ex.ts';

export interface McpServerConfig {
  connection: IrisConnection;
  /** 읽을 수 있는 방. 비어 있으면 모든 방 */
  readRooms: readonly string[];
  /** 없으면 보내기 도구 자체를 노출하지 않는다 (기본 읽기 전용) */
  send?: SendPolicy;
  /** 전화번호 등 가림 */
  redact: boolean;
}

export interface McpServer {
  /** JSON-RPC 한 줄을 받아 처리하고, 응답이 있으면 write 로 내보낸다 */
  handleLine(line: string): Promise<void>;
  /** 처리 중인 요청을 마치고 끝낸다 */
  close(): Promise<void>;
}

export interface McpServerFactory {
  create(config: McpServerConfig, write: (line: string) => void): McpServer;
}
