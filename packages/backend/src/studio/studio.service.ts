// studio.* 의 일: 프로젝트 만들기·열기, 원본 JSON 읽기·검증·저장, 코드 만들기(손수정 보호), 되돌리기, 코드로 넘기기,
// 샌드박스·시험 전송 중계. docs/STUDIO.md 3·4·5장.
//
// 약속 (docs/WORK-BREAKDOWN.md WP-09):
// - Studio 가 쓰는 곳은 studio/ 와 src/studio/generated/ 뿐이다. 예외는 명세가 정한 것만:
//   프로젝트 만들기(틀 한 번), src/hooks/ 의 새 함수 틀(파일이 없을 때만), 되돌리기 전 내용의 .studio/trash/,
//   코드로 넘기기의 src/features/<id>.ts.
// - 손으로 고친 생성 파일은 덮어쓰지 않는다 (studio-core 의 writeManagedFile — 쓰기 직전 다시 판정).
// - 사람의 파일은 글자로만 읽는다 (해석하지 않는다).
import { basename } from 'node:path';
import { IrisBoxError } from '@iris-box/core';
import {
  FOLDER_NAME,
  type MethodInput,
  type MethodOutput,
} from '@iris-box/contract';
import {
  EJECTED_DIR,
  FEATURES_DIR,
  Feature as FeatureSchema,
  GENERATOR_VERSION,
  MANIFEST_FILE,
  PROJECT_FILE,
  PROJECT_SCHEMA_ID,
  PROJECT_SCHEMA_VERSION,
  ROOMS_FILE,
  SCHEMA_VERSION,
  STATE_DIR,
  USER_FEATURES_DIR,
  featureFile,
  generatedFile,
  isFeatureId,
  type Feature,
  type GeneratedFile,
  type ManagedState,
  type AllowedHost,
  type Manifest,
  type Project,
  type ProjectSnapshot,
  type Rooms,
  type SandboxInput,
  type SandboxResult,
  type ValidationIssue,
  type WriteDecision,
} from '@iris-box/studio-core';
import {
  CodegenError,
  INDEX_ID,
  generateFeature,
  generateIndex,
  hookStub,
  scaffoldProject,
  sourceHash,
} from '@iris-box/studio-core/codegen';
import {
  inspectBytes,
  isWritable,
  stripHeader,
} from '@iris-box/studio-core/managed';
import { Value } from 'typebox/value';
import { featureFileIssue, validator } from '@iris-box/studio-core/validate';
import type { AllowedHostsAcks } from '../bot/allowed-hosts.ts';
import { allowedHostsHash } from '../bot/allowed-hosts.ts';
import type { BotLink } from '../bot/bot-manager.ts';
import type { SourceLogger } from '../logging/logger.ts';
import { unifiedDiff } from './diff.ts';
import { triggerLabel } from './labels.ts';
import { nodeProjectFs, type ProjectFs } from './project-fs.ts';
import { FILE_MESSAGES, ProjectFiles } from './project-files.ts';
import {
  fileIssue,
  loadProject,
  loadRooms,
  parseJson,
  type Loaded,
} from './project-model.ts';
import { slugOf, type ProjectRegistry } from './registry.ts';

/** 시험 전송 요청 (iris 영역의 IrisService.sendTest 가 받는 모양 — WP-08) */
export interface TestSendRequest {
  profileId: string;
  roomId: string;
  text: string;
  confirm: boolean;
  testRoomIds: readonly string[];
}

export interface TestSender {
  sendTest(request: TestSendRequest): Promise<{
    delivered: boolean;
    result?: 'delivered' | 'timeout' | 'failed' | 'pending';
  }>;
}

/** studio 영역이 bot 영역에 바라는 것 + 접속 정보의 호스트 (검증의 irisHosts) */
export interface StudioBots extends BotLink {
  irisHosts(profile: string): Promise<string[] | undefined>;
  /** 허용 주소 확인 기록 (bot.start 가 보는 것과 같은 것) */
  readonly acks: Pick<AllowedHostsAcks, 'acknowledged' | 'acknowledge'>;
}

export interface StudioDeps {
  registry: ProjectRegistry;
  bots: StudioBots;
  testSender: TestSender;
  /** main 의 폴더 고르기 창이 준 표(grant) → 경로. 모르면 undefined */
  resolveDirGrant(grant: string): string | undefined;
  clock: () => number;
  log: SourceLogger;
  /** 새 프로젝트의 package.json 에 적을 @iris-box/studio-runtime 의 판 (runtimePackages 가 없을 때) */
  runtimeVersion: string;
  /**
   * 새 프로젝트에 함께 넣을 런타임 묶음(npm pack 한 파일). 런타임이 아직 npm 에 없어서 앱이 들고 다닌다.
   * 있으면 vendor/ 에 넣고 package.json 의 의존성을 "file:vendor/…" 로 적는다. 없거나 비면 runtimeVersion 을 적는다
   */
  runtimePackages?: () => Promise<readonly RuntimePackage[]>;
  fs?: ProjectFs;
  /** 기능 하나의 코드. 기본은 studio-core 의 생성기 (시험에서 바꾼다) */
  generateFeature?: (feature: Feature, project: Project) => GeneratedFile;
}

/** 새 프로젝트에 함께 넣는 런타임 묶음 하나 */
export interface RuntimePackage {
  /** 패키지 이름 (RUNTIME_PACKAGE_NAMES 중 하나) */
  name: string;
  /** vendor/ 에 둘 파일 이름 (영문 소문자·숫자·점·하이픈, .tgz) */
  fileName: string;
  bytes: Uint8Array;
}

