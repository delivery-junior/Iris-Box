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
import type { MethodOutput } from '@iris-box/contract';
import { SetupWizard } from '../../../src/renderer/runtime/Setup.tsx';
import { a11yText } from '../a11y-text.ts';
import {
  isSetupComplete,
  readSetup,
} from '../../../src/renderer/runtime/setup-progress.ts';
import { CheckStep } from '../../../src/renderer/runtime/setup-steps.tsx';
import {
  absentStatus,
  ARTIFACTS,
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  kakaoInstalled,
  kakaoPlan,
  PROBE,
  status,
  type FakeClient,
  type Handlers,
} from './fake-client.ts';

afterEach(() => {
  cleanup();
  // 마법사는 진행을 localStorage 에 남긴다 — 시험끼리 섞이지 않게
  window.localStorage.clear();
});

type Status = MethodOutput<'runtime.status'>;

const button = (name: string | RegExp) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const heading = () => screen.getByRole('heading', { level: 2 });
const current = () =>
  document.querySelector('[aria-current="step"]')?.textContent ?? '';

function wizard(
  handlers: Handlers,
  pick?: Parameters<typeof SetupWizard>[0]['pick']
) {
  const client = fakeClient(happyHandlers(handlers));
  const onExit = vi.fn();
  const view = render(
    <SetupWizard client={client} pick={pick} onExit={onExit} />
  );
  return { client, onExit, view };
}

async function passNotice() {
  await screen.findByRole('heading', { name: '시작 전 안내' });
  expect(button('다음').disabled).toBe(true);
  fireEvent.click(
    screen.getByRole('checkbox', { name: /잃어도 되는 계정으로 시작합니다/ })
  );
  fireEvent.click(button('다음'));
}

async function passCheck() {
  await screen.findByText('이 컴퓨터에서는 vm 방식으로 실행합니다.');
  await waitFor(() => expect(button('다음').disabled).toBe(false));
  fireEvent.click(button('다음'));
}

