import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ScreenViewerScreen } from '../../../src/renderer/runtime/index.ts';
import {
  ARTIFACTS,
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  status,
} from './fake-client.ts';

afterEach(cleanup);

const openButton = () =>
  screen.getByRole('button', { name: '화면 열기' }) as HTMLButtonElement;

describe('화면 보기', () => {
  it('무엇이 열리는지, adb는 127.0.0.1에서 여는 동안만이라는 것을 알린다', async () => {
    const client = fakeClient(
      happyHandlers({ 'runtime.openScreen': () => ({ opened: true }) })
    );
    render(<ScreenViewerScreen client={client} />);
    await waitFor(() => expect(openButton().disabled).toBe(false));
    expect(screen.getByText(/별도 창\(scrcpy\)으로 엽니다/)).toBeTruthy();
    expect(screen.getByText(/127\.0\.0\.1/).textContent).toContain(
      '창을 닫으면 함께 닫힙니다'
    );
    expect(screen.getByTestId('screen-android').className).toBe(
      'dj-tag dj-tag-good'
    );
    expect(screen.getByTestId('scrcpy-state').textContent).toContain(
      'scrcpy를 다운로드해야 합니다 (17.9MB, Apache-2.0)'
    );
    expect(openButton().className).toContain('dj-btn-ink');
    fireEvent.click(openButton());
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(
      'adb 연결도 함께 종료됩니다'
    );
    expect(client.count('runtime.openScreen')).toBe(1);
  });

  it('scrcpy를 받았으면 판을 보여 준다', async () => {
    render(
      <ScreenViewerScreen
        client={fakeClient(
          happyHandlers({
            'runtime.artifacts': () => ({
              artifacts: ARTIFACTS.artifacts.map((a) => ({
                ...a,
                installed: true,
              })),
            }),
          })
        )}
      />
    );
    expect(await screen.findByText('scrcpy 5.0.1 준비됨')).toBeTruthy();
  });

  it('scrcpy 목록이 없거나 크기를 모르면', async () => {
    const first = render(
      <ScreenViewerScreen
        client={fakeClient(
          happyHandlers({ 'runtime.artifacts': () => ({ artifacts: [] }) })
        )}
      />
    );
    expect(
      await screen.findByText('scrcpy 다운로드 여부를 확인하지 못했습니다.')
    ).toBeTruthy();
    first.unmount();
    render(
      <ScreenViewerScreen
        client={fakeClient(
          happyHandlers({
            'runtime.artifacts': () => ({
              artifacts: [
                {
                  id: 'scrcpy',
                  version: '미정',
                  bytes: 0,
                  license: 'Apache-2.0',
                  sourceUrl: '미정',
                  notice: 'scrcpy 고지',
                  installed: false,
                },
              ],
            }),
          })
        )}
      />
    );
    expect(await screen.findByText(/\(미정, Apache-2\.0\)/)).toBeTruthy();
  });

  it('안드로이드가 꺼져 있으면 단추를 끄고 이유를 적는다, 켜지면(이벤트) 다시 켠다', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () =>
          status({ phase: 'stopped', android: { booted: false } }),
      })
    );
    render(<ScreenViewerScreen client={client} />);
    const reason = await screen.findByText(
      /실행 중이 아니어서 화면을 열 수 없습니다/
    );
    expect(reason.textContent).toContain('현재: 중지됨');
    expect(openButton().disabled).toBe(true);
    expect(openButton().getAttribute('aria-describedby')).toBe(reason.id);
    act(() => client.emit('runtime.statusChanged', status()));
    expect(openButton().disabled).toBe(false);
    expect(screen.queryByText(/켜져 있지 않아/)).toBeNull();
  });

  it('열리지 않았거나 호출이 실패하면 그 자리에 오류', async () => {
    let mode: 'no' | 'throw' = 'no';
    render(
      <ScreenViewerScreen
        client={fakeClient(
          happyHandlers({
            'runtime.openScreen': () => {
              if (mode === 'throw')
                throw new FakeRpcError('runtime', 'scrcpy를 찾지 못했습니다.');
              return { opened: false };
            },
          })
        )}
      />
    );
    await waitFor(() => expect(openButton().disabled).toBe(false));
    fireEvent.click(openButton());
    expect((await screen.findByRole('alert')).textContent).toContain(
      '화면 창을 열지 못했습니다.'
    );
    mode = 'throw';
    fireEvent.click(openButton());
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'scrcpy를 찾지 못했습니다.'
      )
    );
  });

  it('불러오는 중 · 오류 · 연결 전', async () => {
    const slow = deferred<ReturnType<typeof status>>();
    let fail = false;
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () => {
          if (fail)
            throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
          return slow.promise;
        },
      })
    );
    const first = render(<ScreenViewerScreen client={client} />);
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    await act(async () => {
      slow.resolve(status());
      await slow.promise;
    });
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    first.unmount();
    fail = true;
    const second = render(<ScreenViewerScreen client={client} />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      '상태를 읽지 못했습니다.'
    );
    second.unmount();
    render(<ScreenViewerScreen client={undefined} unavailable />);
    expect(screen.getByText(/앱에서 열어야 백엔드에 연결됩니다/)).toBeTruthy();
  });
});
