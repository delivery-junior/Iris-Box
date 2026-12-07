// 연결한 Iris-EX 가 어떤 기능을 갖췄는지 버전으로 판단한다 (api/iris-ex.ts 의 IRIS_EX_FEATURES).
// - 이름이 Iris-EX 가 아니면(upstream Iris 등) 아무 기능도 없다.
// - 버전은 앞의 "주.부.수" 만 본다. 0.3.0-rc.1 · 0.3.0+abc 처럼 뒤에 붙은 것은 같은 판으로 본다
//   (미리 보기 빌드도 그 판의 경로를 갖고 있다).
// - 버전을 읽지 못하면 아무 기능도 없는 것으로 본다 (없는 경로를 불러 오류를 보이는 것보다 "필요" 안내가 낫다).
import {
  IRIS_EX_FEATURES,
  IRIS_EX_FEATURE_SINCE,
  type IrisExFeature,
} from '../api/iris-ex.ts';

export const IRIS_EX_NAME = 'Iris-EX';

type Version = readonly [number, number, number];

/** 버전 문자열은 이보다 길면 읽지 않는다 (Iris-EX 가 주는 값은 수십 자를 넘지 않는다) */
const MAX_VERSION_LENGTH = 64;
const NUMBER_PART = /^\d{1,6}$/;
const SUFFIX_PART = /^[0-9A-Za-z.+-]{0,57}$/;

/**
 * "0.3.0" · "v0.3.0-rc.1" → [0,3,0]. 읽지 못하면 null.
 * 정규식 하나로 통째로 읽지 않고 길이를 먼저 자른 다음 나눠 읽는다 — 어떤 입력에도 일이 길이에 비례해 끝난다.
 */
export function parseIrisExVersion(version: string): Version | null {
  if (version.length > MAX_VERSION_LENGTH) return null;
  let rest = version.trim();
  if (rest.startsWith('v')) rest = rest.slice(1);
  const dash = rest.indexOf('-');
  const plus = rest.indexOf('+');
  const cut = Math.min(
    dash === -1 ? rest.length : dash,
    plus === -1 ? rest.length : plus
  );
  const core = rest.slice(0, cut);
  const suffix = rest.slice(cut + 1);
  if (cut < rest.length && !SUFFIX_PART.test(suffix)) return null;
  const parts = core.split('.');
  if (parts.length !== 3 || !parts.every((part) => NUMBER_PART.test(part)))
    return null;
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

/** version 이 since 이상인가. 둘 중 하나라도 읽지 못하면 false */
export function irisExAtLeast(version: string, since: string): boolean {
  const a = parseIrisExVersion(version);
  const b = parseIrisExVersion(since);
  if (a === null || b === null) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] as number) > (b[i] as number);
  }
  return true;
}

/** /ex/info 의 name·version 으로 갖춘 기능 목록 (IRIS_EX_FEATURES 의 순서) */
export function irisExFeatures(
  info: { name: string; version: string } | null | undefined
): IrisExFeature[] {
  if (!info || info.name !== IRIS_EX_NAME) return [];
  return IRIS_EX_FEATURES.filter((feature) =>
    irisExAtLeast(info.version, IRIS_EX_FEATURE_SINCE[feature])
  );
}