describe('처음 설정 — 흐름', () => {
  it('처음부터 끝까지: 시작 전 안내 → 점검 → 받기 → 켜기 → 설치 → 로그인 → 연결 확인', async () => {
    let state: Status = absentStatus();
    const up = deferred<Status>();
    const pick = vi.fn(async () => ({ grants: ['grant-1', 'grant-2'] }));
    const { client, onExit } = wizard(
      {
        'runtime.status': () => state,
        'runtime.up': () => up.promise,
        'runtime.inspectKakaoTalk': () => kakaoPlan(),
        'runtime.installKakaoTalk': () => {
          state = status({
            kakaoTalk: { installed: true, loggedIn: false, version: '26.10.0' },
          });
          return kakaoInstalled(state);
        },
        'runtime.openScreen': () => ({ opened: true }),
      },
      pick
    );

    // 1. 시작 전 안내: 계정 위험 · 서브로 사용하기 · 카카오와 무관
    await passNotice();
    expect(document.activeElement).toBe(heading());

    // 2. 점검
    await screen.findByRole('heading', { name: '시스템 점검' });
    await passCheck();

    // 3. 받을 것: 동의 전에는 runtime.up 을 부르지 않는다
    await screen.findByRole('heading', { name: '파일 다운로드' });
    const table = await screen.findByRole('table', { name: '다운로드할 파일' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent)
    ).toEqual(['항목', '크기', '라이선스', '출처', '상태']);
    expect(within(table).getByText('17.9MB')).toBeTruthy();
    expect(
      within(table).getByText(
        'https://github.com/Genymobile/scrcpy/tree/v5.0.1'
      )
    ).toBeTruthy();
    expect(within(table).getByText('출처 미정').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(
      screen.getByText(/카카오톡 APK는 다운로드하지 않습니다/)
    ).toBeTruthy();
    expect(button('다운로드 시작').disabled).toBe(true);
    fireEvent.click(button('다운로드 시작'));
    expect(client.count('runtime.up')).toBe(0);
    fireEvent.click(
      screen.getByRole('checkbox', { name: /다운로드하는 데 동의합니다/ })
    );
    fireEvent.click(button('다운로드 시작'));
    expect(client.count('runtime.up')).toBe(1);
    expect(button('다운로드 중').disabled).toBe(true);
    act(() =>
      client.emit('runtime.progress', {
        step: 'download-scrcpy',
        message: 'scrcpy 받는 중',
        fraction: 0.47,
      })
    );
    expect(screen.getByText('scrcpy 받는 중')).toBeTruthy();
    expect(screen.getByText('47%')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
      '47'
    );

    // 받기가 끝나고 다른 단계의 진행이 오면 4단계로
    act(() =>
      client.emit('runtime.progress', {
        step: 'prepare',
        message: '이미지 만드는 중',
      })
    );
    await screen.findByRole('heading', { name: '안드로이드 시작' });
    expect(screen.getByText('이미지 만드는 중')).toBeTruthy();
    // 얼마나 남았는지 모르는 단계는 0% 가 아니라 숫자 없는 막대
    expect(screen.queryByText(/%$/)).toBeNull();
    expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(
      false
    );
    expect(
      screen.getByRole('progressbar').hasAttribute('data-indeterminate')
    ).toBe(true);
    act(() =>
      client.emit('runtime.progress', {
        step: 'up',
        message: '부팅 기다리는 중',
        fraction: 0.5,
      })
    );
    expect(heading().textContent).toBe('안드로이드 시작');
    expect(screen.getByText('부팅 기다리는 중')).toBeTruthy();
    await act(async () => {
      up.resolve(
        status({
          kakaoTalk: { installed: false, loggedIn: false },
          irisEx: { reachable: false },
        })
      );
      await up.promise;
    });
    expect(
      await screen.findByText('안드로이드가 시작되었습니다.')
    ).toBeTruthy();
    expect(client.subscribers('runtime.progress')).toBe(0);
    fireEvent.click(button('다음'));

    // 5. 카카오톡 설치: 받기 단추가 없다, 고른 표(grant)를 그대로 넘긴다
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    expect(screen.queryByRole('button', { name: /받기/ })).toBeNull();
    // 파일을 고르면 설치하기 전에 무엇이 바뀌는지 보여 준다
    fireEvent.click(button('설치 파일 선택'));
    expect(
      await screen.findByText(
        '선택한 파일: 카카오톡 26.10.0 (2610000) · 분할 APK · APK 2개'
      )
    ).toBeTruthy();
    expect(screen.getByText('현재 설치된 버전: 미설치')).toBeTruthy();
    expect(screen.getByText('이 버전을 설치합니다.')).toBeTruthy();
    expect(client.calls).toContainEqual({
      method: 'runtime.inspectKakaoTalk',
      params: { files: ['grant-1', 'grant-2'] },
    });
    expect(client.count('runtime.installKakaoTalk')).toBe(0);
    fireEvent.click(button('설치'));
    expect(
      await screen.findByText('카카오톡 26.10.0 버전을 설치했습니다.')
    ).toBeTruthy();
    expect(pick).toHaveBeenCalledWith('apk');
    expect(client.calls).toContainEqual({
      method: 'runtime.installKakaoTalk',
      params: { files: ['grant-1', 'grant-2'], reinstall: false },
    });
    fireEvent.click(button('다음'));

    // 6. 로그인: "서브로 사용하기" 경고
    await screen.findByRole('heading', { name: '로그인' });
    const warning = screen.getByTestId('sub-warning');
    expect(warning.className).toBe('dj-card-muted dj-pad');
    expect(within(warning).getByText('필수 확인').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(warning.textContent).toContain(
      '로그인 화면에서 반드시 "서브로 사용하기"를 선택하세요. 이 선택지가 보이지 않으면 진행을 멈추세요. 휴대폰이 로그아웃될 수 있습니다.'
    );
    fireEvent.click(button('화면 열기'));
    expect(await screen.findByText(/화면 창을 열었습니다/)).toBeTruthy();
    fireEvent.click(button('로그인 확인'));
    expect(
      await screen.findByText(/아직 로그인이 확인되지 않았습니다/)
    ).toBeTruthy();
    state = status();
    fireEvent.click(button('로그인 확인'));
    expect(await screen.findByText('로그인을 확인했습니다.')).toBeTruthy();
    fireEvent.click(button('다음'));

    // 7. 연결 확인
    await screen.findByRole('heading', { name: '연결 확인' });
    expect(
      await screen.findByText('Iris-EX가 정상적으로 응답합니다.')
    ).toBeTruthy();
    expect(screen.getByText('inotify')).toBeTruthy();
    expect(screen.getByText('400000001')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '다음' })).toBeNull();
    await waitFor(() => expect(button('홈으로 이동').disabled).toBe(false));
    fireEvent.click(button('홈으로 이동'));
    expect(onExit).toHaveBeenCalled();
    // 단계 목록: 모두 끝남
    const steps = screen.getByRole('list', { name: '설정 단계' });
    expect(within(steps).getAllByRole('img', { name: '완료' })).toHaveLength(7);
    // 7단계를 마쳐야 비로소 "설정 끝남"으로 남는다
    expect(isSetupComplete(readSetup())).toBe(true);
  });

  it('끝난 단계는 다시 하지 않는다 — 상태에서 이어 시작', async () => {
    wizard({
      'runtime.status': () =>
        status({ kakaoTalk: { installed: true, loggedIn: false } }),
    });
    await screen.findByRole('heading', { name: '로그인' });
    expect(current()).toContain('로그인');
    const steps = screen.getByRole('list', { name: '설정 단계' });
    expect(within(steps).getAllByRole('img', { name: '완료' })).toHaveLength(5);
    // 이전 단계는 볼 수 있지만 다시 하지 않는다
    fireEvent.click(button('이전'));
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    expect(screen.getByText('카카오톡을 설치했습니다.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '설치 파일 선택' })).toBeNull();
    fireEvent.click(button('이전'));
    expect(
      await screen.findByText('안드로이드가 시작되었습니다.')
    ).toBeTruthy();
    fireEvent.click(button('이전'));
    expect(
      await screen.findByText('필요한 파일을 모두 다운로드했습니다.')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '다운로드 시작' })).toBeNull();
  });

  it('준비는 되었지만 꺼져 있으면 4단계에서 "안드로이드 시작"', async () => {
    const { client } = wizard({
      'runtime.status': () =>
        status({
          phase: 'stopped',
          android: { booted: false },
          kakaoTalk: { installed: false, loggedIn: false },
        }),
      'runtime.up': () => status(),
    });
    await screen.findByRole('heading', { name: '안드로이드 시작' });
    fireEvent.click(button('안드로이드 시작'));
    expect(
      await screen.findByText('안드로이드가 시작되었습니다.')
    ).toBeTruthy();
    expect(client.count('runtime.up')).toBe(1);
  });

  it('"나중에 하기"는 끝냈다고 적지 않고, 한 데까지만 남긴다 — 다시 열면 거기서', async () => {
    const { onExit, view } = wizard({ 'runtime.status': () => absentStatus() });
    await passNotice();
    await screen.findByRole('heading', { name: '시스템 점검' });
    fireEvent.click(button('나중에 하기'));
    expect(onExit).toHaveBeenCalled();
    expect(readSetup()).toEqual({ path: 'local', done: ['notice'] });
    expect(isSetupComplete(readSetup())).toBe(false);
    view.unmount();
    // 앱을 다시 연 것처럼: 상태로는 아무것도 모르지만(absent) 동의한 1단계는 다시 하지 않는다
    wizard({ 'runtime.status': () => absentStatus() });
    await screen.findByRole('heading', { name: '시스템 점검' });
    expect(current()).toContain('시스템 점검');
  });

  it('fromStart: 끝난 단계가 있어도 1단계부터, 한 번 그리면 onOpened', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    const onOpened = vi.fn();
    render(
      <SetupWizard
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => absentStatus() })
        )}
        fromStart
        onOpened={onOpened}
        onExit={() => {}}
      />
    );
    await screen.findByRole('heading', { name: '시작 전 안내' });
    expect(current()).toContain('시작 전 안내');
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('setup-restarted')).toBeTruthy();
    // "이전"은 없고, 동의가 남아 있어 "다음"으로 간다
    expect(screen.queryByRole('button', { name: '이전' })).toBeNull();
    fireEvent.click(button('다음'));
    await screen.findByRole('heading', { name: '시스템 점검' });
    expect(screen.queryByTestId('setup-restarted')).toBeNull();
    // 1단계로 돌아가도 안내는 다시 보인다 (이 마법사를 여는 동안)
    fireEvent.click(button('이전'));
    await screen.findByRole('heading', { name: '시작 전 안내' });
    expect(screen.getByTestId('setup-restarted')).toBeTruthy();
  });

  it('시작 전 안내: 동의를 다시 끄면 다음으로 갈 수 없다', async () => {
    wizard({ 'runtime.status': () => absentStatus() });
    await screen.findByRole('heading', { name: '시작 전 안내' });
    const consent = screen.getByRole('checkbox', { name: /잃어도 되는 계정/ });
    fireEvent.click(consent);
    expect(button('다음').disabled).toBe(false);
    expect(button('다음').className).toContain('dj-btn-ink');
    fireEvent.click(consent);
    expect(button('다음').disabled).toBe(true);
    expect(
      screen.getByText(/카카오 이용약관·운영정책에 위반될 수 있으며/)
    ).toBeTruthy();
    expect(screen.getByText(/잃어도 되는 계정으로 시작하세요/)).toBeTruthy();
    expect(screen.getByText(/카카오와 관계가 없습니다/)).toBeTruthy();
  });
});

