import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MethodOutput } from '@iris-box/contract';
import {
  AcceleratorPanel,
  ManualSteps,
  copyText,
} from '../../../src/renderer/runtime/Accelerator.tsx';
import { ACCEL } from '../../../src/renderer/runtime/copy.ts';
import { CheckStep } from '../../../src/renderer/runtime/setup-steps.tsx';
import {
  deferred,
  fakeClient,
  FakeRpcError,
  PROBE,
  type Handlers,
} from './fake-client.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Status = MethodOutput<'runtime.accelerator'>;

const COMMAND =
  'Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart';

const OFF: Status = {
  accelerator: 'whpx',
  label: 'Windows 하이퍼바이저 플랫폼(WHPX)',
  available: false,
  reason: 'off',
  detail: '"Windows 하이퍼바이저 플랫폼" 기능이 꺼져 있습니다.',
  canEnable: true,
  slow: false,
  manual: { command: COMMAND, shell: 'powershell-admin' },
};

const button = (name: string | RegExp) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const tag = () => screen.getByTestId('accel-state').textContent;

function panel(handlers: Handlers, copy?: (text: string) => Promise<boolean>) {
  const client = fakeClient(handlers);
  render(<AcceleratorPanel client={client} copy={copy} />);
  return client;
}

describe('가속 칸 — Windows', () => {
  it('꺼져 있으면 까닭과 "가속 켜기" 단추. 누르면 confirm: true 로 부르고, 켜지면 "다시 시작 필요"', async () => {
    const enabling = deferred<MethodOutput<'runtime.enableAccelerator'>>();
    const client = panel({
      'runtime.accelerator': () => OFF,
      'runtime.enableAccelerator': () => enabling.promise,
    });
    await screen.findByText(OFF.detail);
    expect(tag()).toBe('쓸 수 없음');
    expect(screen.getByText(OFF.label)).toBeTruthy();
    // 누르기 전에는 손으로 하는 방법을 보이지 않는다 (단추가 먼저)
    expect(screen.queryByTestId('accel-manual')).toBeNull();
    expect(screen.getByText(ACCEL.enableNote)).toBeTruthy();

    fireEvent.click(button('가속 켜기 (관리자 권한 창이 뜹니다)'));
    await screen.findByText(ACCEL.enabling);
    expect(button(ACCEL.enable).disabled).toBe(true);
    expect(client.calls.at(-1)).toEqual({
      method: 'runtime.enableAccelerator',
      params: { confirm: true },
    });
    await act(async () => enabling.resolve({ rebootRequired: true }));

    const notice = await screen.findByTestId('accel-reboot');
    expect(notice.textContent).toContain(ACCEL.rebootTitle);
    expect(notice.textContent).toContain('시작 → 전원 → 다시 시작');
    // 켜기 전의 "쓸 수 없음" 과 "꺼져 있습니다" 까닭은 더 보이지 않는다
    expect(tag()).toBe('다시 시작 필요');
    expect(screen.queryByText(OFF.detail)).toBeNull();
    expect(screen.queryByRole('button', { name: ACCEL.enable })).toBeNull();
    expect(screen.queryByTestId('accel-manual')).toBeNull();
    expect(client.count('runtime.enableAccelerator')).toBe(1);
  });

  it('UAC 를 거절하거나 실패하면 그 한 줄과 함께, 붙여 넣을 명령·복사 단추·어디서 실행하는지', async () => {
    const copied: string[] = [];
    panel(
      {
        'runtime.accelerator': () => OFF,
        'runtime.enableAccelerator': () => {
          throw new FakeRpcError(
            'host',
            '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.'
          );
        },
      },
      async (text) => {
        copied.push(text);
        return true;
      }
    );
    fireEvent.click(await screen.findByRole('button', { name: ACCEL.enable }));
    await screen.findByText(
      '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.'
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(ACCEL.manualLead)).toBeTruthy();
    expect(screen.getByTestId('accel-command').textContent).toBe(COMMAND);
    for (const step of ACCEL.steps['powershell-admin'])
      expect(screen.getByText(step)).toBeTruthy();
    expect(screen.getByText(/"PowerShell" 을 검색/)).toBeTruthy();
    expect(screen.getByText(/관리자 권한으로 실행/)).toBeTruthy();
    // 다시 누를 수 있다
    expect(button(ACCEL.enable).disabled).toBe(false);

    fireEvent.click(button(ACCEL.copy));
    await screen.findByRole('button', { name: ACCEL.copied });
    expect(copied).toEqual([COMMAND]);
  });

  it('이미 쓸 수 있었으면(다시 시작 불필요) 그렇다고 알리고 다시 묻는다', async () => {
    let asked = 0;
    const client = panel({
      'runtime.accelerator': () => {
        asked += 1;
        return asked === 1
          ? OFF
          : { ...OFF, available: true, reason: 'ready', canEnable: false };
      },
      'runtime.enableAccelerator': () => ({ rebootRequired: false }),
    });
    fireEvent.click(await screen.findByRole('button', { name: ACCEL.enable }));
    await screen.findByText(ACCEL.already);
    await waitFor(() => expect(tag()).toBe('쓸 수 있음'));
    expect(client.count('runtime.accelerator')).toBe(2);
  });

  it('상태가 "다시 시작 전"이면 단추 없이 안내, 확인하지 못했으면 주의 태그와 단추', async () => {
    panel({
      'runtime.accelerator': () => ({
        ...OFF,
        reason: 'reboot',
        canEnable: false,
        manual: undefined,
      }),
    });
    await screen.findByTestId('accel-reboot');
    expect(tag()).toBe('다시 시작 필요');
    expect(screen.queryByRole('button', { name: ACCEL.enable })).toBeNull();
    cleanup();

    panel({ 'runtime.accelerator': () => ({ ...OFF, reason: 'unknown' }) });
    await screen.findByRole('button', { name: ACCEL.enable });
    expect(tag()).toBe('확인 못 함');
  });

  it('다시 확인을 누르면 다시 묻는다 (컴퓨터를 다시 시작한 뒤)', async () => {
    const client = panel({ 'runtime.accelerator': () => OFF });
    fireEvent.click(await screen.findByRole('button', { name: ACCEL.recheck }));
    await waitFor(() => expect(client.count('runtime.accelerator')).toBe(2));
  });
});

