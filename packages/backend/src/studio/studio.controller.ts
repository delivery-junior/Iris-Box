// studio.* 처리기. 일은 StudioService 가 한다 — 여기는 계약의 이름을 잇기만 한다.
// 입력은 전송 계층이 계약의 스키마로 이미 검사했다 (confirm: true 가 없는 revert · eject · testSend 는 여기까지 오지 않는다).
import type { MethodInput, MethodOutput } from '@iris-box/contract';
import type { SandboxResult } from '@iris-box/studio-core';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { notImplemented } from '../transport/errors.ts';
import type { StudioService } from './studio.service.ts';
import { STUDIO_SERVICE } from './tokens.ts';

@Controller()
export class StudioController {
  private readonly studio: StudioService;

  constructor(@Inject(STUDIO_SERVICE) studio: StudioService) {
    this.studio = studio;
  }

  @MessagePattern('studio.projects')
  projects(): Promise<MethodOutput<'studio.projects'>> {
    return this.studio.projects();
  }

  @MessagePattern('studio.createProject')
  createProject(
    params: MethodInput<'studio.createProject'>
  ): Promise<MethodOutput<'studio.createProject'>> {
    // 새 폴더(folder)를 만드는 길은 다음 PR 에서 채운다. 그때까지 folder 를 모른 척하고 고른 폴더에 바로 만들지 않는다
    if (params.folder !== undefined) {
      return Promise.reject(notImplemented('studio.createProject'));
    }
    return this.studio.createProject(params);
  }

  /** 이미 있는 프로젝트 열기 — 처리기는 다음 PR 에서 채운다 (계약의 이름마다 처리기가 하나여야 백엔드가 뜬다) */
  @MessagePattern('studio.openProject')
  openProject(): Promise<MethodOutput<'studio.openProject'>> {
    return Promise.reject(notImplemented('studio.openProject'));
  }

  @MessagePattern('studio.project')
  project(
    params: MethodInput<'studio.project'>
  ): Promise<MethodOutput<'studio.project'>> {
    return this.studio.project(params.projectId);
  }

  @MessagePattern('studio.saveProject')
  saveProject(
    params: MethodInput<'studio.saveProject'>
  ): Promise<MethodOutput<'studio.saveProject'>> {
    return this.studio.saveProject(params);
  }

  @MessagePattern('studio.acknowledgeAllowedHosts')
  acknowledgeAllowedHosts(
    params: MethodInput<'studio.acknowledgeAllowedHosts'>
  ): Promise<MethodOutput<'studio.acknowledgeAllowedHosts'>> {
    return this.studio.acknowledgeAllowedHosts(params);
  }

  @MessagePattern('studio.saveRooms')
  saveRooms(
    params: MethodInput<'studio.saveRooms'>
  ): Promise<MethodOutput<'studio.saveRooms'>> {
    return this.studio.saveRooms(params);
  }

  @MessagePattern('studio.features')
  features(
    params: MethodInput<'studio.features'>
  ): Promise<MethodOutput<'studio.features'>> {
    return this.studio.features(params.projectId);
  }

  @MessagePattern('studio.feature')
  feature(
    params: MethodInput<'studio.feature'>
  ): Promise<MethodOutput<'studio.feature'>> {
    return this.studio.feature(params);
  }

  @MessagePattern('studio.saveFeature')
  saveFeature(
    params: MethodInput<'studio.saveFeature'>
  ): Promise<MethodOutput<'studio.saveFeature'>> {
    return this.studio.saveFeature(params);
  }

  @MessagePattern('studio.deleteFeature')
  deleteFeature(
    params: MethodInput<'studio.deleteFeature'>
  ): Promise<MethodOutput<'studio.deleteFeature'>> {
    return this.studio.deleteFeature(params);
  }

  @MessagePattern('studio.generate')
  generate(
    params: MethodInput<'studio.generate'>
  ): Promise<MethodOutput<'studio.generate'>> {
    return this.studio.generate(params.projectId);
  }

  @MessagePattern('studio.diff')
  diff(
    params: MethodInput<'studio.diff'>
  ): Promise<MethodOutput<'studio.diff'>> {
    return this.studio.diff(params);
  }

  @MessagePattern('studio.revert')
  revert(
    params: MethodInput<'studio.revert'>
  ): Promise<MethodOutput<'studio.revert'>> {
    return this.studio.revert(params);
  }

  @MessagePattern('studio.eject')
  eject(
    params: MethodInput<'studio.eject'>
  ): Promise<MethodOutput<'studio.eject'>> {
    return this.studio.eject(params);
  }

  @MessagePattern('studio.sandbox')
  sandbox(params: MethodInput<'studio.sandbox'>): Promise<SandboxResult> {
    return this.studio.sandbox(params.projectId, params.input);
  }

  @MessagePattern('studio.testSend')
  testSend(
    params: MethodInput<'studio.testSend'>
  ): Promise<MethodOutput<'studio.testSend'>> {
    return this.studio.testSend(params);
  }
}
