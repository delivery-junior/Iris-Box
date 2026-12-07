// 사이드바 맨 위의 브랜드: 앱 아이콘 + 이름(Iris-Box) + 그 아래 흐린 앱 버전.
// 아이콘은 원본 하나(apps/desktop/build/icon.svg)를 글자 그대로 가져와(?raw) 네모(rect)들을 다시 그린다 — 따로 그린 사본을 두지 않는다.
// 색은 원본의 data-color(ink · paper · accent)를 토큰(--app-ink · --app-ink-contrast · --app-accent)으로 바꿔 칠하므로
// 어두운 테마에서는 타일이 밝아지고 상자가 어두워진다. 원본이 네모만 쓰는지는 build/icons.mjs --check 가 지킨다.
import iconSource from '../../../build/icon.svg?raw';
import { BRAND } from './copy.ts';

/** 원본의 색 이름 → 토큰 */
const COLOR_TOKEN: Record<string, string> = {
  ink: 'var(--app-ink)',
  paper: 'var(--app-ink-contrast)',
  accent: 'var(--app-accent)',
};

export interface MarkRect {
  role: string;
  fill: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 원본 SVG 의 네모들 (주석 안의 글은 rect 로 시작하지 않으므로 걸리지 않는다) */
export function readMark(svg: string): MarkRect[] {
  return [...svg.matchAll(/<rect\b([^>]*)\/>/g)].map((match) => {
    // 속성을 한 번에 이름 → 값으로 (이름마다 정규식을 만들지 않는다)
    const attrs = new Map(
      [...(match[1] as string).matchAll(/([\w-]+)="([^"]*)"/g)].map(
        ([, name, value]) => [name, value]
      )
    );
    const get = (name: string) => attrs.get(name) ?? '';
    return {
      role: get('data-role'),
      fill: COLOR_TOKEN[get('data-color')] ?? 'currentColor',
      x: Number(get('x')),
      y: Number(get('y')),
      width: Number(get('width')),
      height: Number(get('height')),
    };
  });
}

const MARK = readMark(iconSource);

/** 앱 아이콘 (옆에 이름이 있으므로 장식) */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      className="dj-brand-mark"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {MARK.map((rect) => (
        <rect
          key={rect.role}
          data-role={rect.role}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          fill={rect.fill}
        />
      ))}
    </svg>
  );
}

/** 사이드바 머리. version 은 앱 자신의 판 (백엔드 판이 아님). 없으면 이름만 */
export function SidebarBrand({ version }: { version?: string }) {
  return (
    <div className="dj-sidebar-head">
      <BrandMark />
      <span className="dj-brand-text">
        <span className="dj-brand-name">{BRAND}</span>
        {version ? (
          <span className="dj-brand-version" data-testid="app-version">
            v{version}
          </span>
        ) : null}
      </span>
    </div>
  );
}
