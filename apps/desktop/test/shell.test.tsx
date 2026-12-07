import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcClient } from '@iris-box/contract';
import type {
  BackendStatus,
  BridgedWindow,
} from '../src/renderer/rpc/connect.ts';
import { BackendBand, Shell } from '../src/renderer/shell/Shell.tsx';
import { THEME_STORAGE_KEY } from '@iris-box/ui/components';
import { App } from '../src/renderer/shell/App.tsx';
import { Root } from '../src/renderer/shell/Root.tsx';

afterEach(() => {
  cleanup();
  vi.resetModules();
  document.body.replaceChildren();
});

function clientReturning(result: Promise<unknown>): RpcClient {
  return {
    call: vi.fn(() => result) as unknown as RpcClient['call'],
    subscribe: vi.fn(() => () => {}),
  };
}

describe('App (자리 표시 홈)', () => {
  it('"설계 단계"와 운영에 쓰지 말라는 안내를 보여 준다', () => {
    render(<App connection={{ state: 'waiting' }} />);
    expect(screen.getByRole('heading', { name: '설계 단계' })).toBeTruthy();
    expect(screen.getByText(/운영에 쓰지\s+마세요/)).toBeTruthy();
    const state = screen.getByTestId('backend-state');
    expect(state.textContent).toBe('백엔드 연결 중');
    expect(state.className).toBe('dj-tag');
  });

  it('연결되면 app.ping 을 부르고 백엔드 버전을 보여 준다', async () => {
    const client = clientReturning(
      Promise.resolve({ nonce: 'home', backendVersion: '0.0.1', uptimeMs: 5 })
    );
    render(<App connection={{ state: 'connected', client }} />);
    await waitFor(() =>
      expect(screen.getByTestId('backend-state').textContent).toBe(
        '백엔드 연결됨'
      )
    );
    expect(client.call).toHaveBeenCalledWith('app.ping', { nonce: 'home' });
    expect(screen.getByTestId('backend-state').className).toBe(
      'dj-tag dj-tag-good'
    );
    expect(screen.getByTestId('backend-version').textContent).toBe('0.0.1');
  });

  it('응답이 요청과 다르면 실패로 본다', async () => {
    const client = clientReturning(
      Promise.resolve({ nonce: 'other', backendVersion: '0.0.1', uptimeMs: 5 })
    );
    render(<App connection={{ state: 'connected', client }} />);
    expect((await screen.findByRole('alert')).textContent).toBe(
      '응답이 요청과 맞지 않습니다.'
    );
    expect(screen.getByTestId('backend-state').className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(screen.queryByTestId('backend-version')).toBeNull();
  });

  it('호출이 실패하면 오류 문구를 그대로 보여 준다', async () => {
    const client = clientReturning(
      Promise.reject(new Error('백엔드와의 연결이 끊겼습니다.'))
    );
    render(<App connection={{ state: 'connected', client }} />);
    expect((await screen.findByRole('alert')).textContent).toBe(
      '백엔드와의 연결이 끊겼습니다.'
    );
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '백엔드 연결 실패'
    );
  });

  it('화면이 사라진 뒤에 온 응답은 버린다', async () => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (error: Error) => void = () => {};
    const ok = clientReturning(new Promise((r) => (resolve = r)));
    const first = render(
      <App connection={{ state: 'connected', client: ok }} />
    );
    first.unmount();
    const bad = clientReturning(new Promise((_r, j) => (reject = j)));
    const second = render(
      <App connection={{ state: 'connected', client: bad }} />
    );
    second.unmount();
    await act(async () => {
      resolve({ nonce: 'home', backendVersion: '0.0.1', uptimeMs: 1 });
      reject(new Error('late'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('backend-state')).toBeNull();
  });

  it('앱 밖(브라우저)에서 열리면 경고 색으로 알린다 — 주황이 아니다', () => {
    render(<App connection={{ state: 'unavailable' }} />);
    const state = screen.getByTestId('backend-state');
    expect(state.textContent).toBe('앱 밖에서 열림');
    expect(state.className).toBe('dj-tag dj-tag-warn');
    expect(screen.getByText(/앱 안에서만 백엔드와 연결됩니다/)).toBeTruthy();
  });
});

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

function fakePort() {
  const sent: { t: string; id: number }[] = [];
  const port = {
    postMessage: (frame: { t: string; id: number }) => void sent.push(frame),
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

describe('Root', () => {
  it('포트가 오고 인사를 받으면 연결하고 ping 결과를 보여 준다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '백엔드 연결 중'
    );
    expect(fake.target.irisBox?.connect).toHaveBeenCalledTimes(1);

    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await waitFor(() => expect(port.sent).toHaveLength(1));
    expect(port.sent[0]).toEqual({
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'home' },
    });
    await port.receive({
      t: 'res',
      id: 1,
      ok: true,
      result: { nonce: 'home', backendVersion: '0.0.1', uptimeMs: 3 },
    });
    await waitFor(() =>
      expect(screen.getByTestId('backend-state').textContent).toBe(
        '백엔드 연결됨'
      )
    );
  });

  it('포트가 다시 오면(백엔드가 다시 뜸) 옛 연결을 닫고 새 포트로 잇는다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const first = fake.arrive();
    await first.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await waitFor(() => expect(first.sent).toHaveLength(1));

    const second = fake.arrive();
    expect(first.port.close).toHaveBeenCalledTimes(1);
    await second.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.2' });
    await waitFor(() => expect(second.sent).toHaveLength(1));
    await second.receive({
      t: 'res',
      id: 1,
      ok: true,
      result: { nonce: 'home', backendVersion: '0.0.2', uptimeMs: 1 },
    });
    await waitFor(() =>
      expect(screen.getByTestId('backend-version').textContent).toBe('0.0.2')
    );
  });

  it('백엔드가 사라지면 지난 결과를 지우고 기다리는 상태로 돌아간다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 1, backendVersion: '0.0.1' });
    await waitFor(() => expect(port.sent).toHaveLength(1));
    await port.receive({
      t: 'res',
      id: 1,
      ok: true,
      result: { nonce: 'home', backendVersion: '0.0.1', uptimeMs: 3 },
    });
    await waitFor(() =>
      expect(screen.getByTestId('backend-state').textContent).toBe(
        '백엔드 연결됨'
      )
    );

    act(() => port.port.onclose?.());
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '백엔드 연결 중'
    );
    expect(screen.queryByTestId('backend-version')).toBeNull();
  });

  it('인사의 프로토콜이 다르면 연결하지 않고 기다리는 상태로 둔다', async () => {
    const fake = fakeWindow();
    render(<Root target={fake.target} />);
    const port = fake.arrive();
    await port.receive({ t: 'hello', protocol: 999, backendVersion: '9.9.9' });
    await act(async () => {});
    expect(port.sent).toHaveLength(0);
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '백엔드 연결 중'
    );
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

  it('preload 가 없으면 "앱 밖에서 열림"을 보여 준다', () => {
    const target: BridgedWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    render(<Root target={target} />);
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '앱 밖에서 열림'
    );
  });
});

