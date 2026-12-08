// 백엔드에 꽂을 진짜 구현을 모은다: core 의 드라이버·내려받기·화면 보기·Iris-EX 클라이언트, main 으로 가는 비밀값 통로,
// main 이 알려 준 고른 경로(grant). 이 파일은 조립만 한다 — 각 구현의 동작은 그 패키지의 시험이 확인한다.
//
// studio · bot 영역도 여기서 꽂는다: 프로젝트 표(ProjectRegistry), 폴더 고르기 표, 시험 전송·봇 접속 정보(iris 영역의 IrisService),
// 봇을 실행할 Node(앱에 든 Electron 을 Node 로). 허용 주소 확인은 bot 영역이 <설정 폴더>/studio-allowed-hosts.json 에 남긴다.
//
// 비밀값은 channelSecretStore 로만 main(safeStorage)에 간다. 고른 경로는 main → 이 프로세스의 제어 통로로만 오고,
// 화면은 표(grant)만 안다 (docs/ARCHITECTURE.md "preload 가 내놓는 것", "비밀값이 사는 곳").
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  channelSecretStore,
  nodeFiles,
  type BackendEnvironment,
  type BackendOptions,
} from '@iris-box/backend';
import {
  BotAreaModule,
  bundledNode,
  systemNode,
  type NodeRunner,
} from '@iris-box/backend/bot';
import {
  IrisModule,
  IrisService,
  LOCAL_PROFILE_ID,
  tlsFingerprintProbe,
  tokenSecretOf,
} from '@iris-box/backend/iris';
import {
  RuntimeModule,
  type ApkGrants,
  type LocalInstance,
} from '@iris-box/backend/runtime';
import {
  ProjectRegistry,
  STUDIO_MESSAGES,
  StudioAreaModule,
  type RuntimePackage,
} from '@iris-box/backend/studio';
import { createArtifactStore } from '@iris-box/core/artifacts';
import {
  createIrisUpdater,
  createRuntimeDrivers,
  dropConfigToken,
  initConfig,
  peekConfig,
} from '@iris-box/core/driver';
import {
  createProcessHost,
  createSystem,
  type ProcessLike,
} from '@iris-box/core/host';
import { createIrisExClientFactory } from '@iris-box/core/iris';
import { createScreenViewer } from '@iris-box/core/screen';
import { IrisBoxError, type SecretStore } from '@iris-box/core';
import { nodeFiles as mainFiles, type SmallFiles } from '../main/files.ts';
import { loadUpdateSettings } from '../main/update/notifier.ts';
import type { HostServices } from './host.ts';

/**
 * 드라이버가 쓰는 파일(compose.yaml, image/)이 있는 폴더. 포장한 앱은 resources/iris-box 에 두고(WP-14),
 * 포장 전 실행(개발·e2e)은 저장소의 최상위 폴더를 쓴다.
 */
export function systemRoot(
  resourcesDir: string,
  devRoot: string,
  exists: (path: string) => boolean = existsSync
): string {
  const packaged = join(resourcesDir, 'iris-box');
  return exists(join(packaged, 'compose.yaml')) ? packaged : devRoot;
}

/**
 * main 이 알려 준 고른 경로로 카카오톡 APK 표를 바꾼다. 모르는 표·다른 종류의 표·같은 표 두 번이면 undefined 이고
 * 아무것도 잊지 않는다. take 는 모두 알면 쓴 표를 잊는다 (같은 표로 두 번 설치하지 않는다). peek 은 잊지 않는다.
 */
export function hostApkGrants(
  services: Pick<HostServices, 'resolveGrant' | 'consumeGrant'>
): ApkGrants {
  const peek = (grants: readonly string[]): string[] | undefined => {
    if (new Set(grants).size !== grants.length) return undefined;
    const paths = grants.map((grant) => services.resolveGrant(grant, 'apk'));
    return paths.every((path) => path !== undefined) ? paths : undefined;
  };
  return {
    peek,
    take(grants) {
      const paths = peek(grants);
      if (paths) for (const grant of grants) services.consumeGrant(grant);
      return paths;
    },
  };
}

/**
 * 이 앱이 띄우는 인스턴스의 설정과 접속 토큰.
 * - 설정(<설정 폴더>/.env)은 core 의 initConfig 로 만들되 토큰은 넣지 않는다 (CLI 의 `iris-box init` 과 같은 기본값).
 * - 토큰은 SecretStore(main 의 safeStorage)에만 둔다. 없으면 만든다 (CLI 와 같은 32바이트 난수).
 * - 예전 설치나 CLI 가 .env 에 남긴 토큰은 SecretStore 로 옮긴 뒤 .env 에서 지운다 (다른 값은 그대로).
 *   저장소에 넣지 못하면(암호화할 수 없는 컴퓨터) 지우지 않고 그 오류로 끝난다.
 */
