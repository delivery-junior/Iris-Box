// 창의 보안 설정과 앱 안 파일 주소. 값의 이유는 docs/ARCHITECTURE.md "보안 모델".
import { join, normalize, sep } from 'node:path';

/** 화면(renderer)에는 Node 권한을 주지 않는다 */
export const WINDOW_SECURITY = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  webviewTag: false,
} as const;

/** 화면은 네트워크를 쓰지 않는다. 스크립트·스타일·글꼴은 앱 안의 것만 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const APP_SCHEME = 'app';
export const APP_ORIGIN = 'app://iris-box';
export const APP_ENTRY = `${APP_ORIGIN}/index.html`;

/** 우리 화면의 주소인지 (탐색 허용 여부) */
export function isAppUrl(url: string): boolean {
  return url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`);
}

/**
 * app://iris-box/<경로> 를 화면 폴더 안의 파일 경로로 바꾼다.
 * 우리 주소가 아니거나 폴더를 벗어나면 null.
 */
export function resolveAppFile(
  rendererDir: string,
  url: string
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== 'iris-box') {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (pathname.includes('\0')) return null;
  const root = normalize(rendererDir + sep);
  const file = normalize(
    join(root, pathname === '/' ? 'index.html' : pathname)
  );
  return file.startsWith(root) ? file : null;
}
