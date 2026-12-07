// 봇 프로젝트 만들기·열기와 프로젝트 띠: 빈 화면의 두 단추, 새 봇 만들기 창(이름 → 폴더 이름 → 연결 → 만들 곳 고르기),
// 기존 폴더 열기(Studio 프로젝트가 아니면 백엔드의 한 줄), 봇 켜기·끄기와 설치·멈춤 안내.
import {
  act,
  cleanup,
  render,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CreateProjectDialog,
  folderFromName,
} from '../../../src/renderer/studio/Projects.tsx';
import type { FakeRpc } from './fake-rpc.ts';
import { fakeStudio, project } from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

type Row = { id: string; name: string; dir: string };

/** 목록이 바뀌는 프로젝트 표 (만들기·열기가 더한다) */
function withProjects(
  rows: Row[],
  overrides: Parameters<typeof fakeStudio>[0] = {}
) {
  const list = [...rows];
  const rpc = fakeStudio({
    'studio.projects': () => ({ projects: [...list] }),
    'studio.project': ({ projectId }) => ({
      project: {
        ...project,
        id: projectId,
        name: list.find((p) => p.id === projectId)?.name ?? projectId,
      },
      rooms: { schemaVersion: 1, rooms: {} },
      issues: [],
    }),
    'studio.createProject': ({ name, folder }) => {
      const id = folder === '핑 봇' ? 'bot' : 'made';
      list.push({ id, name, dir: `/docs/Iris-Box/${String(folder)}` });
      return { projectId: id };
    },
    'studio.openProject': () => {
      list.push({ id: 'opened', name: '연 봇', dir: '/docs/opened' });
      return { projectId: 'opened' };
    },
    ...overrides,
  });
  return { rpc, list };
}

const grant = (...grants: string[]) =>
  vi.fn(async (_kind: 'project-dir') => ({ grants }));

const button = (name: string | RegExp) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;

async function openCreate() {
  fireEvent.click(await screen.findByRole('button', { name: '새 봇 만들기' }));
  return screen.findByRole('dialog', { name: '새 봇 만들기' });
}

describe('빈 화면', () => {
  it('앱 밖이면(고르기 창 없음) 까닭을 말하고 두 단추를 끈다', async () => {
    renderStudio('features', withProjects([]).rpc);
    expect(await screen.findByText('아직 봇 프로젝트가 없습니다')).toBeTruthy();
    expect(
      screen.getByText('폴더 선택 창은 앱에서만 열 수 있습니다.')
    ).toBeTruthy();
    expect(button('새 봇 만들기').disabled).toBe(true);
    expect(button('기존 폴더 열기').disabled).toBe(true);
  });

  it('"새 봇 만들기"는 주황 채움 하나, "기존 폴더 열기"는 선 단추', async () => {
    renderStudio('features', withProjects([]).rpc, grant('g'));
    await screen.findByText(/새 봇을 만들거나 기존 봇 폴더를 열어/);
    expect(button('새 봇 만들기').className).toContain('dj-btn-accent');
    expect(button('기존 폴더 열기').className).toContain('dj-btn-line');
  });
});