describe('Root 의 백엔드 상태 · 테마', () => {
  it('main 이 알려 준 상태를 위 막대와 띠에 보여 준다', () => {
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
      '백엔드가 멈췄습니다'
    );
  });

  it('테마를 바꾸면 main 에도 알린다 (거절돼도 화면은 그대로)', async () => {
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
    expect(screen.getByRole('heading', { name: '설계 단계' })).toBeTruthy();

    act(() => screen.getByRole('button', { name: '기능' }).click());
    expect(
      screen.getByRole('button', { name: '기능' }).getAttribute('aria-current')
    ).toBe('page');
    expect(
      screen.getByRole('button', { name: '홈' }).getAttribute('aria-current')
    ).toBeNull();
    expect(screen.getByRole('main', { name: '기능' })).toBeTruthy();
    expect(screen.getByText('아직 만들지 않은 화면입니다')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '설계 단계' })).toBeNull();
  });

  it('처음 화면을 고를 수 있고, 앱 밖에서는 테마를 main 에 알리지 않는다', () => {
    render(
      <Shell connection={waiting} status={undefined} initialRoute="settings" />
    );
    expect(screen.getByRole('main', { name: '설정' })).toBeTruthy();
    act(() => screen.getByRole('button', { name: /화면 테마/ }).click());
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('저장해 둔 테마를 처음 그릴 때 main 에 알린다', () => {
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
    expect(alert.textContent).toContain('앱을 끝내고 다시 열어 주세요');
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
  it('#root 에 화면을 그린다', async () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    await act(async () => {
      await import('../src/renderer/main.tsx');
    });
    expect(screen.getByRole('heading', { name: '설계 단계' })).toBeTruthy();
    // jsdom 에는 preload 가 없다
    expect(screen.getByTestId('backend-state').textContent).toBe(
      '앱 밖에서 열림'
    );
  });
});
