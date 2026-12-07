// 테스트 도우미: Studio 화면을 가짜 RpcClient 로 그린다.
import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  StudioContext,
  type StudioContextValue,
  type StudioRoute,
} from '../../../src/renderer/studio/context.ts';
import type { PickProjectDir } from '../../../src/renderer/studio/Projects.tsx';
import { StudioScreen } from '../../../src/renderer/studio/StudioScreen.tsx';
import type { FakeRpc } from './fake-rpc.ts';
import { fakeStudio, project, rooms } from './fixtures.ts';

export function renderStudio(
  route: StudioRoute,
  rpc: FakeRpc = fakeStudio(),
  pick?: PickProjectDir
) {
  const navigate = vi.fn();
  const openHosts = vi.fn();
  const view = render(
    <StudioScreen
      route={route}
      client={rpc}
      onNavigate={navigate}
      onOpenAllowedHosts={openHosts}
      pick={pick}
    />
  );
  return { rpc, navigate, openHosts, ...view };
}

/** 부품 하나를 StudioContext 안에서 그린다 */
export function renderInStudio(
  ui: ReactNode,
  rpc: FakeRpc = fakeStudio(),
  overrides: Partial<StudioContextValue> = {}
) {
  const context: StudioContextValue = {
    client: rpc,
    projectId: 'p1',
    project,
    rooms,
    setRooms: vi.fn(),
    openAllowedHosts: vi.fn(),
    logs: { lines: [], traces: [], clear: vi.fn() },
    notify: vi.fn(),
    navigate: vi.fn(),
    bot: null,
    setBot: vi.fn(),
    ...overrides,
  };
  const view = render(
    <StudioContext.Provider value={context}>{ui}</StudioContext.Provider>
  );
  return { rpc, context, ...view };
}

/** 토스트 글이 나올 때까지 */
export async function toast(text: string | RegExp) {
  const list = screen.getByRole('list', { name: '알림' });
  await waitFor(() => {
    if (
      !(typeof text === 'string'
        ? list.textContent?.includes(text)
        : text.test(list.textContent ?? ''))
    )
      throw new Error(
        `토스트 없음: ${String(text)} — 지금: ${list.textContent}`
      );
  });
}

/** 프로젝트 띠 밖(화면 본문)의 버튼. 띠에도 같은 이름의 버튼("봇 시작")이 있어 이름만으로는 하나로 정해지지 않는다 */
export function bodyButton(name: string): HTMLButtonElement {
  const found = screen
    .getAllByRole('button', { name })
    .filter((button) => !button.closest('[aria-label="봇 프로젝트"]'));
  if (found.length !== 1)
    throw new Error(`본문의 "${name}" 버튼이 ${found.length}개입니다`);
  return found[0] as HTMLButtonElement;
}

/** bodyButton — 나올 때까지 기다린다 */
export async function findBodyButton(name: string): Promise<HTMLButtonElement> {
  return waitFor(() => bodyButton(name));
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
