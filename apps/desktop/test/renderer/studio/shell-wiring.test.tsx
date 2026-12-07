// 화면 틀(Shell)의 기능 · 샌드박스 · 로그 길이 Studio 화면을 그린다. 백엔드와 연결되기 전에는 그렇게 알린다.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../../../src/renderer/shell/Shell.tsx';
import { fakeStudio } from './fixtures.ts';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('화면 틀 → Studio', () => {
  it('연결되면 기능 목록, 샌드박스에서 "로그 보기"로 로그 화면으로 간다', async () => {
    const rpc = fakeStudio({
      'bot.status': () => ({
        state: 'crashed',
        exitCode: 1,
        lastError: '빌드 실패',
        restartPending: false,
      }),
    });
    render(
      <Shell
        connection={{ state: 'connected', client: rpc }}
        status={undefined}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: '기능' }));
    expect(
      await screen.findByRole('table', { name: '기능 목록' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '샌드박스' }));
    fireEvent.click(await screen.findByRole('button', { name: '로그 보기' }));
    expect(
      screen.getByRole('button', { name: '로그' }).getAttribute('aria-current')
    ).toBe('page');
    expect(
      await screen.findByText(/이 로그에는 대화 내용이 포함되어 있습니다/)
    ).toBeTruthy();
  });

  it('연결되기 전에는 그렇게 알리고, 방 화면도 Studio 화면이 맡는다', () => {
    render(
      <Shell
        connection={{ state: 'waiting' }}
        status={undefined}
        initialRoute="features"
      />
    );
    expect(screen.getByText('백엔드에 연결되면 표시됩니다.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '방' }));
    expect(screen.getByText('백엔드에 연결되면 표시됩니다.')).toBeTruthy();
  });
});

it('HTTP 블록의 "설정 → 허용 주소"는 설정 화면으로 간다', async () => {
  render(
    <Shell
      connection={{ state: 'connected', client: fakeStudio() }}
      status={undefined}
      initialRoute="features"
    />
  );
  fireEvent.click(
    await screen.findByRole('button', { name: '점수 조회 편집' })
  );
  await screen.findByRole('dialog', { name: '점수 조회' });
  fireEvent.click(screen.getByRole('tab', { name: '동작' }));
  fireEvent.click(screen.getByRole('button', { name: '설정 → 허용 주소' }));
  expect(
    screen.getByRole('button', { name: '설정' }).getAttribute('aria-current')
  ).toBe('page');
});
