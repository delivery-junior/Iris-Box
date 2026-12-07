import { describe, expect, it } from 'vitest';
import {
  GrantTable,
  PICK_DIALOGS,
  isPickKind,
  isTrustedSender,
  parseWindowRequest,
} from '../src/main/ipc.ts';

describe('보낸 쪽 확인', () => {
  const mainFrame = { url: 'app://iris-box/index.html' };
  const webContents = { mainFrame };
  const window = { webContents };

  it('우리 창의 최상위 프레임이고 우리 주소일 때만 믿는다', () => {
    expect(
      isTrustedSender({ sender: webContents, senderFrame: mainFrame }, window)
    ).toBe(true);
    // 창이 없음
    expect(
      isTrustedSender(
        { sender: webContents, senderFrame: mainFrame },
        undefined
      )
    ).toBe(false);
    // 프레임이 사라짐
    expect(
      isTrustedSender({ sender: webContents, senderFrame: null }, window)
    ).toBe(false);
    // 다른 webContents
    expect(
      isTrustedSender({ sender: {}, senderFrame: mainFrame }, window)
    ).toBe(false);
    // 안쪽 프레임
    expect(
      isTrustedSender(
        { sender: webContents, senderFrame: { url: mainFrame.url } },
        window
      )
    ).toBe(false);
    // 최상위 프레임이지만 다른 주소로 가 있음
    const moved = { url: 'https://example.com/' };
    expect(
      isTrustedSender(
        { sender: webContents, senderFrame: moved },
        { webContents: { mainFrame: moved } }
      )
    ).toBe(false);
  });
});

describe('인자 검사', () => {
  it('고르기 종류는 셋뿐이다', () => {
    expect(Object.keys(PICK_DIALOGS)).toEqual([
      'apk',
      'project-dir',
      'backup-file',
    ]);
    for (const kind of Object.keys(PICK_DIALOGS))
      expect(isPickKind(kind)).toBe(true);
    for (const bad of ['file', '', null, 1, { kind: 'apk' }]) {
      expect(isPickKind(bad)).toBe(false);
    }
  });

  it('창 조작은 최소화·닫기·테마 셋뿐이다', () => {
    expect(parseWindowRequest({ action: 'minimize' })).toEqual({
      action: 'minimize',
    });
    expect(parseWindowRequest({ action: 'close' })).toEqual({
      action: 'close',
    });
    expect(parseWindowRequest({ action: 'theme', theme: 'dark' })).toEqual({
      action: 'theme',
      theme: 'dark',
    });
    for (const theme of ['light', 'system']) {
      expect(parseWindowRequest({ action: 'theme', theme })).toEqual({
        action: 'theme',
        theme,
      });
    }
    for (const bad of [
      null,
      'close',
      { action: 'close', extra: true },
      { action: 'theme' },
      { action: 'theme', theme: 'blue' },
      { action: 'maximize' },
    ]) {
      expect(parseWindowRequest(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('GrantTable', () => {
  it('고른 경로마다 새 표를 주고, 한도를 넘으면 오래된 것부터 잊는다', () => {
    let n = 0;
    const table = new GrantTable(2, () => `g${++n}`);
    expect(table.add('apk', '/a.apk')).toEqual({
      grant: 'g1',
      kind: 'apk',
      path: '/a.apk',
    });
    table.add('project-dir', '/p');
    table.add('backup-file', '/b.tar');
    expect(table.all().map((entry) => entry.grant)).toEqual(['g2', 'g3']);
  });

  it('기본 표는 추측할 수 없는 UUID 다', () => {
    const { grant } = new GrantTable().add('apk', '/a.apk');
    expect(grant).toMatch(/^[0-9a-f-]{36}$/);
  });
});