/** 새 프로젝트에서 런타임 묶음이 들어가는 폴더 (프로젝트 기준) */
export const VENDOR_DIR = 'vendor';
/** 앱이 들고 다니는 런타임 묶음의 이름 — studio-runtime 과 그것이 기대는 studio-core */
export const RUNTIME_PACKAGE_NAMES: readonly string[] = [
  '@iris-box/studio-runtime',
  '@iris-box/studio-core',
];
const PACKAGE_FILE = /^[a-z0-9][a-z0-9.-]{0,99}\.tgz$/;
const FOLDER_PATTERN = new RegExp(FOLDER_NAME);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** package.json 글자의 dependencies 에 묶음 파일을 가리키는 판을 적는다 (나머지는 그대로, 2칸 들여쓰기) */
function withPackages(
  text: string,
  packages: readonly RuntimePackage[]
): string {
  const manifest = JSON.parse(text) as {
    dependencies: Record<string, string>;
  };
  for (const item of packages) {
    manifest.dependencies[item.name] = `file:${VENDOR_DIR}/${item.fileName}`;
  }
  return json(manifest);
}

export const STUDIO_MESSAGES = {
  noProject: '프로젝트를 찾을 수 없습니다.',
  noGrant: '선택한 폴더를 찾을 수 없습니다. 폴더를 다시 선택해 주세요.',
  notProject:
    '선택한 폴더는 Iris-Box 봇 프로젝트가 아닙니다. 안에 studio 폴더(studio/project.json)가 있는 프로젝트 폴더를 선택해 주세요.',
  badFolder:
    '폴더 이름으로 사용할 수 없는 이름입니다. / \\ : * ? " < > | 같은 문자를 제외하고, 점이나 빈칸으로 시작하거나 끝나지 않게 입력해 주세요.',
  folderExists: (name: string) =>
    `"${name}" 폴더가 이미 있습니다. 다른 이름을 입력하거나 다른 위치를 선택해 주세요.`,
  badRuntimePackage: (fileName: string) =>
    `앱에 포함된 Studio 런타임 번들이 올바르지 않습니다 (${fileName}). 앱을 다시 설치해 주세요.`,
  vendorConflict: (path: string) =>
    `프로젝트 폴더에 이미 ${path}가 있는데 앱에 포함된 Studio 런타임 번들과 다릅니다. 그 파일을 옮기거나 다른 폴더를 선택해 주세요.`,
  badProject: (detail: string) =>
    `프로젝트 설정(studio/project.json)을 읽을 수 없습니다. ${detail}`,
  badFeatureId: '기능 ID로 사용할 수 없는 값입니다.',
  noFeature: '기능을 찾을 수 없습니다.',
  badFeature: (detail: string) => `기능 파일을 읽을 수 없습니다. ${detail}`,
  indexId:
    '기능 ID "index"는 생성 파일 목록(index.ts)과 이름이 같아 사용할 수 없습니다. 다른 ID를 선택해 주세요.',
  ejectedId: '이 ID의 기능은 코드로 넘겼습니다. 다른 ID를 선택해 주세요.',
  readOnly:
    '이 기능은 더 새로운 Studio로 만들어져 읽기 전용입니다. 앱을 최신 버전으로 업데이트해 주세요.',
  structureLocked:
    '이 기능의 코드는 직접 수정한 상태라 구조(트리거 종류·단계·명령 이름 …)는 변경할 수 없습니다. 문구·방·한도 같은 내용만 변경할 수 있습니다.',
  cannotGenerate: (detail: string) =>
    `이 기능의 코드를 만들 수 없습니다. ${detail}`,
  hasErrors: '수정할 항목이 남아 있어 코드를 만들 수 없습니다.',
  ejectTargetExists: (path: string) =>
    `${path}가 이미 있어 코드로 넘기지 않았습니다.`,
  notTestRoom: '테스트 방으로 정한 방에만 보낼 수 있습니다.',
  idMismatch:
    '기능 파일 이름과 파일 안의 ID가 달라 변경하지 않습니다. 파일 이름이나 ID를 먼저 맞춰 주세요.',
  indexEdited: (path: string) =>
    `등록 목록(${path})을 직접 수정한 상태라, 생성 코드를 삭제하면 빌드가 실패합니다. 등록 목록을 Studio 버전으로 되돌리거나 직접 정리한 뒤 다시 시도해 주세요.`,
} as const;

/** after 의 모든 주소·포트가 before 에 이미 있다 (포트가 없으면 80·443) */
export function narrows(
  before: readonly AllowedHost[],
  after: readonly AllowedHost[]
): boolean {
  const allowed = new Set(before.flatMap(hostPorts));
  return after.flatMap(hostPorts).every((key) => allowed.has(key));
}

function hostPorts(item: AllowedHost): string[] {
  return (item.ports ?? [80, 443]).map(
    (port) => `${item.host.toLowerCase()}:${String(port)}`
  );
}

type Issue =
  MethodOutput<'studio.features'>['features'][number]['issues'][number];
type FeatureRow = MethodOutput<'studio.features'>['features'][number];

interface FeatureEntry {
  /** studio/features/ 의 파일 이름 */
  fileName: string;
  /** 원본의 id (모양이 맞을 때) 또는 파일 이름에서 .json 을 뗀 것 */
  id: string;
  raw: unknown;
  /** 모양이 맞으면 */
  feature: Feature | null;
  /** schemaVersion 이 이 Studio 보다 높다 */
  unsupported: boolean;
  issues: ValidationIssue[];
}

