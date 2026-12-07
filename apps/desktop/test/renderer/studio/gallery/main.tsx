// Studio 화면 모음 — 화면 비교용. 주소 끝(#features · #editor · #sandbox · #hand-edited · #logs · #rooms · #iris-logs)의 화면을
// 가짜 RpcClient 로 그리고, 그 상태가 될 때까지 눌러 본 뒤 body 에 data-gallery-ready 를 단다.
import '@iris-box/ui/base.css';
import { Kicker } from '@iris-box/ui';
import { createRoot } from 'react-dom/client';
import {
  StudioScreen,
  type StudioRoute,
} from '../../../../src/renderer/studio/StudioScreen.tsx';
import { SidebarBrand } from '../../../../src/renderer/shell/Brand.tsx';
import { fakeStudio, irisExHandlers } from '../fixtures.ts';

const shot = window.location.hash.slice(1) || 'features';
const route: StudioRoute =
  shot === 'sandbox'
    ? 'sandbox'
    : shot === 'logs' || shot === 'iris-logs'
      ? 'logs'
      : shot === 'rooms'
        ? 'rooms'
        : 'features';
const empty = shot === 'projects-empty' || shot === 'project-create';
// 방 화면 · Iris-EX 로그는 Iris-EX 0.3.0 에 연결된 것으로
const ex = shot === 'rooms' || shot === 'iris-logs';
const rpc = fakeStudio(
  empty
    ? { 'studio.projects': () => ({ projects: [] }) }
    : ex
      ? irisExHandlers()
      : {}
);
/** 고르기 창 대신 (화면 모음에서는 누르지 않는다 — 단추를 켜 두려고만) */
const pick = async () => ({ canceled: true }) as const;

createRoot(document.getElementById('root') as HTMLElement).render(
  <div className="dj-shell">
    <aside className="dj-sidebar" aria-label="메뉴">
      {/* 앱 판은 고정 값 — 판이 바뀌어도 기준 그림이 그대로다 */}
      <SidebarBrand version="0.0.1-rc.5" />
      <nav className="dj-nav" aria-label="화면">
        <span className="dj-nav-group">
          <Kicker>Studio</Kicker>
        </span>
        {(['features', 'sandbox', 'logs'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className="dj-nav-item"
            aria-current={item === route ? 'page' : undefined}
          >
            {{ features: '기능', sandbox: '샌드박스', logs: '로그' }[item]}
          </button>
        ))}
      </nav>
    </aside>
    <div>
      <header className="dj-topbar">
        <span className="dj-topbar-status">봇 실행 중 · 막내봇</span>
      </header>
      <main className="dj-main dj-stack">
        <StudioScreen
          route={route}
          client={rpc}
          onNavigate={() => {}}
          onOpenAllowedHosts={() => {}}
          pick={pick}
        />
      </main>
    </div>
  </div>
);

/** 조건이 맞을 때까지 기다린다 (화면 모음 안에서만 — 테스트 코드가 아니다) */
async function until<T>(find: () => T | null | undefined): Promise<T> {
  for (;;) {
    const found = find();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
}
const button = (name: string) =>
  until(() =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) =>
        (b.getAttribute('aria-label') ?? b.textContent) === name && !b.disabled
    )
  );

async function prepare() {
  if (shot === 'features') {
    await until(() => document.querySelector('table'));
  } else if (shot === 'editor') {
    (await button('점수 조회 편집')).click();
    (
      await until(() =>
        document.querySelector<HTMLButtonElement>('[role="tab"]:nth-child(3)')
      )
    ).click();
    await until(() => document.querySelector('.dj-block'));
  } else if (shot === 'hand-edited') {
    (await button('아침 공지 편집')).click();
    await until(() => document.querySelector('.dj-handedit'));
  } else if (shot === 'projects-empty') {
    await button('기존 폴더 열기');
  } else if (shot === 'project-create') {
    (await button('새 봇 만들기')).click();
    const name = await until(() =>
      document.querySelector<HTMLInputElement>('[role="dialog"] input')
    );
    // React 가 보는 값으로 넣는다 (value 만 바꾸면 onChange 가 오지 않는다)
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )?.set as (this: HTMLInputElement, value: string) => void;
    setValue.call(name, '핑 봇');
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await until(
      () =>
        document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')[1]
          ?.value === '핑 봇'
    );
  } else if (shot === 'rooms') {
    // 두 번째 방의 멤버(역할 포함)까지 연다
    (await button('운영진 멤버 보기')).click();
    await until(() => document.querySelectorAll('table').length === 2);
  } else if (shot === 'iris-logs') {
    (
      await until(() =>
        [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
          (tab) => tab.textContent === 'Iris-EX 로그'
        )
      )
    ).click();
    await until(
      () => document.querySelectorAll('[role="log"] li').length === 2
    );
  } else if (shot === 'sandbox') {
    (await button('테스트')).click();
    await until(() => document.querySelector('table'));
  } else {
    await until(() => document.querySelector('[role="log"]'));
    // 화면이 구독을 마친 뒤에 보낸다
    await until(() => rpc.listeners('bot.log') === 1);
    const at = (h: number, m: number, s: number) =>
      new Date(2026, 11, 7, h, m, s).getTime();
    rpc.emit('bot.log', {
      timeMs: at(13, 2, 11),
      stream: 'stdout',
      line: 'Bot Connected',
    });
    rpc.emit('bot.log', {
      timeMs: at(13, 2, 15),
      stream: 'stdout',
      line: 'hello 트리거 맞음 → 통과 → 답장 1',
    });
    rpc.emit('bot.log', {
      timeMs: at(13, 2, 40),
      stream: 'stderr',
      line: 'KakaoLink 카드를 보내지 못해 글로 대신 보냈습니다',
    });
    await until(
      () => document.querySelectorAll('[role="log"] li').length === 3
    );
  }
  // 토스트 · 입력 커서가 그림을 흔들지 않게 포커스를 뺀다
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.dataset.galleryReady = '1';
}
void prepare();
