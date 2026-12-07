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
import { HomeScreen } from '../../../src/renderer/runtime/index.ts';
import {
  absentStatus,
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  PROBE,
  status,
} from './fake-client.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tag = (testId: string) => screen.getByTestId(testId);

describe('홈 — 정상', () => {
  it('네 칸의 상태 태그가 표의 색과 같다 (주황 없음)', async () => {
    const client = fakeClient(happyHandlers());
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
    expect(tag('kpi-android').className).toBe('dj-tag dj-tag-good');
    expect(tag('kpi-kakao').textContent).toBe('로그인됨');
    expect(tag('kpi-kakao').className).toBe('dj-tag dj-tag-good');
    expect(tag('kpi-iris').textContent).toBe('응답함');
    await waitFor(() => expect(tag('kpi-bot').textContent).toBe('실행 중'));
    expect(tag('kpi-bot').className).toBe('dj-tag dj-tag-good');
    expect(document.querySelector('[class*="accent"]')).toBeNull();
    // 아래 줄: 드라이버 · 가속, 카카오톡 판, Iris-EX 판 · 감지 방식, 프로젝트
    await screen.findByText('vm · kvm');
    expect(screen.getByText('26.10.0')).toBeTruthy();
    expect(screen.getByText('0.1.0 · 감지 방식 inotify')).toBeTruthy();
    expect(screen.getByText('프로젝트 막내봇')).toBeTruthy();
    expect(
      screen.getByText('설계 단계의 앱입니다. 운영에 쓰지 마세요.')
    ).toBeTruthy();
    expect((await screen.findByTestId('backend-version')).textContent).toBe(
      '0.0.1'
    );
    expect(client.calls).toContainEqual({
      method: 'bot.status',
      params: { projectId: 'p1' },
    });
  });

  it('연결 표와 점검 줄을 보여 준다', async () => {
    render(<HomeScreen client={fakeClient(happyHandlers())} />);
    const table = await screen.findByRole('table', { name: 'Iris-EX 연결' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1] as HTMLElement).getByText('연결됨').className).toBe(
      'dj-tag dj-tag-good'
    );
    expect(within(rows[1] as HTMLElement).getByText('400000001')).toBeTruthy();
    expect(
      within(rows[2] as HTMLElement).getByText('인증서 다름').className
    ).toBe('dj-tag dj-tag-bad');
    expect(within(rows[2] as HTMLElement).getByText('—')).toBeTruthy();
    const checks = await screen.findByRole('list', { name: '점검' });
    // 고른 방식(vm)의 줄만
    expect(within(checks).getAllByRole('listitem')).toHaveLength(2);
    expect(within(checks).getByText('주의').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(within(checks).queryByText('binder 없음')).toBeNull();
  });

  it('쓸 수 있는 방식이 없으면 모든 방식의 점검 줄을 방식 이름과 함께', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.probe': () => ({
          selected: null,
          probes: [
            {
              driver: 'direct',
              usable: false,
              checks: [{ level: 'fail', title: 'binder 없음' }],
            },
            { driver: 'vm', usable: false, checks: [] },
          ],
        }),
      })
    );
    render(<HomeScreen client={client} />);
    const checks = await screen.findByRole('list', { name: '점검' });
    expect(within(checks).getByText('direct ·')).toBeTruthy();
    // 고른 방식이 없으므로 가속도 없다
    expect(await screen.findByText('vm')).toBeTruthy();
  });

  it('점검이 늦게 오면 가속 없이 방식 이름만', async () => {
    const probe = deferred<typeof PROBE>();
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({ 'runtime.probe': () => probe.promise })
        )}
      />
    );
    expect(await screen.findByText('vm')).toBeTruthy();
    await act(async () => {
      probe.resolve(PROBE);
      await probe.promise;
    });
    expect(screen.getByText('vm · kvm')).toBeTruthy();
  });

  it('화면이 사라진 뒤에 온 답과 오류는 버린다', async () => {
    const late = deferred<ReturnType<typeof status>>();
    const view = render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => late.promise })
        )}
      />
    );
    view.unmount();
    await act(async () => {
      late.reject(new FakeRpcError('runtime', '늦은 오류'));
      await late.promise.catch(() => {});
    });
    expect(screen.queryByText('늦은 오류')).toBeNull();
  });

  it('점검 결과가 비었으면 그렇게 적는다', async () => {
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({
            'runtime.probe': () => ({
              selected: 'vm',
              probes: [{ driver: 'vm', usable: true, checks: [] }],
            }),
          })
        )}
      />
    );
    expect(await screen.findByText('점검 결과가 없습니다.')).toBeTruthy();
  });

  it('갱신 뒤 지난 시간을 초 단위로 센다', async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setInterval', 'clearInterval', 'Date'],
    });
    render(<HomeScreen client={fakeClient(happyHandlers())} />);
    await waitFor(() => expect(tag('updated').textContent).toBe('0초 전 갱신'));
    // 글이 보여도 1초 타이머를 거는 effect 는 아직일 수 있다(느린 CI) — 남은 effect 를 먼저 끝낸 뒤 시간을 보낸다
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(tag('updated').textContent).toMatch(/^[34]초 전 갱신$/);
  });

  it('상태가 바뀌면(이벤트) 칸이 바뀌고 최근 활동에 남는다', async () => {
    const client = fakeClient(happyHandlers());
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-bot').textContent).toBe('실행 중'));
    expect(screen.getByText('아직 기록이 없습니다.')).toBeTruthy();
    act(() => {
      client.emit('runtime.statusChanged', status({ phase: 'stopping' }));
      client.emit('runtime.progress', {
        step: 'up',
        message: '부팅 기다리는 중',
      });
      client.emit('app.log', {
        timeMs: 0,
        level: 'info',
        source: 'x',
        message: '조용한 줄',
      });
      client.emit('app.log', {
        timeMs: 0,
        level: 'warn',
        source: 'x',
        message: '<b>경고</b>',
      });
      client.emit('app.log', {
        timeMs: 0,
        level: 'error',
        source: 'x',
        message: '오류 줄',
      });
      client.emit('bot.statusChanged', {
        state: 'crashed',
        restartPending: false,
        exitCode: 1,
      });
    });
    expect(tag('kpi-android').textContent).toBe('끄는 중');
    expect(tag('kpi-bot').className).toBe('dj-tag dj-tag-bad');
    const list = screen.getByRole('list', { name: '최근 활동' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.lastChild?.textContent)).toEqual([
      '오류 줄',
      '<b>경고</b>',
      '부팅 기다리는 중',
      '안드로이드 끄는 중',
    ]);
    // HTML 로 해석하지 않는다
    expect(list.querySelector('b')).toBeNull();
    expect(items[0]?.firstChild?.textContent).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    );
  });

  it('최근 활동은 8줄까지만', async () => {
    const client = fakeClient(happyHandlers());
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
    act(() => {
      for (let i = 0; i < 12; i += 1) {
        client.emit('runtime.progress', { step: 'up', message: `줄 ${i}` });
      }
    });
    const items = within(
      screen.getByRole('list', { name: '최근 활동' })
    ).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    expect(items[0]?.lastChild?.textContent).toBe('줄 11');
  });

  it('"다시 점검"은 상태·연결·점검·왕복을 다시 부른다', async () => {
    const client = fakeClient(happyHandlers());
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
    fireEvent.click(screen.getByRole('button', { name: '다시 점검' }));
    await waitFor(() => expect(client.count('runtime.status')).toBe(2));
    expect(client.count('iris.connections')).toBe(2);
    expect(client.count('runtime.probe')).toBe(2);
    expect(client.count('app.ping')).toBe(2);
  });
});

