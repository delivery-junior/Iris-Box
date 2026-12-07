// 검토에서 나온 것: 로그는 프로젝트 단위로 모은다, 기다리던 다시 시작을 잃지 않는다, 옛 상태 응답은 버린다,
// 저장 전에는 되돌리기 · 넘기기를 막는다, 보낼 방 ID 를 직접 넣는다, 목록을 읽기 전에는 기능을 만들 수 없다.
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
import { StudioScreen } from '../../../src/renderer/studio/StudioScreen.tsx';
import { openEditor, saveAndGet, segment, tab } from './editor-helpers.tsx';
import { fakeStudio, featureRows } from './fixtures.ts';
import { deferred, renderStudio, toast } from './render.tsx';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('검토 반영', () => {
  it('다른 Studio 화면에 있는 동안 온 로그도 로그 화면에서 보인다', async () => {
    const rpc = fakeStudio();
    const props = {
      client: rpc,
      onNavigate: vi.fn(),
      onOpenAllowedHosts: vi.fn(),
    };
    const view = render(<StudioScreen route="features" {...props} />);
    await screen.findByRole('table', { name: '기능 목록' });
    await waitFor(() => expect(rpc.listeners('bot.log')).toBe(1));
    act(() => {
      rpc.emit('bot.log', { timeMs: 0, stream: 'stdout', line: '먼저 온 줄' });
      rpc.emit('bot.trace', {
        featureId: 'hello',
        at: 'trigger',
        outcome: 'pass',
      });
    });
    view.rerender(<StudioScreen route="logs" {...props} />);
    expect((await screen.findByRole('log')).textContent).toContain(
      '먼저 온 줄'
    );
    fireEvent.click(screen.getByRole('tab', { name: '실행 기록' }));
    expect(
      screen.getByRole('table', { name: '실행 기록' }).textContent
    ).toContain('hello');
  });

  it('목록을 읽기 전에는 "기능 만들기" 가 꺼져 있다', async () => {
    const wait = deferred<{ features: typeof featureRows }>();
    renderStudio(
      'features',
      fakeStudio({ 'studio.features': () => wait.promise })
    );
    const create = (await screen.findByRole('button', {
      name: '기능 만들기',
    })) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    await act(async () => wait.resolve({ features: featureRows }));
    expect(create.disabled).toBe(false);
  });

  it('"코드 만들기" 가 기다리던 다시 시작을 지우지 않고, "적용" 은 그것까지 반영해 봇을 다시 시작한다', async () => {
    const managedOnly = featureRows.filter((row) => row.managed === 'managed');
    let restartRequired = true;
    const rpc = fakeStudio({
      'studio.features': () => ({ features: managedOnly }),
      'studio.generate': () => ({ decisions: [], restartRequired }),
    });
    renderStudio('features', rpc);
    await screen.findByRole('table', { name: '기능 목록' });
    fireEvent.click(screen.getByRole('button', { name: '코드 만들기' }));
    await screen.findByTestId('apply-band');
    restartRequired = false;
    fireEvent.click(screen.getByRole('button', { name: '코드 만들기' }));
    await waitFor(() =>
      expect(rpc.paramsOf('studio.generate')).toHaveLength(2)
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: '코드 만들기',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    const band = screen.getByTestId('apply-band');
    fireEvent.click(within(band).getByRole('button', { name: '적용' }));
    await toast('봇을 다시 시작했습니다');
    expect(rpc.paramsOf('bot.restart')).toHaveLength(1);
  });

  it('봇이 알려 준 "다시 시작 필요" 도 적용 때 반영한다', async () => {
    const managedOnly = featureRows.filter((row) => row.managed === 'managed');
    const rpc = fakeStudio({
      'studio.features': () => ({ features: managedOnly }),
      'studio.generate': () => ({ decisions: [], restartRequired: false }),
      'bot.status': () => ({ state: 'running', restartPending: true }),
    });
    renderStudio('features', rpc);
    fireEvent.click(
      within(await screen.findByTestId('apply-band')).getByRole('button', {
        name: '적용',
      })
    );
    await toast('봇을 다시 시작했습니다');
  });

  it('바뀜 알림을 먼저 받았으면 늦게 온 처음 상태는 버린다', async () => {
    const first = deferred<{ state: 'stopped'; restartPending: boolean }>();
    const rpc = fakeStudio({ 'bot.status': () => first.promise });
    renderStudio('logs', rpc);
    await waitFor(() => expect(rpc.listeners('bot.statusChanged')).toBe(1));
    act(() =>
      rpc.emit('bot.statusChanged', { state: 'running', restartPending: false })
    );
    await act(async () =>
      first.resolve({ state: 'stopped', restartPending: false })
    );
    expect(screen.queryByText('봇이 꺼져 있습니다')).toBeNull();
  });

  it('직접 고친 기능에 저장하지 않은 변경이 있으면 되돌리기 · 넘기기를 막는다', async () => {
    await openEditor('아침 공지');
    expect(
      (
        screen.getByRole('button', {
          name: 'Studio 버전으로 되돌리기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false);
    fireEvent.change(tab('언제').getByLabelText('시각'), {
      target: { value: '08:00' },
    });
    expect(
      (
        screen.getByRole('button', {
          name: 'Studio 버전으로 되돌리기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(
      (
        screen.getByRole('button', {
          name: '코드로 넘기기',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(
      screen.getByText('저장한 뒤에 되돌리거나 넘길 수 있습니다.')
    ).toBeTruthy();
  });

  it('다른 방으로 보내기: 목록에 없는 방 ID 를 직접 넣는다 (숫자만)', async () => {
    const { rpc } = await openEditor('인사');
    const p = tab('동작');
    fireEvent.change(p.getByLabelText('추가할 동작'), {
      target: { value: 'send' },
    });
    fireEvent.click(p.getByRole('button', { name: '+ 동작 추가' }));
    const panel = within(screen.getByRole('tabpanel'));
    segment(panel, '보낼 곳', '고른 방');
    fireEvent.change(panel.getByLabelText('방 ID 직접 넣기'), {
      target: { value: '12x34' },
    });
    expect((panel.getByLabelText('방') as HTMLSelectElement).value).toBe(
      '1234'
    );
    const saved = await saveAndGet(rpc);
    expect(saved.steps[1]).toMatchObject({
      to: { kind: 'room', roomId: '1234' },
    });
  });
});
