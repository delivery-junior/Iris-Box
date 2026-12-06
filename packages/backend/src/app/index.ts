// app.* 영역: 왕복 확인, 편집기 찾기·열기, 백엔드 로그.
import { Module, type DynamicModule } from '@nestjs/common';
import { AppController, EDITOR_HOST } from './app.controller.ts';
import type { EditorHost } from './editors.ts';

export { AppController, EDITOR_HOST } from './app.controller.ts';
export {
  SYSTEM_EDITOR_NAME,
  editorArgs,
  fileManager,
  findEditors,
  nodeEditorHost,
  resolveInside,
  type EditorHost,
  type EditorId,
  type FoundEditor,
} from './editors.ts';

@Module({})
export class AppAreaModule {
  static register(editorHost: EditorHost): DynamicModule {
    return {
      module: AppAreaModule,
      controllers: [AppController],
      providers: [{ provide: EDITOR_HOST, useValue: editorHost }],
    };
  }
}