describe('처음 설정 — 오류와 진행 중', () => {
  it('상태를 읽지 못해도 단계는 보인다 (오류 + 다시 시도), 다시 읽으면 끝난 단계를 더하고 지금 단계는 그대로', async () => {
    // 예: 이 컴퓨터에서 쓸 수 있는 실행 방식이 없으면 runtime.status 가 거절된다 — 2단계 점검에서 해결 방법을 봐야 한다
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice'] })
    );
    let fail = true;
    const slow = deferred<Status>();
    const { client } = wizard({
      'runtime.status': () => {
        if (fail)
          throw new FakeRpcError(
            'runtime',
            '이 컴퓨터에서 안드로이드를 실행할 방법을 찾지 못했습니다. 점검 결과를 확인해 주세요.'
          );
        return slow.promise;
      },
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('실행할 방법을 찾지 못했습니다');
    // 저장한 진행만으로: 1단계 완료, 2단계 점검부터
    await screen.findByRole('heading', { name: '시스템 점검' });
    expect(
      await screen.findByText('이 컴퓨터에서는 vm 방식으로 실행합니다.')
    ).toBeTruthy();
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(client.count('runtime.status')).toBe(2));
    // 다시 읽는 동안에도 마법사는 그대로 (자리 표시로 바꾸지 않는다)
    expect(heading().textContent).toBe('시스템 점검');
    await act(async () => {
      slow.resolve(status({ kakaoTalk: { installed: true, loggedIn: false } }));
      await slow.promise;
    });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    const steps = screen.getByRole('list', { name: '설정 단계' });
    await waitFor(() =>
      expect(within(steps).getAllByRole('img', { name: '완료' })).toHaveLength(
        5
      )
    );
    expect(heading().textContent).toBe('시스템 점검');
  });

  it('다운로드 중에 상태를 다시 읽어도 진행 중인 시작을 잃지 않는다', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    let fail = true;
    const up = deferred<Status>();
    const { client } = wizard({
      'runtime.status': () => {
        if (fail) throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
        return absentStatus();
      },
      'runtime.up': () => up.promise,
    });
    await screen.findByRole('heading', { name: '파일 다운로드' });
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: /다운로드하는 데 동의합니다/,
      })
    );
    fireEvent.click(button('다운로드 시작'));
    await waitFor(() => expect(client.count('runtime.up')).toBe(1));
    fail = false;
    const alert = screen
      .getAllByRole('alert')
      .find((el) =>
        el.textContent?.includes('상태를 읽지 못했습니다.')
      ) as HTMLElement;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(client.count('runtime.status')).toBe(2));
    await act(async () => {
      up.resolve(status({ kakaoTalk: { installed: false, loggedIn: false } }));
      await up.promise;
    });
    // 같은 마법사가 결과를 받아 4단계 완료로
    expect(
      await screen.findByText('안드로이드가 시작되었습니다.')
    ).toBeTruthy();
    expect(client.count('runtime.up')).toBe(1);
  });

  it('상태를 읽지 못한 채 안드로이드 시작이 실패하면 로그 보기는 안드로이드 로그', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    wizard({
      'runtime.status': () => {
        throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
      },
      'runtime.up': () => {
        throw new FakeRpcError('runtime', '켜지 못했습니다.');
      },
    });
    await screen.findByRole('heading', { name: '파일 다운로드' });
    const consent = await screen.findByRole('checkbox', {
      name: /다운로드하는 데 동의합니다/,
    });
    fireEvent.click(consent);
    fireEvent.click(button('다운로드 시작'));
    await screen.findByText('켜지 못했습니다.');
    const failed = screen
      .getAllByRole('alert')
      .find((el) =>
        el.textContent?.includes('켜지 못했습니다.')
      ) as HTMLElement;
    fireEvent.click(within(failed).getByRole('button', { name: '로그 보기' }));
    await screen.findByRole('dialog');
  });

  it('백엔드와 이어지기 전', () => {
    render(<SetupWizard client={undefined} onExit={() => {}} />);
    expect(screen.getByText('백엔드에 연결하는 중입니다.')).toBeTruthy();
  });

  it('점검: 쓸 수 있는 방식이 없으면 여기서 멈추고 운영체제별 고치는 방법', async () => {
    const { client } = wizard({
      'runtime.status': () => absentStatus(),
      'runtime.probe': () => ({
        selected: null,
        probes: PROBE.probes.map((p) => ({ ...p, usable: false })),
      }),
    });
    await passNotice();
    expect(
      await screen.findByText(/아직 안드로이드를 실행할 수 없습니다/)
    ).toBeTruthy();
    expect(button('다음').disabled).toBe(true);
    // jsdom 의 userAgent 는 Linux 로 본다
    expect(screen.getAllByText(/sudo usermod -aG kvm/).length).toBe(1);
    expect(screen.getByText(/binder_linux devices/)).toBeTruthy();
    fireEvent.click(button('다시 점검'));
    await waitFor(() => expect(client.count('runtime.probe')).toBe(2));
  });

  it('점검: 운영체제마다 다른 고치는 방법 (Windows · macOS)', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.probe': () => ({
          selected: null,
          probes: PROBE.probes.map((p) => ({ ...p, usable: false })),
        }),
      })
    );
    const win = render(
      <CheckStep
        client={client}
        onUsable={() => {}}
        onRemote={() => {}}
        userAgent="Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
      />
    );
    expect(await screen.findByText(/Windows 하이퍼바이저 플랫폼/)).toBeTruthy();
    win.unmount();
    render(
      <CheckStep
        client={client}
        onUsable={() => {}}
        onRemote={() => {}}
        userAgent="Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)"
      />
    );
    expect(await screen.findByText(/Hypervisor.framework/)).toBeTruthy();
  });

  it('점검: 지원 현황 표는 확인하지 않은 것을 된다고 하지 않는다', async () => {
    wizard({ 'runtime.status': () => absentStatus() });
    await passNotice();
    const matrix = await screen.findByRole('table', {
      name: '운영체제·실행 방식별 확인 현황',
    });
    const rows = within(matrix).getAllByRole('row').slice(1);
    expect(rows.length).toBe(8);
    for (const row of rows) {
      expect(row.textContent).not.toMatch(/검증됨/);
    }
    expect(within(matrix).getAllByText('불가')[0]?.className).toBe(
      'dj-tag dj-tag-bad'
    );
    expect(
      screen.getByText(
        /카카오톡 로그인과 메시지 송수신은 아직 어떤 환경에서도 확인하지 못했습니다/
      )
    ).toBeTruthy();
  });

  it('점검을 읽지 못하면 오류, 이 판의 백엔드에 없으면 안내', async () => {
    wizard({
      'runtime.status': () => absentStatus(),
      'runtime.probe': () => {
        throw new FakeRpcError('host', '점검하지 못했습니다.');
      },
    });
    await passNotice();
    expect((await screen.findByRole('alert')).textContent).toContain(
      '점검하지 못했습니다.'
    );
  });

  it('받기 실패: 그 단계 안에 오류 + 다시 시도 + 로그 보기, 다른 단계로 넘어가지 않는다', async () => {
    let attempt = 0;
    const { client } = wizard({
      'runtime.status': () => absentStatus(),
      'runtime.up': () => {
        attempt += 1;
        if (attempt === 1)
          throw new FakeRpcError('download', '해시가 맞지 않아 지웠습니다.');
        if (attempt === 2)
          return status({
            phase: 'error',
            message: '부팅 시간 초과',
            android: { booted: false },
          });
        if (attempt === 3)
          return status({ phase: 'error', android: { booted: false } });
        return Promise.reject(new Error(''));
      },
    });
    await passNotice();
    await passCheck();
    fireEvent.click(
      await screen.findByRole('checkbox', { name: /동의합니다/ })
    );
    fireEvent.click(button('다운로드 시작'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('해시가 맞지 않아 지웠습니다.');
    expect(heading().textContent).toBe('파일 다운로드');
    expect(button('다음').disabled).toBe(true);
    // 로그 보기: vm 드라이버의 로그를 글자로만
    fireEvent.click(within(alert).getByRole('button', { name: '로그 보기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('아직 로그가 없습니다.')).toBeTruthy();
    act(() =>
      client.emit('runtime.log', { line: '<img src=x onerror=alert(1)>' })
    );
    expect(
      within(dialog).getByText('<img src=x onerror=alert(1)>')
    ).toBeTruthy();
    expect(dialog.querySelector('img')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // 동의를 끄면 다시 시도(= 받기)를 보이지 않는다
    const consent = screen.getByRole('checkbox', { name: /동의합니다/ });
    fireEvent.click(consent);
    expect(
      within(screen.getByRole('alert')).queryByRole('button', {
        name: '다시 시도',
      })
    ).toBeNull();
    fireEvent.click(consent);

    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('button', {
        name: '다시 시도',
      })
    );
    expect((await screen.findByText('부팅 시간 초과')).textContent).toBe(
      '부팅 시간 초과'
    );
    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('button', {
        name: '다시 시도',
      })
    );
    expect(
      await screen.findByText(/안드로이드가 시작되지 않았습니다/)
    ).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('button', {
        name: '다시 시도',
      })
    );
    expect(
      await screen.findByText(/알 수 없는 오류가 발생했습니다/)
    ).toBeTruthy();
  });

  it('direct에서 켜기 실패면 로그 보기는 안드로이드 로그', async () => {
    const { client } = wizard({
      'runtime.status': () =>
        status({
          driver: 'direct',
          phase: 'stopped',
          android: { booted: false },
          kakaoTalk: { installed: false, loggedIn: false },
        }),
      'runtime.up': () => {
        throw new FakeRpcError('runtime', '켜지 못했습니다.');
      },
    });
    await screen.findByRole('heading', { name: '안드로이드 시작' });
    fireEvent.click(button('안드로이드 시작'));
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: '로그 보기' }));
    await screen.findByRole('dialog');
    expect(client.subscribers('runtime.log')).toBe(1);
  });

  it('받을 것 목록을 읽지 못하면 동의할 수 없다', async () => {
    wizard({
      'runtime.status': () => absentStatus(),
      'runtime.artifacts': () => {
        throw new FakeRpcError('download', '목록을 읽지 못했습니다.');
      },
    });
    await passNotice();
    await passCheck();
    expect((await screen.findByRole('alert')).textContent).toContain(
      '목록을 읽지 못했습니다.'
    );
    expect(
      (screen.getByRole('checkbox', { name: /동의합니다/ }) as HTMLInputElement)
        .disabled
    ).toBe(true);
  });

  it('받을 것이 모두 정해져 있으면 "미정" 안내가 없다', async () => {
    wizard({
      'runtime.status': () => absentStatus(),
      'runtime.artifacts': () => ({
        artifacts: ARTIFACTS.artifacts.filter((a) => a.id !== 'qemu'),
      }),
      'runtime.up': () => status(),
    });
    await passNotice();
    await passCheck();
    await screen.findByRole('table', { name: '다운로드할 파일' });
    expect(screen.queryByText(/출처 미정/)).toBeNull();
    // 진행 알림 없이 바로 끝나면 4단계로 넘어가 있다
    fireEvent.click(screen.getByRole('checkbox', { name: /동의합니다/ }));
    fireEvent.click(button('다운로드 시작'));
    expect(
      await screen.findByText('안드로이드가 시작되었습니다.')
    ).toBeTruthy();
    expect(heading().textContent).toBe('안드로이드 시작');
  });

  it('카카오톡 설치: 고르기 취소, 진행 표시', async () => {
    const install = deferred<MethodOutput<'runtime.installKakaoTalk'>>();
    const pick = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValue({ grants: ['g'] });
    const { client } = wizard(
      {
        'runtime.status': () =>
          status({ kakaoTalk: { installed: false, loggedIn: false } }),
        'runtime.inspectKakaoTalk': () => kakaoPlan(),
        'runtime.installKakaoTalk': () => install.promise,
      },
      pick
    );
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    expect(screen.getByText(/앱이 다운로드해 주지 않습니다/)).toBeTruthy();
    fireEvent.click(button('설치 파일 선택'));
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    expect(client.count('runtime.inspectKakaoTalk')).toBe(0);
    await waitFor(() => expect(button('설치 파일 선택').disabled).toBe(false));

    fireEvent.click(button('설치 파일 선택'));
    fireEvent.click(await screen.findByRole('button', { name: '설치' }));
    expect(await screen.findByText('설치 중')).toBeTruthy();
    act(() =>
      client.emit('runtime.progress', {
        step: 'install',
        message: '분할 APK 쓰는 중',
      })
    );
    expect(screen.getByText('분할 APK 쓰는 중')).toBeTruthy();
    await act(async () => {
      install.resolve(
        kakaoInstalled(
          status({ kakaoTalk: { installed: true, loggedIn: false } })
        )
      );
      await install.promise;
    });
    expect(await screen.findByText('카카오톡을 설치했습니다.')).toBeTruthy();
  });

  it('카카오톡 설치: 실패와 카카오톡이 아닌 APK는 그 자리에 오류', async () => {
    let mode: 'fail' | 'wrong' = 'fail';
    wizard(
      {
        'runtime.status': () =>
          status({ kakaoTalk: { installed: false, loggedIn: false } }),
        'runtime.inspectKakaoTalk': () => kakaoPlan(),
        'runtime.installKakaoTalk': () => {
          if (mode === 'fail')
            throw new FakeRpcError('runtime', '파일 형식이 맞지 않습니다.');
          return kakaoInstalled(
            status({ kakaoTalk: { installed: false, loggedIn: false } })
          );
        },
      },
      async () => ({ grants: ['g'] })
    );
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    fireEvent.click(button('설치 파일 선택'));
    fireEvent.click(await screen.findByRole('button', { name: '설치' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '파일 형식이 맞지 않습니다.'
    );
    mode = 'wrong';
    fireEvent.click(button('설치'));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '카카오톡 APK 파일이 맞는지'
    );
    expect(button('다음').disabled).toBe(true);
  });

  it('카카오톡 설치: 이전 버전으로 바꾸면 다시 설치하고 다시 로그인하라고 안내', async () => {
    const { client } = wizard(
      {
        'runtime.status': () =>
          status({ kakaoTalk: { installed: false, loggedIn: false } }),
        'runtime.inspectKakaoTalk': () =>
          kakaoPlan({
            change: 'downgrade',
            installed: { versionName: '26.11.0', versionCode: 2611000 },
          }),
        'runtime.installKakaoTalk': () =>
          kakaoInstalled(
            status({ kakaoTalk: { installed: true, loggedIn: false } }),
            'reinstalled'
          ),
      },
      async () => ({ grants: ['g'] })
    );
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    fireEvent.click(button('설치 파일 선택'));
    fireEvent.click(
      await screen.findByRole('button', { name: '삭제 후 다시 설치' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(
      '설치된 버전(26.11.0 (2611000))보다 낮은 버전(26.10.0 (2610000))은 덮어 설치할 수 없습니다.'
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '계속' }));
    expect(
      await screen.findByText(
        "카카오톡을 다시 설치했습니다. '화면 보기'에서 다시 로그인하세요."
      )
    ).toBeTruthy();
    expect(client.calls).toContainEqual({
      method: 'runtime.installKakaoTalk',
      params: { files: ['g'], reinstall: true },
    });
  });

  it('카카오톡 설치: 앱 밖이면 고를 수 없다고 안내', async () => {
    wizard({
      'runtime.status': () =>
        status({ kakaoTalk: { installed: false, loggedIn: false } }),
    });
    await screen.findByRole('heading', { name: '카카오톡 설치' });
    expect(
      screen.getByText('파일 선택은 Iris-Box 앱에서만 할 수 있습니다.')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '설치 파일 선택' })).toBeNull();
  });

  it('로그인: 화면이 안 열리면 대체 방법, 호출 실패, 상태 이벤트로 끝남', async () => {
    let open: 'no' | 'throw' = 'no';
    let fail = true;
    const { client } = wizard({
      'runtime.status': () => {
        if (client.count('runtime.status') > 1 && fail) {
          throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
        }
        return status({ kakaoTalk: { installed: true, loggedIn: false } });
      },
      'runtime.openScreen': () => {
        if (open === 'throw')
          throw new FakeRpcError('runtime', 'scrcpy가 없습니다.');
        return { opened: false };
      },
    });
    await screen.findByRole('heading', { name: '로그인' });
    fireEvent.click(button('화면 열기'));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '화면 창을 열지 못했습니다.'
    );
    expect(screen.getByText(/화면이 열리지 않으면/)).toBeTruthy();
    open = 'throw';
    fireEvent.click(button('화면 열기'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'scrcpy가 없습니다.'
      )
    );
    fireEvent.click(button('로그인 확인'));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .map((a) => a.textContent)
          .join()
      ).toContain('상태를 읽지 못했습니다.')
    );
    fail = false;
    act(() =>
      client.emit(
        'runtime.statusChanged',
        status({ kakaoTalk: { installed: true, loggedIn: 'unknown' } })
      )
    );
    expect(button('다음').disabled).toBe(true);
    act(() => client.emit('runtime.statusChanged', status()));
    expect(await screen.findByText('로그인을 확인했습니다.')).toBeTruthy();
    expect(button('다음').disabled).toBe(false);
  });

  it('연결 확인: 응답이 없으면 오류 + 다시 확인 + Iris-EX 로그, 판이 없으면 —', async () => {
    let reachable = false;
    const { client } = wizard({
      'runtime.status': () =>
        status({
          irisEx: reachable ? { reachable: true } : { reachable: false },
        }),
      'iris.connections': () => ({ connections: [] }),
    });
    await screen.findByRole('heading', { name: '연결 확인' });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Iris-EX가 응답하지 않습니다.');
    expect(button('홈으로 이동').disabled).toBe(true);
    fireEvent.click(within(alert).getByRole('button', { name: '로그 보기' }));
    await screen.findByRole('dialog');
    expect(screen.getByRole('dialog').textContent).toContain('iris-ex');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' })
    );
    reachable = true;
    fireEvent.click(
      within(screen.getByRole('alert')).getByRole('button', {
        name: '다시 확인',
      })
    );
    expect(
      await screen.findByText('Iris-EX가 정상적으로 응답합니다.')
    ).toBeTruthy();
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(client.count('iris.connections')).toBe(2);
    await waitFor(() => expect(button('홈으로 이동').disabled).toBe(false));
  });

  it('연결 확인: 상태를 읽지 못하면 오류', async () => {
    let calls = 0;
    wizard({
      'runtime.status': () => {
        calls += 1;
        if (calls > 1)
          throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
        return status();
      },
    });
    await screen.findByRole('heading', { name: '연결 확인' });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '상태를 읽지 못했습니다.'
    );
  });
});

