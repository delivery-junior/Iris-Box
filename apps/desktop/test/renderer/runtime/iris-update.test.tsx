import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MethodOutput } from '@iris-box/contract';
import { SettingsScreen } from '../../../src/renderer/runtime/index.ts';
import { needsRestart } from '../../../src/renderer/runtime/IrisUpdate.tsx';
import {
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  status,
  type Handlers,
} from './fake-client.ts';
import { completeSetup, Home } from './home-harness.tsx';

type State = MethodOutput<'runtime.irisExUpdate'>;

const STATE: State = {
  installed: '0.1.0',
  running: '0.1.0',
  latest: {
    version: '0.1.1',
    major: false,
    url: 'https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.1.1',
  },
  mode: 'notify',
  checks: true,
};

beforeEach(completeSetup);
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function home(over: Handlers = {}) {
  const client = fakeClient(
    happyHandlers({ 'runtime.irisExUpdate': () => STATE, ...over })
  );
  render(<Home client={client} />);
  return client;
}

const dialog = () => screen.getByRole('dialog');

describe('홈 — Iris-EX 업데이트 알림', () => {
  it('새 버전이 있으면 알리고, 확인을 받은 뒤 업데이트한다', async () => {
    const client = home({
      'runtime.updateIrisEx': () => ({
        ...STATE,
        installed: '0.1.1',
        latest: undefined,
      }),
    });
    expect((await screen.findByTestId('iris-update-latest')).textContent).toBe(
      'Iris-EX 새 버전이 있습니다: 0.1.1'
    );
    const card = screen.getByTestId('iris-update');
    fireEvent.click(within(card).getByRole('button', { name: '업데이트' }));
    expect(within(dialog()).getByText(/봇이 잠시 중지됩니다/)).toBeTruthy();
    // 취소하면 아무것도 하지 않는다
    fireEvent.click(within(dialog()).getByRole('button', { name: '취소' }));
    expect(client.count('runtime.updateIrisEx')).toBe(0);
    fireEvent.click(within(card).getByRole('button', { name: '업데이트' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: '업데이트' }));
    await waitFor(() =>
      expect(client.calls).toContainEqual({
        method: 'runtime.updateIrisEx',
        params: { confirm: true, version: '0.1.1' },
      })
    );
    // 받은 판이 실행 중인 판과 다르다: 다시 시작을 권한다
    expect(
      (await screen.findByTestId('iris-update-mismatch')).textContent
    ).toBe(
      '실행 중인 Iris-EX(0.1.0)와 다음에 시작할 때 사용할 버전(0.1.1)이 다릅니다. 안드로이드를 다시 시작하면 적용됩니다.'
    );
  });

  it('큰 변경은 따로 알린다. 실패하면 그 자리에 한 줄', async () => {
    home({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        latest: { ...STATE.latest!, version: '1.0.0', major: true },
      }),
      'runtime.updateIrisEx': () => {
        throw new FakeRpcError('download', 'SHA-256 값이 서로 다릅니다.');
      },
    });
    await screen.findByText(/큰 변경이 포함된 버전입니다/);
    fireEvent.click(screen.getByRole('button', { name: '업데이트' }));
    expect(within(dialog()).getByText(/큰 변경이 포함된/)).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: '업데이트' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'SHA-256 값이 서로 다릅니다.'
    );
  });

  it('실행 중인 버전이 다르면 다시 시작을 권하고, 확인을 받은 뒤 다시 시작한다', async () => {
    const restart = deferred<MethodOutput<'runtime.restart'>>();
    const client = home({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        installed: '0.1.1',
        latest: undefined,
      }),
      'runtime.restart': () => restart.promise,
    });
    await screen.findByTestId('iris-update-mismatch');
    fireEvent.click(
      screen.getByRole('button', { name: '안드로이드 다시 시작' })
    );
    // 취소하면 아무것도 하지 않는다
    fireEvent.click(within(dialog()).getByRole('button', { name: '취소' }));
    expect(client.count('runtime.restart')).toBe(0);
    fireEvent.click(
      screen.getByRole('button', { name: '안드로이드 다시 시작' })
    );
    fireEvent.click(
      within(dialog()).getByRole('button', { name: '안드로이드 다시 시작' })
    );
    expect(
      await screen.findByRole('button', { name: '다시 시작하는 중…' })
    ).toBeTruthy();
    await act(async () => {
      restart.resolve(
        status({ irisEx: { reachable: true, version: '0.1.1' } })
      );
    });
    expect(client.count('runtime.restart')).toBe(1);
    await waitFor(() => expect(screen.queryByTestId('iris-update')).toBeNull());
  });

  it('업데이트 중에는 버튼을 누를 수 없다. 상태가 바뀌면(이벤트) 다시 그린다', async () => {
    const update = deferred<State>();
    const client = home({ 'runtime.updateIrisEx': () => update.promise });
    await screen.findByTestId('iris-update-latest');
    fireEvent.click(screen.getByRole('button', { name: '업데이트' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: '업데이트' }));
    const busy = await screen.findByRole('button', { name: '업데이트 중…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    // 이벤트로 온 새 상태로 다시 그린다 (확인 실패는 홈에 띄우지 않는다)
    act(() =>
      client.emit('runtime.irisExUpdateChanged', {
        ...STATE,
        latest: { ...STATE.latest!, version: '0.1.2' },
        error: 'Iris-EX 새 버전을 확인하지 못했습니다.',
      })
    );
    expect(screen.getByTestId('iris-update-latest').textContent).toBe(
      'Iris-EX 새 버전이 있습니다: 0.1.2'
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      update.resolve({ ...STATE, latest: undefined, installed: '0.1.0' });
    });
    await waitFor(() => expect(screen.queryByTestId('iris-update')).toBeNull());
  });

  it('알릴 것이 없거나 기능이 없으면 그리지 않는다', async () => {
    const client = home({
      'runtime.irisExUpdate': () => ({ ...STATE, latest: undefined }),
    });
    await waitFor(() => expect(client.count('runtime.irisExUpdate')).toBe(1));
    expect(screen.queryByTestId('iris-update')).toBeNull();
    cleanup();
    const old = fakeClient(happyHandlers());
    render(<Home client={old} />);
    await waitFor(() => expect(old.count('runtime.irisExUpdate')).toBe(1));
    expect(screen.queryByTestId('iris-update')).toBeNull();
  });

  it('needsRestart: 실행 중이고 둘 다 알 때만', () => {
    const ready = status();
    expect(needsRestart({ ...STATE, installed: '0.1.1' }, ready)).toBe(true);
    expect(needsRestart(STATE, ready)).toBe(false);
    expect(needsRestart({ ...STATE, installed: null }, ready)).toBe(false);
    // 홈의 상태에 판이 없으면 업데이트 상태의 running 을 본다
    const unknown = status({ irisEx: { reachable: false } });
    expect(
      needsRestart(
        { ...STATE, running: undefined, installed: '0.1.1' },
        unknown
      )
    ).toBe(false);
    expect(needsRestart({ ...STATE, installed: '0.1.1' }, unknown)).toBe(true);
    expect(
      needsRestart(
        { ...STATE, installed: '0.1.1' },
        status({ phase: 'stopped' })
      )
    ).toBe(false);
    expect(needsRestart({ ...STATE, installed: '0.1.1' }, undefined)).toBe(
      false
    );
  });
});

