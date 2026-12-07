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
  ALLOWED_HOSTS_ANCHOR,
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

const NAS = { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' };

/** 확인 여부는 백엔드가 안다 — studio.project 의 allowedHostsAcknowledged, 확인은 studio.acknowledgeAllowedHosts */
function section(handlers: Handlers) {
  const client = fakeClient(
    happyHandlers({
      'studio.project': () => ({
        project: project(),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
        allowedHostsAcknowledged: true,
      }),
      'studio.saveProject': () => ({ issues: [] }),
      'studio.acknowledgeAllowedHosts': () => ({ acknowledged: true }),
      ...handlers,
    })
  );
  render(<AllowedHostsSection client={client} />);
  return { client };
}

/** 이 목록으로 남긴 확인 요청들 */
function acks(client: ReturnType<typeof section>['client']) {
  return client.calls
    .filter((c) => c.method === 'studio.acknowledgeAllowedHosts')
    .map((c) => c.params);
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
  it('"설정 → 허용 주소"로 왔으면 그 자리로 옮기고 포커스를 둔다', async () => {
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

  it('2.6의 설명을 위에 두고, 비었으면 공개 주소로만 요청한다고 적는다', async () => {
    section({});
    expect(await table()).toBeTruthy();
    for (const line of ALLOWED.explain)
      expect(screen.getByText(line)).toBeTruthy();
    expect(
      screen.getByText(/HTTP 요청 동작은 공개 주소로만 요청을 보냅니다/)
    ).toBeTruthy();
    expect(document.getElementById(ALLOWED_HOSTS_ANCHOR)).toBeTruthy();
    expect(button('저장').disabled).toBe(true);
  });

  it('더하면 확인 창(취소가 기본 포커스)을 거쳐 저장하고, 저장한 목록으로 백엔드에 확인을 남긴다', async () => {
    const { client } = section({
      'studio.saveProject': () => ({
        issues: [
          {
            code: 'P001',
            severity: 'warning',
            path: '/network/allowedHosts/1/host',
            message: '`8.8.8.8`는 공개 주소라 적지 않아도 요청할 수 있습니다.',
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
      '호스트포트메모삭제',
      'nas.home.arpa5000집 NAS삭제',
      '8.8.8.880, 443 (기본값)—삭제',
    ]);
    expect(
      screen.getByText('저장하지 않은 변경 사항이 있습니다.')
    ).toBeTruthy();
    fireEvent.click(button('저장'));
    const dialog = await screen.findByRole('dialog', {
      name: '이 주소를 허용할까요?',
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
    expect(acks(client)).toEqual([]);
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
    expect(within(issues).getByRole('img', { name: '주의' }).className).toBe(
      'dj-icon dj-icon-warn'
    );
    // 저장만으로는 넓힌 목록이 확인되지 않는다 — 확인 창을 거친 목록으로 확인을 남긴다
    await waitFor(() =>
      expect(acks(client)).toEqual([
        {
          projectId: 'p1',
          allowedHosts: call.project.network!.allowedHosts,
          confirm: true,
        },
      ])
    );
    expect(button('저장').disabled).toBe(true);
  });

  it('지우기만 한 저장은 확인 창 없이, 저장 실패는 그 자리에 오류', async () => {
    let fail = true;
    const { client } = section({
      'studio.project': () => ({
        project: project({ network: { allowedHosts: [NAS] } }),
        rooms: { schemaVersion: 1, rooms: {} },
        allowedHostsAcknowledged: true,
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
        if (fail) throw new FakeRpcError('validation', '저장하지 못했습니다.');
        return { issues: [] };
      },
    });
    await table();
    expect(screen.getByRole('img', { name: '오류' }).className).toBe(
      'dj-icon dj-icon-bad'
    );
    expect(screen.queryByTestId('allowed-ack')).toBeNull();
    fireEvent.click(button('nas.home.arpa 삭제'));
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

  it('확인하지 않은 허용 주소가 있으면 목록을 보여 주고 확인을 받는다 (백엔드가 알려 주지 않아도 확인 전으로 본다)', async () => {
    const { client } = section({
      'studio.project': () => ({
        project: project({
          network: { allowedHosts: [NAS, { host: '192.168.0.20' }] },
        }),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
      }),
    });
    const ack = await screen.findByTestId('allowed-ack');
    expect(ack.getAttribute('role')).toBe('alert');
    expect(within(ack).getByText('192.168.0.20')).toBeTruthy();
    expect(within(ack).getByText('필수 확인').className).toBe(
      'dj-tag dj-tag-warn'
    );
    fireEvent.click(
      within(ack).getByRole('button', { name: '이 주소를 허용합니다' })
    );
    await waitFor(() => expect(screen.queryByTestId('allowed-ack')).toBeNull());
    expect(acks(client)).toEqual([
      {
        projectId: 'p1',
        allowedHosts: [NAS, { host: '192.168.0.20' }],
        confirm: true,
      },
    ]);
  });

  it('입력 검사: 이상한 호스트·별표·같은 호스트·이상한 포트, 20개까지', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      host: `10.0.0.${i}`,
    }));
    section({});
    await table();
    add('*.home.arpa');
    expect(screen.getByText(/별표\(\*\)는 사용할 수 없습니다/)).toBeTruthy();
    add('nas', 'x');
    expect(screen.getByText(/1~65535 범위의 숫자/)).toBeTruthy();
    add('nas', '80');
    add('nas');
    expect(screen.getByText(/이미 추가된 호스트입니다/)).toBeTruthy();
    // 같은 호스트를 지우고 메모만 다르게 다시 넣으면 바뀐 것으로 본다
    cleanup();
    section({
      'studio.project': () => ({
        project: project({ network: { allowedHosts: [NAS] } }),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
        allowedHostsAcknowledged: true,
      }),
    });
    await table();
    fireEvent.click(button('nas.home.arpa 삭제'));
    add('nas.home.arpa', '5000', '다른 메모');
    expect(button('저장').disabled).toBe(false);
    cleanup();
    section({
      'studio.project': () => ({
        project: project({ network: { allowedHosts: many } }),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
        allowedHostsAcknowledged: true,
      }),
    });
    await table();
    expect(
      screen.getByText('허용 주소는 최대 20개까지 추가할 수 있습니다.')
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
    // 백엔드와 이어지기 전
    render(<AllowedHostsSection client={undefined} />);
    expect(screen.queryByRole('table')).toBeNull();
    await act(async () => {});
  });
});

describe('허용 주소 — 저장의 안전', () => {
  it('저장 직전에 프로젝트를 다시 읽어 network만 바꾼다 (그 사이 다른 곳의 변경을 덮지 않는다)', async () => {
    let reads = 0;
    const { client } = section({
      'studio.project': () => {
        reads += 1;
        return {
          project: project({
            name: reads === 1 ? '우리 방 봇' : '이름을 바꾼 봇',
            network: { allowedHosts: [NAS] },
          }),
          rooms: { schemaVersion: 1, rooms: {} },
          issues: [],
          allowedHostsAcknowledged: true,
        };
      },
    });
    await table();
    fireEvent.click(button('nas.home.arpa 삭제'));
    fireEvent.click(button('저장'));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    const call = client.calls.find((c) => c.method === 'studio.saveProject')
      ?.params as MethodInput<'studio.saveProject'>;
    expect(call.project.name).toBe('이름을 바꾼 봇');
    expect(call.project.network).toEqual({ allowedHosts: [] });
  });

  it('확인하지 않은 목록에서 몇 줄 지우고 저장해도 남은 줄은 확인한 것이 아니다', async () => {
    const { client } = section({
      'studio.project': () => ({
        project: project({
          network: { allowedHosts: [NAS, { host: '192.168.0.20' }] },
        }),
        rooms: { schemaVersion: 1, rooms: {} },
        issues: [],
        allowedHostsAcknowledged: false,
      }),
    });
    await screen.findByTestId('allowed-ack');
    fireEvent.click(button('nas.home.arpa 삭제'));
    fireEvent.click(button('저장'));
    expect(await screen.findByText('저장했습니다.')).toBeTruthy();
    const ack = screen.getByTestId('allowed-ack');
    expect(within(ack).getByText('192.168.0.20')).toBeTruthy();
    expect(within(ack).queryByText('nas.home.arpa')).toBeNull();
    expect(acks(client)).toEqual([]);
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

  it('확인은 백엔드에 남긴다 (화면이 보여 준 목록 그대로, confirm: true)', async () => {
    const { client } = section({
      'studio.project': () => withHosts(false),
    });
    const ack = await screen.findByTestId('allowed-ack');
    fireEvent.click(
      within(ack).getByRole('button', { name: '이 주소를 허용합니다' })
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
  });

  it('이미 확인했으면 확인 카드가 없고, 이 앱의 localStorage는 보지 않는다', async () => {
    window.localStorage.setItem('iris-box.allowedHosts.ack.p1', 'x');
    section({ 'studio.project': () => withHosts(false) });
    expect(await screen.findByTestId('allowed-ack')).toBeTruthy();
    cleanup();
    section({ 'studio.project': () => withHosts(true) });
    await table();
    expect(screen.queryByTestId('allowed-ack')).toBeNull();
  });

  it('저장 뒤 확인을 남기지 못하면 저장은 그대로, 오류와 함께 확인 카드로 다시 시도한다', async () => {
    let fail = true;
    const { client } = section({
      'studio.project': () => withHosts(true),
      'studio.acknowledgeAllowedHosts': () => {
        if (fail) throw new FakeRpcError('io', '설정 파일에 쓰지 못했습니다');
        return { acknowledged: true };
      },
    });
    await table();
    add('10.0.0.9');
    fireEvent.click(button('저장'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: '허용하고 저장',
      })
    );
    expect(await screen.findByText('설정 파일에 쓰지 못했습니다')).toBeTruthy();
    expect(screen.getByText('저장했습니다.')).toBeTruthy();
    // 넓힌 저장 뒤라 백엔드도 이제 확인 전이다 — 저장한 목록으로 다시 확인받는다
    const ack = screen.getByTestId('allowed-ack');
    expect(within(ack).getByText('10.0.0.9')).toBeTruthy();
    fail = false;
    fireEvent.click(
      within(ack).getByRole('button', { name: '이 주소를 허용합니다' })
    );
    await waitFor(() => expect(screen.queryByTestId('allowed-ack')).toBeNull());
    const [first, second] = acks(client);
    expect(second).toEqual(first);
    expect(
      (first as MethodInput<'studio.acknowledgeAllowedHosts'>).allowedHosts
    ).toContainEqual({ host: '10.0.0.9' });
  });

  it('그 사이 파일의 목록이 바뀌어 백엔드가 남기지 않으면 프로젝트를 다시 읽고 바뀐 목록으로 확인받는다', async () => {
    let reads = 0;
    let answer = false;
    const { client } = section({
      'studio.project': () => {
        reads += 1;
        if (reads === 1) return withHosts(false);
        return {
          ...withHosts(false),
          project: project({ network: { allowedHosts: [NAS] } }),
        };
      },
      'studio.acknowledgeAllowedHosts': () => ({ acknowledged: answer }),
    });
    fireEvent.click(
      within(await screen.findByTestId('allowed-ack')).getByRole('button', {
        name: '이 주소를 허용합니다',
      })
    );
    expect(await screen.findByText(ALLOWED.ackStale)).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByTestId('allowed-ack')).queryByText('192.168.0.20')
      ).toBeNull()
    );
    expect(reads).toBe(2);
    answer = true;
    fireEvent.click(
      within(screen.getByTestId('allowed-ack')).getByRole('button', {
        name: '이 주소를 허용합니다',
      })
    );
    await waitFor(() => expect(screen.queryByTestId('allowed-ack')).toBeNull());
    expect(acks(client).at(-1)).toEqual({
      projectId: 'p1',
      allowedHosts: [NAS],
      confirm: true,
    });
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
});