describe('홈 — 처음 설정 이어 하기', () => {
  it('안드로이드는 준비됐지만 카카오톡 로그인이 남았으면 "처음 설정 이어 하기"', async () => {
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({
            'runtime.status': () =>
              status({ kakaoTalk: { installed: false, loggedIn: false } }),
            'iris.connections': () => ({ connections: [] }),
          })
        )}
      />
    );
    fireEvent.click(
      await screen.findByRole('button', { name: '처음 설정 이어 하기' })
    );
    expect(
      await screen.findByRole('heading', { name: '처음 설정' })
    ).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: '카카오톡 설치' })
    ).toBeTruthy();
  });

  it('로그인까지 끝났으면 보이지 않는다', async () => {
    render(<HomeScreen client={fakeClient(happyHandlers())} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
    expect(
      screen.queryByRole('button', { name: '처음 설정 이어 하기' })
    ).toBeNull();
  });

  it('이벤트로 받은 새 상태를 늦게 온 옛 답이 덮지 않는다', async () => {
    const late = deferred<ReturnType<typeof status>>();
    const client = fakeClient(
      happyHandlers({ 'runtime.status': () => late.promise })
    );
    render(<HomeScreen client={client} />);
    await waitFor(() =>
      expect(client.subscribers('runtime.statusChanged')).toBe(1)
    );
    act(() =>
      client.emit('runtime.statusChanged', status({ phase: 'stopping' }))
    );
    await act(async () => {
      late.resolve(status());
      await late.promise;
    });
    expect(tag('kpi-android').textContent).toBe('끄는 중');
  });
});

