import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DRIVER_STORAGE_KEY,
  readDriverChoice,
  SettingsScreen,
} from '../../../src/renderer/runtime/index.ts';
import {
  effectiveDriver,
  upParams,
  writeDriverChoice,
} from '../../../src/renderer/runtime/driver-choice.ts';
import { SetupWizard } from '../../../src/renderer/runtime/Setup.tsx';
import { completeSetup, Home } from './home-harness.tsx';
import {
  absentStatus,
  fakeClient,
  happyHandlers,
  PROBE,
  status,
} from './fake-client.ts';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;

describe('실행 방식 고르기 — 도우미', () => {
  it('저장된 값을 읽고(모르는 값은 자동), runtime.up 에 넘길 값을 만든다', () => {
    expect(readDriverChoice()).toBe('auto');
    writeDriverChoice('vm');
    expect(window.localStorage.getItem(DRIVER_STORAGE_KEY)).toBe('vm');
    expect(readDriverChoice()).toBe('vm');
    window.localStorage.setItem(DRIVER_STORAGE_KEY, 'docker');
    expect(readDriverChoice()).toBe('auto');
    expect(upParams('auto')).toEqual({});
    expect(upParams('direct')).toEqual({ driver: 'direct' });
  });

  it('실제로 쓸 방식: 자동이면 점검이 고른 것, 직접 고른 것은 쓸 수 있을 때만', () => {
    expect(effectiveDriver('auto', PROBE)).toBe('vm');
    expect(effectiveDriver('vm', PROBE)).toBe('vm');
    expect(effectiveDriver('direct', PROBE)).toBeNull();
    expect(effectiveDriver('vm', { selected: null, probes: [] })).toBeNull();
  });
});

describe('실행 방식 고르기 — 처음 설정', () => {
  it('고른 방식으로 runtime.up 을 부른다, 쓸 수 없는 방식을 고르면 다음으로 갈 수 없다', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () => absentStatus(),
        'runtime.up': () => status(),
      })
    );
    render(<SetupWizard client={client} onExit={() => {}} />);
    await screen.findByRole('heading', { name: '알아 둘 것' });
    fireEvent.click(screen.getByRole('checkbox', { name: /잃어도 되는 계정/ }));
    fireEvent.click(button('다음'));
    const group = await screen.findByRole('radiogroup', {
      name: '실행 방식 고르기',
    });
    await screen.findByText('이 컴퓨터는 vm 방식으로 실행합니다.');
    fireEvent.click(within(group).getByRole('radio', { name: 'direct' }));
    expect(
      await screen.findByText(/고른 direct 방식을 이 컴퓨터에서 쓸 수 없습니다/)
    ).toBeTruthy();
    await waitFor(() => expect(button('다음').disabled).toBe(true));
    fireEvent.click(within(group).getByRole('radio', { name: 'vm' }));
    expect(window.localStorage.getItem(DRIVER_STORAGE_KEY)).toBe('vm');
    await waitFor(() => expect(button('다음').disabled).toBe(false));
    fireEvent.click(button('다음'));
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /동의합니다/ })
    );
    fireEvent.click(button('받기 시작'));
    await waitFor(() =>
      expect(client.calls).toContainEqual({
        method: 'runtime.up',
        params: { driver: 'vm' },
      })
    );
  });
});

describe('실행 방식 고르기 — 홈 · 설정', () => {
  it('홈의 "안드로이드 켜기"도 고른 방식을 넘긴다', async () => {
    writeDriverChoice('direct');
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () =>
          status({ phase: 'stopped', android: { booted: false } }),
        'runtime.up': () => status(),
      })
    );
    completeSetup();
    render(<Home client={client} />);
    await waitFor(() => expect(button('안드로이드 켜기').disabled).toBe(false));
    fireEvent.click(button('안드로이드 켜기'));
    await waitFor(() =>
      expect(client.calls).toContainEqual({
        method: 'runtime.up',
        params: { driver: 'direct' },
      })
    );
  });

  it('설정에서 고르면 저장하고, 지금 방식이 바뀐다', async () => {
    const data = new Map<string, string>();
    const store = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
    };
    render(
      <SettingsScreen
        client={fakeClient(happyHandlers())}
        theme="system"
        onTheme={() => {}}
        store={store}
      />
    );
    expect((await screen.findByTestId('driver-selected')).textContent).toBe(
      'vm'
    );
    const group = screen.getByRole('radiogroup', { name: '실행 방식 고르기' });
    fireEvent.click(within(group).getByRole('radio', { name: 'direct' }));
    expect(store.setItem).toHaveBeenCalledWith(DRIVER_STORAGE_KEY, 'direct');
    expect(screen.getByTestId('driver-selected').textContent).toBe(
      '쓸 수 있는 방식이 없습니다'
    );
  });
});
