// app.* — 앱 자체 (왕복 확인, 버전, 편집기 열기).
import { Type } from 'typebox';
import { event, method } from './define.ts';

const Empty = Type.Object({}, { additionalProperties: false });

export const EDITOR_IDS = [
  'vscode',
  'cursor',
  'windsurf',
  'zed',
  'system',
] as const;

export const appMethods = {
  /** 왕복 확인. 받은 nonce 를 그대로 돌려준다 */
  'app.ping': method(
    Type.Object(
      { nonce: Type.String({ minLength: 1, maxLength: 64 }) },
      { additionalProperties: false }
    ),
    Type.Object({
      nonce: Type.String(),
      backendVersion: Type.String(),
      /** 백엔드가 뜬 뒤 지난 시간 */
      uptimeMs: Type.Number(),
    })
  ),
  /** 이 컴퓨터에서 찾은 편집기 */
  'app.editors': method(
    Empty,
    Type.Object({
      editors: Type.Array(
        Type.Object({ id: Type.Enum(EDITOR_IDS), name: Type.String() })
      ),
    })
  ),
  /**
   * 프로젝트 폴더(와 파일·줄)를 편집기로 연다. 경로는 프로젝트 폴더 기준이며 그 밖을 가리키면 거절한다.
   * 찾은 편집기가 없으면 운영체제의 파일 관리자로 폴더를 연다 (opened: 'folder').
   */
  'app.openInEditor': method(
    Type.Object(
      {
        projectId: Type.String(),
        editor: Type.Optional(Type.Enum(EDITOR_IDS)),
        file: Type.Optional(Type.String({ maxLength: 500 })),
        line: Type.Optional(Type.Integer({ minimum: 1 })),
      },
      { additionalProperties: false }
    ),
    Type.Object({ opened: Type.Enum(['editor', 'folder']) })
  ),
} as const;

export const appEvents = {
  /** 백엔드 로그 (화면의 "로그" 탭). 비밀값은 백엔드에서 이미 가려져 있다 */
  'app.log': event(
    Empty,
    Type.Object({
      timeMs: Type.Number(),
      level: Type.Enum(['debug', 'info', 'warn', 'error']),
      source: Type.String(),
      message: Type.String(),
    })
  ),
} as const;
