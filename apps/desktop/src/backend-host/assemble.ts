// 백엔드에 꽂을 진짜 구현을 모은다: core 의 드라이버·내려받기·화면 보기·Iris-EX 클라이언트, main 으로 가는 비밀값 통로,
// main 이 알려 준 고른 경로(grant). 이 파일은 조립만 한다 — 각 구현의 동작은 그 패키지의 시험이 확인한다.
//
// 비밀값은 channelSecretStore 로만 main(safeStorage)에 간다. 고른 경로는 main → 이 프로세스의 제어 통로로만 오고,
// 화면은 표(grant)만 안다 (docs/ARCHITECTURE.md "preload 가 내놓는 것", "비밀값이 사는 곳").
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  channelSecretStore,
  type BackendEnvironment,
  type BackendOptions,
} from '@iris-box/backend';
import {
  IrisModule,
  LOCAL_PROFILE_ID,
  tlsFingerprintProbe,
  tokenSecretOf,
} from '@iris-box/backend/iris';
import {
  RuntimeModule,
  type ApkGrants,
  type LocalInstance,
} from '@iris-box/backend/runtime';
import { createArtifactStore } from '@iris-box/core/artifacts';
import {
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
import type { SecretStore } from '@iris-box/core';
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
 * 아무것도 잊지 않는다. 모두 알면 쓴 표를 잊는다 (같은 표로 두 번 설치하지 않는다).
 */
export function hostApkGrants(
  services: Pick<HostServices, 'resolveGrant' | 'consumeGrant'>
): ApkGrants {
  return {
    take(grants) {
      if (new Set(grants).size !== grants.length) return undefined;
      const paths = grants.map((grant) => services.resolveGrant(grant, 'apk'));
      if (!paths.every((path) => path !== undefined)) return undefined;
      for (const grant of grants) services.consumeGrant(grant);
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

export interface HostProcess {
  /** 보통 utilityProcess 의 `process` */
  proc: ProcessLike;
  /** systemRoot() 의 결과 */
  root: string;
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
  const { selector } = createRuntimeDrivers(system, home, {
    processes: processHost,
    // ensure 는 this 를 쓰지 않는다
    token: instance.ensure,
  });
  return {
    secrets,
    system,
    processHost,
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
        instance,
      }),
      iris: IrisModule.register({
        clients: createIrisExClientFactory(),
        fingerprint: tlsFingerprintProbe(),
      }),
    },
  };
}
