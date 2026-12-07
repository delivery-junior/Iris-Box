#!/usr/bin/env node
// Iris-Box 아이콘을 원본(build/icon.svg)에서 모든 크기·형식으로 그린다. 같은 입력이면 언제나 같은 바이트가 나온다.
//
//   node apps/desktop/build/icons.mjs          그려서 파일을 쓴다
//   node apps/desktop/build/icons.mjs --check  다시 그려서 저장소의 파일과 같은지만 본다 (다르면 종료 코드 1)
//
// 원본은 축에 맞춘 네모(<rect>)만 쓴다. 그래서 그림 도구(브라우저, rsvg, ImageMagick) 없이 픽셀마다 네모와 겹친 넓이를
// 정확히 계산해 칠할 수 있고, 도구 판에 따라 결과가 달라지지 않는다. 다른 모양이 들어오면 멈춘다.
// 색은 SVG 의 fill 이 아니라 data-color(ink · paper · accent)로 정하고 값은 packages/ui/src/tokens.css 에서 읽는다.
//
// 만드는 것 (모두 apps/desktop/build/ 아래):
//   icon.png            1024px — Linux 와 electron-builder 의 기본
//   icons/NxN.png       Linux 아이콘 테마 크기 (16 … 1024)
//   icon.ico            Windows (16 · 24 · 32 · 48 · 64 · 128 · 256, PNG 항목)
//   icon.icns           macOS (Apple 격자대로 둘레를 비운 그림, 16 … 1024)
//   tray/tray.png · tray@2x.png                    Windows · Linux 트레이 (색 있는 타일)
//   tray/trayTemplate.png · trayTemplate@2x.png    macOS 메뉴 막대 (검정 + 투명, 시스템이 색을 입힘)
//   preview/icon-preview.png                       검토용 — 밝은·어두운 바탕에 모든 크기 (앱에는 넣지 않음)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { deflateSync } from 'node:zlib';

const here = import.meta.dirname;
const repo = join(here, '..', '..', '..');

// ── 원본 읽기 ────────────────────────────────────────────────────────────────

/** tokens.css 의 맨 위 :root (밝은 테마) 와 어두운 테마 블록에서 값 하나 */
function token(css, name, theme) {
  const blocks = css.split('@media (prefers-color-scheme: dark)');
  const block = theme === 'dark' ? blocks[1] : blocks[0];
  const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  if (!m) throw new Error(`tokens.css 에 --${name} (${theme}) 이 없습니다`);
  return m[1];
}

const css = readFileSync(join(repo, 'packages/ui/src/tokens.css'), 'utf8');
const COLORS = {
  ink: token(css, 'app-ink', 'light'),
  paper: token(css, 'app-ink-contrast', 'light'),
  accent: token(css, 'app-accent', 'light'),
};
const BACKDROPS = {
  light: token(css, 'app-bg', 'light'),
  dark: token(css, 'app-bg', 'dark'),
};

/** icon.svg 의 네모들. 네모 말고 그리는 요소가 있으면 멈춘다 */
export function readShapes(svg) {
  const view = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  if (!view || view[1] !== view[2])
    throw new Error('viewBox 는 0 0 N N 이어야 합니다');
  // 주석(<!-- … -->)을 뺀 나머지만 본다. 정규식 치환 대신 앞에서부터 잘라 낸다 (닫히지 않은 주석은 멈춤)
  let drawing = '';
  let rest = svg;
  for (
    let open = rest.indexOf('<!--');
    open !== -1;
    open = rest.indexOf('<!--')
  ) {
    const close = rest.indexOf('-->', open + 4);
    if (close === -1) throw new Error('닫히지 않은 주석이 있습니다');
    drawing += rest.slice(0, open);
    rest = rest.slice(close + 3);
  }
  drawing += rest;
  const others = drawing.match(/<(?!\/|svg\b|rect\b|\?)[a-zA-Z]+/g);
  if (others)
    throw new Error(`네모(rect)만 쓸 수 있습니다: ${others.join(', ')}`);
  const shapes = [...drawing.matchAll(/<rect\b([^>]*)\/>/g)].map(
    ([, attrs]) => {
      const get = (name) =>
        attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
      const color = get('data-color');
      if (!(color in COLORS))
        throw new Error(`data-color 는 ink · paper · accent 중 하나: ${color}`);
      return {
        role: get('data-role') ?? '',
        color,
        x: Number(get('x')),
        y: Number(get('y')),
        w: Number(get('width')),
        h: Number(get('height')),
      };
    }
  );
  if (shapes.length === 0) throw new Error('네모가 없습니다');
  return { grid: Number(view[1]), shapes };
}

