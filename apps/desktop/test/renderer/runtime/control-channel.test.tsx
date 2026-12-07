// 제어 채널 칸: Windows 에서만 보이고, "이 PC 는 나 혼자 씁니다" 체크 하나로 켜고 끈다 (백엔드가 앱의 설정에 남긴다).
// 진짜 Windows 는 없다 — 백엔드의 답은 계약으로 검사하는 가짜 RpcClient 다.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MethodOutput } from '@iris-box/contract';
import { ControlChannelPanel } from '../../../src/renderer/runtime/ControlChannel.tsx';
import { CONTROL, FIXES } from '../../../src/renderer/runtime/copy.ts';
import { SettingsScreen } from '../../../src/renderer/runtime/Settings.tsx';
import { CheckStep } from '../../../src/renderer/runtime/setup-steps.tsx';
import {
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  PROBE,
} from './fake-client.ts';

afterEach(cleanup);

type Status = MethodOutput<'runtime.controlChannel'>;

const consent = () =>
  screen.getByRole('checkbox', { name: CONTROL.consent }) as HTMLInputElement;

/** Windows 처럼: 허용이 필요하고, 바꾸면 그 값을 기억한다 */
function windows(allowed = false) {
  let now: Status = { required: true, allowed };
  return fakeClient({
    'runtime.controlChannel': () => now,
    'runtime.setControlChannel': ({ allowed: next }) => {
      now = { required: true, allowed: next };
      return now;
    },
  });
}

describe('제어 채널 칸', () => {
  it('필요 없는 운영체제(유닉스 소켓)와 이 기능이 없는 백엔드에서는 틀까지 아무것도 그리지 않는다', async () => {
    const frame = vi.fn((panel: unknown) => panel as never);
    const linux = fakeClient({
      'runtime.controlChannel': () => ({ required: false, allowed: false }),
    });
    const { container } = render(
      <ControlChannelPanel client={linux} frame={frame} />
    );
    await waitFor(() => expect(linux.count('runtime.controlChannel')).toBe(1));
    await Promise.resolve();
    expect(container.childElementCount).toBe(0);

    cleanup();
    const old = fakeClient();
    const second = render(<ControlChannelPanel client={old} frame={frame} />);
    await waitFor(() => expect(old.count('runtime.controlChannel')).toBe(1));
    await Promise.resolve();
    expect(second.container.childElementCount).toBe(0);
    expect(frame).not.toHaveBeenCalled();
  });

  it('상태를 읽지 못하면 그 오류와 다시 시도 (틀 안에)', async () => {
    let fail = true;
    const client = fakeClient({
      'runtime.controlChannel': () => {
        if (fail)
          throw new FakeRpcError('host', '설정 파일을 읽지 못했습니다.');
        return { required: true, allowed: false };
      },
    });
    render(
      <ControlChannelPanel
        client={client}
        frame={(panel) => <div data-testid="frame">{panel}</div>}
      />
    );
    const frame = await screen.findByTestId('frame');
    expect(
      within(frame).getByText('설정 파일을 읽지 못했습니다.')
    ).toBeTruthy();
    fail = false;
    fireEvent.click(within(frame).getByRole('button'));
    await screen.findByTestId('control-channel');
  });

  it('꺼져 있으면: 꺼짐, 위험을 한 문장으로, 체크하면 켜고 점검을 다시 하게 알린다. 풀면 끈다', async () => {
    const client = windows();
    const onChanged = vi.fn();
    render(<ControlChannelPanel client={client} onChanged={onChanged} />);
    await screen.findByTestId('control-channel');
    expect(screen.getByTestId('control-state').textContent).toBe(
      CONTROL.off.text
    );
    expect(screen.getByText(CONTROL.risk)).toBeTruthy();
    expect(screen.getByText(CONTROL.offNote)).toBeTruthy();
    expect(consent().checked).toBe(false);

    fireEvent.click(consent());
    await screen.findByText(CONTROL.onNote);
    expect(screen.getByTestId('control-state').textContent).toBe(
      CONTROL.on.text
    );
    expect(consent().checked).toBe(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(client.calls.at(-1)).toEqual({
      method: 'runtime.setControlChannel',
      params: { allowed: true },
    });

    fireEvent.click(consent());
    await screen.findByText(CONTROL.offNote);
    expect(client.calls.at(-1)?.params).toEqual({ allowed: false });
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it('바꾸는 동안에는 체크를 막고, 거절되면(예: 안드로이드가 켜져 있음) 그 한 줄을 보이고 그대로 둔다', async () => {
    const pending = deferred<Status>();
    const client = fakeClient({
      'runtime.controlChannel': () => ({ required: true, allowed: true }),
      'runtime.setControlChannel': () => pending.promise,
    });
    const onChanged = vi.fn();
    render(<ControlChannelPanel client={client} onChanged={onChanged} />);
    await screen.findByTestId('control-channel');
    fireEvent.click(consent());
    await screen.findByText(CONTROL.saving);
    expect(consent().disabled).toBe(true);
    pending.reject(
      new FakeRpcError('runtime', '안드로이드를 끈 뒤 다시 하세요.')
    );
    await screen.findByText('안드로이드를 끈 뒤 다시 하세요.');
    expect(consent().checked).toBe(true);
    expect(consent().disabled).toBe(false);
    expect(screen.getByText(CONTROL.onNote)).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('처음 설정의 점검 단계: 칸이 있고, 켜면 점검(runtime.probe)을 다시 한다. Windows 의 고치는 방법도 이 칸을 가리킨다', async () => {
    const client = windows();
    client.handlers['runtime.probe'] = () => PROBE;
    render(
      <CheckStep client={client} onUsable={() => {}} onRemote={() => {}} />
    );
    await screen.findByTestId('control-channel');
    expect(client.count('runtime.probe')).toBe(1);
    fireEvent.click(consent());
    await waitFor(() => expect(client.count('runtime.probe')).toBe(2));
    expect(FIXES.windows.vm.join('\n')).toContain(CONTROL.consent);
  });

  it('설정 → 실행 방식: Windows 에서만 "제어 채널" 줄이 생기고, 바꾸면 점검을 다시 한다', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.controlChannel': () => ({ required: true, allowed: false }),
        'runtime.setControlChannel': ({ allowed }) => ({
          required: true,
          allowed,
        }),
      })
    );
    render(
      <SettingsScreen
        client={client}
        theme="system"
        onTheme={() => {}}
        store={{ getItem: () => null, setItem: () => {} }}
      />
    );
    const panel = await screen.findByTestId('control-channel');
    const driver = screen.getByRole('region', { name: '실행 방식' });
    expect(driver.contains(panel)).toBe(true);
    expect(within(driver).getAllByText(CONTROL.title).length).toBeGreaterThan(
      0
    );
    const before = client.count('runtime.probe');
    fireEvent.click(consent());
    await waitFor(() => expect(client.count('runtime.probe')).toBe(before + 1));
  });
});
