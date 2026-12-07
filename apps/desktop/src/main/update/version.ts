// 판 번호(SemVer 2.0 의 major.minor.patch[-pre]) 읽기와 비교. 빌드 메타데이터(+…)는 받지 않는다.
// 릴리스 태그는 app-v<판> 이다 (docs/RELEASING.md). Iris-EX 의 ex-v… 같은 다른 태그는 앱 판이 아니다.

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** 시험판 꼬리표(-rc.1 → ['rc', '1']). 없으면 빈 배열 */
  pre: string[];
}

const PATTERN =
  /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** 모양이 다르면 undefined. 앞의 0(01.2.3)과 너무 큰 수는 받지 않는다 */
export function parseVersion(text: string): Version | undefined {
  const m = PATTERN.exec(text);
  if (!m) return undefined;
  const [, major, minor, patch, preText] = m as unknown as [
    string,
    string,
    string,
    string,
    string | undefined,
  ];
  const pre = preText === undefined ? [] : preText.split('.');
  if (pre.some((part) => /^0\d+$/.test(part))) return undefined;
  return { major: +major, minor: +minor, patch: +patch, pre };
}

export const formatVersion = (v: Version): string =>
  `${v.major}.${v.minor}.${v.patch}${v.pre.length ? `-${v.pre.join('.')}` : ''}`;

const isNumeric = (part: string) => /^\d+$/.test(part);

/** SemVer 의 앞뒤. a 가 앞(낮음)이면 음수, 같으면 0, 뒤면 양수 */
export function compareVersions(a: Version, b: Version): number {
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  // 시험판은 정식판보다 앞이다 (1.0.0-rc.1 < 1.0.0)
  if (a.pre.length === 0 || b.pre.length === 0) {
    return b.pre.length - a.pre.length;
  }
  const length = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < length; i++) {
    const x = a.pre[i] as string;
    const y = b.pre[i] as string;
    if (x === y) continue;
    const xn = isNumeric(x);
    const yn = isNumeric(y);
    // 숫자 부분끼리는 수로, 숫자는 글자보다 앞, 글자끼리는 ASCII 순서
    if (xn && yn) return Number(x) - Number(y);
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}
