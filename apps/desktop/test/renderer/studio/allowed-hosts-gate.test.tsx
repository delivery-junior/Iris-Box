// WP-12 와 잇는 것: 허용 주소를 확인하기 전에는 봇을 켜지 않는다(docs/STUDIO.md 2.6),
// "편집기로 열기" 는 설정에서 고른 편집기를 넘긴다.
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_STORAGE_KEY } from '../../../src/renderer/runtime/index.ts';
import { HOSTS_GATE } from '../../../src/renderer/studio/copy.ts';
import { HandEdited } from '../../../src/renderer/studio/HandEdited.tsx';
import { fakeStudio, project, rooms } from './fixtures.ts';
import { renderInStudio, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  window.localStorage.clear();
});

const NAS = { host: 'nas.home.arpa', ports: [5000] };

/** 허용 주소가 있는 프로젝트. acknowledged 는 백엔드가 알려 주는 확인 여부 (undefined 면 알려 주지 않음) */
function withHosts(acknowledged?: boolean) {
  return () => ({
    project: { ...project, network: { allowedHosts: [NAS] } },
    rooms,
    issues: [],
    ...(acknowledged === undefined
      ? {}
      : { allowedHostsAcknowledged: acknowledged }),
  });
}

const stopped = () => ({ state: 'stopped' as const, restartPending: false });
const started = () => ({ state: 'starting' as const, restartPending: false });

/** 백엔드가 확인 전이라 거절할 때의 오류 (RpcCallError 와 같은 모양) */
function denied() {
  return Object.assign(
    new Error(
      '허용 주소를 이 컴퓨터에서 확인하기 전에는 봇을 시작하지 않습니다.'
    ),
    { code: 'denied' }
  );
}