describe('홈 — 켜기·끄기', () => {
  it('켜져 있으면 "안드로이드 끄기"가 runtime.down 을 부른다', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.down': () =>
          status({ phase: 'stopped', android: { booted: false } }),
      })
    );
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
    fireEvent.click(screen.getByRole('button', { name: '안드로이드 끄기' }));
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('꺼짐'));
    const up = screen.getByRole('button', { name: '안드로이드 켜기' });
    expect((up as HTMLButtonElement).disabled).toBe(false);
  });

  it('꺼져 있으면 "안드로이드 켜기"가 runtime.up, 실패하면 그 자리에 오류', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () =>
          status({
            phase: 'error',
            message: '부팅 시간 초과',
            android: { booted: false },
          }),
        'runtime.up': () => {
          throw new FakeRpcError('runtime', '켜지 못했습니다.');
        },
      })
    );
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('오류'));
    expect(tag('kpi-android').className).toBe('dj-tag dj-tag-bad');
    expect(screen.getByText('부팅 시간 초과')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '안드로이드 켜기' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '켜지 못했습니다.'
    );
  });

  it('켜는 중에는 단추를 누를 수 없다', async () => {
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({
            'runtime.status': () =>
              status({ phase: 'booting', android: { booted: false } }),
          })
        )}
      />
    );
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('부팅 중'));
    expect(
      (
        screen.getByRole('button', {
          name: '안드로이드 켜기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe('홈 — 빈 · 불러오는 중 · 오류', () => {
  it('아직 준비 전이면 빈 상태와 "처음 설정 시작" 하나, 누르면 설정 마법사', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () => absentStatus(),
        'iris.connections': () => ({ connections: [] }),
      })
    );
    render(<HomeScreen client={client} />);
    const empty = await screen.findByRole('region', {
      name: '아직 안드로이드가 준비되지 않았습니다',
    });
    expect(screen.queryByTestId('kpi-android')).toBeNull();
    fireEvent.click(
      within(empty).getByRole('button', { name: '처음 설정 시작' })
    );
    expect(
      await screen.findByRole('heading', { name: '처음 설정' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '나중에 하기' }));
    expect(await screen.findByRole('heading', { name: '홈' })).toBeTruthy();
    // 위 막대의 단추로도 연다
    await screen.findByRole('region', {
      name: '아직 안드로이드가 준비되지 않았습니다',
    });
    const [top] = screen.getAllByRole('button', { name: '처음 설정 시작' });
    fireEvent.click(top as HTMLElement);
    expect(
      await screen.findByRole('heading', { name: '처음 설정' })
    ).toBeTruthy();
  });

  it('준비 전이어도 다른 곳의 Iris 에 연결되어 있으면 빈 상태가 아니다', async () => {
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => absentStatus() })
        )}
      />
    );
    await waitFor(() =>
      expect(tag('kpi-android').textContent).toBe('준비 안 됨')
    );
    expect(tag('kpi-kakao').textContent).toBe('설치 안 됨');
    expect(tag('kpi-iris').textContent).toBe('응답 없음');
  });

  it('카카오톡 로그인 전 · 알 수 없음, 판이 없는 Iris-EX', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () =>
          status({
            kakaoTalk: { installed: true, loggedIn: false },
            irisEx: { reachable: true, version: '0.2.0' },
          }),
      })
    );
    render(<HomeScreen client={client} />);
    await waitFor(() => expect(tag('kpi-kakao').textContent).toBe('로그인 전'));
    expect(tag('kpi-kakao').className).toBe('dj-tag dj-tag-warn');
    expect(screen.getByText('0.2.0')).toBeTruthy();
    act(() =>
      client.emit(
        'runtime.statusChanged',
        status({
          kakaoTalk: { installed: true, loggedIn: 'unknown' },
          irisEx: { reachable: false },
        })
      )
    );
    expect(tag('kpi-kakao').textContent).toBe('확인 못 함');
    expect(tag('kpi-kakao').className).toBe('dj-tag');
  });

  it('불러오는 중에는 실제 배치와 같은 자리 표시 (0.3초 늦게 나타나는 것은 SkelGroup 의 몫)', async () => {
    const slow = deferred<ReturnType<typeof status>>();
    render(
      <HomeScreen
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => slow.promise })
        )}
      />
    );
    const busy = await screen.findAllByRole('status', { name: '' });
    expect(busy.length).toBeGreaterThan(0);
    expect(
      document.querySelector('[aria-busy="true"] .dj-kpi-grid')
    ).toBeTruthy();
    await act(async () => {
      slow.resolve(status());
      await slow.promise;
    });
    expect(tag('kpi-android').textContent).toBe('켜짐');
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('오류는 그 자리에 빨간 태그 + 한 줄 + 다시 시도', async () => {
    let fail = true;
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () => {
          if (fail)
            throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
          return status();
        },
        'iris.connections': () => {
          throw new FakeRpcError('iris', '연결 목록을 읽지 못했습니다.');
        },
      })
    );
    render(<HomeScreen client={client} />);
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((a) => a.textContent)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('상태를 읽지 못했습니다.'),
        expect.stringContaining('연결 목록을 읽지 못했습니다.'),
      ])
    );
    // 화면 전체를 오류로 바꾸지 않는다
    expect(screen.getByRole('heading', { name: '홈' })).toBeTruthy();
    fail = false;
    const statusAlert = alerts.find((a) =>
      a.textContent?.includes('상태를 읽지')
    ) as HTMLElement;
    fireEvent.click(
      within(statusAlert).getByRole('button', { name: '다시 시도' })
    );
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('켜짐'));
  });

  it('이 판의 백엔드에 아직 없는 기능은 오류가 아니라 안내로 (백엔드 자리 표시 영역)', async () => {
    // 처리기가 하나도 없는 백엔드 — 지금의 main
    render(<HomeScreen client={fakeClient({})} />);
    const notes = await screen.findAllByText(
      '이 판의 백엔드는 아직 이 기능을 처리하지 않습니다.'
    );
    expect(notes.length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: '처음 설정 시작',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('봇: 프로젝트가 없거나, 목록·상태를 읽지 못하면 글로만', async () => {
    const none = fakeClient(
      happyHandlers({ 'studio.projects': () => ({ projects: [] }) })
    );
    const first = render(<HomeScreen client={none} />);
    expect(await screen.findByText('프로젝트 없음')).toBeTruthy();
    expect(none.count('bot.status')).toBe(0);
    first.unmount();

    const failing = fakeClient(
      happyHandlers({
        'studio.projects': () => {
          throw new FakeRpcError('internal', 'x');
        },
      })
    );
    const second = render(<HomeScreen client={failing} />);
    expect(await screen.findByText('알 수 없음')).toBeTruthy();
    second.unmount();

    const botFails = fakeClient(
      happyHandlers({
        'bot.status': () => {
          throw new FakeRpcError('internal', 'x');
        },
      })
    );
    render(<HomeScreen client={botFails} />);
    expect(await screen.findByText('알 수 없음')).toBeTruthy();
  });

  it('백엔드와 이어지기 전에는 기다린다는 안내만, 앱 밖이면 그렇게', () => {
    const first = render(<HomeScreen client={undefined} />);
    expect(screen.getByRole('status').textContent).toBe(
      '백엔드와 연결하는 중입니다.'
    );
    expect(
      (screen.getByRole('button', { name: '다시 점검' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    first.unmount();
    render(<HomeScreen client={undefined} unavailable />);
    expect(screen.getByRole('status').textContent).toBe(
      '이 화면은 Iris-Box 앱 안에서만 백엔드와 연결됩니다.'
    );
  });
});
