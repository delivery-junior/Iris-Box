// app.* 처리기: 왕복 확인, 편집기 찾기·열기(docs/STUDIO.md 6장), 백엔드 로그(화면의 로그 탭).
import type { MethodInput, MethodOutput } from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import type { BackendEnvironment } from '../api/backend.ts';
import { TOKENS } from '../api/tokens.ts';
import { FOUNDATION, type ProjectDirectory } from '../foundation.ts';
import type { AppLogLine, LogHub } from '../logging/log-hub.ts';
import type { Logger, SourceLogger } from '../logging/logger.ts';
import {
  SYSTEM_EDITOR_NAME,
  editorArgs,
  fileManager,
  findEditors,
  resolveInside,
  type EditorHost,
} from './editors.ts';

/** EditorHost 의 주입 토큰 (app 영역 안에서만 쓴다) */
export const EDITOR_HOST = Symbol('iris-box.editorHost');

@Controller()
export class AppController {
  private readonly environment: BackendEnvironment;
  private readonly clock: () => number;
  private readonly startedAt: number;
  private readonly editors: EditorHost;
  private readonly projects: ProjectDirectory;
  private readonly logHub: LogHub;
  private readonly log: SourceLogger;

  constructor(
    @Inject(TOKENS.environment) environment: BackendEnvironment,
    @Inject(TOKENS.clock) clock: () => number,
    @Inject(EDITOR_HOST) editors: EditorHost,
    @Inject(FOUNDATION.projects) projects: ProjectDirectory,
    @Inject(FOUNDATION.logHub) logHub: LogHub,
    @Inject(FOUNDATION.logger) logger: Logger
  ) {
    this.environment = environment;
    this.clock = clock;
    this.startedAt = clock();
    this.editors = editors;
    this.projects = projects;
    this.logHub = logHub;
    this.log = logger.for('app');
  }

  @MessagePattern('app.ping')
  ping(params: MethodInput<'app.ping'>): MethodOutput<'app.ping'> {
    return {
      nonce: params.nonce,
      backendVersion: this.environment.version,
      uptimeMs: this.clock() - this.startedAt,
    };
  }

  @MessagePattern('app.editors')
  listEditors(): MethodOutput<'app.editors'> {
    return {
      editors: [
        ...findEditors(this.editors).map(({ id, name }) => ({ id, name })),
        { id: 'system', name: SYSTEM_EDITOR_NAME },
      ],
    };
  }

  @MessagePattern('app.openInEditor')
  async openInEditor(
    params: MethodInput<'app.openInEditor'>
  ): Promise<MethodOutput<'app.openInEditor'>> {
    const dir = await this.projects.resolve(params.projectId);
    if (dir === undefined) {
      throw new IrisBoxError('input', '프로젝트를 찾을 수 없습니다.');
    }
    let root: string;
    try {
      root = await this.editors.realpath(dir);
    } catch {
      throw new IrisBoxError('input', '프로젝트 폴더를 찾을 수 없습니다.');
    }
    const file =
      params.file === undefined
        ? undefined
        : await resolveInside(this.editors, root, params.file);

    const found = findEditors(this.editors);
    const editor =
      params.editor === 'system'
        ? undefined
        : (found.find((e) => e.id === params.editor) ?? found[0]);
    const onError = (error: unknown) =>
      this.log.warn('편집기를 띄우지 못했습니다', { error });
    if (!editor) {
      this.editors.launch(fileManager(this.editors.platform), [root], onError);
      return { opened: 'folder' };
    }
    const args = editorArgs(
      editor,
      root,
      file === undefined ? undefined : { file, line: params.line ?? 1 }
    );
    this.editors.launch(editor.command, args, onError);
    return { opened: 'editor' };
  }

  /** 최근 줄부터. 비밀값은 Logger 가 이미 가렸다 */
  @MessagePattern('app.log')
  logLines(): Observable<AppLogLine> {
    return this.logHub.stream();
  }
}
