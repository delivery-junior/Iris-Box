// 기능 편집 테스트 도우미.
import { Feature } from '@iris-box/studio-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Value } from 'typebox/value';
import { expect } from 'vitest';
import type { FakeRpc } from './fake-rpc.ts';
import { fakeStudio } from './fixtures.ts';
import { renderStudio } from './render.tsx';

export async function openEditor(name: string, rpc: FakeRpc = fakeStudio()) {
  renderStudio('features', rpc);
  fireEvent.click(await screen.findByRole('button', { name: `${name} 편집` }));
  const dialog = await screen.findByRole('dialog', { name });
  return { rpc, dialog, d: within(dialog) };
}

export function tab(name: string) {
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
  return within(screen.getByRole('tabpanel'));
}

export async function saveAndGet(rpc: FakeRpc) {
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() =>
    expect(rpc.paramsOf('studio.saveFeature').length).toBeGreaterThan(0)
  );
  const feature = rpc.paramsOf('studio.saveFeature').at(-1)?.feature;
  const check = Value.Check(Feature, feature);
  if (!check)
    throw new Error(
      `스키마에 맞지 않음: ${JSON.stringify([...Value.Errors(Feature, feature)].slice(0, 3))}`
    );
  return feature as Feature;
}

export const segment = (
  scope: ReturnType<typeof within>,
  group: string,
  option: string
) =>
  fireEvent.click(
    within(scope.getByRole('radiogroup', { name: group })).getByRole('radio', {
      name: option,
    })
  );
