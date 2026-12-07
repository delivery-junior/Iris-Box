// 화면 틀: 왼쪽 사이드바 + 위 막대 + 백엔드 상태 띠 + 본문 (docs/STUDIO.md 7장의 그림).
// 길 찾기는 상태 하나(route)로 한다. 실행 화면(홈·화면 보기·설정)은 renderer/runtime(WP-12),
// Studio 화면(기능 · 샌드박스 · 로그)은 renderer/studio 의 StudioScreen(WP-13) — 아직 없는 화면은 자리 표시.
import type { RpcClient } from '@iris-box/contract';
import { Kicker } from '@iris-box/ui';
import {
  LiveDot,
  SettingEmpty,
  ThemeToggle,
  useTheme,
  type Theme,
} from '@iris-box/ui/components';
import {
  FlaskConical,
  House,
  MessagesSquare,
  Monitor,
  Puzzle,
  ScrollText,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { Glyph } from '../icons.tsx';
import type { BackendStatus, PickKind, PickResult } from '../rpc/connect.ts';
import {
  HomeScreen,
  newSetupRun,
  ScreenViewerScreen,
  SettingsScreen,
  useActivityLog,
} from '../runtime/index.ts';
import { StudioScreen, type StudioRoute } from '../studio/StudioScreen.tsx';
import { SidebarBrand } from './Brand.tsx';
import {
  BACKEND_STATE,
  BAND,
  NAV,
  PLACEHOLDER,
  ROUTE_LABEL,
  type Route,
} from './copy.ts';

export type Connection =
  | { state: 'waiting' }
  | { state: 'unavailable' }
  | { state: 'connected'; client: RpcClient };

/** 사이드바 항목 앞의 아이콘 (글자와 함께 있으므로 장식) */
const NAV_ICON: Record<Route, LucideIcon> = {
  home: House,
  screen: Monitor,
  features: Puzzle,
  rooms: MessagesSquare,
  sandbox: FlaskConical,
  logs: ScrollText,
  settings: Settings,
};

/** Studio 화면(WP-13)이 맡는 길 */
const STUDIO_ROUTES: readonly Route[] = ['features', 'sandbox', 'logs'];
const isStudio = (route: Route): route is StudioRoute =>
  STUDIO_ROUTES.includes(route);

export interface ShellProps {
  connection: Connection;
  /** main 이 알려 준 백엔드 상태. 아직 받지 못했거나 앱 밖에서 열렸으면 undefined */
  status: BackendStatus | undefined;
  /** 테마를 main 에도 알린다 — 처음 그릴 때와 바꿀 때. 같은 함수를 계속 넘겨야 한 번씩만 불린다. 앱 밖이면 없음 */
  onTheme?: (theme: Theme) => void;
  /** 파일·폴더 고르기 창 (preload 의 irisBox.pick). 앱 밖이면 없음 */
  pick?: (kind: PickKind) => Promise<PickResult>;
  /** 처음 화면 (테스트용). 기본은 홈 */
  initialRoute?: Route;
  /** 사이드바 이름 아래에 적는 앱 자신의 판 (빌드 때 넣은 APP_VERSION). 없으면 이름만 */
  version?: string;
}

/** 백엔드가 멈췄거나 비밀값을 제대로 지킬 수 없을 때만 보이는 띠 */
export function BackendBand({ status }: { status: BackendStatus | undefined }) {
  if (!status) return null;
  const lines: { tone: 'bad' | 'warn'; tag: string; text: string }[] = [];
  if (status.state === 'restarting') {
    lines.push({ tone: 'bad', tag: '다시 시작 중', text: BAND.restarting });
  } else if (status.state === 'failed') {
    lines.push({ tone: 'bad', tag: '중지됨', text: BAND.failed });
  }
  if (status.secretProtection !== 'os') {
    lines.push({
      tone: 'warn',
      tag: '비밀값',
      text: BAND[status.secretProtection],
    });
  }
  return (
    <>
      {lines.map((line) => (
        <div
          key={line.tag}
          className="dj-card dj-pad"
          role={line.tone === 'bad' ? 'alert' : 'status'}
          data-testid={`band-${line.tone}`}
        >
          <p className="dj-inline">
            <ToneTag tone={line.tone} text={line.tag} />
            <span className="dj-note">{line.text}</span>
          </p>
        </div>
      ))}
    </>
  );
}

function Placeholder({ route }: { route: Route }) {
  return (
    <section className="dj-card" aria-label={ROUTE_LABEL[route]}>
      <SettingEmpty
        title={PLACEHOLDER.title}
        description={PLACEHOLDER.description}
      />
    </section>
  );
}

export function Shell({
  connection,
  status,
  onTheme,
  pick,
  initialRoute = 'home',
  version,
}: ShellProps) {
  const [route, setRoute] = useState<Route>(initialRoute);
  /** Studio 의 "설정 → 허용 주소" 로 왔으면 설정을 그 자리에서 연다. 메뉴로 옮기면 지운다 */
  const [focusAllowedHosts, setFocusAllowedHosts] = useState(false);
  const [theme, setTheme] = useTheme();
  const state = BACKEND_STATE[status?.state ?? 'starting'];
  const client =
    connection.state === 'connected' ? connection.client : undefined;
  const unavailable = connection.state === 'unavailable';
  // 활동 기록은 틀이 쥔다 — 어느 메뉴를 보든, 백엔드와 다시 이어져도 계속 쌓이고 홈에 다시 와도 남아 있다
  const activity = useActivityLog(client);
  // 이번 실행의 처음 설정("나중에 하기"를 눌렀는지 등)도 틀이 쥔다 — 메뉴를 옮겨도 남고, 앱을 다시 열면 새로 시작한다
  const [setupRun] = useState(newSetupRun);
  // 저장해 둔 테마도 처음 그릴 때 main 에 알린다 (창 테두리·고르기 창이 따라오게)
  useEffect(() => {
    onTheme?.(theme);
  }, [theme, onTheme]);

  return (
    <div className="dj-shell">
      <aside className="dj-sidebar" aria-label="메뉴">
        <SidebarBrand version={version} />
        <nav className="dj-nav" aria-label="화면">
          {NAV.map((group) => (
            <Fragment key={group.group ?? 'etc'}>
              {group.group ? (
                <span className="dj-nav-group">
                  <Kicker>{group.group}</Kicker>
                </span>
              ) : (
                <span className="dj-nav-group" aria-hidden="true" />
              )}
              {group.items.map((item) => (
                <button
                  key={item.route}
                  type="button"
                  className="dj-nav-item"
                  aria-current={route === item.route ? 'page' : undefined}
                  onClick={() => {
                    setFocusAllowedHosts(false);
                    setRoute(item.route);
                  }}
                >
                  <Glyph icon={NAV_ICON[item.route]} />
                  <span>{item.label}</span>
                </button>
              ))}
            </Fragment>
          ))}
        </nav>
      </aside>
      <div>
        <header className="dj-topbar">
          <span className="dj-topbar-status" data-testid="topbar-status">
            <LiveDot tone={state.tone} pulse={status?.state === 'restarting'} />
            <span>{state.text}</span>
          </span>
          <ThemeToggle theme={theme} onChange={setTheme} />
        </header>
        <main className="dj-main dj-stack" aria-label={ROUTE_LABEL[route]}>
          <BackendBand status={status} />
          {route === 'home' ? (
            <HomeScreen
              client={client}
              unavailable={unavailable}
              pick={pick}
              activity={activity}
              setupRun={setupRun}
              onOpenLogs={() => {
                setRoute('logs');
              }}
            />
          ) : route === 'screen' ? (
            <ScreenViewerScreen client={client} unavailable={unavailable} />
          ) : route === 'settings' ? (
            <SettingsScreen
              client={client}
              unavailable={unavailable}
              theme={theme}
              onTheme={setTheme}
              secretProtection={status?.secretProtection}
              focusAllowedHosts={focusAllowedHosts}
            />
          ) : isStudio(route) ? (
            <StudioScreen
              route={route}
              client={client ?? null}
              onNavigate={setRoute}
              pick={pick}
              onOpenAllowedHosts={() => {
                setFocusAllowedHosts(true);
                setRoute('settings');
              }}
            />
          ) : (
            <Placeholder route={route} />
          )}
        </main>
      </div>
    </div>
  );
}
