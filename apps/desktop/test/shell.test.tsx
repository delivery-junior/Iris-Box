import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcClient } from '@iris-box/contract';
import type {
  BackendStatus,
  BridgedWindow,
} from '../src/renderer/rpc/connect.ts';
import { BackendBand, Shell } from '../src/renderer/shell/Shell.tsx';
import { THEME_STORAGE_KEY } from '@iris-box/ui/components';
import { Root } from '../src/renderer/shell/Root.tsx';
import { fakeClient, happyHandlers } from './renderer/runtime/fake-client.ts';

afterEach(() => {
  cleanup();
  vi.resetModules();
  document.body.replaceChildren();
});

/** 부를 때마다 not-implemented 로 거절하는 클라이언트 (지금 main 의 백엔드처럼) */
function emptyClient(): RpcClient {
  return {
    call: vi.fn(() =>
      Promise.reject(
        Object.assign(new Error('없음'), { code: 'not-implemented' })
      )
    ) as unknown as RpcClient['call'],
    subscribe: vi.fn(() => () => {}),
  };
}

const WAITING = '백엔드에 연결하는 중입니다.';

// ── Root: 포트를 받아 연결한다 ───────────────────────────────────────────
function fakeWindow() {
  type Listener = Parameters<BridgedWindow['addEventListener']>[1];
  const listeners = new Set<Listener>();
  const statusListeners = new Set<(status: BackendStatus) => void>();
  const windowControl = vi.fn(async () => {});
  const target: BridgedWindow = {
    irisBox: {
      connect: vi.fn(),
      onBackendState: (listener) => {
        statusListeners.add(listener);
        return () => void statusListeners.delete(listener);
      },
      windowControl,
      pick: vi.fn(async () => ({ canceled: true }) as const),
    },
    addEventListener: (_type, listener) => void listeners.add(listener),
    removeEventListener: (_type, listener) => void listeners.delete(listener),
  };
  const ports: ReturnType<typeof fakePort>[] = [];
  return {
    target,
    listeners,
    statusListeners,
    windowControl,
    status: (status: BackendStatus) =>
      act(() => statusListeners.forEach((listener) => listener(status))),
    ports,
    /** preload 가 포트를 넘긴 것처럼 */
    arrive() {
      const port = fakePort();
      ports.push(port);
      listeners.forEach((l) =>
        l({ source: target, data: 'iris-box:port', ports: [port.port] })
      );
      return port;
    },
  };
}

type SentFrame = { t: string; id: number; method?: string };

function fakePort() {
  const sent: SentFrame[] = [];
  const port = {
    postMessage: (frame: SentFrame) => void sent.push(frame),
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onclose: null as (() => void) | null,
    start: vi.fn(),
    close: vi.fn(),
  };
  return {
    port,
    sent,
    receive: (data: unknown) => act(() => port.onmessage?.({ data })),
  };
}

/** 홈이 부른 app.ping 에 답한다 (홈은 그 밖의 것도 부른다) */
async function answerPing(
  port: ReturnType<typeof fakePort>,
  backendVersion: string
) {
  await waitFor(() =>
    expect(port.sent.some((f) => f.method === 'app.ping')).toBe(true)
  );
  const request = port.sent.find((f) => f.method === 'app.ping') as SentFrame;
  await port.receive({
    t: 'res',
    id: request.id,
    ok: true,
    result: { nonce: 'home', backendVersion, uptimeMs: 3 },
  });
}