export function localInstance(
  home: string,
  secrets: SecretStore,
  newToken: () => string = () => randomBytes(32).toString('hex')
): LocalInstance {
  const name = tokenSecretOf(LOCAL_PROFILE_ID);
  async function prepare(): Promise<string> {
    if (!existsSync(join(home, '.env')))
      initConfig(home, null, { token: false });
    const fromFile = peekConfig(home).IRIS_TOKEN;
    let token = await secrets.get(name);
    if (!token) {
      token = fromFile || newToken();
      await secrets.set(name, token);
    }
    if (fromFile) dropConfigToken(home);
    return token;
  }
  // 겹친 호출(드라이버의 설정 읽기·local 등록이 동시에)은 같은 준비를 기다린다 — 토큰을 두 번 만들어 덮어쓰지 않게.
  // 끝나면(실패해도) 잊으므로 다음 호출은 저장소에서 다시 읽는다
  let pending: Promise<string> | undefined;
  return {
    ensure() {
      pending ??= prepare().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}

/**
 * 새 Studio 프로젝트의 package.json 에 적는 @iris-box/studio-runtime 의 판. packages/studio-runtime 의 판과 같아야 한다
 * (테스트가 확인한다). 런타임 묶음(studioRuntimePackages)을 찾지 못했을 때만 쓴다 — 런타임이 npm 에 없는 동안은 그 설치가 실패한다.
 */
export const STUDIO_RUNTIME_VERSION = '0.0.1';

/** 런타임 묶음이 있는 폴더 이름 (포장한 앱의 resources/ 아래, 포장 전에는 apps/desktop/out/vendor/ 아래 — build/stage.mjs) */
export const STUDIO_PACKAGES_DIR = 'studio-packages';

/**
 * 새 프로젝트에 넣을 런타임 묶음 (build/studio-packages.mjs 가 만든 packages.json 과 .tgz). dirs 중 packages.json 이 있는
 * 첫 폴더를 쓴다. 없으면 빈 목록 (그러면 Studio 가 STUDIO_RUNTIME_VERSION 을 적는다). 부를 때마다 다시 읽는다.
 * 이름·파일 이름의 모양은 studio 영역이 다시 확인한다 — 여기서는 폴더 밖을 읽지 않게 파일 이름의 마지막 부분만 쓴다.
 */
export function studioRuntimePackages(
  dirs: readonly string[],
  exists: (path: string) => boolean = existsSync
): () => Promise<RuntimePackage[]> {
  return async () => {
    const dir = dirs.find((candidate) =>
      exists(join(candidate, 'packages.json'))
    );
    if (dir === undefined) return [];
    const bad = (what: string) =>
      new IrisBoxError('config', STUDIO_MESSAGES.badRuntimePackage(what));
    let manifest: { packages?: unknown } | null;
    try {
      manifest = JSON.parse(
        await readFile(join(dir, 'packages.json'), 'utf8')
      ) as { packages?: unknown } | null;
    } catch {
      throw bad('packages.json');
    }
    if (!Array.isArray(manifest?.packages)) throw bad('packages.json');
    // 하나라도 모양이 틀리면 아무 파일도 읽지 않는다. 파일 이름은 이 폴더 바로 아래의 .tgz 만
    const entries = (manifest.packages as unknown[]).map((item) => {
      const { name, fileName } = (item ?? {}) as Record<string, unknown>;
      if (
        typeof name !== 'string' ||
        typeof fileName !== 'string' ||
        basename(fileName) !== fileName ||
        !fileName.endsWith('.tgz')
      ) {
        throw bad(String(fileName));
      }
      return { name, fileName };
    });
    const packages: RuntimePackage[] = [];
    for (const { name, fileName } of entries) {
      const path = join(dir, fileName);
      let bytes: Uint8Array;
      try {
        if (!(await lstat(path)).isFile()) throw bad(fileName);
        bytes = new Uint8Array(await readFile(path));
      } catch {
        throw bad(fileName);
      }
      packages.push({ name, fileName, bytes });
    }
    return packages;
  };
}

/**
 * Iris-EX 새 판을 GitHub 에 물어도 되는가. 앱의 새 버전 확인과 같은 규칙이다: 포장한 앱이고(개발·e2e 실행은 묻지 않는다),
 * 트레이의 "새 버전 확인"(<설정 폴더>/update.json)이 켜져 있을 때. 끄고 켜는 것을 바로 따르게 부를 때마다 읽는다
 */
export function irisChecksAllowed(
  home: string,
  packaged: boolean,
  files: SmallFiles = mainFiles
): () => Promise<boolean> {
  return async () =>
    packaged && (await loadUpdateSettings(home, files)).enabled;
}

/** 포장한 앱에 함께 넣는 npm 의 자리 (resources/npm/bin/npm-cli.js) */
export function bundledNpmCli(resourcesDir: string): string {
  return join(resourcesDir, 'npm', 'bin', 'npm-cli.js');
}

/**
 * 봇을 실행할 Node. 기본은 앱에 든 Electron 을 Node 로(ELECTRON_RUN_AS_NODE=1, process.execPath).
 * nodePath 를 주면 이 컴퓨터의 Node.js 를 쓴다 (같은 NodeRunner 모양 — 어느 쪽을 기본으로 할지는 소유자 결정).
 *
 * npm 은 포장한 앱의 resources/npm 에서 찾는다. 없으면(포장 전 실행) `npm start` 가 알려 준 npm(npm_execpath)이
 * npm-cli.js 이면 그것을, 그것도 없으면 resources 의 자리를 그대로 쓴다 — 그때 설치 단계가 실패하고 그 줄이 봇 로그에 남는다.
 */
export function botRunner(options: {
  execPath: string;
  resourcesDir: string;
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  nodePath?: string;
  exists?: (path: string) => boolean;
}): NodeRunner {
  if (options.nodePath !== undefined) {
    return systemNode({
      nodePath: options.nodePath,
      platform: options.platform,
    });
  }
  const exists = options.exists ?? existsSync;
  const packaged = bundledNpmCli(options.resourcesDir);
  const fromNpm = options.env.npm_execpath;
  const npmCli =
    !exists(packaged) &&
    fromNpm !== undefined &&
    basename(fromNpm) === 'npm-cli.js'
      ? fromNpm
      : packaged;
  return bundledNode({
    execPath: options.execPath,
    npmCli,
    platform: options.platform,
  });
}

export interface HostProcess {
  /** 보통 utilityProcess 의 `process` */
  proc: ProcessLike;
  /** systemRoot() 의 결과 */
  root: string;
  /** 봇을 실행할 Node. 보통 botRunner({ execPath: process.execPath, … }) */
  runner: NodeRunner;
}

/** createBackend(environment, backendOptions(...)) 로 쓴다 */
export function backendOptions(
  environment: BackendEnvironment,
  services: HostServices,
  host: HostProcess
): BackendOptions {
  const home = environment.homeDir;
  const system = createSystem(host.proc, host.root);
  const processHost = createProcessHost();
  const artifacts = createArtifactStore({
    dir: join(home, 'artifacts'),
    platform: environment.platform,
    arch: environment.arch,
    fetch: system.fetch,
  });
  const secrets = channelSecretStore(services.requestSecret);
  const instance = localInstance(home, secrets);
  const files = nodeFiles(home);
  const projects = new ProjectRegistry(files, home);
  const { selector, accelerator, controlChannel } = createRuntimeDrivers(
    system,
    home,
    {
      processes: processHost,
      // ensure 는 this 를 쓰지 않는다
      token: instance.ensure,
    }
  );
  return {
    secrets,
    system,
    processHost,
    files,
    // app.openInEditor 도 같은 표로 프로젝트 폴더를 찾는다
    projects,
    areas: {
      runtime: RuntimeModule.register({
        selector,
        artifacts,
        screen: createScreenViewer({
          system,
          processes: processHost,
          store: artifacts,
        }),
        apkGrants: hostApkGrants(services),
        // 끝낼 때 안드로이드도 중지할지는 main 이 정한다 (묻기 창의 답, 설정, 운영체제 종료)
        stopOnShutdown: services.stopAndroidOnShutdown,
        instance,
        accelerator,
        controlChannel,
        irisUpdates: {
          updater: createIrisUpdater(system, home),
          checksAllowed: irisChecksAllowed(
            home,
            host.root === join(environment.resourcesDir, 'iris-box')
          ),
        },
      }),
      iris: IrisModule.register({
        clients: createIrisExClientFactory(),
        fingerprint: tlsFingerprintProbe(),
      }),
      bot: BotAreaModule.register({
        runner: host.runner,
        // 프로젝트의 connection.profile → iris 영역에 저장한 접속 정보 (토큰은 SecretStore 에서)
        connections: { useExisting: IrisService },
      }),
      studio: StudioAreaModule.register({
        registry: projects,
        resolveDirGrant: (grant) => services.resolveGrant(grant, 'project-dir'),
        testSender: { useExisting: IrisService },
        runtimeVersion: STUDIO_RUNTIME_VERSION,
        // 포장한 앱은 resources/studio-packages, 포장 전 실행은 stage.mjs 를 돌렸으면 out/vendor/studio-packages
        runtimePackages: studioRuntimePackages([
          join(environment.resourcesDir, STUDIO_PACKAGES_DIR),
          join(
            host.root,
            'apps',
            'desktop',
            'out',
            'vendor',
            STUDIO_PACKAGES_DIR
          ),
        ]),
      }),
    },
  };
}