describe('새 봇 만들기', () => {
  it('이름 → 폴더 이름이 따라오고 → 만들 곳을 고르면 그 아래 새 폴더에 만든 뒤 그 프로젝트로 간다', async () => {
    const { rpc } = withProjects([]);
    const pick = grant('g-docs');
    renderStudio('features', rpc, pick);
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '  핑 봇 ' },
    });
    expect(
      (within(dialog).getByLabelText('폴더 이름') as HTMLInputElement).value
    ).toBe('핑 봇');
    // 연결: 이 컴퓨터가 기본
    await waitFor(() =>
      expect(
        (within(dialog).getByLabelText('연결할 Iris') as HTMLSelectElement)
          .value
      ).toBe('local')
    );
    expect(
      within(dialog).getByText(/문서 › Iris-Box 위치에서 열립니다/)
    ).toBeTruthy();
    expect(within(dialog).getByText(/인터넷에서 다운로드합니다/)).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    await toast('"핑 봇" 봇을 만들었습니다');
    expect(pick).toHaveBeenCalledWith('project-dir');
    expect(rpc.paramsOf('studio.createProject')).toEqual([
      {
        dir: 'g-docs',
        name: '핑 봇',
        connectionProfile: 'local',
        folder: '핑 봇',
      },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    // 기능 화면과 프로젝트 띠
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    expect(within(bar).getByText('핑 봇')).toBeTruthy();
    expect(await screen.findByRole('table')).toBeTruthy();
    await toast(/첫 기능을 만들고/);
  });

  it('이름 없이 누르면 두 칸을 알려 주고 고르기 창을 열지 않는다. 폴더 이름을 고치면 바로 검사한다', async () => {
    const pick = grant('g');
    renderStudio('features', withProjects([]).rpc, pick);
    const dialog = await openCreate();
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
    expect(within(dialog).getByText('봇 이름을 입력해 주세요.')).toBeTruthy();
    expect(
      within(dialog).getByText(/폴더 이름으로 사용할 수 없습니다/)
    ).toBeTruthy();
    expect(pick).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '봇' },
    });
    fireEvent.change(within(dialog).getByLabelText('폴더 이름'), {
      target: { value: 'a/b' },
    });
    expect(
      within(dialog).getByText(/폴더 이름으로 사용할 수 없습니다/)
    ).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    expect(pick).not.toHaveBeenCalled();
    // 고친 폴더 이름은 이름을 바꿔도 그대로
    fireEvent.change(within(dialog).getByLabelText('폴더 이름'), {
      target: { value: 'my-bot' },
    });
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '다른 봇' },
    });
    expect(
      (within(dialog).getByLabelText('폴더 이름') as HTMLInputElement).value
    ).toBe('my-bot');
    expect(
      within(dialog).queryByText(/폴더 이름으로 사용할 수 없습니다/)
    ).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('고르기 창을 닫으면(취소·빈 결과) 아무것도 만들지 않고 창은 그대로', async () => {
    const { rpc } = withProjects([]);
    const pick = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ grants: [] });
    renderStudio('features', rpc, pick);
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '봇' },
    });
    const submit = within(dialog).getByRole('button', {
      name: '위치 선택 후 만들기',
    });
    fireEvent.click(submit);
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((submit as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(submit);
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect((submit as HTMLButtonElement).disabled).toBe(false)
    );
    expect(rpc.paramsOf('studio.createProject')).toEqual([]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toContain(
      '위치를 선택하지 않아 아무것도 만들지 않았습니다'
    );
  });

  it('만드는 동안 단추는 "만드는 중…", 실패하면 백엔드의 한 줄을 창 안에 보여 준다', async () => {
    const wait = deferred<{ projectId: string }>();
    const { rpc } = withProjects([], {
      'studio.createProject': () => wait.promise,
    });
    renderStudio('features', rpc, grant('g'));
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '봇' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    const busy = await within(dialog).findByRole('button', {
      name: '만드는 중…',
    });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    // 만드는 중에는 닫지 않는다 (닫아도 요청은 계속되므로)
    expect(
      (
        within(dialog).getByRole('button', {
          name: '취소',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: '새 봇 만들기' })).toBeTruthy();
    await act(async () =>
      wait.reject(
        new Error(
          '"봇" 폴더가 이미 있습니다. 다른 이름을 적거나 다른 곳을 골라 주세요.'
        )
      )
    );
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('봇을 만들지 못했습니다');
    expect(alert.textContent).toContain('"봇" 폴더가 이미 있습니다');
  });

  it('연결 목록: "이 컴퓨터"가 없으면 앞에 더하고, 다른 연결도 고를 수 있다. 목록을 못 읽어도 이 컴퓨터로', async () => {
    const { rpc } = withProjects([], {
      'iris.connections': () => ({
        connections: [
          {
            profileId: 'home',
            name: '집 Iris',
            kind: 'remote',
            origin: '192.168.0.2:3000',
            state: 'connected',
          },
        ],
      }),
    });
    renderStudio('features', rpc, grant('g'));
    const dialog = await openCreate();
    const select = within(dialog).getByLabelText(
      '연결할 Iris'
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect([...select.options].map((o) => o.textContent)).toEqual([
        '이 컴퓨터',
        '집 Iris',
      ])
    );
    fireEvent.change(select, { target: { value: 'home' } });
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '봇' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    await toast('"봇" 봇을 만들었습니다');
    expect(rpc.paramsOf('studio.createProject')[0]?.connectionProfile).toBe(
      'home'
    );
    cleanup();

    const broken = withProjects([], {
      'iris.connections': () => {
        throw new Error('연결 없음');
      },
    });
    renderStudio('features', broken.rpc, grant('g'));
    const again = await openCreate();
    const only = within(again).getByLabelText(
      '연결할 Iris'
    ) as HTMLSelectElement;
    await waitFor(() =>
      expect(broken.rpc.paramsOf('iris.connections')).toHaveLength(1)
    );
    expect([...only.options].map((o) => o.value)).toEqual(['local']);
  });

  it('고르기 창이 없으면(앱 밖) 만들기를 눌러도 아무것도 부르지 않는다', async () => {
    const rpc = fakeStudio();
    const onCreated = vi.fn();
    render(
      <CreateProjectDialog
        client={rpc}
        pick={undefined}
        onClose={() => {}}
        onCreated={onCreated}
      />
    );
    const dialog = await screen.findByRole('dialog', { name: '새 봇 만들기' });
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '봇' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole('button', {
            name: '위치 선택 후 만들기',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(rpc.paramsOf('studio.createProject')).toEqual([]);
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('폴더 이름의 기본값: 쓸 수 없는 글자를 빼고 앞뒤의 점·빈칸을 뗀다 (60자까지)', () => {
    expect(folderFromName('우리 방: 봇?')).toBe('우리 방 봇');
    expect(folderFromName('..봇.. ')).toBe('봇');
    expect(folderFromName('a/b\\c')).toBe('abc');
    expect(folderFromName('봇\u0001\t이름\u001f')).toBe('봇이름');
    expect(folderFromName('x'.repeat(70))).toHaveLength(60);
    expect(folderFromName('')).toBe('');
  });
});

describe('기존 폴더 열기', () => {
  it('고른 폴더가 Studio 프로젝트면 목록에 더하고 그 프로젝트로 간다', async () => {
    const { rpc } = withProjects([]);
    renderStudio('features', rpc, grant('g-open'));
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 폴더 열기' })
    );
    await toast('프로젝트를 열었습니다');
    expect(rpc.paramsOf('studio.openProject')).toEqual([{ dir: 'g-open' }]);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    expect(within(bar).getByText('연 봇')).toBeTruthy();
  });

  it('아니면 백엔드의 한 줄을 알림으로. 여는 동안은 "여는 중…", 취소하면 아무것도 하지 않는다', async () => {
    const wait = deferred<{ projectId: string }>();
    const { rpc } = withProjects([], {
      'studio.openProject': () => wait.promise,
    });
    const pick = vi
      .fn()
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValue({ grants: ['g'] });
    renderStudio('features', rpc, pick);
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 폴더 열기' })
    );
    await waitFor(() => expect(pick).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button('기존 폴더 열기').disabled).toBe(false));
    expect(rpc.paramsOf('studio.openProject')).toEqual([]);
    fireEvent.click(button('기존 폴더 열기'));
    expect(
      (await screen.findByRole('button', { name: '여는 중…' })).getAttribute(
        'aria-busy'
      )
    ).toBe('true');
    await act(async () =>
      wait.reject(
        new Error(
          '고른 폴더는 Iris-Box 봇 프로젝트가 아닙니다. 안에 studio 폴더(studio/project.json)가 있는 프로젝트 폴더를 골라 주세요.'
        )
      )
    );
    await toast('폴더를 열지 못했습니다');
    await toast(/Iris-Box 봇 프로젝트가 아닙니다/);
    expect(screen.getByText('아직 봇 프로젝트가 없습니다')).toBeTruthy();
  });

  it('오류에 글이 없으면 기본 문장', async () => {
    const { rpc } = withProjects([], {
      'studio.openProject': () => {
        throw new Error('');
      },
    });
    renderStudio('features', rpc, grant('g'));
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 폴더 열기' })
    );
    await toast('불러오지 못했습니다.');
  });
});