describe('Root', () => {
  it('포트가 오고 인사를 받으면 연결하고, 홈이 백엔드와 왕복한 결과를 보여 준다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(fake.target.irisBox?.connect).toHaveBeenCalledTimes(1);

    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await answerPing(port, '0.0.1');
    await waitFor(() =>
      expect(screen.getByTestId('backend-version').textContent).toBe('0.0.1')
    );
    expect(screen.queryByText(WAITING)).toBeNull();
  });

  it('포트가 다시 오면(백엔드가 다시 뜸) 옛 연결을 닫고 새 포트로 잇는다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const first = fake.arrive();
    await first.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await waitFor(() => expect(first.sent.length).toBeGreaterThan(0));

    const second = fake.arrive();
    expect(first.port.close).toHaveBeenCalledTimes(1);
    await second.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.2' });
    await answerPing(second, '0.0.2');
    await waitFor(() =>
      expect(screen.getByTestId('backend-version').textContent).toBe('0.0.2')
    );
  });

  it('백엔드가 사라지면 지난 결과를 지우고 기다리는 상태로 돌아간다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await answerPing(port, '0.0.1');
    await screen.findByTestId('backend-version');

    act(() => port.port.onclose?.());
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(screen.queryByTestId('backend-version')).toBeNull();
  });

  it('main이 백엔드를 다시 띄운다고 알리면 포트의 close를 기다리지 않고 끊고, 새 포트로 다시 잇는다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const first = fake.arrive();
    await first.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await answerPing(first, '0.0.1');
    await screen.findByTestId('backend-version');

    // 죽은 백엔드의 포트에서는 close 가 오지 않는다
    fake.status({ state: 'restarting', secretProtection: 'os' });
    expect(first.port.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(screen.queryByTestId('backend-version')).toBeNull();

    const second = fake.arrive();
    // 이미 닫은 클라이언트를 다시 닫지 않는다
    expect(first.port.close).toHaveBeenCalledTimes(1);
    await second.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.2' });
    await answerPing(second, '0.0.2');
    await waitFor(() =>
      expect(screen.getByTestId('backend-version').textContent).toBe('0.0.2')
    );
  });

  it('main이 백엔드를 포기하면(failed) 끊고 기다리는 상태로 둔다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await answerPing(port, '0.0.1');
    await screen.findByTestId('backend-version');

    fake.status({ state: 'failed', secretProtection: 'os' });
    expect(port.port.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText(WAITING)).toBeTruthy();
  });

  it('사이드바 머리에 이름(대소문자 그대로)과 빌드 때 넣은 앱 판을 적는다', () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const head = screen.getByText('Iris-Box').closest('.dj-sidebar-head');
    expect(head?.querySelector('svg.dj-brand-mark')).toBeTruthy();
    expect(screen.getByTestId('app-version').textContent).toBe('v0.0.0-test');
  });

  it('포트가 오기 전에 상태가 와도 문제없다', () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    fake.status({ state: 'restarting', secretProtection: 'os' });
    expect(screen.getByText(WAITING)).toBeTruthy();
  });

  it('끊은 뒤에 늦게 처리된 옛 인사로 다시 연결된 것처럼 되지 않는다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    // 인사를 받은 직후, 그 처리(then)가 돌기 전에 main 이 다시 띄운다고 알린다
    act(() => {
      port.port.onmessage?.({
        data: { t: 'hello', protocol: 1, backendVersion: '0.0.1' },
      });
      fake.statusListeners.forEach((listener) =>
        listener({ state: 'restarting', secretProtection: 'os' })
      );
    });
    await act(async () => {});
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(port.sent).toHaveLength(0);
  });

  it('target이 바뀐 뒤에 늦게 처리된 옛 인사로 연결된 것처럼 되지 않는다', async () => {
    const first = fakeWindow();
    const second = fakeWindow();
    const view = render(<Root target={first.target} />);
    const port = first.arrive();
    // 인사를 받은 직후, 그 처리(then)가 돌기 전에 target 이 바뀌어 옛 effect 가 정리된다
    act(() => {
      port.port.onmessage?.({
        data: { t: 'hello', protocol: 1, backendVersion: '0.0.1' },
      });
      view.rerender(<Root target={second.target} />);
    });
    await act(async () => {});
    expect(port.port.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText(WAITING)).toBeTruthy();
    expect(port.sent).toHaveLength(0);
  });

  it('인사 전에 새 포트가 와도 옛 연결을 닫고 새 포트로 잇는다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const first = fake.arrive();
    const second = fake.arrive();
    expect(first.port.close).toHaveBeenCalledTimes(1);
    await second.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.2' });
    await answerPing(second, '0.0.2');
    await waitFor(() =>
      expect(screen.getByTestId('backend-version').textContent).toBe('0.0.2')
    );
  });

  it('인사의 프로토콜이 다르면 연결하지 않고 기다리는 상태로 둔다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 999, backendVersion: '9.9.9' });
    await act(async () => {});
    expect(port.sent).toHaveLength(0);
    expect(screen.getByText(WAITING)).toBeTruthy();
  });

  it('화면이 사라지면 듣기를 멈추고 연결을 닫는다', () => {
    const fake = fakeWindow();
    const view = render(<Root target={fake.target} />);
    const port = fake.arrive();
    view.unmount();
    expect(fake.listeners.size).toBe(0);
    expect(fake.statusListeners.size).toBe(0);
    expect(port.port.close).toHaveBeenCalledTimes(1);
  });

  it('포트가 한 번도 오지 않은 채 사라져도 문제없다', () => {
    const fake = fakeWindow();
    const view = render(<Root target={fake.target} />);
    view.unmount();
    expect(fake.listeners.size).toBe(0);
  });

  it('preload가 없으면 "앱 밖에서 열림"을 보여 준다', () => {
    const target: BridgedWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    render(<Root target={target} />);
    expect(
      screen.getByText('이 화면은 Iris-Box 앱에서 열어야 백엔드에 연결됩니다.')
    ).toBeTruthy();
  });
});

