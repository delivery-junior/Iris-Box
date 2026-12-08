// 의존성 설치(npm ci / npm install)가 실패했을 때, npm 의 출력에서 흔한 까닭을 골라 짧은 안내를 만든다.
// 전체 출력은 그대로 봇 로그에 남는다 — 여기서는 화면에 보일 한 줄만 정한다.
//
// 보는 것 (npm 의 오류 코드·문구):
// - 권한: EACCES · EPERM. npm 이 적은 경로(`npm error path …`, `permission denied, mkdir '…'`)를 그대로 보여 준다.
// - 네트워크: ENOTFOUND · ETIMEDOUT · ECONNREFUSED · ECONNRESET · EAI_AGAIN · ENETUNREACH · EHOSTUNREACH · 인증서 오류.
// - 디스크: ENOSPC.
// - Node.js·npm 을 실행할 수 없음: npm-cli.js 를 찾지 못함, 셸이 node 를 찾지 못함.
// 그 밖에는 npm 의 첫 오류 줄(로그 파일 위치·code 같은 머리 줄은 건너뜀), 없으면 마지막 줄.

/** 판단에 쓰는 출력의 마지막 줄 수 (설치 출력은 길 수 있다) */
export const NPM_FAILURE_LINES = 200;

export type NpmFailure =
  | { kind: 'permission'; path?: string }
  | { kind: 'network'; code: string }
  | { kind: 'disk' }
  | { kind: 'noNode' }
  | { kind: 'other'; line: string };

const ERROR_LINE = /^npm (?:error|ERR!)\s?/;
/** npm 오류 머리의 정보 줄 — 화면의 한 줄로는 쓸모가 없다 */
const META_LINE =
  /^(?:code|errno|syscall|path|dest|A complete log of this run|Log files were not written|You can rerun the command)\b/i;
const NETWORK =
  /\b(ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED)\b/;
const NO_NODE =
  /Cannot find module '[^']*npm-cli\.js'|(?:^|[\s:])node: (?:command )?not found|env: '?node'?: No such file or directory|'node' is not recognized/;

/**
 * npm 출력의 줄들(오래된 것부터)에서 실패의 까닭을 고른다. exit 는 그 npm 의 끝: 신호도 종료 코드도 없이 아무것도
 * 출력하지 않았으면 실행 파일을 띄우지 못한 것이다 (ProcessHost 는 spawn 오류를 그렇게 알린다).
 */
export function npmFailure(
  lines: readonly string[],
  exit?: { code: number | null; signal: string | null }
): NpmFailure {
  const text = lines.join('\n');
  if (
    exit !== undefined &&
    exit.code === null &&
    exit.signal === null &&
    text.trim() === ''
  ) {
    return { kind: 'noNode' };
  }
  if (/\bE(?:ACCES|PERM)\b/.test(text)) {
    return { kind: 'permission', path: deniedPath(lines) };
  }
  if (/\bENOSPC\b/.test(text)) return { kind: 'disk' };
  const network = NETWORK.exec(text)?.[0];
  if (network !== undefined) return { kind: 'network', code: network };
  if (NO_NODE.test(text)) return { kind: 'noNode' };
  return { kind: 'other', line: causeLine(lines) };
}

/** 권한이 없던 경로. npm 캐시 안(_cacache/…)이면 캐시 폴더 자체를 가리킨다 (권한은 대개 폴더 전체가 틀어져 있다) */
function deniedPath(lines: readonly string[]): string | undefined {
  let path: string | undefined;
  for (const line of lines) {
    const fromPath = /^npm (?:error|ERR!) path (.+)$/.exec(line.trim());
    const fromMessage = /\b(?:EACCES|EPERM)[^']*'([^']+)'/.exec(line);
    const found = fromPath?.[1] ?? fromMessage?.[1];
    if (found !== undefined) {
      path = found.trim();
      break;
    }
  }
  if (path === undefined) return undefined;
  const cache = /^(.*?)[\\/]_cacache(?:[\\/]|$)/.exec(path);
  return cache ? cache[1] : path;
}

function causeLine(lines: readonly string[]): string {
  let last = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') continue;
    last = line;
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!ERROR_LINE.test(line)) continue;
    const rest = line.replace(ERROR_LINE, '').trim();
    if (rest !== '' && !META_LINE.test(rest)) return line;
  }
  return last;
}

/** POSIX 셸에서 경로를 글자 그대로 (작은따옴표, 안의 작은따옴표는 '\'') */
function shellQuote(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`;
}

/** 화면에 보일 안내 (BOT_MESSAGES.installFailed 뒤에 붙는다) */
export function npmFailureHint(
  failure: NpmFailure,
  platform: NodeJS.Platform
): string {
  switch (failure.kind) {
    case 'permission':
      if (failure.path === undefined) {
        return '폴더에 쓸 권한이 없습니다. 봇 프로젝트 폴더의 소유자와 권한을 확인한 뒤 다시 시작해 주세요. 자세한 내용은 로그에서 확인할 수 있습니다.';
      }
      return platform === 'win32'
        ? `이 폴더에 쓸 권한이 없습니다: ${failure.path}. 폴더의 보안 설정에서 현재 사용자에게 쓰기 권한이 있는지 확인한 뒤 다시 시작해 주세요.`
        : `이 폴더에 쓸 권한이 없습니다: ${failure.path}. 터미널에서 다음 명령을 실행한 뒤 다시 시작해 주세요: sudo chown -R "$(id -u):$(id -g)" ${shellQuote(failure.path)}`;
    case 'network':
      return `npm 저장소에 연결하지 못했습니다(${failure.code}). 인터넷 연결과 프록시 설정을 확인한 뒤 다시 시작해 주세요.`;
    case 'disk':
      return '디스크 공간이 부족합니다. 공간을 확보한 뒤 다시 시작해 주세요.';
    case 'noNode':
      return 'Node.js 또는 npm을 실행할 수 없습니다. 설정 → 봇 실행에서 실행 방법을 확인해 주세요.';
    case 'other':
      return failure.line;
  }
}