describe('허용 주소를 확인하기 전에는 봇을 켜지 않는다 (확인 여부는 백엔드가 안다)', () => {
  it('샌드박스의 봇 시작: 백엔드가 확인 전이라고 하면 알리고 설정 → 허용 주소로, bot.start 는 부르지 않는다', async () => {
    const rpc = fakeStudio({
      'studio.project': withHosts(false),
      'bot.status': stopped,
      'bot.start': started,
    });
    const { openHosts } = renderStudio('sandbox', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
    await toast(HOSTS_GATE.title);
    expect(openHosts).toHaveBeenCalledTimes(1);
    expect(rpc.paramsOf('bot.start')).toEqual([]);
    expect(
      (screen.getByRole('button', { name: '봇 시작' }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  it('로그의 봇 시작: 확인했으면(또는 백엔드가 알려 주지 않으면) 켠다', async () => {
    for (const acknowledged of [true, undefined]) {
      const rpc = fakeStudio({
        'studio.project': withHosts(acknowledged),
        'bot.status': stopped,
        'bot.start': started,
      });
      const { openHosts } = renderStudio('logs', rpc);
      fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
      await waitFor(() =>
        expect(rpc.paramsOf('bot.start')).toEqual([{ projectId: 'p1' }])
      );
      expect(openHosts).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('봇을 켤 때마다 프로젝트를 다시 읽는다 — Studio 를 연 뒤 생긴 허용 주소도 막는다', async () => {
    let reads = 0;
    const rpc = fakeStudio({
      'studio.project': () => {
        reads += 1;
        return reads === 1
          ? { project, rooms, issues: [], allowedHostsAcknowledged: true }
          : withHosts(false)();
      },
      'bot.status': stopped,
      'bot.start': started,
    });
    const { openHosts } = renderStudio('sandbox', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
    await toast(HOSTS_GATE.title);
    expect(openHosts).toHaveBeenCalledTimes(1);
    expect(rpc.paramsOf('bot.start')).toEqual([]);
  });

  it('읽은 뒤 바뀌어 bot.start 가 denied 로 거절하면 백엔드의 문장으로 같은 안내', async () => {
    const rpc = fakeStudio({
      'studio.project': withHosts(true),
      'bot.status': stopped,
      'bot.start': () => {
        throw denied();
      },
    });
    const { openHosts } = renderStudio('sandbox', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
    await toast('허용 주소를 이 컴퓨터에서 확인하기 전에는');
    expect(openHosts).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('로그의 다시 시작도 같은 문을 지난다 (denied)', async () => {
    const rpc = fakeStudio({
      'studio.project': withHosts(true),
      'bot.status': () => ({
        state: 'crashed' as const,
        exitCode: 1,
        lastError: '빌드 실패',
        restartPending: false,
      }),
      'bot.restart': () => {
        throw denied();
      },
    });
    const { openHosts } = renderStudio('logs', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '다시 시작' }));
    await toast(HOSTS_GATE.title);
    expect(openHosts).toHaveBeenCalledTimes(1);
    expect(rpc.paramsOf('bot.restart')).toHaveLength(1);
  });

  it('프로젝트를 다시 읽지 못하면 켜지 않고 그 오류를 보인다', async () => {
    let reads = 0;
    const rpc = fakeStudio({
      'studio.project': () => {
        reads += 1;
        if (reads > 1) throw new Error('프로젝트 파일을 읽지 못했습니다.');
        return { project, rooms, issues: [] };
      },
      'bot.status': stopped,
      'bot.start': started,
    });
    renderStudio('logs', rpc);
    fireEvent.click(await screen.findByRole('button', { name: '봇 시작' }));
    await toast('봇을 시작하지 못했습니다');
    expect(rpc.paramsOf('bot.start')).toEqual([]);
  });

  it('적용 띠: 확인 전이면 코드만 만들고 다시 시작은 남겨 둔다 (설정으로 옮기지 않는다)', async () => {
    for (const blocked of ['field', 'denied'] as const) {
      const rpc = fakeStudio({
        'studio.project': withHosts(blocked === 'field' ? false : true),
        ...(blocked === 'denied'
          ? {
              'bot.restart': () => {
                throw denied();
              },
            }
          : {}),
      });
      const { openHosts } = renderStudio('features', rpc);
      await screen.findByRole('table', { name: '기능 목록' });
      fireEvent.click(
        within(await screen.findByTestId('apply-band')).getByRole('button', {
          name: '적용',
        })
      );
      await toast(HOSTS_GATE.title);
      expect(openHosts).not.toHaveBeenCalled();
      expect(rpc.paramsOf('studio.generate')).toHaveLength(1);
      await waitFor(() =>
        expect(
          (
            within(screen.getByTestId('apply-band')).getByRole('button', {
              name: '적용',
            }) as HTMLButtonElement
          ).disabled
        ).toBe(false)
      );
      expect(screen.queryByText('봇을 다시 시작했습니다')).toBeNull();
      cleanup();
    }
  });
});

describe('편집기로 열기는 설정에서 고른 편집기를 넘긴다', () => {
  function open() {
    const rpc = fakeStudio({
      'app.openInEditor': () => ({ opened: 'editor' }),
    });
    renderInStudio(
      <HandEdited featureId="morning-notice" onChanged={vi.fn()} />,
      rpc
    );
    fireEvent.click(screen.getByRole('button', { name: '편집기로 열기' }));
    return rpc;
  }

  it('고른 편집기가 있으면 editor 로', async () => {
    window.localStorage.setItem(EDITOR_STORAGE_KEY, 'cursor');
    const rpc = open();
    await waitFor(() =>
      expect(rpc.paramsOf('app.openInEditor')).toEqual([
        {
          projectId: 'p1',
          file: 'src/studio/generated/morning-notice.ts',
          editor: 'cursor',
        },
      ])
    );
  });

  it('자동이거나 모르는 값이면 넘기지 않는다 (백엔드가 고른다)', async () => {
    window.localStorage.setItem(EDITOR_STORAGE_KEY, 'auto');
    const rpc = open();
    await waitFor(() =>
      expect(rpc.paramsOf('app.openInEditor')).toEqual([
        { projectId: 'p1', file: 'src/studio/generated/morning-notice.ts' },
      ])
    );
  });
});