function settings(over: Handlers = {}) {
  const client = fakeClient(
    happyHandlers({ 'runtime.irisExUpdate': () => STATE, ...over })
  );
  render(
    <SettingsScreen
      client={client}
      theme="system"
      onTheme={vi.fn()}
      secretProtection="os"
      store={{ getItem: () => null, setItem: () => {} }}
    />
  );
  return client;
}

const section = () => screen.getByRole('region', { name: 'Iris-EX 업데이트' });

describe('설정 — Iris-EX 업데이트', () => {
  it('방식(알림만·자동)과 세 버전, 다시 확인', async () => {
    const client = settings({
      'runtime.setIrisExUpdateMode': ({ mode }) => ({ ...STATE, mode }),
    });
    expect((await screen.findByTestId('iris-latest')).textContent).toBe(
      '0.1.1'
    );
    expect(screen.getByTestId('iris-running').textContent).toBe('0.1.0');
    expect(screen.getByTestId('iris-installed').textContent).toBe('0.1.0');
    const group = within(section()).getByRole('radiogroup', {
      name: 'Iris-EX 업데이트 방식',
    });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([
      '알림만 (기본)',
      '자동으로 업데이트',
    ]);
    fireEvent.click(radios[1] as HTMLElement);
    await waitFor(() =>
      expect(
        within(group).getAllByRole('radio')[1]?.getAttribute('aria-checked')
      ).toBe('true')
    );
    expect(client.calls).toContainEqual({
      method: 'runtime.setIrisExUpdateMode',
      params: { mode: 'auto' },
    });
    fireEvent.click(
      within(section()).getByRole('button', { name: '다시 확인' })
    );
    await waitFor(() =>
      expect(client.calls).toContainEqual({
        method: 'runtime.irisExUpdate',
        params: { refresh: true },
      })
    );
  });

  it('최신·확인 꺼짐·확인 실패·직접 지정한 APK', async () => {
    settings({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        latest: undefined,
        running: undefined,
      }),
    });
    expect((await screen.findByTestId('iris-latest')).textContent).toBe(
      '최신 버전입니다'
    );
    expect(screen.getByTestId('iris-running').textContent).toBe('—');
    cleanup();

    settings({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        latest: undefined,
        checks: false,
      }),
    });
    expect((await screen.findByTestId('iris-latest')).textContent).toBe(
      '확인 불가'
    );
    expect(screen.getByText(/새 버전 확인이 꺼져 있습니다/)).toBeTruthy();
    expect(
      (
        within(section()).getByRole('button', {
          name: '다시 확인',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    cleanup();

    settings({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        latest: undefined,
        error: 'Iris-EX 새 버전을 확인하지 못했습니다.',
      }),
    });
    expect((await screen.findByTestId('iris-latest')).textContent).toBe(
      '확인 불가'
    );
    expect(
      screen.getByText('Iris-EX 새 버전을 확인하지 못했습니다.')
    ).toBeTruthy();
    cleanup();

    settings({
      'runtime.irisExUpdate': () => ({
        ...STATE,
        latest: undefined,
        installed: null,
      }),
    });
    expect((await screen.findByTestId('iris-installed')).textContent).toBe(
      '직접 지정한 APK'
    );
    expect(screen.getByText(/직접 지정한 Iris-EX APK를 사용 중/)).toBeTruthy();
  });

  it('방식을 바꾸지 못하면 그 줄에 오류. 읽지 못하면 다시 시도, 기능이 없으면 칸을 그리지 않는다', async () => {
    settings({
      'runtime.setIrisExUpdateMode': () => {
        throw new FakeRpcError('io', '설정을 저장하지 못했습니다.');
      },
      'runtime.irisExUpdate': ({ refresh }) => {
        if (refresh) throw new FakeRpcError('io', '확인 실패');
        return STATE;
      },
    });
    const group = await screen.findByRole('radiogroup', {
      name: 'Iris-EX 업데이트 방식',
    });
    fireEvent.click(within(group).getAllByRole('radio')[1] as HTMLElement);
    expect(await screen.findByText('설정을 저장하지 못했습니다.')).toBeTruthy();
    fireEvent.click(
      within(section()).getByRole('button', { name: '다시 확인' })
    );
    expect(await screen.findByText('확인 실패')).toBeTruthy();
    cleanup();

    settings({
      'runtime.irisExUpdate': () => {
        throw new FakeRpcError('io', '읽지 못했습니다.');
      },
    });
    expect(await screen.findByText('읽지 못했습니다.')).toBeTruthy();
    cleanup();

    const old = fakeClient(happyHandlers());
    render(
      <SettingsScreen
        client={old}
        theme="system"
        onTheme={vi.fn()}
        store={{ getItem: () => null, setItem: () => {} }}
      />
    );
    await waitFor(() => expect(old.count('runtime.irisExUpdate')).toBe(1));
    expect(
      screen.queryByRole('region', { name: 'Iris-EX 업데이트' })
    ).toBeNull();
  });
});
