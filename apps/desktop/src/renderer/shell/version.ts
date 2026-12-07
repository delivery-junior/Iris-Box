// 앱 자신의 판 (백엔드 판이 아님). 빌드 때 vite 의 define 이 __IRIS_BOX_VERSION__ 을 글자로 바꿔 넣는다 —
// 릴리스는 태그의 판(IRIS_BOX_VERSION), 그 밖에는 apps/desktop/package.json 의 판 (vite.config.ts). preload·api 를 거치지 않는다.
// 테스트(vitest.config.ts)와 화면 비교에는 고정된 값이 들어가 판이 바뀌어도 기준 그림이 그대로다.
declare const __IRIS_BOX_VERSION__: string;

export const APP_VERSION: string = __IRIS_BOX_VERSION__;