describe('처음 설정 — 기존 Iris에 연결', () => {
  it('2단계에서 고르면 3~6단계 없이 연결만 하고 끝낸다, 이전으로 돌아갈 수 있다', async () => {
    const { client, onExit } = wizard({
      'runtime.status': () => absentStatus(),
      'runtime.probe': () => ({ selected: null, probes: [] }),
      'iris.saveConnection': ({ name }) => ({
        saved: true,
        connection: {
          profileId: 'r1',
          name,
          kind: 'remote',
          origin: '10.0.0.2:3000',
          state: 'connected',
        },
      }),
    });
    await passNotice();
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 Iris에 연결' })
    );
    await screen.findByRole('heading', { name: '기존 Iris에 연결' });
    const steps = screen.getByRole('list', { name: '설정 단계' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => a11yText(li))
    ).toEqual([
      '완료01시작 전 안내',
      '완료02시스템 점검',
      '진행 중07기존 Iris에 연결',
    ]);
    fireEvent.click(button('이전'));
    await screen.findByRole('heading', { name: '시스템 점검' });
    expect(
      within(screen.getByRole('list', { name: '설정 단계' })).getAllByRole(
        'listitem'
      )
    ).toHaveLength(7);
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 Iris에 연결' })
    );
    await screen.findByRole('heading', { name: '기존 Iris에 연결' });
    fireEvent.change(screen.getByLabelText('이름'), {
      target: { value: '사무실' },
    });
    fireEvent.change(screen.getByLabelText('주소'), {
      target: { value: 'http://10.0.0.2:3000' },
    });
    fireEvent.change(screen.getByLabelText('토큰'), {
      target: { value: 'secret-token' },
    });
    fireEvent.click(button('저장'));
    expect(await screen.findByText('저장됨')).toBeTruthy();
    expect(client.count('runtime.up')).toBe(0);
    fireEvent.click(button('홈으로 이동'));
    expect(onExit).toHaveBeenCalled();
    // 남기는 것은 effect 라, 느린 CI 에서는 한 차례 늦을 수 있다
    await waitFor(() =>
      expect(readSetup()).toEqual({
        path: 'remote',
        done: ['notice', 'check', 'remote'],
      })
    );
    expect(isSetupComplete(readSetup())).toBe(true);
  });

  it('이 길을 고른 채 멈췄으면 다시 열 때도 이 길에서 이어 한다', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'remote', done: ['notice', 'check'] })
    );
    wizard({ 'runtime.status': () => absentStatus() });
    await screen.findByRole('heading', { name: '기존 Iris에 연결' });
    expect(
      within(screen.getByRole('list', { name: '설정 단계' })).getAllByRole(
        'listitem'
      )
    ).toHaveLength(3);
  });
});