describe('Root의 백엔드 상태 · 테마', () => {
  it('main이 알려 준 상태를 위 막대와 띠에 보여 준다', () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const topbar = () => screen.getByTestId('topbar-status').textContent;
    expect(topbar()).toBe('백엔드 시작 중');
    fake.status({ state: 'ready', secretProtection: 'os' });
    expect(topbar()).toBe('백엔드 실행 중');
    expect(screen.queryByRole('alert')).toBeNull();
    fake.status({ state: 'restarting', secretProtection: 'os' });
    expect(topbar()).toBe('백엔드 다시 시작 중');
    expect(screen.getByRole('alert').textContent).toContain(
      '백엔드가 중지되어'
    );
  });

  it('테마를 바꾸면 main에도 알린다 (거절돼도 화면은 그대로)', async () => {
    const fake = fakeWindow();
    fake.windowControl.mockRejectedValueOnce(new Error('refused'));
    render(<Root target={fake.target} />);
    // 처음 그릴 때 지금 테마(저장한 것이 없으면 system)를 한 번 알린다
    await act(async () => {});
    expect(fake.windowControl.mock.calls).toEqual([
      [{ action: 'theme', theme: 'system' }],
    ]);
    const toggle = screen.getByRole('button', { name: /화면 테마/ });
    await act(async () => toggle.click());
    expect(fake.windowControl).toHaveBeenLastCalledWith({
      action: 'theme',
      theme: 'light',
    });
    await act(async () => toggle.click());
    expect(fake.windowControl).toHaveBeenLastCalledWith({
      action: 'theme',
      theme: 'dark',
    });
    expect(fake.windowControl).toHaveBeenCalledTimes(3);
  });
});

