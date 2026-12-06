// 화면 비교용 Electron main (visual.mjs 가 띄운다). 앱이 아니라 부품 모음(packages/ui/test/gallery)을 그린다.
// - 부품 모음 빌드 폴더를 gallery:// 주소로 준다 (file:// 에서는 type=module 스크립트가 막힌다). 응답마다 앱과 같은 CSP.
// - 창 크기는 고정, 배율은 visual.mjs 가 --force-device-scale-factor=1 로 고정한다.
// - 그림 비교는 Electron 의 nativeImage 로 한다 (PNG 를 푸는 의존성을 더하지 않으려는 것). visual.mjs 가 app.evaluate 로 부른다.
import { join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, nativeImage, net, protocol } from 'electron';

const root = normalize(process.env.IRIS_BOX_GALLERY_DIR + sep);
const CSP = [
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

// GPU 없이 소프트웨어로 그린다 — 실행기마다 GPU·드라이버가 달라도 같은 그림이 나오게
app.disableHardwareAcceleration();

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gallery',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

/**
 * 두 PNG(base64)를 비교한다. 채널 차이가 channelTolerance 를 넘는 화소를 센다.
 * 다른 화소는 빨강, 같은 화소는 흐린 회색으로 칠한 차이 그림(PNG base64)도 돌려준다.
 */
globalThis.compareScreenshots = (
  expectedBase64,
  actualBase64,
  channelTolerance
) => {
  const expected = nativeImage.createFromBuffer(
    Buffer.from(expectedBase64, 'base64')
  );
  const actual = nativeImage.createFromBuffer(
    Buffer.from(actualBase64, 'base64')
  );
  const a = expected.getSize();
  const b = actual.getSize();
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, expected: a, actual: b };
  }
  // toBitmap 은 BGRA 순서의 화소 배열
  const left = expected.toBitmap();
  const right = actual.toBitmap();
  const diff = Buffer.alloc(left.length);
  let differing = 0;
  for (let i = 0; i < left.length; i += 4) {
    const delta = Math.max(
      Math.abs(left[i] - right[i]),
      Math.abs(left[i + 1] - right[i + 1]),
      Math.abs(left[i + 2] - right[i + 2]),
      Math.abs(left[i + 3] - right[i + 3])
    );
    if (delta > channelTolerance) {
      differing += 1;
      diff[i] = 0;
      diff[i + 1] = 0;
      diff[i + 2] = 255;
    } else {
      const grey =
        200 + Math.round((left[i] + left[i + 1] + left[i + 2]) / 3 / 5);
      diff[i] = grey;
      diff[i + 1] = grey;
      diff[i + 2] = grey;
    }
    diff[i + 3] = 255;
  }
  return {
    sameSize: true,
    size: a,
    differing,
    total: a.width * a.height,
    diffPng: nativeImage
      .createFromBitmap(diff, { width: a.width, height: a.height })
      .toPNG()
      .toString('base64'),
  };
};

void app.whenReady().then(() => {
  protocol.handle('gallery', async (request) => {
    const { pathname } = new URL(request.url);
    const file = normalize(
      join(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname))
    );
    if (!file.startsWith(root))
      return new Response('not found', { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers({ 'content-security-policy': CSP });
    const type = response.headers.get('content-type');
    if (type) headers.set('content-type', type);
    return new Response(response.body, { status: response.status, headers });
  });
  const window = new BrowserWindow({
    width: 1280,
    height: 900,
    useContentSize: true,
    resizable: false,
    show: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  void window.loadURL('gallery://gallery/index.html');
});