describe('가속 칸 — macOS · Linux · 설정', () => {
  it('macOS: 쓸 수 있으면 좋음 태그, 재서명 예정이면 그 안내. 쓸 수 없으면 까닭만 (켜기 단추 없음)', async () => {
    panel({
      'runtime.accelerator': () => ({
        accelerator: 'hvf',
        label: 'Hypervisor.framework(HVF)',
        available: true,
        reason: 'ready',
        detail:
          'Hypervisor.framework(HVF) — Apple Silicon 은 따로 설치하거나 켤 것이 없습니다.',
        canEnable: false,
        slow: false,
        resign: true,
      }),
    });
    await screen.findByText(ACCEL.resign);
    expect(tag()).toBe('쓸 수 있음');
    cleanup();

    panel({
      'runtime.accelerator': () => ({
        accelerator: 'hvf',
        label: 'Hypervisor.framework(HVF)',
        available: false,
        reason: 'unsupported',
        detail: '이 Mac 의 CPU 는 Hypervisor.framework 를 쓸 수 없습니다.',
        canEnable: false,
        slow: false,
      }),
    });
    await screen.findByText(/이 Mac 의 CPU/);
    expect(tag()).toBe('쓸 수 없음');
    expect(screen.queryByRole('button', { name: ACCEL.enable })).toBeNull();
    expect(screen.queryByTestId('accel-manual')).toBeNull();
  });

  it('Linux: 앱이 켤 수 없는 일(kvm 그룹)은 처음부터 터미널 명령과 단계', async () => {
    panel({
      'runtime.accelerator': () => ({
        accelerator: 'kvm',
        label: 'KVM',
        available: false,
        reason: 'denied',
        detail: '/dev/kvm 을 쓸 권한이 없습니다.',
        canEnable: false,
        slow: false,
        manual: { command: 'sudo usermod -aG kvm $USER', shell: 'terminal' },
      }),
    });
    await screen.findByTestId('accel-manual');
    expect(screen.getByTestId('accel-command').textContent).toBe(
      'sudo usermod -aG kvm $USER'
    );
    expect(screen.getByText(ACCEL.steps.terminal[0])).toBeTruthy();
    expect(screen.queryByText(ACCEL.manualLead)).toBeNull();
  });

  it('설정이 tcg 를 고르면 느림 태그와 안내', async () => {
    panel({
      'runtime.accelerator': () => ({
        accelerator: 'tcg',
        label: 'KVM',
        available: true,
        reason: 'override',
        detail: '설정에 따라 KVM 대신 tcg 를 씁니다.',
        canEnable: false,
        slow: true,
      }),
    });
    await screen.findByText(ACCEL.slow);
    expect(tag()).toBe('가속 없음 · 느림');
  });

  it('백엔드가 아직 처리하지 않으면 안내 한 줄, 연결 전이면 자리 표시', async () => {
    panel({});
    await screen.findByText(
      '이 판의 백엔드는 아직 이 기능을 처리하지 않습니다.'
    );
    cleanup();
    render(<AcceleratorPanel client={undefined} />);
    expect(screen.queryByTestId('accelerator')).toBeNull();
  });

  it('처음 설정에서 다시 시작 없이 켜지면 드라이버 점검도 다시 한다', async () => {
    const client = fakeClient({
      'runtime.probe': () => PROBE,
      'runtime.accelerator': () => OFF,
      'runtime.enableAccelerator': () => ({ rebootRequired: false }),
    });
    render(
      <CheckStep client={client} onUsable={() => {}} onRemote={() => {}} />
    );
    fireEvent.click(await screen.findByRole('button', { name: ACCEL.enable }));
    await screen.findByText(ACCEL.already);
    await waitFor(() => expect(client.count('runtime.probe')).toBe(2));
  });

  it('처음 설정의 점검 단계에 가속 칸이 있다', async () => {
    render(
      <CheckStep
        client={fakeClient({
          'runtime.probe': () => PROBE,
          'runtime.accelerator': () => OFF,
        })}
        onUsable={() => {}}
        onRemote={() => {}}
      />
    );
    await screen.findByTestId('accelerator');
    expect(screen.getByRole('button', { name: ACCEL.enable })).toBeTruthy();
  });
});

describe('복사', () => {
  it('복사하지 못하면 손으로 복사하라고 알린다', async () => {
    render(
      <ManualSteps
        manual={{ command: 'x', shell: 'terminal' }}
        copy={async () => false}
      />
    );
    fireEvent.click(button(ACCEL.copy));
    await screen.findByText(ACCEL.copyFailed);
    expect(button(ACCEL.copy)).toBeTruthy();
  });

  it('copyText: 클립보드가 되면 그것, 거절되면 숨긴 칸을 골라 execCommand, 그것도 안 되면 false', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('a')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('a');

    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
      },
    });
    const selected: string[] = [];
    const exec = vi.fn(() => {
      selected.push((document.activeElement as HTMLTextAreaElement)?.value);
      return true;
    });
    document.execCommand = exec;
    expect(await copyText('명령')).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    // 숨긴 칸은 지운다
    expect(document.querySelector('textarea')).toBeNull();

    document.execCommand = () => false;
    expect(await copyText('b')).toBe(false);
    document.execCommand = () => {
      throw new Error('no');
    };
    expect(await copyText('c')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
  });
});