describe('Shell (화면 틀)', () => {
  afterEach(() => window.localStorage.clear());
  const waiting = { state: 'waiting' } as const;

  it('사이드바는 STUDIO.md 7장의 순서이고, 누르면 그 화면으로 간다 (주소를 바꾸지 않는다)', () => {
    render(<Shell connection={waiting} status={undefined} />);
    const nav = screen.getByRole('navigation', { name: '화면' });
    const items = [...nav.querySelectorAll('button')];
    expect(items.map((item) => item.textContent)).toEqual([
      '홈',
      '화면 보기',
      '기능',
      '방',
      '샌드박스',
      '로그',
      '설정',
    ]);
    expect(
      screen.getByRole('button', { name: '홈' }).getAttribute('aria-current')
    ).toBe('page');
    expect(screen.getByRole('heading', { name: '홈' })).toBeTruthy();

    act(() => screen.getByRole('button', { name: '방' }).click());
    expect(
      screen.getByRole('button', { name: '방' }).getAttribute('aria-current')
    ).toBe('page');
    expect(
      screen.getByRole('button', { name: '홈' }).getAttribute('aria-current')
    ).toBeNull();
    expect(screen.getByRole('main', { name: '방' })).toBeTruthy();
    expect(screen.getByText('준비 중인 화면입니다')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '홈' })).toBeNull();
  });

  it('활동 기록은 틀이 쥔다: 다른 메뉴에 있는 동안 온 일도 남고, "전체 로그 보기"는 로그 화면으로', async () => {
    const client = fakeClient(happyHandlers());
    render(
      <Shell
        connection={{ state: 'connected', client }}
        status={{ state: 'ready', secretProtection: 'os' }}
      />
    );
    act(() => screen.getByRole('button', { name: '설정' }).click());
    await waitFor(() => expect(client.subscribers('runtime.progress')).toBe(1));
    act(() =>
      client.emit('runtime.progress', {
        step: 'up',
        message: '부팅 기다리는 중',
      })
    );
    act(() => screen.getByRole('button', { name: '홈' }).click());
    const activity = screen.getByRole('region', { name: '활동 기록' });
    expect(activity.textContent).toContain('부팅 기다리는 중');
    act(() => screen.getByRole('button', { name: '전체 로그 보기' }).click());
    expect(
      screen.getByRole('button', { name: '로그' }).getAttribute('aria-current')
    ).toBe('page');
  });

  it('실행 화면(WP-12)을 잇는다: 화면 보기, 설정의 테마·비밀값 보호', async () => {
    const client = emptyClient();
    render(
      <Shell
        connection={{ state: 'connected', client }}
        status={{ state: 'ready', secretProtection: 'weak' }}
      />
    );
    act(() => screen.getByRole('button', { name: '화면 보기' }).click());
    expect(screen.getByRole('heading', { name: '화면 보기' })).toBeTruthy();
    act(() => screen.getByRole('button', { name: '설정' }).click());
    expect(screen.getByTestId('secret-protection').textContent).toBe(
      '파일 권한'
    );
    // 설정의 테마와 위 막대의 테마가 같은 값이다
    fireEvent.click(screen.getByRole('radio', { name: '어둡게' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(
      screen.getByRole('radio', { name: '어둡게' }).getAttribute('aria-checked')
    ).toBe('true');
    await waitFor(() => expect(client.call).toHaveBeenCalled());
  });

  it('처음 화면을 고를 수 있고, 앱 밖에서는 테마를 main에 알리지 않는다', () => {
    render(
      <Shell connection={waiting} status={undefined} initialRoute="settings" />
    );
    expect(screen.getByRole('main', { name: '설정' })).toBeTruthy();
    act(() => screen.getByRole('button', { name: /화면 테마/ }).click());
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('저장해 둔 테마를 처음 그릴 때 main에 알린다', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const onTheme = vi.fn();
    render(<Shell connection={waiting} status={undefined} onTheme={onTheme} />);
    expect(onTheme.mock.calls).toEqual([['dark']]);
  });

  it('위 막대의 상태 점: 멈춤은 bad, 다시 시작 중은 깜박임 — 주황(accent)이 아니다', () => {
    const { container, rerender } = render(
      <Shell
        connection={waiting}
        status={{ state: 'failed', secretProtection: 'os' }}
      />
    );
    const dot = () => container.querySelector('.dj-topbar .dj-live')!;
    expect(dot().className).toBe('dj-live dj-live-bad');
    rerender(
      <Shell
        connection={waiting}
        status={{ state: 'restarting', secretProtection: 'os' }}
      />
    );
    expect(dot().className).toBe('dj-live dj-live-bad dj-live-pulse');
    expect(container.querySelector('[class*="accent"]')).toBeNull();
  });
});

describe('BackendBand', () => {
  it('상태가 없거나 정상이면 아무것도 그리지 않는다', () => {
    const { container, rerender } = render(<BackendBand status={undefined} />);
    expect(container.childElementCount).toBe(0);
    rerender(
      <BackendBand status={{ state: 'ready', secretProtection: 'os' }} />
    );
    expect(container.childElementCount).toBe(0);
    rerender(
      <BackendBand status={{ state: 'starting', secretProtection: 'os' }} />
    );
    expect(container.childElementCount).toBe(0);
  });

  it('멈춤은 bad 띠(alert), 비밀값 보호가 약하면 warn 띠(status)', () => {
    render(
      <BackendBand status={{ state: 'failed', secretProtection: 'weak' }} />
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('앱을 종료한 뒤 다시 실행해 주세요');
    expect(alert.querySelector('.dj-tag')!.className).toBe('dj-tag dj-tag-bad');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('파일 권한(0600)');
    expect(status.querySelector('.dj-tag')!.className).toBe(
      'dj-tag dj-tag-warn'
    );
  });

  it('암호화를 쓸 수 없으면 그렇게 알린다', () => {
    render(
      <BackendBand
        status={{ state: 'ready', secretProtection: 'unavailable' }}
      />
    );
    expect(screen.getByRole('status').textContent).toContain(
      '암호화해 저장할 수 없습니다'
    );
  });
});

describe('진입 파일 (renderer/main.tsx)', () => {
  it('#root에 화면을 그린다', async () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    await act(async () => {
      await import('../src/renderer/main.tsx');
    });
    expect(screen.getByRole('heading', { name: '홈' })).toBeTruthy();
    // jsdom 에는 preload 가 없다
    expect(
      screen.getByText('이 화면은 Iris-Box 앱에서 열어야 백엔드에 연결됩니다.')
    ).toBeTruthy();
  });
});
