import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDITOR_STORAGE_KEY,
  SettingsScreen,
} from '../../../src/renderer/runtime/index.ts';
import { ConnectionForm } from '../../../src/renderer/runtime/Connections.tsx';
import { BUNDLED_PACKAGES } from '../../../src/renderer/runtime/licenses.data.ts';
import {
  CONNECTIONS,
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  type FakeClient,
  type Handlers,
} from './fake-client.ts';

afterEach(cleanup);

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
  };
}

function settings(
  handlers: Handlers = {},
  props: Partial<Parameters<typeof SettingsScreen>[0]> = {}
) {
  const client = fakeClient(happyHandlers(handlers));
  const onTheme = vi.fn();
  const store = memoryStore();
  const view = render(
    <SettingsScreen
      client={client}
      theme="system"
      onTheme={onTheme}
      secretProtection="os"
      store={store}
      {...props}
    />
  );
  return { client, onTheme, store, view };
}

const section = (name: string) => screen.getByRole('region', { name });

describe('설정', () => {
  it('테마: 시스템 · 밝게 · 어둡게, 고르면 알린다', async () => {
    const { onTheme } = settings();
    const group = screen.getByRole('radiogroup', { name: '테마 선택' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([
      '시스템',
      '밝게',
      '어둡게',
    ]);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radios[2] as HTMLElement);
    expect(onTheme).toHaveBeenCalledWith('dark');
    await screen.findByTestId('driver-selected');
  });

  it('실행 방식: 지금 방식, 방식별 쓸 수 있는지, 지원 현황, 다시 점검', async () => {
    const { client } = settings();
    expect((await screen.findByTestId('driver-selected')).textContent).toBe(
      'vm'
    );
    const driver = section('실행 방식');
    expect(within(driver).getByText('사용 가능').className).toBe(
      'dj-tag dj-tag-good'
    );
    expect(within(driver).getByText('사용 불가').className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(
      within(driver).getByRole('table', {
        name: '운영체제·실행 방식별 확인 현황',
      })
    ).toBeTruthy();
    fireEvent.click(within(driver).getByRole('button', { name: '다시 점검' }));
    await waitFor(() => expect(client.count('runtime.probe')).toBe(2));
  });

  it('실행 방식: 쓸 수 있는 것이 없을 때와 읽지 못할 때', async () => {
    const first = settings({
      'runtime.probe': () => ({ selected: null, probes: [] }),
    });
    expect((await screen.findByTestId('driver-selected')).textContent).toBe(
      '사용 가능한 방식이 없습니다'
    );
    first.view.unmount();
    settings({
      'runtime.probe': () => {
        throw new FakeRpcError('host', '점검하지 못했습니다.');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '점검하지 못했습니다.'
    );
  });

  it('비밀값 보호 수준: main이 알려 준 그대로 (주황 없음)', () => {
    const cases = [
      ['os', '운영체제 키체인', 'dj-tag dj-tag-good'],
      ['weak', '파일 권한', 'dj-tag dj-tag-warn'],
      ['unavailable', '저장 불가', 'dj-tag dj-tag-bad'],
    ] as const;
    for (const [level, text, className] of cases) {
      const { view } = settings({}, { secretProtection: level });
      const tag = screen.getByTestId('secret-protection');
      expect(tag.textContent).toBe(text);
      expect(tag.className).toBe(className);
      view.unmount();
    }
    settings({}, { secretProtection: undefined });
    expect(
      screen.getByText('앱 외부에서 열려 있어 확인할 수 없습니다.')
    ).toBeTruthy();
  });

  it('편집기: 찾은 것 중 고르면 저장해 둔다, 없으면 안내, 읽지 못하면 오류', async () => {
    const { store } = settings();
    const group = await screen.findByRole('radiogroup', {
      name: '편집기 선택',
    });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([
      '자동 (감지된 순서대로)',
      'Visual Studio Codevscode',
      'Zedzed',
    ]);
    fireEvent.click(radios[2] as HTMLElement);
    expect(store.setItem).toHaveBeenCalledWith(EDITOR_STORAGE_KEY, 'zed');
    expect(radios[2]?.getAttribute('aria-checked')).toBe('true');
    cleanup();

    settings({ 'app.editors': () => ({ editors: [] }) });
    expect(await screen.findByText(/감지된 편집기가 없습니다/)).toBeTruthy();
    cleanup();
    settings({
      'app.editors': () => {
        throw new FakeRpcError('internal', '편집기를 찾지 못했습니다.');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '편집기를 찾지 못했습니다.'
    );
  });

  it('봇 실행: 기본은 내장 Node, 감지된 Node.js를 보여 주고 고르면 백엔드에 알린다', async () => {
    const { client } = settings({
      'bot.setRunner': ({ runner }) => ({
        selected: runner,
        system: {
          path: '/usr/local/bin/node',
          version: 'v24.1.0',
          usable: true,
        },
      }),
    });
    const group = await screen.findByRole('radiogroup', {
      name: '사용할 Node 선택',
    });
    expect(
      within(group).getByRole('radio', { checked: true }).textContent
    ).toBe('내장 Node');
    expect(screen.getByTestId('runner-found').textContent).toBe(
      'v24.1.0 · /usr/local/bin/node'
    );
    expect(
      within(section('봇 실행')).getByText(/다음에 시작하는 봇부터/)
    ).toBeTruthy();
    fireEvent.click(
      within(group).getByRole('radio', { name: '이 컴퓨터의 Node.js' })
    );
    await waitFor(() =>
      expect(
        within(group).getByRole('radio', { checked: true }).textContent
      ).toBe('이 컴퓨터의 Node.js')
    );
    expect(client.calls).toContainEqual({
      method: 'bot.setRunner',
      params: { runner: 'system' },
    });
  });

  it('봇 실행: 고르지 못하면 그 까닭을 보이고 고른 것은 그대로. 못 찾음 · 낮은 판 · 읽기 실패', async () => {
    settings({
      'bot.runner': () => ({
        selected: 'bundled',
        system: { path: '/usr/bin/node', version: 'v18.19.1', usable: false },
      }),
      'bot.setRunner': () => {
        throw new FakeRpcError(
          'config',
          '이 컴퓨터에서 쓸 수 있는 Node.js(22.12 이상)를 찾지 못했습니다.'
        );
      },
    });
    const group = await screen.findByRole('radiogroup', {
      name: '사용할 Node 선택',
    });
    expect(screen.getByText(/22.12보다 낮아 사용할 수 없습니다/)).toBeTruthy();
    fireEvent.click(
      within(group).getByRole('radio', { name: '이 컴퓨터의 Node.js' })
    );
    expect(
      await within(section('봇 실행')).findByText(/찾지 못했습니다/)
    ).toBeTruthy();
    expect(
      within(group).getByRole('radio', { checked: true }).textContent
    ).toBe('내장 Node');
    cleanup();

    settings({ 'bot.runner': () => ({ selected: 'bundled' }) });
    expect((await screen.findByTestId('runner-found')).textContent).toBe(
      '찾을 수 없음'
    );
    cleanup();

    settings({
      'bot.runner': () => {
        throw new FakeRpcError('internal', '실행기를 읽지 못했습니다.');
      },
    });
    expect(
      (await within(section('봇 실행')).findByRole('alert')).textContent
    ).toContain('실행기를 읽지 못했습니다.');
  });

  it('저장해 둔 편집기 선택을 읽는다, 기본 저장소는 localStorage', async () => {
    window.localStorage.setItem(EDITOR_STORAGE_KEY, 'vscode');
    render(
      <SettingsScreen
        client={fakeClient(happyHandlers())}
        theme="dark"
        onTheme={() => {}}
      />
    );
    const group = await screen.findByRole('radiogroup', {
      name: '편집기 선택',
    });
    expect(
      within(group).getByRole('radio', { checked: true }).textContent
    ).toContain('Visual Studio Code');
    window.localStorage.clear();
  });

  it('앱 종료: main의 설정을 보여 주고, 바꾸면 알린다. 앱 밖이면 그 칸이 없다', async () => {
    let saved = 'ask' as 'ask' | 'background' | 'stop';
    const control = {
      get: vi.fn(async () => saved),
      set: vi.fn(async (next: typeof saved) => {
        saved = next;
        return next;
      }),
    };
    settings({}, { quitBehavior: control });
    const group = await screen.findByRole('radiogroup', {
      name: '종료할 때 동작 선택',
    });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([
      '묻기',
      '백그라운드에서 계속',
      '모두 중지',
    ]);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(
      within(section('앱 종료')).getByText(/백그라운드에서 계속 실행할지/)
    ).toBeTruthy();
    fireEvent.click(radios[2] as HTMLElement);
    await waitFor(() => expect(control.set).toHaveBeenCalledWith('stop'));
    expect(
      within(section('앱 종료')).getByText(/묻지 않고 봇과 안드로이드를 중지/)
    ).toBeTruthy();
    // 저장하지 못해도 화면은 고른 값 그대로
    control.set.mockRejectedValueOnce(new Error('EACCES'));
    fireEvent.click(radios[1] as HTMLElement);
    await waitFor(() => expect(control.set).toHaveBeenCalledTimes(2));
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    cleanup();

    // 읽지 못하면 고르는 칸을 그리지 않는다
    settings(
      {},
      {
        quitBehavior: {
          get: () => Promise.reject(new Error('없음')),
          set: vi.fn(),
        },
      }
    );
    await screen.findByTestId('driver-selected');
    expect(within(section('앱 종료')).queryByRole('radiogroup')).toBeNull();
    cleanup();

    settings();
    await screen.findByTestId('driver-selected');
    expect(screen.queryByRole('region', { name: '앱 종료' })).toBeNull();
  });

  it('앱 종료: 읽기가 끝나기 전에 화면을 떠나면 늦은 답을 버린다', async () => {
    const answer = deferred<'ask' | 'background' | 'stop'>();
    const { view } = settings(
      {},
      { quitBehavior: { get: () => answer.promise, set: vi.fn() } }
    );
    view.unmount();
    await act(async () => answer.resolve('stop'));
  });

  it('정보: 백엔드 판, 연결 전이면 —', async () => {
    const { view } = settings();
    const about = section('정보');
    await waitFor(() => expect(within(about).getByText('0.0.1')).toBeTruthy());
    view.unmount();
    render(
      <SettingsScreen
        client={undefined}
        unavailable
        theme="light"
        onTheme={() => {}}
        store={memoryStore()}
      />
    );
    expect(within(section('정보')).getByText('—')).toBeTruthy();
    expect(screen.getByText(/앱에서 열어야 백엔드에 연결됩니다/)).toBeTruthy();
  });
});

describe('설정 — 연결 (Iris 프로필)', () => {
  it('저장한 연결과 상태를 보여 준다, 없으면 안내, 읽지 못하면 오류', async () => {
    const first = settings();
    const conn = section('연결');
    expect(await within(conn).findByText('127.0.0.1:3000')).toBeTruthy();
    expect(within(conn).getByText('인증서 불일치').className).toBe(
      'dj-tag dj-tag-bad'
    );
    first.view.unmount();
    settings({ 'iris.connections': () => ({ connections: [] }) });
    expect(await screen.findByText(/저장된 연결이 없습니다/)).toBeTruthy();
    cleanup();
    settings({
      'iris.connections': () => {
        throw new FakeRpcError('iris', '연결 목록을 읽지 못했습니다.');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '연결 목록을 읽지 못했습니다.'
    );
  });

  it('연결 더하기: 저장하면 토큰을 다시 보여 주지 않고 목록을 다시 읽는다', async () => {
    const { client } = settings({
      'iris.saveConnection': () => ({
        saved: true,
        connection: {
          ...CONNECTIONS.connections[0]!,
          profileId: 'n1',
          name: '새',
        },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: '연결 추가' }));
    const dialog = await screen.findByRole('dialog', { name: '연결 추가' });
    const token = within(dialog).getByLabelText('토큰') as HTMLInputElement;
    expect(token.type).toBe('password');
    expect(token.autocomplete).toBe('off');
    fireEvent.change(within(dialog).getByLabelText('이름'), {
      target: { value: '새' },
    });
    fireEvent.change(within(dialog).getByLabelText('주소'), {
      target: { value: 'http://127.0.0.1:3100' },
    });
    fireEvent.change(token, { target: { value: 'tok-123' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(client.calls).toContainEqual({
      method: 'iris.saveConnection',
      params: { name: '새', url: 'http://127.0.0.1:3100', token: 'tok-123' },
    });
    await waitFor(() => expect(client.count('iris.connections')).toBe(2));
    // 어디에도 토큰 글자가 남지 않는다
    expect(document.body.textContent).not.toContain('tok-123');
    for (const input of document.querySelectorAll('input')) {
      expect(input.value).not.toContain('tok-123');
    }
  });

  it('토큰 바꾸기: 주소는 짐작해 채우지 않는다(https를 http로 낮추지 않게), 토큰은 비워 두면 그대로', async () => {
    const { client } = settings({
      'iris.saveConnection': () => ({ saved: true }),
    });
    const conn = section('연결');
    const [, far] = await within(conn).findAllByRole('button', {
      name: '토큰 변경',
    });
    fireEvent.click(far as HTMLElement);
    const dialog = await screen.findByRole('dialog', {
      name: '연결 수정 — 사무실',
    });
    expect(
      (within(dialog).getByLabelText('이름') as HTMLInputElement).value
    ).toBe('사무실');
    const url = within(dialog).getByLabelText('주소') as HTMLInputElement;
    expect(url.value).toBe('');
    expect(dialog.textContent).toContain('현재: iris.example.test:3443');
    expect(
      (within(dialog).getByLabelText('토큰') as HTMLInputElement).value
    ).toBe('');
    expect(dialog.textContent).toContain('저장됨. 변경할 때만 입력하세요');
    fireEvent.change(url, {
      target: { value: 'https://iris.example.test:3443' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(client.calls).toContainEqual({
      method: 'iris.saveConnection',
      params: {
        profileId: 'far',
        name: '사무실',
        url: 'https://iris.example.test:3443',
      },
    });
  });

  it('취소하면 닫는다', async () => {
    settings();
    fireEvent.click(screen.getByRole('button', { name: '연결 추가' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('연결 입력 칸', () => {
  function form(
    handlers: Handlers,
    existing?: Parameters<typeof ConnectionForm>[0]['existing']
  ) {
    const client: FakeClient = fakeClient(happyHandlers(handlers));
    const onSaved = vi.fn();
    render(
      <ConnectionForm client={client} existing={existing} onSaved={onSaved} />
    );
    const fill = (name: string, url: string, token: string) => {
      fireEvent.change(screen.getByLabelText('이름'), {
        target: { value: name },
      });
      fireEvent.change(screen.getByLabelText('주소'), {
        target: { value: url },
      });
      fireEvent.change(screen.getByLabelText('토큰'), {
        target: { value: token },
      });
    };
    return { client, onSaved, fill };
  }
  const save = () =>
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

  it('비었거나 이상한 값은 칸 바로 아래에 알리고 부르지 않는다', () => {
    const { client, fill } = form({});
    save();
    expect(screen.getByText('이름을 입력해 주세요.')).toBeTruthy();
    expect(screen.getByText('주소를 입력해 주세요.')).toBeTruthy();
    expect(screen.getByText('토큰을 입력해 주세요.')).toBeTruthy();
    expect(screen.getByLabelText('이름').getAttribute('aria-invalid')).toBe(
      'true'
    );
    fill('a', 'ftp://x', 't');
    save();
    expect(
      screen.getByText('주소는 http:// 또는 https://로 시작해야 합니다.')
    ).toBeTruthy();
    expect(client.count('iris.saveConnection')).toBe(0);
  });

  it('https: 지문을 보여 주고 확인받은 뒤에만 저장한다 — 취소가 기본 포커스', async () => {
    const { client, onSaved, fill } = form({
      'iris.saveConnection': ({ tlsFingerprint }) =>
        tlsFingerprint
          ? { saved: true, connection: CONNECTIONS.connections[1] }
          : { saved: false, confirmFingerprint: 'AB:CD:EF:01' },
    });
    fill('사무실', 'https://iris.example.test:3443', 'tok-9');
    save();
    const dialog = await screen.findByRole('dialog', {
      name: '서버 인증서 지문 확인',
    });
    expect(within(dialog).getByTestId('fingerprint').textContent).toBe(
      'AB:CD:EF:01'
    );
    // 포커스는 모달이 열린 뒤의 effect 가 옮긴다 — 느린 실행기에서도 기다려서 본다 (Node 26 CI 에서 한 번 먼저 읽어 실패)
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('저장 안 함')
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '저장 안 함' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    save();
    const again = await screen.findByRole('dialog');
    fireEvent.click(
      within(again).getByRole('button', { name: '이 지문으로 저장' })
    );
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(CONNECTIONS.connections[1])
    );
    expect(client.calls.at(-1)).toEqual({
      method: 'iris.saveConnection',
      params: {
        name: '사무실',
        url: 'https://iris.example.test:3443',
        token: 'tok-9',
        tlsFingerprint: 'AB:CD:EF:01',
      },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByLabelText('토큰') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('status').textContent).toBe('저장됨');
    // 다시 고치기 시작하면 "저장됨"은 사라진다
    fireEvent.change(screen.getByLabelText('이름'), {
      target: { value: '사무실2' },
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('지문 창은 닫기 단추로도 닫힌다', async () => {
    const { fill } = form({
      'iris.saveConnection': () => ({ saved: false, confirmFingerprint: 'FF' }),
    });
    fill('a', 'https://h:1', 't');
    save();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('저장하지 못했다는 답, 호출 실패, 저장 중 표시', async () => {
    const pending = deferred<{ saved: boolean }>();
    let mode: 'no' | 'throw' | 'slow' = 'no';
    const { fill } = form({
      'iris.saveConnection': () => {
        if (mode === 'throw')
          throw new FakeRpcError('unauthorized', '토큰이 거절되었습니다.');
        if (mode === 'slow') return pending.promise;
        return { saved: false };
      },
    });
    fill('a', 'http://h:1', 't');
    save();
    expect((await screen.findByRole('alert')).textContent).toContain(
      '연결을 저장하지 못했습니다.'
    );
    mode = 'throw';
    save();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        '토큰이 거절되었습니다.'
      )
    );
    mode = 'slow';
    save();
    expect(
      (
        (await screen.findByRole('button', {
          name: '저장 중',
        })) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    await act(async () => {
      pending.resolve({ saved: false });
      await pending.promise;
    });
  });
});

describe('설정 — 오픈 소스 라이선스', () => {
  it('앱에 든 것 · Electron/Chromium · 글꼴 · 내려받는 것 · scrcpy 묶음의 adb/FFmpeg/SDL/libusb', async () => {
    settings();
    fireEvent.click(screen.getByRole('button', { name: '보기' }));
    expect(
      await screen.findByRole('heading', { name: '오픈 소스 라이선스' })
    ).toBeTruthy();
    const bundled = screen.getByRole('table', {
      name: '앱에 포함된 npm 패키지',
    });
    expect(within(bundled).getAllByRole('row')).toHaveLength(
      BUNDLED_PACKAGES.length + 1
    );
    expect(within(bundled).getAllByText('react').length).toBeGreaterThan(0);
    expect(screen.getByText(/LICENSES\.chromium\.html/)).toBeTruthy();
    const fonts = screen.getByRole('table', { name: '앱에 포함된 글꼴' });
    expect(within(fonts).getAllByText('OFL-1.1')).toHaveLength(2);
    const downloaded = await screen.findByRole('table', {
      name: '다운로드하는 파일',
    });
    expect(within(downloaded).getByText('scrcpy')).toBeTruthy();
    expect(within(downloaded).getByText('GPL-2.0-only')).toBeTruthy();
    expect(
      within(downloaded).getByText('안드로이드 이미지 (redroid)')
    ).toBeTruthy();
    const parts = screen.getByRole('table', {
      name: 'scrcpy 묶음에 포함된 구성 요소',
    });
    for (const name of [
      'adb (Android SDK Platform-Tools)',
      'FFmpeg',
      'SDL',
      'libusb',
    ]) {
      expect(within(parts).getByText(name)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: '설정으로 돌아가기' }));
    expect(await screen.findByRole('heading', { name: '설정' })).toBeTruthy();
  });

  it('내려받는 것의 목록을 읽지 못하면 오류, 읽는 동안은 자리 표시', async () => {
    const slow = deferred<never>();
    let fail = false;
    const client = fakeClient(
      happyHandlers({
        'runtime.artifacts': () => {
          if (fail)
            throw new FakeRpcError('download', '목록을 읽지 못했습니다.');
          return slow.promise;
        },
      })
    );
    const first = render(
      <SettingsScreen
        client={client}
        theme="system"
        onTheme={() => {}}
        store={memoryStore()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '보기' }));
    await screen.findByRole('heading', { name: '오픈 소스 라이선스' });
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(
      screen.queryByRole('table', { name: '다운로드하는 파일' })
    ).toBeNull();
    first.unmount();
    fail = true;
    render(
      <SettingsScreen
        client={client}
        theme="system"
        onTheme={() => {}}
        store={memoryStore()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '보기' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '목록을 읽지 못했습니다.'
    );
    // 목록을 못 읽어도 안드로이드 이미지 줄은 보인다
    expect(screen.getByText('안드로이드 이미지 (redroid)')).toBeTruthy();
  });
});