describe('프로젝트 띠', () => {
  const rows: Row[] = [
    { id: 'p1', name: '막내봇', dir: '/p/1' },
    { id: 'p2', name: '둘째', dir: '/p/2' },
  ];

  it('하나면 이름, 여럿이면 고르기. 띠에서도 만들기·열기 (앱 밖이면 꺼짐)', async () => {
    const { rpc } = withProjects(rows.slice(0, 1));
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    expect(within(bar).getByText('막내봇')).toBeTruthy();
    expect(
      (
        within(bar).getByRole('button', {
          name: '새 봇 만들기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(
      (
        within(bar).getByRole('button', {
          name: '폴더 열기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    cleanup();

    const many = withProjects(rows);
    renderStudio('features', many.rpc, grant('g'));
    const select = (await screen.findByLabelText(
      '프로젝트'
    )) as HTMLSelectElement;
    expect(select.value).toBe('p1');
    fireEvent.change(select, { target: { value: 'p2' } });
    await waitFor(() =>
      expect(many.rpc.paramsOf('studio.project').at(-1)).toEqual({
        projectId: 'p2',
      })
    );
    const bar2 = await screen.findByRole('region', { name: '봇 프로젝트' });
    fireEvent.click(within(bar2).getByRole('button', { name: '새 봇 만들기' }));
    expect(
      await screen.findByRole('dialog', { name: '새 봇 만들기' })
    ).toBeTruthy();
  });

  it('꺼져 있으면 "봇 시작"(허용 주소 문을 지나) → 켜짐, 켜져 있으면 "봇 중지"', async () => {
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
    });
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar).findByText('중지됨');
    fireEvent.click(within(bar).getByRole('button', { name: '봇 시작' }));
    await within(bar).findByText('실행 중');
    expect(rpc.paramsOf('bot.start')).toEqual([{ projectId: 'p1' }]);
    fireEvent.click(within(bar).getByRole('button', { name: '봇 중지' }));
    await within(bar).findByText('중지 중');
    expect(rpc.paramsOf('bot.stop')).toEqual([{ projectId: 'p1' }]);
    expect(
      (
        within(bar).getByRole('button', {
          name: '봇 중지',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('허용 주소를 확인하지 않았으면 켜지 않는다 (상태 그대로)', async () => {
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'studio.project': () => ({
        project,
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
        allowedHostsAcknowledged: false,
      }),
    });
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar).findByText('중지됨');
    fireEvent.click(within(bar).getByRole('button', { name: '봇 시작' }));
    await toast(/허용 주소/);
    expect(rpc.paramsOf('bot.start')).toEqual([]);
    expect(within(bar).getByText('중지됨')).toBeTruthy();
  });

  it('켜기·끄기에 실패하면 알림', async () => {
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => ({ state: 'stopped', restartPending: false }),
      'bot.start': () => {
        throw new Error('접속 정보 "local"를 찾을 수 없습니다.');
      },
    });
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar).findByText('중지됨');
    fireEvent.click(within(bar).getByRole('button', { name: '봇 시작' }));
    await toast('봇을 시작하지 못했습니다');
    await toast(/접속 정보 "local"/);
    cleanup();

    const stopFails = withProjects(rows.slice(0, 1), {
      'bot.stop': () => {
        throw new Error('');
      },
    });
    renderStudio('features', stopFails.rpc);
    const bar2 = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar2).findByText('실행 중');
    fireEvent.click(within(bar2).getByRole('button', { name: '봇 중지' }));
    await toast('봇을 중지하지 못했습니다');
  });

  it('처음 켤 때: 설치 중이면 무엇을 하는지 + 로그의 마지막 줄, 빌드 중이면 그 안내 (기능 화면에서만)', async () => {
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => ({ state: 'installing', restartPending: false }),
    });
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    const status = await within(bar).findByRole('status');
    expect(status.textContent).toContain(
      '처음 한 번, 필요한 구성 요소를 다운로드해 설치하는 중입니다'
    );
    expect(within(bar).getByText('설치 중')).toBeTruthy();
    await waitFor(() => expect(rpc.listeners('bot.log')).toBe(1));
    act(() =>
      rpc.emit('bot.log', {
        timeMs: 0,
        stream: 'stdout',
        line: 'added 194 packages in 4s',
      })
    );
    expect(within(bar).getByLabelText('마지막 로그').textContent).toBe(
      'added 194 packages in 4s'
    );
    act(() =>
      rpc.emit('bot.statusChanged', {
        state: 'starting',
        restartPending: false,
      })
    );
    expect(within(bar).getByRole('status').textContent).toContain(
      '코드를 빌드하고 봇을 시작하는 중입니다'
    );
    cleanup();

    renderStudio(
      'logs',
      withProjects(rows.slice(0, 1), {
        'bot.status': () => ({ state: 'installing', restartPending: false }),
      }).rpc
    );
    const logsBar = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(logsBar).findByText('설치 중');
    expect(within(logsBar).queryByRole('status')).toBeNull();
  });

  it('멈추면 백엔드의 한 줄 + 다시 해 볼 일 + 로그 보기', async () => {
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => ({
        state: 'crashed',
        exitCode: 1,
        lastError: '의존성을 설치하지 못했습니다. npm error network',
        restartPending: false,
      }),
    });
    const { navigate } = renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    const alert = await within(bar).findByRole('alert');
    expect(alert.textContent).toContain(
      '의존성을 설치하지 못했습니다. npm error network'
    );
    expect(alert.textContent).toContain('인터넷 연결을 확인한 뒤');
    fireEvent.click(within(alert).getByRole('button', { name: '로그 보기' }));
    expect(navigate).toHaveBeenCalledWith('logs');
    expect(within(bar).getByRole('button', { name: '봇 시작' })).toBeTruthy();
    cleanup();

    renderStudio(
      'features',
      withProjects(rows.slice(0, 1), {
        'bot.status': () => ({ state: 'crashed', restartPending: false }),
      }).rpc
    );
    const quiet = await screen.findByRole('region', { name: '봇 프로젝트' });
    expect((await within(quiet).findByRole('alert')).textContent).toContain(
      '비정상 종료'
    );
  });

  it('봇 상태를 아직 모르면 태그 없이 "봇 중지"를 끈다', async () => {
    const wait = deferred<never>();
    const { rpc } = withProjects(rows.slice(0, 1), {
      'bot.status': () => wait.promise,
    });
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    expect(
      (
        within(bar).getByRole('button', {
          name: '봇 중지',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(within(bar).queryByText('실행 중')).toBeNull();
  });
});

/** 만든 뒤 다시 읽는 동안에도 화면이 버틴다 (목록에 아직 없는 프로젝트를 고른 순간) */
describe('다른 화면에서 만들기·열기, 늦은 응답', () => {
  it('샌드박스·로그 화면에서 만들거나 열면 기능 목록 화면으로 간다 (기능 화면이면 그대로)', async () => {
    const { rpc } = withProjects([{ id: 'p1', name: '막내봇', dir: '/p/1' }]);
    const { navigate } = renderStudio('sandbox', rpc, grant('g'));
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    fireEvent.click(within(bar).getByRole('button', { name: '새 봇 만들기' }));
    const dialog = await screen.findByRole('dialog', { name: '새 봇 만들기' });
    fireEvent.change(within(dialog).getByLabelText('봇 이름'), {
      target: { value: '핑 봇' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: '위치 선택 후 만들기' })
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('features'));
    cleanup();

    const other = withProjects([{ id: 'p1', name: '막내봇', dir: '/p/1' }]);
    const logs = renderStudio('logs', other.rpc, grant('g'));
    const bar2 = await screen.findByRole('region', { name: '봇 프로젝트' });
    fireEvent.click(within(bar2).getByRole('button', { name: '폴더 열기' }));
    await waitFor(() => expect(logs.navigate).toHaveBeenCalledWith('features'));
    cleanup();

    const same = withProjects([]);
    const features = renderStudio('features', same.rpc, grant('g'));
    fireEvent.click(
      await screen.findByRole('button', { name: '기존 폴더 열기' })
    );
    await toast(/열었습니다|프로젝트/);
    expect(features.navigate).not.toHaveBeenCalled();
  });

  it('켜기 응답이 오기 전에 다른 프로젝트를 고르면 그 응답은 새 프로젝트의 상태를 덮지 않는다', async () => {
    const start = deferred<{ state: 'running'; restartPending: boolean }>();
    const { rpc } = withProjects(
      [
        { id: 'p1', name: '막내봇', dir: '/p/1' },
        { id: 'p2', name: '둘째', dir: '/p/2' },
      ],
      {
        'bot.status': () => ({ state: 'stopped', restartPending: false }),
        'bot.start': () => start.promise,
      }
    );
    renderStudio('features', rpc);
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar).findByText('중지됨');
    fireEvent.click(within(bar).getByRole('button', { name: '봇 시작' }));
    await waitFor(() =>
      expect(rpc.paramsOf('bot.start')).toEqual([{ projectId: 'p1' }])
    );
    fireEvent.change(screen.getByLabelText('프로젝트'), {
      target: { value: 'p2' },
    });
    await waitFor(() =>
      expect(rpc.paramsOf('bot.status').at(-1)).toEqual({ projectId: 'p2' })
    );
    const bar2 = await screen.findByRole('region', { name: '봇 프로젝트' });
    await within(bar2).findByText('중지됨');
    await act(async () =>
      start.resolve({ state: 'running', restartPending: false })
    );
    expect(within(bar2).queryByText('실행 중')).toBeNull();
    expect(within(bar2).getByText('중지됨')).toBeTruthy();
  });
});

describe('목록을 다시 읽는 사이', () => {
  it('새 프로젝트가 아직 목록에 없으면 첫 프로젝트를 보여 준다', async () => {
    const rows: Row[] = [{ id: 'p1', name: '막내봇', dir: '/p/1' }];
    let calls = 0;
    const gate = deferred<{ projects: Row[] }>();
    const rpc: FakeRpc = fakeStudio({
      'studio.projects': () => {
        calls += 1;
        return calls === 1 ? { projects: rows } : gate.promise;
      },
      'studio.openProject': () => ({ projectId: 'new' }),
    });
    renderStudio('features', rpc, grant('g'));
    const bar = await screen.findByRole('region', { name: '봇 프로젝트' });
    fireEvent.click(within(bar).getByRole('button', { name: '폴더 열기' }));
    await toast('프로젝트를 열었습니다');
    await act(async () =>
      gate.resolve({
        projects: [...rows, { id: 'new', name: '새 봇', dir: '/n' }],
      })
    );
    await waitFor(() =>
      expect(rpc.paramsOf('studio.project').at(-1)).toEqual({
        projectId: 'new',
      })
    );
  });
});