interface Context {
  files: ProjectFiles;
  project: Loaded<Project>;
  rooms: Loaded<Rooms>;
  features: FeatureEntry[];
}

const EMPTY_ROOMS: Rooms = { schemaVersion: SCHEMA_VERSION, rooms: {} };
/** 모양이 틀린 값만 넣는다 — 검증기는 모양에서 멈추고 이 값(프로젝트 등)을 보지 않는다 */
const SHAPE_ONLY = {
  rooms: EMPTY_ROOMS,
  features: [],
  codeCommandNames: [],
} as unknown as ProjectSnapshot;

function hasError(issues: readonly ValidationIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}

/** 오류가 하나 이상 있을 때만 부른다 */
function firstMessage(issues: readonly ValidationIssue[]): string {
  return (issues.find((issue) => issue.severity === 'error') as ValidationIssue)
    .message;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** code 단계의 ref 를 모두 (분기 안 포함) */
function codeRefs(feature: Feature): string[] {
  const refs: string[] = [];
  const visit = (steps: readonly Feature['steps'][number][]) => {
    for (const step of steps) {
      if (step.type === 'code') refs.push(step.ref);
      if (step.type === 'branch') {
        for (const branch of step.cases) visit(branch.do);
        visit(step.otherwise ?? []);
      }
    }
  };
  visit(feature.steps);
  return refs;
}

function emptyManifest(): Manifest {
  return { schemaVersion: 1, features: {}, ejected: {} };
}

function manifestOf(text: string | null): Manifest {
  const value = text === null ? undefined : parseJson(text);
  if (
    typeof value !== 'object' ||
    value === null ||
    (value as Manifest).schemaVersion !== 1 ||
    typeof (value as Manifest).features !== 'object' ||
    (value as Manifest).features === null ||
    typeof (value as Manifest).ejected !== 'object' ||
    (value as Manifest).ejected === null
  ) {
    return emptyManifest();
  }
  return value as Manifest;
}

export class StudioService {
  private readonly deps: StudioDeps;
  private readonly fs: ProjectFs;
  private readonly generateFeature: NonNullable<StudioDeps['generateFeature']>;

  constructor(deps: StudioDeps) {
    this.deps = deps;
    this.fs = deps.fs ?? nodeProjectFs();
    this.generateFeature = deps.generateFeature ?? generateFeature;
  }

  // ── 프로젝트 ────────────────────────────────────────────────────────

  private async open(projectId: string): Promise<ProjectFiles> {
    const dir = await this.deps.registry.resolve(projectId);
    if (dir === undefined) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.noProject);
    }
    return ProjectFiles.open(this.fs, dir);
  }

  async projects(): Promise<MethodOutput<'studio.projects'>> {
    const projects: MethodOutput<'studio.projects'>['projects'] = [];
    for (const { id, dir } of this.deps.registry.list()) {
      let name = id;
      try {
        const loaded = await loadProject(await ProjectFiles.open(this.fs, dir));
        if (loaded.value) name = loaded.value.name;
      } catch {
        // 폴더가 없어졌거나 읽을 수 없다 — 이름 대신 id 로 보여 준다
      }
      projects.push({ id, name, dir });
    }
    return { projects };
  }

  /** 고르기 창의 표 → 폴더 (모르는 표면 denied) */
  private async grantedDir(grant: string): Promise<ProjectFiles> {
    const dir = this.deps.resolveDirGrant(grant);
    if (dir === undefined) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.noGrant);
    }
    return ProjectFiles.open(this.fs, dir);
  }

  /** 이미 studio/project.json 이 있는 폴더를 목록에 더한다 (읽을 수 없는 설정이어도 — 화면이 그 문제를 보여 준다) */
  private async register(files: ProjectFiles): Promise<string> {
    const loaded = await loadProject(files);
    const preferred = loaded.value?.id ?? slugOf(basename(files.root));
    const projectId = this.deps.registry.add(files.root, preferred);
    this.deps.log.info('프로젝트를 열었습니다', { projectId });
    return projectId;
  }

  /**
   * 이미 있는 Studio 프로젝트 폴더를 연다. studio/project.json 이 없으면 아무것도 쓰지 않고 input 오류
   * (createProject 와 달리 틀을 만들지 않는다 — 아무 폴더나 골라도 그 안을 바꾸지 않게).
   */
  async openProject(
    params: MethodInput<'studio.openProject'>
  ): Promise<MethodOutput<'studio.openProject'>> {
    const files = await this.grantedDir(params.dir);
    if ((await files.entry(PROJECT_FILE)).kind === 'absent') {
      throw new IrisBoxError('input', STUDIO_MESSAGES.notProject);
    }
    return { projectId: await this.register(files) };
  }

  /**
   * 새 프로젝트를 만든다.
   * - folder 가 있으면: 고른 폴더 아래에 그 이름의 새 폴더를 만들어 거기에 만든다. 이미 있으면 input 오류 (덮어쓰지 않는다).
   * - folder 가 없으면: 고른 폴더에 바로. 이미 studio/project.json 이 있으면 그 프로젝트를 연다(목록에 더한다).
   *   package.json 이 있는 node-iris 프로젝트면 studio/ 와 src/studio/generated/ 만 만들고 app.ts 는 건드리지 않는다.
   * 런타임 묶음(runtimePackages)이 있으면 새 프로젝트의 vendor/ 에 넣고 package.json 이 그 파일을 가리키게 한다.
   */
  async createProject(
    params: MethodInput<'studio.createProject'>
  ): Promise<MethodOutput<'studio.createProject'>> {
    const parent = await this.grantedDir(params.dir);
    const { folder } = params;
    if (folder !== undefined && !FOLDER_PATTERN.test(folder)) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.badFolder);
    }
    if (
      folder === undefined &&
      (await parent.entry(PROJECT_FILE)).kind !== 'absent'
    ) {
      return { projectId: await this.register(parent) };
    }

    const id = slugOf(folder ?? basename(parent.root));
    const project: Project = {
      $schema: PROJECT_SCHEMA_ID,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id,
      name: params.name,
      bot: {
        name: params.name,
        prefix: '/',
        timezone: 'Asia/Seoul',
        admins: [],
        testRoomIds: [],
      },
      connection: { profile: params.connectionProfile },
      generator: { version: GENERATOR_VERSION },
    };
    const checked = validator.project(project);
    if (hasError(checked.issues)) {
      throw new IrisBoxError('input', firstMessage(checked.issues));
    }
    // 새 폴더에 만들 때는 package.json 이 있을 수 없다. 묶음은 폴더를 만들기 전에 읽어 둔다 (읽기 실패가 빈 폴더를 남기지 않게)
    const nodeProject =
      folder === undefined &&
      (await parent.entry('package.json')).kind !== 'absent';
    // 이미 있는 node-iris 프로젝트의 package.json 은 사람 것이라 건드리지 않는다 — 묶음도 넣지 않는다
    const packages = nodeProject ? [] : await this.runtimePackages();
    let files = parent;
    if (folder !== undefined) {
      const target = this.fs.join(parent.root, folder);
      if ((await this.fs.kind(target)) !== null) {
        throw new IrisBoxError('input', STUDIO_MESSAGES.folderExists(folder));
      }
      // mkdir 은 이미 있으면 실패한다 — 그러니 아래에서 지우는 폴더는 이번에 만든 것뿐이다
      await this.fs.mkdir(target);
      try {
        files = await ProjectFiles.open(this.fs, target);
        await this.writeScaffold(files, project, nodeProject, packages);
      } catch (error) {
        // 반쯤 만든 폴더가 남아 다시 만들기를 막지 않게 지운다. 지우기가 실패해도 처음 오류를 알린다
        await this.fs.removeTree(target).catch(() => undefined);
        throw error;
      }
    } else {
      await this.writeScaffold(files, project, nodeProject, packages);
    }
    const projectId = this.deps.registry.add(files.root, id);
    this.deps.log.info('프로젝트를 만들었습니다', {
      projectId,
      addedToExisting: nodeProject,
      vendored: packages.length,
    });
    return { projectId };
  }

  /** 틀 파일과 런타임 묶음을 쓴다. vendor/ 에 같은 이름의 다른 것이 있으면 아무것도 쓰기 전에 input 오류 */
  private async writeScaffold(
    files: ProjectFiles,
    project: Project,
    nodeProject: boolean,
    packages: readonly RuntimePackage[]
  ): Promise<void> {
    const pending: RuntimePackage[] = [];
    for (const item of packages) {
      const path = `${VENDOR_DIR}/${item.fileName}`;
      const found = await files.entry(path);
      if (found.kind === 'absent') {
        pending.push(item);
      } else if (found.kind !== 'file' || !sameBytes(found.bytes, item.bytes)) {
        throw new IrisBoxError('input', STUDIO_MESSAGES.vendorConflict(path));
      }
    }
    const scaffold = scaffoldProject(project, {
      runtimeVersion: this.deps.runtimeVersion,
    })
      .filter(
        (file) =>
          !nodeProject ||
          file.path.startsWith('studio/') ||
          file.path.startsWith('src/studio/generated/')
      )
      .map((file) =>
        file.path === 'package.json' && packages.length > 0
          ? { path: file.path, text: withPackages(file.text, packages) }
          : file
      );
    for (const item of pending) {
      await files.writeBytesIfAbsent(
        `${VENDOR_DIR}/${item.fileName}`,
        item.bytes
      );
    }
    for (const file of scaffold) {
      await files.writeIfAbsent(file.path, file.text);
    }
  }

  /** 런타임 묶음. 이름·파일 이름이 정한 모양이 아니면 하나도 쓰지 않는다 (앱을 잘못 포장한 것) */
  private async runtimePackages(): Promise<readonly RuntimePackage[]> {
    const packages = (await this.deps.runtimePackages?.()) ?? [];
    for (const item of packages) {
      if (
        !RUNTIME_PACKAGE_NAMES.includes(item.name) ||
        !PACKAGE_FILE.test(item.fileName)
      ) {
        throw new IrisBoxError(
          'config',
          STUDIO_MESSAGES.badRuntimePackage(item.fileName)
        );
      }
    }
    return packages;
  }

  private async context(
    projectId: string,
    files?: ProjectFiles
  ): Promise<Context> {
    const opened = files ?? (await this.open(projectId));
    const project = await loadProject(opened);
    const entries: FeatureEntry[] = [];
    for (const fileName of await opened.files(FEATURES_DIR)) {
      if (!fileName.endsWith('.json')) continue;
      const stem = fileName.slice(0, -'.json'.length);
      const raw = parseJson(
        (await opened.readText(`${FEATURES_DIR}/${fileName}`)) as string
      );
      if (raw === undefined) {
        entries.push({
          fileName,
          id: stem,
          raw,
          feature: null,
          unsupported: false,
          issues: [
            fileIssue(
              `${FEATURES_DIR}/${fileName}를 JSON으로 읽을 수 없습니다.`
            ),
          ],
        });
        continue;
      }
      // 모양만 먼저 본다 (뜻 규칙은 모든 기능을 모은 뒤). 모양이 틀리면 검증기는 뜻 규칙을 보지 않는다
      if (Value.Check(FeatureSchema, raw)) {
        entries.push({
          fileName,
          id: raw.id,
          raw,
          feature: raw,
          unsupported: false,
          issues: [],
        });
        continue;
      }
      const shape = validator.feature(raw, SHAPE_ONLY).issues;
      const rawId = (raw as { id?: unknown } | null)?.id;
      entries.push({
        fileName,
        id: typeof rawId === 'string' && isFeatureId(rawId) ? rawId : stem,
        raw,
        feature: null,
        unsupported: shape.some((issue) => issue.code === 'S002'),
        issues: shape,
      });
    }
    const featureIds = entries.map((entry) => entry.id);
    const rooms = await loadRooms(opened, featureIds);
    if (project.value !== null) {
      const snapshot: ProjectSnapshot = {
        project: project.value,
        rooms: rooms.value ?? EMPTY_ROOMS,
        features: entries.flatMap((entry) =>
          entry.feature ? [entry.feature] : []
        ),
        codeCommandNames: this.deps.bots
          .codeCommands(projectId)
          .flatMap((command) => command.names),
        irisHosts: await this.deps.bots.irisHosts(
          project.value.connection.profile
        ),
      };
      for (const entry of entries) {
        if (entry.feature === null) continue;
        entry.issues = validator.feature(entry.raw, snapshot).issues;
      }
    }
    for (const entry of entries) {
      const rawId = (entry.raw as { id?: unknown } | undefined)?.id;
      const x002 =
        typeof rawId === 'string'
          ? featureFileIssue(rawId, entry.fileName)
          : null;
      if (x002) entry.issues.push(x002);
    }
    return { files: opened, project, rooms, features: entries };
  }

  private requireProject(context: Context): Project {
    if (context.project.value === null) {
      throw new IrisBoxError(
        'config',
        STUDIO_MESSAGES.badProject(firstMessage(context.project.issues))
      );
    }
    return context.project.value;
  }

  async project(projectId: string): Promise<MethodOutput<'studio.project'>> {
    const context = await this.context(projectId);
    const project = this.requireProject(context);
    return {
      project,
      rooms: context.rooms.value ?? EMPTY_ROOMS,
      issues: [...context.project.issues, ...context.rooms.issues],
      allowedHostsAcknowledged: this.deps.bots.acks.acknowledged(
        projectId,
        project.network?.allowedHosts
      ),
    };
  }

  async saveProject(
    params: MethodInput<'studio.saveProject'>
  ): Promise<MethodOutput<'studio.saveProject'>> {
    const context = await this.context(params.projectId);
    const { issues } = validator.project(params.project);
    // 확인한 목록을 줄이기만 한 저장은 확인한 그대로 둔다. 넓히거나, 확인하지 않은 목록은 studio.acknowledgeAllowedHosts 로만
    const acks = this.deps.bots.acks;
    const before = context.project.value?.network?.allowedHosts ?? [];
    const after = params.project.network?.allowedHosts ?? [];
    const keepAcknowledged =
      after.length > 0 &&
      context.project.value !== null &&
      acks.acknowledged(params.projectId, before) &&
      narrows(before, after);
    await context.files.writeText(PROJECT_FILE, json(params.project));
    if (keepAcknowledged) acks.acknowledge(params.projectId, after);
    if (!hasError(issues))
      await this.deps.bots.reload(params.projectId, 'project');
    return { issues };
  }

  async saveRooms(
    params: MethodInput<'studio.saveRooms'>
  ): Promise<MethodOutput<'studio.saveRooms'>> {
    const context = await this.context(params.projectId);
    const { issues } = validator.rooms(params.rooms, {
      featureIds: context.features.map((entry) => entry.id),
    });
    await context.files.writeText(ROOMS_FILE, json(params.rooms));
    const reloaded = hasError(issues)
      ? false
      : await this.deps.bots.reload(params.projectId, 'rooms');
    return { issues, reloaded };
  }

  /** 허용 주소를 확인했다고 남긴다. 화면이 보여 준 목록이 지금 파일의 목록과 같을 때만 */
  async acknowledgeAllowedHosts(
    params: MethodInput<'studio.acknowledgeAllowedHosts'>
  ): Promise<MethodOutput<'studio.acknowledgeAllowedHosts'>> {
    const context = await this.context(params.projectId);
    const project = this.requireProject(context);
    const current = project.network?.allowedHosts ?? [];
    if (
      current.length === 0 ||
      allowedHostsHash(current) !== allowedHostsHash(params.allowedHosts)
    ) {
      return { acknowledged: false };
    }
    this.deps.bots.acks.acknowledge(params.projectId, current);
    this.deps.log.info('허용 주소를 확인했습니다', {
      projectId: params.projectId,
      hosts: current.length,
    });
    return { acknowledged: true };
  }

  // ── 기능 ────────────────────────────────────────────────────────────

  /** 생성 파일의 상태. 원본을 읽을 수 없으면 undefined */
  private async managedState(
    context: Context,
    entry: FeatureEntry
  ): Promise<ManagedState | undefined> {
    if (entry.unsupported) return 'unsupported';
    if (entry.feature === null || context.project.value === null) {
      return undefined;
    }
    const found = await context.files.entry(generatedFile(entry.id));
    // 파일 자리에 링크·폴더가 있으면 사람의 것으로 본다 (쓰지 않는다)
    if (found.kind === 'other') return 'unmarked';
    return inspectBytes(
      entry.id,
      found.kind === 'file' ? found.bytes : null,
      sourceHash(entry.feature, context.project.value)
    ).state;
  }

  private enabledRooms(context: Context, feature: Feature): number {
    const rooms = Object.values(context.rooms.value?.rooms ?? {});
    return rooms.filter(
      (room) => room.features[feature.id]?.enabled ?? feature.enabledByDefault
    ).length;
  }

  async features(projectId: string): Promise<MethodOutput<'studio.features'>> {
    const context = await this.context(projectId);
    const rows: FeatureRow[] = [];
    for (const entry of context.features) {
      const managed = await this.managedState(context, entry);
      const feature = entry.feature;
      rows.push({
        id: entry.id,
        origin: 'studio',
        name: feature?.name ?? entry.id,
        ...(feature?.description === undefined
          ? {}
          : { description: feature.description }),
        triggerLabel:
          feature && context.project.value
            ? triggerLabel(feature.trigger, context.project.value)
            : '',
        ...(managed === undefined ? {} : { managed }),
        ...(feature
          ? { enabledRooms: this.enabledRooms(context, feature) }
          : {}),
        issues: entry.issues as Issue[],
      });
    }
    for (const command of this.deps.bots.codeCommands(projectId)) {
      rows.push({
        id: `code:${command.controller}:${command.names[0] ?? ''}`,
        origin: 'code',
        name: command.names[0] ?? command.controller,
        ...(command.description === undefined
          ? {}
          : { description: command.description }),
        triggerLabel: `명령 ${command.names.join(', ')}`,
        issues: [],
      });
    }
    return { features: rows };
  }

  private entryOf(context: Context, featureId: string): FeatureEntry {
    if (!isFeatureId(featureId)) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.badFeatureId);
    }
    const entry = context.features.find(
      (item) => item.fileName === `${featureId}.json`
    );
    if (!entry) throw new IrisBoxError('input', STUDIO_MESSAGES.noFeature);
    return entry;
  }

  /** 파일을 바꾸는 요청: 파일 이름과 안의 ID 가 같아야 한다 (다르면 다른 기능의 생성 파일을 건드리게 된다 — X002) */
  private entryToChange(context: Context, featureId: string): FeatureEntry {
    const entry = this.entryOf(context, featureId);
    if (entry.id !== featureId) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.idMismatch);
    }
    return entry;
  }

  /** 등록 목록(index.ts)을 Studio 가 다시 쓸 수 있는가. 손으로 고쳤으면 생성 코드를 지우지 않는다 */
  private async requireIndexWritable(context: Context): Promise<void> {
    const index = generateIndex([]);
    const found = await context.files.entry(index.path);
    const writable =
      found.kind !== 'other' &&
      isWritable(
        inspectBytes(
          INDEX_ID,
          found.kind === 'file' ? found.bytes : null,
          index.sourceHash
        ).state
      );
    if (!writable) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.indexEdited(index.path));
    }
  }

  async feature(
    params: MethodInput<'studio.feature'>
  ): Promise<MethodOutput<'studio.feature'>> {
    const context = await this.context(params.projectId);
    const entry = this.entryOf(context, params.featureId);
    if (entry.feature === null) {
      throw new IrisBoxError(
        'config',
        STUDIO_MESSAGES.badFeature(firstMessage(entry.issues))
      );
    }
    return {
      feature: entry.feature,
      managed: (await this.managedState(context, entry)) as ManagedState,
      issues: entry.issues as Issue[],
    };
  }

  async saveFeature(
    params: MethodInput<'studio.saveFeature'>
  ): Promise<MethodOutput<'studio.saveFeature'>> {
    const feature = params.feature;
    if (feature.id === INDEX_ID) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.indexId);
    }
    const context = await this.context(params.projectId);
    const project = this.requireProject(context);
    if (
      (await context.files.entry(`${EJECTED_DIR}/${feature.id}.json`)).kind !==
      'absent'
    ) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.ejectedId);
    }
    const nextHash = sourceHash(feature, project);
    const before = context.features.find(
      (entry) => entry.fileName === `${feature.id}.json`
    );
    let restartRequired = true;
    if (before) {
      if (before.unsupported) {
        throw new IrisBoxError('denied', STUDIO_MESSAGES.readOnly);
      }
      const state = await this.managedState(context, before);
      const previousHash = before.feature
        ? sourceHash(before.feature, project)
        : null;
      restartRequired = previousHash !== nextHash;
      // 손으로 고친 기능은 내용만 바꿀 수 있다 (docs/STUDIO.md 4.4)
      if ((state === 'modified' || state === 'unmarked') && restartRequired) {
        throw new IrisBoxError('denied', STUDIO_MESSAGES.structureLocked);
      }
    }
    // 이 기능을 새 값으로 바꾼 목록으로 검증한다 (명령 이름 겹침 등)
    const others = context.features.flatMap((entry) =>
      entry.feature && entry.fileName !== `${feature.id}.json`
        ? [entry.feature]
        : []
    );
    const { issues } = validator.feature(feature, {
      project,
      rooms: context.rooms.value ?? EMPTY_ROOMS,
      features: [...others, feature],
      codeCommandNames: this.deps.bots
        .codeCommands(params.projectId)
        .flatMap((command) => command.names),
      irisHosts: await this.deps.bots.irisHosts(project.connection.profile),
    });
    await context.files.writeText(featureFile(feature.id), json(feature));
    const reloaded = hasError(issues)
      ? false
      : await this.deps.bots.reload(params.projectId, 'features');
    return { issues: issues as Issue[], restartRequired, reloaded };
  }

  async deleteFeature(
    params: MethodInput<'studio.deleteFeature'>
  ): Promise<MethodOutput<'studio.deleteFeature'>> {
    if (!isFeatureId(params.featureId)) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.badFeatureId);
    }
    const context = await this.context(params.projectId);
    const entry = context.features.find(
      (item) => item.fileName === `${params.featureId}.json`
    );
    if (!entry) return { deleted: false };
    // 생성한 그대로인 코드는 함께 지운다. 손으로 고친 파일은 남긴다 (목록에서는 빠진다)
    // 파일 이름과 안의 ID 가 다르면 생성 파일은 다른 기능의 것일 수 있어 건드리지 않는다
    const state =
      entry.id === params.featureId
        ? await this.managedState(context, entry)
        : undefined;
    const removeCode =
      state !== undefined && state !== 'missing' && isWritable(state);
    if (removeCode) await this.requireIndexWritable(context);
    await context.files.remove(featureFile(params.featureId));
    if (removeCode) {
      await context.files.remove(generatedFile(params.featureId));
    }
    const refreshed = await this.context(params.projectId, context.files);
    const decision = await this.writeIndex(refreshed);
    if (decision.action === 'written') {
      await this.deps.bots.codeChanged(params.projectId);
    }
    return { deleted: true };
  }

  // ── 코드 만들기 ──────────────────────────────────────────────────────

  /** 생성 파일이 지금 있는 기능만 등록 목록(index.ts)에 넣는다 (손으로 고친 것도 — docs/STUDIO.md 4.7) */
  private async writeIndex(context: Context): Promise<WriteDecision> {
    const ids: string[] = [];
    for (const entry of context.features) {
      if (
        isFeatureId(entry.id) &&
        entry.id !== INDEX_ID &&
        entry.fileName === `${entry.id}.json` &&
        (await context.files.entry(generatedFile(entry.id))).kind === 'file'
      ) {
        ids.push(entry.id);
      }
    }
    return context.files.writeManaged(generateIndex(ids));
  }

  private async updateManifest(
    files: ProjectFiles,
    change: (manifest: Manifest) => void
  ): Promise<void> {
    const manifest = manifestOf(
      await files.readText(MANIFEST_FILE).catch(() => null)
    );
    change(manifest);
    await files.writeText(MANIFEST_FILE, json(manifest));
  }

  async generate(projectId: string): Promise<MethodOutput<'studio.generate'>> {
    const context = await this.context(projectId);
    const project = this.requireProject(context);
    const decisions: WriteDecision[] = [];
    const written: { id: string; sourceHash: string; bodyHash: string }[] = [];
    for (const entry of context.features) {
      if (entry.unsupported && isFeatureId(entry.id)) {
        decisions.push({
          featureId: entry.id,
          path: generatedFile(entry.id),
          before: 'unsupported',
          action: 'skipped',
        });
        continue;
      }
      // 고칠 곳이 남은 기능(파일 이름이 ID 와 다른 것 포함)은 만들지 않는다
      if (entry.feature === null || hasError(entry.issues)) continue;
      let generated;
      try {
        generated = this.generateFeature(entry.feature, project);
      } catch (error) {
        if (!(error instanceof CodegenError)) throw error;
        this.deps.log.warn('코드를 만들 수 없는 기능을 건너뜁니다', {
          featureId: entry.id,
          reason: error.message,
        });
        continue;
      }
      const decision = await context.files.writeManaged(generated);
      decisions.push(decision);
      if (decision.action === 'written') {
        written.push({
          id: entry.id,
          sourceHash: generated.sourceHash,
          bodyHash: generated.bodyHash,
        });
      }
      // 코드 함수의 틀: 파일이 없을 때 한 번만. 그 뒤에는 사람의 파일이다
      for (const ref of codeRefs(entry.feature)) {
        const stub = hookStub(ref);
        await context.files.writeIfAbsent(stub.path, stub.text);
      }
    }
    const index = await this.writeIndex(context);
    decisions.push(index);

    const restartRequired = decisions.some((d) => d.action === 'written');
    if (restartRequired) {
      const generatedAt = new Date(this.deps.clock()).toISOString();
      await this.updateManifest(context.files, (manifest) => {
        for (const item of written) {
          manifest.features[item.id] = {
            file: generatedFile(item.id),
            sourceHash: item.sourceHash,
            bodyHash: item.bodyHash,
            generatorVersion: GENERATOR_VERSION,
            generatedAt,
          };
        }
      });
      if (project.generator.version !== GENERATOR_VERSION) {
        await context.files.writeText(
          PROJECT_FILE,
          json({ ...project, generator: { version: GENERATOR_VERSION } })
        );
      }
      await this.deps.bots.codeChanged(projectId);
    }
    this.deps.log.info('코드를 만들었습니다', {
      projectId,
      written: decisions.filter((d) => d.action === 'written').length,
      skipped: decisions.filter((d) => d.action === 'skipped').length,
    });
    return { decisions, restartRequired };
  }

  /** 지금 Studio 가 만들었을 파일. 만들 수 없으면 IrisBoxError */
  private generatedFor(context: Context, entry: FeatureEntry) {
    if (entry.unsupported) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.readOnly);
    }
    const project = this.requireProject(context);
    if (entry.feature === null || hasError(entry.issues)) {
      throw new IrisBoxError('input', STUDIO_MESSAGES.hasErrors);
    }
    try {
      return this.generateFeature(entry.feature, project);
    } catch (error) {
      if (error instanceof CodegenError) {
        throw new IrisBoxError(
          'input',
          STUDIO_MESSAGES.cannotGenerate(error.message)
        );
      }
      throw error;
    }
  }

  async diff(
    params: MethodInput<'studio.diff'>
  ): Promise<MethodOutput<'studio.diff'>> {
    const context = await this.context(params.projectId);
    const entry = this.entryOf(context, params.featureId);
    const generated = this.generatedFor(context, entry);
    const disk = await context.files.entry(generated.path);
    const text =
      disk.kind === 'file' ? new TextDecoder().decode(disk.bytes) : '';
    return {
      diff: unifiedDiff(generated.text, text, {
        before: `Studio가 만들 내용 (${generated.path})`,
        after: `디스크의 파일 (${generated.path})`,
      }),
    };
  }

  /** Studio 버전으로 되돌린다. 덮어쓰기 전 내용은 .studio/trash/<id>-<시각>.ts 로 옮겨 둔다 */
  async revert(
    params: MethodInput<'studio.revert'>
  ): Promise<MethodOutput<'studio.revert'>> {
    const context = await this.context(params.projectId);
    const entry = this.entryToChange(context, params.featureId);
    const generated = this.generatedFor(context, entry);
    const before = (await this.managedState(context, entry)) as ManagedState;
    if (!isWritable(before)) {
      await context.files.move(
        generated.path,
        `${STATE_DIR}/trash/${entry.id}-${String(this.deps.clock())}.ts`
      );
    }
    const decision = await context.files.writeManaged(generated);
    if (decision.action === 'written') {
      await this.deps.bots.codeChanged(params.projectId);
    }
    this.deps.log.info('Studio 버전으로 되돌렸습니다', {
      featureId: entry.id,
      before,
    });
    return { ...decision, before };
  }

  /**
   * 코드로 넘긴다 (docs/STUDIO.md 4.5): 생성 파일을 src/features/<id>.ts 로(머리 네 줄을 떼고), 원본 JSON 을
   * studio/ejected/<id>.json 으로, 등록 목록에서 뺀다.
   */
  async eject(
    params: MethodInput<'studio.eject'>
  ): Promise<MethodOutput<'studio.eject'>> {
    const context = await this.context(params.projectId);
    const entry = this.entryToChange(context, params.featureId);
    if (entry.unsupported) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.readOnly);
    }
    await this.requireIndexWritable(context);
    const target = `${USER_FEATURES_DIR}/${entry.id}.ts`;
    const archive = `${EJECTED_DIR}/${entry.id}.json`;
    for (const path of [target, archive]) {
      if ((await context.files.entry(path)).kind !== 'absent') {
        throw new IrisBoxError(
          'denied',
          STUDIO_MESSAGES.ejectTargetExists(path)
        );
      }
    }
    const disk = await context.files.entry(generatedFile(entry.id));
    if (disk.kind === 'other') {
      throw new IrisBoxError(
        'denied',
        FILE_MESSAGES.notFile(generatedFile(entry.id))
      );
    }
    const text =
      disk.kind === 'file'
        ? new TextDecoder().decode(disk.bytes)
        : this.generatedFor(context, entry).text;
    if (!(await context.files.writeIfAbsent(target, stripHeader(text)))) {
      throw new IrisBoxError(
        'denied',
        STUDIO_MESSAGES.ejectTargetExists(target)
      );
    }
    await context.files.move(featureFile(entry.id), archive);
    await context.files.remove(generatedFile(entry.id));
    await this.writeIndex(await this.context(params.projectId, context.files));
    await this.updateManifest(context.files, (manifest) => {
      manifest.features = Object.fromEntries(
        Object.entries(manifest.features).filter(([id]) => id !== entry.id)
      );
      manifest.ejected[entry.id] = target;
    });
    await this.deps.bots.codeChanged(params.projectId);
    this.deps.log.info('코드로 넘겼습니다', { featureId: entry.id });
    return { movedTo: target };
  }

  // ── 시험 ────────────────────────────────────────────────────────────

  async sandbox(
    projectId: string,
    input: SandboxInput
  ): Promise<SandboxResult> {
    await this.open(projectId);
    return this.deps.bots.sandbox(projectId, input);
  }

  async testSend(
    params: MethodInput<'studio.testSend'>
  ): Promise<MethodOutput<'studio.testSend'>> {
    const context = await this.context(params.projectId);
    const project = this.requireProject(context);
    const testRoomIds = project.bot.testRoomIds;
    if (!testRoomIds.includes(params.roomId)) {
      throw new IrisBoxError('denied', STUDIO_MESSAGES.notTestRoom);
    }
    const result = await this.deps.testSender.sendTest({
      profileId: project.connection.profile,
      roomId: params.roomId,
      text: params.text,
      confirm: params.confirm,
      testRoomIds,
    });
    // { delivered, result? } 그대로 (IrisService.sendTest 가 계약의 모양으로 만든다)
    return result;
  }
}
