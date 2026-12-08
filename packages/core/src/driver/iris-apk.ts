// Iris-EX APK 를 내려받는다 — 고정한 판·주소·SHA-256 으로만 (artifacts/ 의 목록과 내려받기를 쓴다).
// 고정 값이 아직 "미정"이면 받지 않는다: 이 APK 는 토큰을 가진 안드로이드 안에서 root 로 돈다.
// 사용자가 직접 준 파일(iris-box build <Iris-EX.apk>)은 그대로 쓴다 — 그 파일은 사용자가 고른 것이다.
import { existsSync } from 'node:fs';
import { copyFile, rename, stat } from 'node:fs/promises';
import type { ArtifactSpec } from '../api/artifacts.ts';
import { type IrisBoxError } from '../api/errors.ts';
import type { System } from '../api/system.ts';
import { download, sha256File } from '../artifacts/download.ts';
import { DEFAULT_MANIFEST, isPending } from '../artifacts/manifest.ts';
import { fail } from './config.ts';

/** 목록(artifacts/manifest.ts)의 Iris-EX APK 항목 */
export function irisApkSpec(): ArtifactSpec {
  return DEFAULT_MANIFEST.find((e) => e.id === 'iris-ex-apk') as ArtifactSpec;
}

const DIRECT = 'APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>';

/**
 * spec 의 주소에서 받아 SHA-256 을 확인한 뒤에만 target 에 둔다. 다르거나 끊기면 target 은 그대로다.
 * 실패는 IrisBoxError('download').
 */
export async function fetchIrisApk(
  sys: Pick<System, 'out' | 'fetch'>,
  spec: ArtifactSpec,
  target: string
): Promise<void> {
  if (isPending(spec))
    fail(
      `다운로드할 Iris-EX APK의 고정 버전과 SHA-256이 아직 정해지지 않아 다운로드하지 않습니다. ${DIRECT}`,
      'download'
    );
  sys.out(`Iris-EX ${spec.version}을 다운로드합니다: ${spec.url}`);
  const partPath = `${target}.part`;
  try {
    await download({
      url: spec.url,
      sha256: spec.sha256,
      bytes: spec.bytes,
      partPath,
      fetch: sys.fetch,
    });
  } catch (error) {
    fail(`${(error as IrisBoxError).message}. ${DIRECT}`, 'download');
  }
  await rename(partPath, target);
}

/** file 이 spec 의 크기·SHA-256 과 같은가. 없거나 읽지 못하면 false */
export async function matchesIrisApk(
  file: string,
  spec: ArtifactSpec
): Promise<boolean> {
  try {
    if ((await stat(file)).size !== spec.bytes) return false;
    return (await sha256File(file)) === spec.sha256;
  } catch {
    return false;
  }
}

/**
 * target 에 spec 의 APK 가 있게 한다. 이미 같으면(크기·SHA-256) 받지 않고, 없거나 다르면(예: 앞 버전의 Iris-Box 가 받아 둔
 * 옛 Iris-EX) 받아 확인한 뒤 바꿔 넣는다 — 받기가 실패하면 target 은 그대로다. 고정 값이 "미정"이면 확인할 수 없으므로
 * 있는 파일을 그대로 쓴다. 바꿨으면 그 사실을 sys.out 으로 알린다.
 * seed: 이미 받아 확인해 둔 파일(예: 업데이트가 받아 둔 <home>/Iris-EX.apk). spec 과 같으면 받지 않고 복사한다.
 */
export async function ensureIrisApk(
  sys: Pick<System, 'out' | 'fetch'>,
  spec: ArtifactSpec,
  target: string,
  seed?: string
): Promise<'kept' | 'downloaded' | 'updated'> {
  const had = existsSync(target);
  if (had && (isPending(spec) || (await matchesIrisApk(target, spec))))
    return 'kept';
  if (seed !== undefined && (await matchesIrisApk(seed, spec))) {
    await copyFile(seed, `${target}.part`);
    await rename(`${target}.part`, target);
  } else await fetchIrisApk(sys, spec, target);
  if (!had) return 'downloaded';
  sys.out(`Iris-EX를 ${spec.version} 버전으로 업데이트했습니다.`);
  return 'updated';
}