describe('처음 설정 — 키보드', () => {
  it('모든 동작이 진짜 단추·체크 상자이고, 단계가 바뀌면 포커스가 제목으로 간다', async () => {
    const client: FakeClient = fakeClient(
      happyHandlers({ 'runtime.status': () => absentStatus() })
    );
    render(<SetupWizard client={client} onExit={() => {}} />);
    await screen.findByRole('heading', { name: '시작 전 안내' });
    // 처음 그릴 때는 포커스를 빼앗지 않는다
    expect(document.activeElement).toBe(document.body);
    const consent = screen.getByRole('checkbox', { name: /잃어도 되는 계정/ });
    expect(consent.tagName).toBe('INPUT');
    // 키보드 사용자: 체크 상자에서 Space (브라우저가 click 으로 바꾼다)
    consent.focus();
    fireEvent.click(consent);
    const next = button('다음');
    next.focus();
    expect(document.activeElement).toBe(next);
    fireEvent.click(next);
    await screen.findByRole('heading', { name: '시스템 점검' });
    expect(document.activeElement).toBe(heading());
    expect(heading().getAttribute('tabindex')).toBe('-1');
    for (const el of screen.getAllByRole('button')) {
      expect(el.tagName).toBe('BUTTON');
      expect(el.getAttribute('tabindex')).not.toBe('-1');
    }
  });
});
