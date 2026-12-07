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
import {
  absentStatus,
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  PROBE,
  status,
} from './fake-client.ts';
import { a11yText } from '../a11y-text.ts';
import { completeSetup, deferredRun, Home } from './home-harness.tsx';

// 아래 묶음은 처음 설정을 마친 홈을 본다. 설정 전의 홈은 "홈 — 처음 설정 진행" 묶음이 본다
beforeEach(completeSetup);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
});

const tag = (testId: string) => screen.getByTestId(testId);

describe('홈 — 정상', () => {
  it('네 칸의 상태 태그가 표의 색과 같다 (주황 없음)', async () => {
    const client = fakeClient(happyHandlers());
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    expect(tag('kpi-android').className).toBe('dj-tag dj-tag-good');
    expect(tag('kpi-kakao').textContent).toBe('로그인됨');
    expect(tag('kpi-kakao').className).toBe('dj-tag dj-tag-good');
    expect(tag('kpi-iris').textContent).toBe('연결됨');
    await waitFor(() => expect(tag('kpi-bot').textContent).toBe('실행 중'));
    expect(tag('kpi-bot').className).toBe('dj-tag dj-tag-good');
    expect(document.querySelector('[class*="accent"]')).toBeNull();
    // 아래 줄: 드라이버 · 가속, 카카오톡 판, Iris-EX 판 · 감지 방식, 프로젝트
    await screen.findByText('vm · kvm');
    expect(screen.getByText('26.10.0')).toBeTruthy();
    expect(screen.getByText('0.1.0 · 감지 방식 inotify')).toBeTruthy();
    expect(screen.getByText('프로젝트 막내봇')).toBeTruthy();
    expect(
      screen.getByText('개발 중인 시제품입니다. 실제 운영에는 사용하지 마세요.')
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
    render(<Home client={fakeClient(happyHandlers())} />);
    const table = await screen.findByRole('table', { name: 'Iris-EX 연결' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1] as HTMLElement).getByText('연결됨').className).toBe(
      'dj-tag dj-tag-good'
    );
    expect(within(rows[1] as HTMLElement).getByText('400000001')).toBeTruthy();
    expect(
      within(rows[2] as HTMLElement).getByText('인증서 불일치').className
    ).toBe('dj-tag dj-tag-bad');
    expect(within(rows[2] as HTMLElement).getByText('—')).toBeTruthy();
    const checks = await screen.findByRole('list', { name: '점검 결과' });
    // 고른 방식(vm)의 줄만
    expect(within(checks).getAllByRole('listitem')).toHaveLength(2);
    // 점검 결과는 글자 대신 아이콘 + 색. 뜻은 이름(aria-label)과 툴팁으로 남는다
    const warn = within(checks).getByRole('img', { name: '주의' });
    expect(warn.className).toBe('dj-icon dj-icon-warn');
    expect(warn.getAttribute('title')).toBe('주의');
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
    render(<Home client={client} />);
    const checks = await screen.findByRole('list', { name: '점검 결과' });
    expect(within(checks).getByText('direct ·')).toBeTruthy();
    // 고른 방식이 없으므로 가속도 없다
    expect(await screen.findByText('vm')).toBeTruthy();
  });

  it('점검이 늦게 오면 가속 없이 방식 이름만', async () => {
    const probe = deferred<typeof PROBE>();
    render(
      <Home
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
      <Home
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
      <Home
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
    render(<Home client={fakeClient(happyHandlers())} />);
    await waitFor(() => expect(tag('updated').textContent).toBe('0초 전 갱신'));
    // 글이 보여도 1초 타이머를 거는 effect 는 아직일 수 있다(느린 CI) — 남은 effect 를 먼저 끝낸 뒤 시간을 보낸다
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(tag('updated').textContent).toMatch(/^[34]초 전 갱신$/);
  });

  it('상태가 바뀌면(이벤트) 칸이 바뀐다', async () => {
    const client = fakeClient(happyHandlers());
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-bot').textContent).toBe('실행 중'));
    act(() => {
      client.emit('runtime.statusChanged', status({ phase: 'stopping' }));
      client.emit('bot.statusChanged', {
        state: 'crashed',
        restartPending: false,
        exitCode: 1,
      });
    });
    expect(tag('kpi-android').textContent).toBe('중지 중');
    expect(tag('kpi-bot').className).toBe('dj-tag dj-tag-bad');
  });

  it('"다시 점검"은 상태·연결·점검·왕복을 다시 부른다', async () => {
    const client = fakeClient(happyHandlers());
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    fireEvent.click(screen.getByRole('button', { name: '다시 점검' }));
    await waitFor(() => expect(client.count('runtime.status')).toBe(2));
    expect(client.count('iris.connections')).toBe(2);
    expect(client.count('runtime.probe')).toBe(2);
    expect(client.count('app.ping')).toBe(2);
  });
});

describe('홈 — 초기 설정 계속', () => {
  it('안드로이드는 준비됐지만 카카오톡 로그인이 남았으면 "초기 설정 계속"', async () => {
    render(
      <Home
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
      await screen.findByRole('button', { name: '초기 설정 계속' })
    );
    expect(
      await screen.findByRole('heading', { name: '초기 설정' })
    ).toBeTruthy();
    expect(
      await screen.findByRole('heading', { name: '카카오톡 설치' })
    ).toBeTruthy();
  });

  it('로그인까지 끝났으면 보이지 않는다', async () => {
    render(<Home client={fakeClient(happyHandlers())} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    expect(screen.queryByRole('button', { name: '초기 설정 계속' })).toBeNull();
  });

  it('이벤트로 받은 새 상태를 늦게 온 옛 답이 덮지 않는다', async () => {
    const late = deferred<ReturnType<typeof status>>();
    const client = fakeClient(
      happyHandlers({ 'runtime.status': () => late.promise })
    );
    render(<Home client={client} />);
    // 홈과 활동 기록이 하나씩
    await waitFor(() =>
      expect(client.subscribers('runtime.statusChanged')).toBe(2)
    );
    act(() =>
      client.emit('runtime.statusChanged', status({ phase: 'stopping' }))
    );
    await act(async () => {
      late.resolve(status());
      await late.promise;
    });
    expect(tag('kpi-android').textContent).toBe('중지 중');
  });
});

describe('홈 — 켜기·끄기', () => {
  it('켜져 있으면 "안드로이드 중지"가 runtime.down을 부른다', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.down': () =>
          status({ phase: 'stopped', android: { booted: false } }),
      })
    );
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    fireEvent.click(screen.getByRole('button', { name: '안드로이드 중지' }));
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('중지됨'));
    const up = screen.getByRole('button', { name: '안드로이드 시작' });
    expect((up as HTMLButtonElement).disabled).toBe(false);
  });

  it('꺼져 있으면 "안드로이드 시작"이 runtime.up, 실패하면 그 자리에 오류', async () => {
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
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('오류'));
    expect(tag('kpi-android').className).toBe('dj-tag dj-tag-bad');
    expect(screen.getByText('부팅 시간 초과')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '안드로이드 시작' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      '켜지 못했습니다.'
    );
  });

  it('켜는 중에는 단추를 누를 수 없다', async () => {
    render(
      <Home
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
          name: '안드로이드 시작',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe('홈 — 빈 · 불러오는 중 · 오류', () => {
  it('아직 준비 전이면 빈 상태와 "초기 설정 시작" 하나, 누르면 설정 마법사', async () => {
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () => absentStatus(),
        'iris.connections': () => ({ connections: [] }),
      })
    );
    render(<Home client={client} />);
    const empty = await screen.findByRole('region', {
      name: '안드로이드가 아직 준비되지 않았습니다',
    });
    expect(screen.queryByTestId('kpi-android')).toBeNull();
    fireEvent.click(
      within(empty).getByRole('button', { name: '초기 설정 시작' })
    );
    expect(
      await screen.findByRole('heading', { name: '초기 설정' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '나중에 하기' }));
    expect(await screen.findByRole('heading', { name: '홈' })).toBeTruthy();
    // 위 막대의 단추로도 연다
    await screen.findByRole('region', {
      name: '안드로이드가 아직 준비되지 않았습니다',
    });
    const [top] = screen.getAllByRole('button', { name: '초기 설정 시작' });
    fireEvent.click(top as HTMLElement);
    expect(
      await screen.findByRole('heading', { name: '초기 설정' })
    ).toBeTruthy();
  });

  it('준비 전이어도 다른 곳의 Iris에 연결되어 있으면 빈 상태가 아니다', async () => {
    render(
      <Home
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => absentStatus() })
        )}
      />
    );
    await waitFor(() =>
      expect(tag('kpi-android').textContent).toBe('준비 안 됨')
    );
    expect(tag('kpi-kakao').textContent).toBe('미설치');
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
    render(<Home client={client} />);
    await waitFor(() =>
      expect(tag('kpi-kakao').textContent).toBe('로그인 필요')
    );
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
    expect(tag('kpi-kakao').textContent).toBe('확인 불가');
    expect(tag('kpi-kakao').className).toBe('dj-tag');
  });

  it('불러오는 중에는 실제 배치와 같은 자리 표시 (0.3초 늦게 나타나는 것은 SkelGroup의 몫)', async () => {
    const slow = deferred<ReturnType<typeof status>>();
    render(
      <Home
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
    expect(tag('kpi-android').textContent).toBe('실행 중');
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
    render(<Home client={client} />);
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
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
  });

  it('이 판의 백엔드에 아직 없는 기능은 오류가 아니라 안내로 (백엔드 자리 표시 영역)', async () => {
    // 처리기가 하나도 없는 백엔드 — 지금의 main
    render(<Home client={fakeClient({})} />);
    const notes = await screen.findAllByText(
      '이 버전에서는 아직 지원하지 않는 기능입니다.'
    );
    expect(notes.length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      (
        screen.getByRole('button', {
          name: '초기 설정 시작',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('봇: 프로젝트가 없거나, 목록·상태를 읽지 못하면 글로만', async () => {
    const none = fakeClient(
      happyHandlers({ 'studio.projects': () => ({ projects: [] }) })
    );
    const first = render(<Home client={none} />);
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
    const second = render(<Home client={failing} />);
    expect(await screen.findByText('확인 불가')).toBeTruthy();
    second.unmount();

    const botFails = fakeClient(
      happyHandlers({
        'bot.status': () => {
          throw new FakeRpcError('internal', 'x');
        },
      })
    );
    render(<Home client={botFails} />);
    expect(await screen.findByText('확인 불가')).toBeTruthy();
  });

  it('백엔드와 이어지기 전에는 기다린다는 안내만, 앱 밖이면 그렇게', () => {
    const first = render(<Home client={undefined} />);
    expect(screen.getByRole('status').textContent).toBe(
      '백엔드에 연결하는 중입니다.'
    );
    expect(
      (screen.getByRole('button', { name: '다시 점검' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    first.unmount();
    render(<Home client={undefined} unavailable />);
    expect(screen.getByRole('status').textContent).toBe(
      '이 화면은 Iris-Box 앱에서 열어야 백엔드에 연결됩니다.'
    );
  });

  it('설정 전에 백엔드와 끊겨 있으면 저장한 진행은 그대로 보이고 단추만 꺼진다', () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    render(<Home client={undefined} setupRun={deferredRun()} />);
    const region = screen.getByRole('region', {
      name: '초기 설정이 아직 완료되지 않았습니다',
    });
    expect(
      (
        within(region).getByRole('button', {
          name: '03 파일 다운로드부터 계속',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });
});

describe('홈 — 활동 기록', () => {
  const at = (day: number, h: number, m: number, sec: number) =>
    new Date(2026, 11, day, h, m, sec).getTime();
  const rows = () =>
    within(screen.getByRole('list', { name: '활동 기록' }))
      .getAllByRole('listitem')
      .map((li) => [
        li.querySelector('.dj-num')?.textContent,
        li.lastChild?.textContent,
      ]);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: at(7, 15, 0, 0) });
  });

  it('시각과 함께 새 것이 위로 — 늦게 도착한 옛 로그 줄도 제 시각 자리에, 다른 날이면 날짜까지', async () => {
    const client = fakeClient(happyHandlers());
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-bot').textContent).toBe('실행 중'));
    expect(screen.getByText('아직 기록이 없습니다.')).toBeTruthy();
    act(() => {
      vi.setSystemTime(at(7, 14, 0, 1));
      client.emit('runtime.statusChanged', status({ phase: 'stopping' }));
      vi.setSystemTime(at(7, 14, 0, 2));
      client.emit('runtime.progress', {
        step: 'up',
        message: '부팅 기다리는 중',
      });
      client.emit('app.log', {
        timeMs: at(7, 14, 0, 3),
        level: 'info',
        source: 'x',
        message: '조용한 줄',
      });
      client.emit('app.log', {
        timeMs: at(7, 14, 0, 9),
        level: 'warn',
        source: 'x',
        message: '<b>경고</b>',
      });
      // 화면에 늦게 온, 더 이른 시각의 줄 (어제)
      client.emit('app.log', {
        timeMs: at(6, 23, 59, 58),
        level: 'error',
        source: 'x',
        message: '어제의 오류',
      });
    });
    expect(rows()).toEqual([
      ['14:00:09', '<b>경고</b>'],
      ['14:00:02', '부팅 기다리는 중'],
      ['14:00:01', '안드로이드 중지 중'],
      ['2026-12-06 23:59:58', '어제의 오류'],
    ]);
    // 줄 앞의 상태 아이콘: 경고는 주의, 오류는 오류, 상태가 없는 진행 알림 · 중지 중은 빈 칸
    expect(
      within(screen.getByRole('list', { name: '활동 기록' }))
        .getAllByRole('listitem')
        .map(
          (li) =>
            li.querySelector('[role="img"]')?.getAttribute('aria-label') ?? ''
        )
    ).toEqual(['주의', '', '', '오류']);
    // HTML 로 해석하지 않는다
    expect(
      screen.getByRole('list', { name: '활동 기록' }).querySelector('b')
    ).toBeNull();
    expect(
      screen.getByText(
        '최신 기록이 맨 위에 표시됩니다. 최근 100줄까지 이 컴퓨터에 보관합니다.'
      )
    ).toBeTruthy();
  });

  it('길면 칸 안에서 넘기고(키보드로도 닿게), 100줄까지만 남긴다, 잇달아 같은 진행은 한 줄', async () => {
    const client = fakeClient(happyHandlers());
    render(<Home client={client} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    act(() => {
      for (let i = 0; i < 120; i += 1) {
        vi.setSystemTime(at(7, 14, 0, 0) + i * 1000);
        client.emit('runtime.progress', { step: 'up', message: `줄 ${i}` });
        client.emit('runtime.progress', { step: 'up', message: `줄 ${i}` });
      }
    });
    const list = screen.getByRole('list', { name: '활동 기록' });
    expect(list.className).toContain('dj-scroll-list');
    expect(list.getAttribute('tabindex')).toBe('0');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(100);
    expect(items[0]?.lastChild?.textContent).toBe('줄 119');
    expect(items[99]?.lastChild?.textContent).toBe('줄 20');
  });

  it('홈을 떠났다 오거나, 백엔드와 다시 이어지거나, 같은 로그 줄을 다시 받아도 그대로', async () => {
    const first = fakeClient(happyHandlers());
    const line = {
      timeMs: at(7, 14, 30, 0),
      level: 'error' as const,
      source: 'runtime',
      message: '부팅 시간 초과',
    };
    const view = render(<Home client={first} />);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    act(() => first.emit('app.log', line));
    expect(rows()).toEqual([['14:30:00', '부팅 시간 초과']]);

    // 백엔드가 다시 뜨는 동안(연결 없음)에도 기록은 보인다
    view.rerender(<Home client={undefined} />);
    expect(rows()).toEqual([['14:30:00', '부팅 시간 초과']]);

    // 새 연결: 백엔드는 구독하면 최근 로그 줄을 다시 보낸다 — 한 번만 남긴다
    const second = fakeClient(happyHandlers());
    view.rerender(<Home client={second} />);
    await waitFor(() => expect(second.subscribers('app.log')).toBe(1));
    expect(first.subscribers('app.log')).toBe(0);
    act(() => {
      second.emit('app.log', line);
      vi.setSystemTime(at(7, 14, 31, 0));
      second.emit('runtime.statusChanged', status());
    });
    expect(rows()).toEqual([
      ['14:31:00', '안드로이드 실행 중'],
      ['14:30:00', '부팅 시간 초과'],
    ]);

    // 화면이 사라졌다가 다시 그려져도 (다른 메뉴 → 홈, 앱을 다시 엶)
    view.unmount();
    render(<Home client={fakeClient(happyHandlers())} />);
    expect(rows()).toEqual([
      ['14:31:00', '안드로이드 실행 중'],
      ['14:30:00', '부팅 시간 초과'],
    ]);
  });

  it('"전체 로그 보기"는 로그 화면으로, 갈 곳이 없으면 단추도 없다', async () => {
    const onOpenLogs = vi.fn();
    const view = render(
      <Home client={fakeClient(happyHandlers())} onOpenLogs={onOpenLogs} />
    );
    fireEvent.click(screen.getByRole('button', { name: '전체 로그 보기' }));
    expect(onOpenLogs).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<Home client={fakeClient(happyHandlers())} />);
    expect(screen.queryByRole('button', { name: '전체 로그 보기' })).toBeNull();
  });
});

describe('홈 — 처음 설정 진행', () => {
  beforeEach(() => window.localStorage.clear());

  const progress = () =>
    screen.findByRole('region', {
      name: '초기 설정이 아직 완료되지 않았습니다',
    });
  const stepRows = (region: HTMLElement) =>
    within(within(region).getByRole('list', { name: '설정 단계' }))
      .getAllByRole('listitem')
      .map((li) => a11yText(li));

  it('처음 열면 홈 대신 마법사 1단계, "나중에 하기"를 누르면 7단계와 "초기 설정 시작" 하나', async () => {
    render(
      <Home
        client={fakeClient(
          happyHandlers({
            'runtime.status': () => absentStatus(),
            'iris.connections': () => ({ connections: [] }),
          })
        )}
      />
    );
    // 홈(실행 상태·진행 카드)은 먼저 보이지 않는다
    await screen.findByRole('heading', { name: '시작 전 안내' });
    expect(screen.queryByRole('heading', { name: '홈' })).toBeNull();
    // 끝낸 단계가 없으면 "다시 표시합니다" 안내도 없다
    expect(screen.queryByTestId('setup-restarted')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '나중에 하기' }));
    const region = await progress();
    expect(stepRows(region)).toEqual([
      '진행 중01시작 전 안내',
      '02시스템 점검',
      '03파일 다운로드',
      '04안드로이드 시작',
      '05카카오톡 설치',
      '06로그인',
      '07연결 확인',
    ]);
    expect(
      within(region).getByText(
        '7단계 중 0단계를 완료했습니다. 모든 단계를 완료하면 홈에 실행 상태가 표시됩니다.'
      )
    ).toBeTruthy();
    // 다음에 할 일 하나: 위 막대에 켜기·끄기 단추가 없다
    expect(
      screen.getAllByRole('button', { name: '초기 설정 시작' })
    ).toHaveLength(1);
    expect(
      screen.queryByRole('button', { name: /안드로이드 (켜기|끄기)/ })
    ).toBeNull();
    expect(screen.queryByTestId('kpi-android')).toBeNull();
    // 활동 기록은 설정 전에도 보인다
    expect(screen.getByRole('region', { name: '활동 기록' })).toBeTruthy();

    fireEvent.click(
      within(region).getByRole('button', { name: '초기 설정 시작' })
    );
    await screen.findByRole('heading', { name: '시작 전 안내' });
    fireEvent.click(
      screen.getByRole('checkbox', { name: /잃어도 되는 계정으로 시작합니다/ })
    );
    fireEvent.click(screen.getByRole('button', { name: '나중에 하기' }));
    // 끝났다고 보지 않는다 — 동의한 1단계만 끝남, 2단계부터 이어 한다
    const again = await progress();
    expect(stepRows(again).slice(0, 2)).toEqual([
      '완료01시작 전 안내',
      '진행 중02시스템 점검',
    ]);
    expect(
      within(again).getByRole('button', {
        name: '02 시스템 점검부터 계속',
      })
    ).toBeTruthy();
    expect(screen.queryByTestId('kpi-android')).toBeNull();
  });

  it('안드로이드·카카오톡·로그인까지 되어 있어도 연결 확인 전이면 홈은 설정이 끝났다고 보지 않는다', async () => {
    // 예전에는 연결이 하나 있거나 안드로이드가 준비 전(absent)이 아니면 곧바로 실행 상태 홈을 보였다
    render(
      <Home client={fakeClient(happyHandlers())} setupRun={deferredRun()} />
    );
    const region = await progress();
    expect(stepRows(region).at(-1)).toBe('진행 중07연결 확인');
    expect(within(region).getAllByRole('img', { name: '완료' })).toHaveLength(
      6
    );
    expect(screen.queryByTestId('kpi-android')).toBeNull();
    expect(screen.queryByRole('region', { name: '연결' })).toBeNull();
    fireEvent.click(
      within(region).getByRole('button', { name: '07 연결 확인부터 계속' })
    );
    expect(
      await screen.findByRole('heading', { name: '연결 확인' })
    ).toBeTruthy();
    // Iris-EX 가 응답하면 7단계가 끝나고, 홈으로 가면 실행 상태
    const finish = (await screen.findByRole('button', {
      name: '홈으로 이동',
    })) as HTMLButtonElement;
    await waitFor(() => expect(finish.disabled).toBe(false));
    fireEvent.click(finish);
    await waitFor(() => expect(tag('kpi-android').textContent).toBe('실행 중'));
    expect(
      screen.queryByRole('region', {
        name: '초기 설정이 아직 완료되지 않았습니다',
      })
    ).toBeNull();
  });

  it('앱을 다시 열면 저장해 둔 단계가 있어도 1단계부터, 같은 실행에서 진행 카드로 다시 열면 다음 단계부터', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    render(
      <Home
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => absentStatus() })
        )}
      />
    );
    // 1단계부터 보이지만 끝낸 단계의 "완료"는 그대로, 다시 하지 않아도 된다는 안내
    await screen.findByRole('heading', { name: '시작 전 안내' });
    const steps = within(screen.getByRole('list', { name: '설정 단계' }))
      .getAllByRole('listitem')
      .map((li) => a11yText(li));
    expect(steps.slice(0, 3)).toEqual([
      '완료01시작 전 안내',
      '완료02시스템 점검',
      '03파일 다운로드',
    ]);
    expect(screen.getByTestId('setup-restarted').textContent).toContain(
      '1단계부터 다시 표시합니다'
    );
    expect(
      (
        screen.getByRole('checkbox', {
          name: /잃어도 되는 계정으로 시작합니다/,
        }) as HTMLInputElement
      ).checked
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '나중에 하기' }));
    const region = await progress();
    fireEvent.click(
      within(region).getByRole('button', { name: '03 파일 다운로드부터 계속' })
    );
    expect(
      await screen.findByRole('heading', { name: '파일 다운로드' })
    ).toBeTruthy();
    expect(screen.queryByTestId('setup-restarted')).toBeNull();
  });

  it('설정 중에 안드로이드가 실행 중이면 진행 카드에서 중지할 수 있다 (첫 부팅 도중 닫은 뒤 등)', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice', 'check'] })
    );
    const client = fakeClient(
      happyHandlers({
        'runtime.status': () =>
          status({
            phase: 'booting',
            android: { booted: false },
            kakaoTalk: { installed: false, loggedIn: false },
          }),
        'runtime.down': () =>
          status({
            phase: 'stopped',
            android: { booted: false },
            kakaoTalk: { installed: false, loggedIn: false },
          }),
      })
    );
    render(<Home client={client} setupRun={deferredRun()} />);
    const region = await progress();
    fireEvent.click(
      within(region).getByRole('button', { name: '안드로이드 중지' })
    );
    await waitFor(() => expect(client.count('runtime.down')).toBe(1));
    await waitFor(() =>
      expect(
        within(region).queryByRole('button', { name: '안드로이드 중지' })
      ).toBeNull()
    );
    expect(
      within(region).getByRole('button', {
        name: '04 안드로이드 시작부터 계속',
      })
    ).toBeTruthy();
  });

  it('기존 Iris에 연결하는 길이면 그 세 단계', async () => {
    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'remote', done: ['notice', 'check'] })
    );
    render(
      <Home
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => absentStatus() })
        )}
        setupRun={deferredRun()}
      />
    );
    const region = await progress();
    expect(stepRows(region)).toEqual([
      '완료01시작 전 안내',
      '완료02시스템 점검',
      '진행 중07기존 Iris에 연결',
    ]);
  });

  it('상태를 읽는 동안은 자리 표시, 읽지 못하면 저장한 것만 보이고 그래도 이어 할 수 있다', async () => {
    const slow = deferred<ReturnType<typeof status>>();
    const view = render(
      <Home
        client={fakeClient(
          happyHandlers({ 'runtime.status': () => slow.promise })
        )}
        setupRun={deferredRun()}
      />
    );
    await screen.findAllByRole('status', { name: '' });
    expect(
      document.querySelector('[aria-busy="true"] .dj-kpi-grid')
    ).toBeNull();
    expect(
      screen.queryByRole('region', {
        name: '초기 설정이 아직 완료되지 않았습니다',
      })
    ).toBeNull();
    view.unmount();

    window.localStorage.setItem(
      'iris-box.setup',
      JSON.stringify({ path: 'local', done: ['notice'] })
    );
    render(
      <Home
        client={fakeClient(
          happyHandlers({
            'runtime.status': () => {
              throw new FakeRpcError('runtime', '상태를 읽지 못했습니다.');
            },
          })
        )}
        setupRun={deferredRun()}
      />
    );
    const region = await progress();
    expect(stepRows(region)[0]).toBe('완료01시작 전 안내');
    // 상태를 읽지 못해도 이어 할 수 있다 (예: 쓸 수 있는 실행 방식이 없음 — 2단계 점검이 해결 방법을 알려 준다)
    const resume = within(region).getByRole('button', {
      name: '02 시스템 점검부터 계속',
    }) as HTMLButtonElement;
    expect(resume.disabled).toBe(false);
    fireEvent.click(resume);
    expect(
      await screen.findByRole('heading', { name: '시스템 점검' })
    ).toBeTruthy();
  });
});
