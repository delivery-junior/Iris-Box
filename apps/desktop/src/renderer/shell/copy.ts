// 화면 틀(사이드바 · 위 막대 · 백엔드 상태 띠)의 문구. 화면 글은 한 곳에 모은다 (docs/STUDIO.md "글").
import type { Tone } from '@iris-box/ui';
import type { BackendStatus } from '../rpc/connect.ts';

export const BRAND = 'IRIS-BOX';

/** 화면 하나. 길 찾기는 이 값 하나로 한다 (router 라이브러리 없음) */
export type Route =
  'home' | 'screen' | 'features' | 'rooms' | 'sandbox' | 'logs' | 'settings';

/** 사이드바 (docs/STUDIO.md 7장의 그림과 같은 순서) */
export const NAV: readonly {
  group: string | null;
  items: readonly { route: Route; label: string }[];
}[] = [
  {
    group: '실행',
    items: [
      { route: 'home', label: '홈' },
      { route: 'screen', label: '화면 보기' },
    ],
  },
  {
    group: 'Studio',
    items: [
      { route: 'features', label: '기능' },
      { route: 'rooms', label: '방' },
      { route: 'sandbox', label: '샌드박스' },
      { route: 'logs', label: '로그' },
    ],
  },
  { group: null, items: [{ route: 'settings', label: '설정' }] },
];

export const ROUTE_LABEL: Record<Route, string> = Object.fromEntries(
  NAV.flatMap((group) => group.items.map((item) => [item.route, item.label]))
) as Record<Route, string>;

/** 위 막대의 백엔드 상태. 아직 상태를 받지 못했으면 starting 으로 본다 */
export const BACKEND_STATE: Record<
  BackendStatus['state'],
  { tone: Tone; text: string }
> = {
  starting: { tone: 'neutral', text: '백엔드 시작 중' },
  ready: { tone: 'good', text: '백엔드 실행 중' },
  restarting: { tone: 'bad', text: '백엔드 다시 시작 중' },
  failed: { tone: 'bad', text: '백엔드 멈춤' },
};

/** 상태 띠 — 무슨 일인지 → 무엇을 하면 되는지 */
export const BAND = {
  restarting:
    '백엔드가 멈췄습니다 — 다시 시작하는 중입니다. 잠시 기다려 주세요.',
  failed:
    '백엔드가 1분 안에 여러 번 멈춰 더 다시 시작하지 않습니다. 앱을 끝내고 다시 열어 주세요.',
  weak: '이 컴퓨터에는 비밀값을 지킬 운영체제 키체인이 없어, 비밀값 파일은 파일 권한(0600)으로만 보호됩니다.',
  unavailable:
    '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다. 토큰을 저장하는 기능을 쓸 수 없습니다.',
} as const;

export const PLACEHOLDER = {
  title: '아직 만들지 않은 화면입니다',
  description: '설계 단계의 앱입니다. 이 화면은 다음 작업에서 만듭니다.',
} as const;