const { grid, shapes } = readShapes(
  readFileSync(join(here, 'icon.svg'), 'utf8')
);

// ── 그리기 ───────────────────────────────────────────────────────────────────

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * size×size RGBA. content 는 그림이 차지하는 한 변(가운데에 놓음, macOS 격자), colorOf 는 네모 → [r,g,b] 또는 null(그리지 않음).
 * 픽셀마다 네모와 겹친 넓이(0~1)를 덮는 정도로 써서 앞에서부터 겹쳐 칠한다(source-over, 미리 곱한 알파).
 */
function render(size, { content = size, colorOf, backdrop } = {}) {
  const k = content / grid;
  const o = (size - content) / 2;
  const px = new Float64Array(size * size * 4); // 미리 곱한 r,g,b,a (0~1)
  if (backdrop) {
    const [r, g, b] = rgb(backdrop).map((v) => v / 255);
    for (let i = 0; i < px.length; i += 4) px.set([r, g, b, 1], i);
  }
  for (const shape of shapes) {
    const color = colorOf(shape);
    if (!color) continue;
    const [r, g, b] = color.map((v) => v / 255);
    const x0 = o + shape.x * k;
    const x1 = o + (shape.x + shape.w) * k;
    const y0 = o + shape.y * k;
    const y1 = o + (shape.y + shape.h) * k;
    for (
      let j = Math.max(0, Math.floor(y0));
      j < Math.min(size, Math.ceil(y1));
      j++
    ) {
      const cy = Math.min(j + 1, y1) - Math.max(j, y0);
      for (
        let i = Math.max(0, Math.floor(x0));
        i < Math.min(size, Math.ceil(x1));
        i++
      ) {
        const c = cy * (Math.min(i + 1, x1) - Math.max(i, x0));
        if (c <= 0) continue;
        const p = (j * size + i) * 4;
        px[p] = r * c + px[p] * (1 - c);
        px[p + 1] = g * c + px[p + 1] * (1 - c);
        px[p + 2] = b * c + px[p + 2] * (1 - c);
        px[p + 3] = c + px[p + 3] * (1 - c);
      }
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let p = 0; p < px.length; p += 4) {
    const a = px[p + 3];
    if (a === 0) continue;
    for (let c = 0; c < 3; c++) out[p + c] = Math.round((px[p + c] / a) * 255);
    out[p + 3] = Math.round(a * 255);
  }
  return { size, width: size, height: size, data: out };
}

const full = (shape) => rgb(COLORS[shape.color]);
/** macOS 메뉴 막대용: 타일은 빼고 나머지를 검정으로 (시스템이 밝은·어두운 막대에 맞춰 색을 입힌다) */
const template = (shape) => (shape.role === 'tile' ? null : [0, 0, 0]);

// ── 파일 형식 ────────────────────────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
/** RGBA 8비트 PNG. 시각·감마 같은 덧붙임 조각을 넣지 않는다 (같은 그림 = 같은 바이트) */
export function png({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG 항목을 담은 ICO (Windows Vista 이상이 읽는 형식) */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  const bodies = images.map(({ size, bytes }, n) => {
    const e = 6 + 16 * n;
    head[e] = size >= 256 ? 0 : size;
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(bytes.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += bytes.length;
    return bytes;
  });
  return Buffer.concat([head, ...bodies]);
}

/** PNG 항목을 담은 ICNS. 형식 이름 → 픽셀 크기 */
const ICNS_TYPES = [
  ['icp4', 16],
  ['ic11', 32],
  ['icp5', 32],
  ['ic12', 64],
  ['icp6', 64],
  ['ic07', 128],
  ['ic13', 256],
  ['ic08', 256],
  ['ic14', 512],
  ['ic09', 512],
  ['ic10', 1024],
];
function icns(pngOfSize) {
  const entries = ICNS_TYPES.map(([type, size]) => {
    const data = pngOfSize(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(entries);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

/** 검토용 미리보기: 밝은·어두운 바탕 두 줄, 실제 크기들 + 16px 을 8배로 키운 것(가장 가까운 픽셀) */
function preview() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const zoom = 8;
  const gap = 24;
  const rowH = 256 + 2 * gap;
  const width =
    gap +
    sizes.reduce((s, n) => s + n + gap, 0) +
    16 * zoom +
    gap +
    64 * 2 +
    gap;
  const height = rowH * 3;
  const data = Buffer.alloc(width * height * 4);
  const fill = (x, y, w, h, hex) => {
    const [r, g, b] = rgb(hex);
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++)
        data.set([r, g, b, 255], (j * width + i) * 4);
  };
  const blit = (img, x, y, scale = 1) => {
    for (let j = 0; j < img.size * scale; j++)
      for (let i = 0; i < img.size * scale; i++) {
        const s =
          (Math.floor(j / scale) * img.size + Math.floor(i / scale)) * 4;
        const d = ((y + j) * width + x + i) * 4;
        const a = img.data[s + 3] / 255;
        for (let c = 0; c < 3; c++)
          data[d + c] = Math.round(img.data[s + c] * a + data[d + c] * (1 - a));
        data[d + 3] = 255;
      }
  };
  const rows = [
    ['light', full],
    ['dark', full],
    // 세 번째 줄: macOS 메뉴 막대 그림(검정 템플릿)을 밝은 바탕에, 흰색으로 바꾼 것을 어두운 바탕에
    ['template', template],
  ];
  rows.forEach(([name, colorOf], r) => {
    const y0 = r * rowH;
    if (name === 'template') {
      fill(0, y0, Math.floor(width / 2), rowH, BACKDROPS.light);
      fill(
        Math.floor(width / 2),
        y0,
        width - Math.floor(width / 2),
        rowH,
        BACKDROPS.dark
      );
      const black = render(16, { colorOf });
      const white = render(16, {
        colorOf: (s) => (template(s) ? [255, 255, 255] : null),
      });
      [16, 32].forEach((n, i) => {
        blit(render(n, { colorOf }), gap + i * (n + gap), y0 + gap);
        blit(
          render(n, { colorOf: (s) => (template(s) ? [255, 255, 255] : null) }),
          Math.floor(width / 2) + gap + i * (n + gap),
          y0 + gap
        );
      });
      blit(black, gap, y0 + gap + 48, zoom);
      blit(white, Math.floor(width / 2) + gap, y0 + gap + 48, zoom);
      return;
    }
    fill(0, y0, width, rowH, BACKDROPS[name]);
    let x = gap;
    for (const n of sizes) {
      blit(render(n, { colorOf }), x, y0 + gap + (256 - n));
      x += n + gap;
    }
    blit(render(16, { colorOf }), x, y0 + gap + 256 - 16 * zoom, zoom);
    x += 16 * zoom + gap;
    blit(
      render(64, { colorOf, content: macContent(64) }),
      x,
      y0 + gap + 256 - 64 * 2,
      2
    );
  });
  return { width, height, data };
}

// ── 쓰기 ─────────────────────────────────────────────────────────────────────

const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
/**
 * Apple 의 macOS 아이콘 격자는 1024 안에 824 (둘레 100). 그대로 줄이면 선이 픽셀 사이에 걸려 흐려지므로
 * 그림 한 변을 16 의 배수(격자 두 칸 = 픽셀 하나 이상)로 맞춘다: 1024→832, 512→416, 256→208, 128→96, 64→48.
 * 32 이하는 비우지 않는다 (작은 크기에서 둘레를 비우면 알아볼 수 없다).
 */
export function macContent(size) {
  if (size <= 32) return size;
  const c = Math.round((size * 824) / 1024 / 16) * 16;
  return (size - c) % 2 === 0 ? c : c - 16;
}

export function outputs() {
  const icon = (size, content = size) =>
    png(render(size, { content, colorOf: full }));
  const files = new Map();
  files.set('icon.png', icon(1024));
  for (const n of LINUX_SIZES) files.set(`icons/${n}x${n}.png`, icon(n));
  files.set(
    'icon.ico',
    ico(ICO_SIZES.map((size) => ({ size, bytes: icon(size) })))
  );
  files.set(
    'icon.icns',
    icns((size) => icon(size, macContent(size)))
  );
  files.set('tray/tray.png', icon(16));
  files.set('tray/tray@2x.png', icon(32));
  files.set('tray/trayTemplate.png', png(render(16, { colorOf: template })));
  files.set('tray/trayTemplate@2x.png', png(render(32, { colorOf: template })));
  files.set('preview/icon-preview.png', png(preview()));
  return files;
}

const check = process.argv.includes('--check');
let differs = 0;
for (const [name, bytes] of outputs()) {
  const path = join(here, name);
  if (check) {
    let current;
    try {
      current = readFileSync(path);
    } catch {
      current = undefined;
    }
    if (!current || !current.equals(bytes)) {
      console.error(`다름: ${relative(repo, path)}`);
      differs++;
    }
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  console.log(`${relative(repo, path)}  ${bytes.length} B`);
}
if (check) {
  if (differs) {
    console.error(
      `아이콘 ${differs}개가 원본(icon.svg)과 다릅니다. node apps/desktop/build/icons.mjs 로 다시 그리세요.`
    );
    process.exit(1);
  }
  console.log('아이콘이 원본과 같습니다.');
}
