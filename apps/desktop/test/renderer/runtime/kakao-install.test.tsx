// 카카오톡 설치·버전 변경 (KakaoInstall · 설정의 "카카오톡" 칸): 계획 보이기, 삭제 후 다시 설치 확인 창, 서명이 다를 때.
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
import { SettingsScreen } from '../../../src/renderer/runtime/index.ts';
import { KakaoInstall } from '../../../src/renderer/runtime/KakaoInstall.tsx';
import {
  fakeClient,
  happyHandlers,
  kakaoInstalled,
  kakaoPlan,
  status,
  type Handlers,
} from './fake-client.ts';

afterEach(cleanup);

const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const INSTALLED = status({
  kakaoTalk: { installed: true, loggedIn: false, version: '26.10.0' },
});

function mount(handlers: Handlers) {
  const client = fakeClient(happyHandlers(handlers));
  const onInstalled = vi.fn();
  const pick = vi.fn(async () => ({ grants: ['g1'] }));
  render(
    <KakaoInstall client={client} pick={pick} onInstalled={onInstalled} />
  );
  return { client, onInstalled, pick };
}

describe('KakaoInstall', () => {
  it('업데이트·같은 버전: 현재 버전과 바뀌는 것을 보이고 덮어 설치한다', async () => {
    for (const [change, text] of [
      [
        'upgrade',
        '새 버전으로 업데이트합니다. 카카오톡 데이터와 로그인은 유지됩니다.',
      ],
      [
        'same',
        '같은 버전을 다시 설치합니다. 카카오톡 데이터와 로그인은 유지됩니다.',
      ],
    ] as const) {
      const { client, onInstalled } = mount({
        'runtime.inspectKakaoTalk': () =>
          kakaoPlan({
            format: 'apkm',
            change,
            installed: { versionName: '', versionCode: 2600000 },
            skipped: ['config.x86_64', 'config.ja'],
          }),
        'runtime.installKakaoTalk': () => kakaoInstalled(INSTALLED),
      });
      fireEvent.click(button('설치 파일 선택'));
      expect(await screen.findByText(text)).toBeTruthy();
      expect(
        screen.getByText(
          '선택한 파일: 카카오톡 26.10.0 (2610000) · APKM · APK 2개'
        )
      ).toBeTruthy();
      expect(screen.getByText('현재 설치된 버전: 2600000')).toBeTruthy();
      expect(
        screen.getByText(
          '이 기기에 필요 없는 분할 APK 2개는 설치하지 않습니다.'
        )
      ).toBeTruthy();
      fireEvent.click(button('설치'));
      await waitFor(() => expect(onInstalled).toHaveBeenCalledTimes(1));
      expect(onInstalled.mock.calls[0]![0].result).toBe('installed');
      expect(client.count('runtime.installKakaoTalk')).toBe(1);
      // 설치를 마치면 처음 상태로
      expect(screen.queryByTestId('kakao-plan')).toBeNull();
      cleanup();
    }
  });

  it('서명이 달라 덮어 설치할 수 없으면 확인 창 — 취소하면 아무것도 하지 않고, 계속하면 다시 설치', async () => {
    const answers: MethodOutput<'runtime.installKakaoTalk'>[] = [
      kakaoInstalled(INSTALLED, 'needsReinstall', { reason: 'signature' }),
      kakaoInstalled(INSTALLED, 'needsReinstall', { reason: 'signature' }),
      kakaoInstalled(INSTALLED, 'reinstalled'),
    ];
    const { client, onInstalled } = mount({
      'runtime.inspectKakaoTalk': () =>
        kakaoPlan({
          change: 'upgrade',
          installed: { versionName: '26.9.0', versionCode: 2609000 },
        }),
      'runtime.installKakaoTalk': () => answers.shift()!,
    });
    fireEvent.click(button('설치 파일 선택'));
    fireEvent.click(await screen.findByRole('button', { name: '설치' }));
    let dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(
      '설치된 카카오톡과 서명이 달라 덮어 설치할 수 없습니다.'
    );
    expect(dialog.textContent).toContain(
      "카카오톡을 삭제하고 다시 설치합니다. 카카오톡 데이터가 지워져 다시 로그인해야 합니다. 로그인은 '화면 보기'에서 합니다."
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onInstalled).not.toHaveBeenCalled();

    fireEvent.click(button('설치'));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '계속' }));
    await waitFor(() => expect(onInstalled).toHaveBeenCalledTimes(1));
    expect(onInstalled.mock.calls[0]![0].result).toBe('reinstalled');
    expect(
      client.calls
        .filter((c) => c.method === 'runtime.installKakaoTalk')
        .map((c) => c.params)
    ).toEqual([
      { files: ['g1'], reinstall: false },
      { files: ['g1'], reinstall: false },
      { files: ['g1'], reinstall: true },
    ]);
  });

  it('다른 파일 선택: 새 계획으로 바꾸고, 확인 중 오류는 그 자리에', async () => {
    let n = 0;
    const { pick } = mount({
      'runtime.inspectKakaoTalk': () => {
        n += 1;
        if (n === 2)
          throw new Error('이 파일은 암호화되어 있어 설치할 수 없습니다.');
        return kakaoPlan({ format: n === 1 ? 'xapk' : 'zip', parts: ['a'] });
      },
    });
    fireEvent.click(button('설치 파일 선택'));
    expect(await screen.findByText(/XAPK · APK 1개/)).toBeTruthy();
    fireEvent.click(button('다른 파일 선택'));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '암호화되어 있어'
    );
    expect(screen.queryByTestId('kakao-plan')).toBeNull();
    fireEvent.click(button('설치 파일 선택'));
    expect(await screen.findByText(/묶음 파일\(zip\) · APK 1개/)).toBeTruthy();
    expect(pick).toHaveBeenCalledTimes(3);
  });
});

describe('설정의 카카오톡', () => {
  function settings(handlers: Handlers, withPick = true) {
    const client = fakeClient(happyHandlers(handlers));
    render(
      <SettingsScreen
        client={client}
        theme="system"
        onTheme={vi.fn()}
        store={{ getItem: () => null, setItem: vi.fn() }}
        pick={withPick ? async () => ({ grants: ['g'] }) : undefined}
      />
    );
    return client;
  }

  it('파일 선택 창이 없으면(앱 밖) 칸을 그리지 않는다', () => {
    settings({}, false);
    expect(screen.queryByRole('region', { name: '카카오톡' })).toBeNull();
  });

  it('설치·다시 설치를 마치면 결과를 보인다', async () => {
    for (const [result, text] of [
      ['installed', '카카오톡 26.10.0 버전을 설치했습니다.'],
      [
        'reinstalled',
        "카카오톡을 다시 설치했습니다. '화면 보기'에서 다시 로그인하세요.",
      ],
    ] as const) {
      settings({
        'runtime.inspectKakaoTalk': () => kakaoPlan(),
        'runtime.installKakaoTalk': () => kakaoInstalled(INSTALLED, result),
      });
      const region = screen.getByRole('region', { name: '카카오톡' });
      fireEvent.click(
        within(region).getByRole('button', { name: '설치 파일 선택' })
      );
      fireEvent.click(
        await within(region).findByRole('button', { name: '설치' })
      );
      expect((await within(region).findByRole('status')).textContent).toBe(
        text
      );
      cleanup();
    }
  });
});
