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
import type { MethodInput } from '@iris-box/contract';
import {
  ackKey,
  ALLOWED_HOSTS_ANCHOR,
  allowedHostsAcknowledged,
  AllowedHostsSection,
} from '../../../src/renderer/runtime/index.ts';
import {
  parsePorts,
  signature,
  widened,
} from '../../../src/renderer/runtime/AllowedHosts.tsx';
import { ALLOWED } from '../../../src/renderer/runtime/copy.ts';
import {
  deferred,
  fakeClient,
  FakeRpcError,
  happyHandlers,
  project,
  type Handlers,
} from './fake-client.ts';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
  };
}

const NAS = { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' };

function section(handlers: Handlers, store = memoryStore()) {
  const client = fakeClient(
    happyHandlers({
      'studio.project': () => ({
        project: project(),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
      }),
      'studio.saveProject': () => ({ issues: [] }),
      ...handlers,
    })
  );
  render(<AllowedHostsSection client={client} store={store} />);
  return { client, store };
}

const table = () => screen.findByRole('table', { name: '허용 주소' });
const button = (name: string) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;

function add(host: string, ports = '', note = '') {
  fireEvent.change(screen.getByLabelText('호스트'), {
    target: { value: host },
  });
  fireEvent.change(screen.getByLabelText('포트'), { target: { value: ports } });
  fireEvent.change(screen.getByLabelText('메모'), { target: { value: note } });
  fireEvent.click(button('추가'));
}

describe('허용 주소', () => {
  it('"설정 → 허용 주소" 로 왔으면 그 자리로 옮기고 포커스를 둔다', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const client = fakeClient(
        happyHandlers({ 'studio.projects': () => ({ projects: [] }) })
      );
      render(<AllowedHostsSection client={client} focus />);
      const anchor = document.getElementById(ALLOWED_HOSTS_ANCHOR);
      expect(scroll).toHaveBeenCalledWith({ block: 'start' });
      expect(document.activeElement).toBe(anchor);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
    await screen.findByText(ALLOWED.noProject);
  });

  it('2.6 의 설명을 위에 두고, 비었으면 공개 주소로만 요청한다고 적는다', async () => {
    section({});
    expect(await table()).toBeTruthy();
    for (const line of ALLOWED.explain)
      expect(screen.getByText(line)).toBeTruthy();
    expect(
      screen.getByText(/HTTP 단계는 공개 주소로만 요청합니다/)
    ).toBeTruthy();
    expect(document.getElementById(ALLOWED_HOSTS_ANCHOR)).toBeTruthy();
    expect(button('저장').disabled).toBe(true);
  });

  it('더하면 확인 창(취소가 기본 포커스)을 거쳐 저장하고, 저장한 목록은 확인한 것으로 남긴다', async () => {
    const { client, store } = section({
      'studio.saveProject': () => ({
        issues: [
          {
            code: 'P001',
            severity: 'warning',
            path: '/network/allowedHosts/1/host',
            message: '`8.8.8.8` 는 공개 주소라 적지 않아도 요청할 수 있습니다.',
          },
          {
            code: 'F001',
            severity: 'error',
            path: '/bot/name',
            message: '다른 곳',
          },
        ],
      }),
    });
    await table();
    add('NAS.home.arpa', '5000', '집 NAS');
    add('8.8.8.8');
    const rows = within(await table()).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      '호스트포트메모지우기',
      'nas.home.arpa5000집 NAS지우기',
      '8.8.8.880, 443 (기본)—지우기',
    ]);
    expect(screen.getByText('저장하지 않은 변경이 있습니다.')).toBeTruthy();
    fireEvent.click(button('저장'));
    const dialog = await screen.findByRole('dialog', {
      name: '이 주소들을 허용할까요?',
    });
    expect(document.activeElement?.textContent).toBe('취소');
    expect(within(dialog).getByText('nas.home.arpa')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    fireEvent.click(button('저장'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: '닫기',
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.count('studio.saveProject')).toBe(0);
    fireEvent.click(button('저장'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: '허용하고 저장',
      })
    );
    expect(await screen.findByRole('status')).toBeTruthy();
    const call = client.calls.find((c) => c.method === 'studio.saveProject')
      ?.params as MethodInput<'studio.saveProject'>;
    expect(call.projectId).toBe('p1');
    expect(call.project.network).toEqual({
      allowedHosts: [
        { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' },
        { host: '8.8.8.8' },
      ],
    });
    // 저장 응답의 P001 은 허용 주소 자리의 것만, 경고는 warn
    const issues = screen.getByRole('list', { name: '허용 주소' });
    expect(within(issues).getAllByRole('listitem')).toHaveLength(1);
    expect(within(issues).getByText('주의').className).toBe(
      'dj-tag dj-tag-warn'
    );
    await waitFor(() =>
      expect(
        allowedHostsAcknowledged(
          store,
          'p1',
          call.project.network!.allowedHosts
        )
      ).toBe(true)
    );
    expect(button('저장').disabled).toBe(true);
  });

  it('지우기만 한 저장은 확인 창 없이, 저장 실패는 그 자리에 오류', async () => {
    let fail = true;
    const store = memoryStore({ [ackKey('p1')]: signature([NAS]) });
    const { client } = section(
      {
        'studio.project': () => ({
          project: project({ network: { allowedHosts: [NAS] } }),
          rooms: { schemaVersion: 1, rooms: {} },
          issues: [
            {
              code: 'P001',
              severity: 'error',
              path: '/network/allowedHosts/0/host',
              message: '읽을 수 없습니다',
            },
          ],
        }),
        'studio.saveProject': () => {
          if (fail)
            throw new FakeRpcError('validation', '저장하지 못했습니다.');
          return { issues: [] };
        },
      },
      store
    );
    await table();
    expect(screen.getByText('오류').className).toBe('dj-tag dj-tag-bad');
    expect(screen.queryByTestId('allowed-ack')).toBeNull();
    fireEvent.click(button('nas.home.arpa 지우기'));
    fireEvent.click(button('저장'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toContain(
      '저장하지 못했습니다.'
    );
    fail = false;
    fireEvent.click(button('저장'));
    await waitFor(() => expect(client.count('studio.saveProject')).toBe(2));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    expect(screen.queryByText('오류')).toBeNull();
  });

  it('처음 여는 프로젝트에 허용 주소가 있으면 목록을 보여 주고 확인을 받는다', async () => {
    const store = memoryStore();
    section(
      {
        'studio.project': () => ({
          project: project({
            network: { allowedHosts: [NAS, { host: '192.168.0.20' }] },
          }),
          rooms: { schemaVersion: 1, rooms: {} },
          issues: [],
        }),
      },
      store
    );
    const ack = await screen.findByTestId('allowed-ack');
    expect(ack.getAttribute('role')).toBe('alert');
    expect(within(ack).getByText('192.168.0.20')).toBeTruthy();
    expect(within(ack).getByText('꼭 확인').className).toBe(
      'dj-tag dj-tag-warn'
    );
    fireEvent.click(
      within(ack).getByRole('button', { name: '이 주소들을 허용합니다' })
    );
    await waitFor(() => expect(screen.queryByTestId('allowed-ack')).toBeNull());
    expect(store.setItem).toHaveBeenCalledWith(
      ackKey('p1'),
      signature([NAS, { host: '192.168.0.20' }])
    );
  });

  it('입력 검사: 이상한 호스트·별표·같은 호스트·이상한 포트, 20개까지', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      host: `10.0.0.${i}`,
    }));
    section({});
    await table();
    add('*.home.arpa');
    expect(screen.getByText(/별표\(\*\)는 받지 않습니다/)).toBeTruthy();
    add('nas', 'x');
    expect(screen.getByText(/1~65535 의 숫자/)).toBeTruthy();
    add('nas', '80');
    add('nas');
    expect(screen.getByText(/이미 있는 호스트입니다/)).toBeTruthy();
    // 같은 호스트를 지우고 메모만 다르게 다시 넣으면 바뀐 것으로 본다
    cleanup();
    const store = memoryStore({ [ackKey('p1')]: signature([NAS]) });
    section(
      {
        'studio.project': () => ({
          project: project({ network: { allowedHosts: [NAS] } }),
          rooms: { schemaVersion: 1, rooms: {} },
          issues: [],
        }),
      },
      store
    );
    await table();
    fireEvent.click(button('nas.home.arpa 지우기'));
    add('nas.home.arpa', '5000', '다른 메모');
    expect(button('저장').disabled).toBe(false);
    cleanup();
    section({
      'studio.project': () => ({
        project: project({ network: { allowedHosts: many } }),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
      }),
    });
    await table();
    expect(
      screen.getByText('허용 주소는 20개까지 적을 수 있습니다.')
    ).toBeTruthy();
    expect(button('추가').disabled).toBe(true);
  });

  it('프로젝트가 없으면 안내, 여럿이면 고른다, 읽는 중·실패', async () => {
    section({ 'studio.projects': () => ({ projects: [] }) });
    expect(await screen.findByText(/아직 봇 프로젝트가 없습니다/)).toBeTruthy();
    cleanup();

    const slow = deferred<never>();
    const { client } = section({
      'studio.projects': () => ({
        projects: [
          { id: 'p1', name: '하나', dir: '/a' },
          { id: 'p2', name: '둘', dir: '/b' },
        ],
      }),
      'studio.project': ({ projectId }) => {
        if (projectId === 'p2') return slow.promise;
        throw new FakeRpcError('studio', '프로젝트를 읽지 못했습니다.');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '프로젝트를 읽지 못했습니다.'
    );
    fireEvent.change(screen.getByLabelText('프로젝트'), {
      target: { value: 'p2' },
    });
    await waitFor(() =>
      expect(client.calls).toContainEqual({
        method: 'studio.project',
        params: { projectId: 'p2' },
      })
    );
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    cleanup();

    const projects = deferred<never>();
    section({ 'studio.projects': () => projects.promise });
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    cleanup();
    section({
      'studio.projects': () => {
        throw new FakeRpcError('studio', '목록을 읽지 못했습니다.');
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      '목록을 읽지 못했습니다.'
    );
    cleanup();
    // 백엔드와 이어지기 전, 기본 저장소(localStorage)
    render(<AllowedHostsSection client={undefined} />);
    expect(screen.queryByRole('table')).toBeNull();
    await act(async () => {});
  });
});

describe('허용 주소 — 저장의 안전', () => {
  it('저장 직전에 프로젝트를 다시 읽어 network 만 바꾼다 (그 사이 다른 곳의 변경을 덮지 않는다)', async () => {
    let reads = 0;
    const store = memoryStore({ [ackKey('p1')]: signature([NAS]) });
    const { client } = section(
      {
        'studio.project': () => {
          reads += 1;
          return {
            project: project({
              name: reads === 1 ? '우리 방 봇' : '이름을 바꾼 봇',
              network: { allowedHosts: [NAS] },
            }),
            rooms: { schemaVersion: 1, rooms: {} },
            issues: [],
          };
        },
      },
      store
    );
    await table();
    fireEvent.click(button('nas.home.arpa 지우기'));
    fireEvent.click(button('저장'));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    const call = client.calls.find((c) => c.method === 'studio.saveProject')
      ?.params as MethodInput<'studio.saveProject'>;
    expect(call.project.name).toBe('이름을 바꾼 봇');
    expect(call.project.network).toEqual({ allowedHosts: [] });
  });

  it('확인하지 않은 목록에서 몇 줄 지우고 저장해도 남은 줄은 확인한 것이 아니다', async () => {
    const store = memoryStore();
    section(
      {
        'studio.project': () => ({
          project: project({
            network: { allowedHosts: [NAS, { host: '192.168.0.20' }] },
          }),
          rooms: { schemaVersion: 1, rooms: {} },
          issues: [],
        }),
      },
      store
    );
    await screen.findByTestId('allowed-ack');
    fireEvent.click(button('nas.home.arpa 지우기'));
    fireEvent.click(button('저장'));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    const ack = screen.getByTestId('allowed-ack');
    expect(within(ack).getByText('192.168.0.20')).toBeTruthy();
    expect(within(ack).queryByText('nas.home.arpa')).toBeNull();
    expect(store.setItem).not.toHaveBeenCalled();
  });

  const withHosts = (acknowledged?: boolean) => ({
    project: project({
      network: { allowedHosts: [NAS, { host: '192.168.0.20' }] },
    }),
    rooms: { schemaVersion: 1 as const, rooms: {} },
    issues: [],
    ...(acknowledged === undefined
      ? {}
      : { allowedHostsAcknowledged: acknowledged }),
  });

  it('확인은 백엔드에 남긴다 (화면이 보여 준 목록 그대로, confirm: true) — 이 앱에도 같이', async () => {
    const { client, store } = section({
      'studio.project': () => withHosts(false),
      'studio.acknowledgeAllowedHosts': () => ({ acknowledged: true }),
    });
    const ack = await screen.findByTestId('allowed-ack');
    fireEvent.click(
      within(ack).getByRole('button', { name: '이 주소들을 허용합니다' })
    );
    await waitFor(() => expect(screen.queryByTestId('allowed-ack')).toBeNull());
    const call = client.calls.find(
      (c) => c.method === 'studio.acknowledgeAllowedHosts'
    )?.params;
    expect(call).toEqual({
      projectId: 'p1',
      allowedHosts: [NAS, { host: '192.168.0.20' }],
      confirm: true,
    });
    expect(store.setItem).toHaveBeenCalledTimes(1);
  });

  it('백엔드가 아는 확인 여부가 이 앱의 기록보다 앞선다', async () => {
    const signed = memoryStore({
      [ackKey('p1')]: signature([NAS, { host: '192.168.0.20' }]),
    });
    section({ 'studio.project': () => withHosts(false) }, signed);
    expect(await screen.findByTestId('allowed-ack')).toBeTruthy();
    cleanup();
    section({ 'studio.project': () => withHosts(true) });
    await table();
    expect(screen.queryByTestId('allowed-ack')).toBeNull();
  });

  it('그 사이 파일의 목록이 바뀌어 백엔드가 남기지 않으면, 또는 실패하면 확인 카드를 두고 오류를 보인다', async () => {
    let answer: () => { acknowledged: boolean } = () => ({
      acknowledged: false,
    });
    const { store } = section({
      'studio.project': () => withHosts(false),
      'studio.acknowledgeAllowedHosts': () => answer(),
    });
    const accept = within(await screen.findByTestId('allowed-ack')).getByRole(
      'button',
      { name: '이 주소들을 허용합니다' }
    );
    fireEvent.click(accept);
    expect(await screen.findByText(ALLOWED.ackStale)).toBeTruthy();
    answer = () => {
      throw new FakeRpcError('io', '설정 파일에 쓰지 못했습니다');
    };
    fireEvent.click(accept);
    expect(await screen.findByText('설정 파일에 쓰지 못했습니다')).toBeTruthy();
    expect(screen.getByTestId('allowed-ack')).toBeTruthy();
    expect(store.setItem).not.toHaveBeenCalled();
  });
});

describe('허용 주소 — 판정 도우미', () => {
  it('포트 칸 읽기', () => {
    expect(parsePorts('')).toBeUndefined();
    expect(parsePorts(' 5000 , 8080 ')).toEqual([5000, 8080]);
    expect(parsePorts('0')).toBeNull();
    expect(parsePorts('70000')).toBeNull();
    expect(parsePorts('80,80')).toBeNull();
    expect(parsePorts('1,2,3,4,5,6,7,8,9,10,11')).toBeNull();
    expect(parsePorts('8o')).toBeNull();
  });

  it('넓히기: 새 호스트나 바뀐 포트만, 메모·순서는 무관', () => {
    expect(widened([NAS], [{ ...NAS, note: 'x' }])).toEqual([]);
    expect(widened([NAS], [{ ...NAS, ports: [5000, 5001] }])).toHaveLength(1);
    expect(widened([NAS], [])).toEqual([]);
    expect(signature([{ host: 'a', ports: [2, 1] }])).toBe('a|1,2');
  });

  it('확인 여부: 목록이 비었으면 확인할 것이 없다, 목록이 바뀌면 다시 확인', () => {
    const store = memoryStore();
    expect(allowedHostsAcknowledged(store, 'p', [])).toBe(true);
    expect(allowedHostsAcknowledged(store, 'p', [NAS])).toBe(false);
    store.setItem(ackKey('p'), signature([NAS]));
    expect(allowedHostsAcknowledged(store, 'p', [NAS])).toBe(true);
    expect(allowedHostsAcknowledged(store, 'p', [NAS, { host: 'b' }])).toBe(
      false
    );
  });
});
