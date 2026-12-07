import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateDraft } from '../../../src/renderer/runtime/Connections.tsx';
import {
  BOT_STATE,
  CHECK_LEVEL,
  CONNECTION_STATE,
  FIXES,
  PHASE,
  SETTINGS,
  SUPPORT_MATRIX,
  SUPPORT_TONE,
} from '../../../src/renderer/runtime/copy.ts';
import {
  detectOs,
  formatAgo,
  formatBytes,
  formatTime,
  percent,
} from '../../../src/renderer/runtime/format.ts';
import { FONTS } from '../../../src/renderer/runtime/Licenses.tsx';
import { ELECTRON_VERSION } from '../../../src/renderer/runtime/licenses.data.ts';
import {
  errorText,
  isNotImplemented,
} from '../../../src/renderer/runtime/rpc.ts';
import {
  doneFromStatus,
  firstOpenStep,
} from '../../../src/renderer/runtime/Setup.tsx';
import { artifactRows } from '../../../src/renderer/runtime/setup-steps.tsx';
import { cleanUrl, DATA_FILE, REPO, render } from './licenses.ts';
import { absentStatus, ARTIFACTS, status } from './fake-client.ts';

describe('글자 서식', () => {
  it('크기에 단위를 붙인다, 모르면 null', () => {
    expect(formatBytes(17_883_742)).toBe('17.9MB');
    expect(formatBytes(870_000_000)).toBe('870.0MB');
    expect(formatBytes(1_200_000_000)).toBe('1.2GB');
    expect(formatBytes(512_000)).toBe('512KB');
    expect(formatBytes(10)).toBe('1KB');
    expect(formatBytes(0)).toBeNull();
    expect(formatBytes(Number.NaN)).toBeNull();
  });

  it('지난 시간', () => {
    expect(formatAgo(-5)).toBe('0초 전');
    expect(formatAgo(3_400)).toBe('3초 전');
    expect(formatAgo(125_000)).toBe('2분 전');
    expect(formatAgo(3 * 3_600_000)).toBe('3시간 전');
  });

  it('시각은 연도를 넣은 24시간제', () => {
    const at = new Date(2026, 11, 7, 14, 3, 9).getTime();
    expect(formatTime(at)).toBe('2026-12-07 14:03:09');
  });

  it('진행 비율', () => {
    expect(percent(undefined)).toBe(0);
    expect(percent(Number.NaN)).toBe(0);
    expect(percent(0.474)).toBe(47);
    expect(percent(2)).toBe(100);
    expect(percent(-1)).toBe(0);
  });

  it('운영체제 판정', () => {
    expect(detectOs('Mozilla/5.0 (Windows NT 10.0)')).toBe('windows');
    expect(detectOs('Mozilla/5.0 (Macintosh; Intel Mac OS X)')).toBe('mac');
    expect(detectOs('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
  });
});

describe('오류 글', () => {
  it('not-implemented 는 정해진 안내, 그 밖은 백엔드의 한 줄', () => {
    const notImplemented = Object.assign(new Error('x'), {
      code: 'not-implemented',
    });
    expect(isNotImplemented(notImplemented)).toBe(true);
    expect(errorText(notImplemented)).toBe(
      '이 판의 백엔드는 아직 이 기능을 처리하지 않습니다.'
    );
    expect(errorText(new Error('연결이 끊겼습니다.'))).toBe(
      '연결이 끊겼습니다.'
    );
    expect(errorText(new Error(''))).toMatch(/알 수 없는 오류/);
    expect(errorText('문자열')).toMatch(/알 수 없는 오류/);
    expect(isNotImplemented(null)).toBe(false);
    expect(isNotImplemented('x')).toBe(false);
  });
});

describe('상태 태그의 색 — 주황은 상태색이 아니다', () => {
  it('표의 색', () => {
    const tones = [
      ...Object.values(PHASE),
      ...Object.values(CONNECTION_STATE),
      ...Object.values(BOT_STATE),
      ...Object.values(CHECK_LEVEL),
      ...Object.values(SETTINGS.secretsLevel),
    ].map((t) => t.tone);
    expect(new Set(tones)).toEqual(new Set(['neutral', 'good', 'warn', 'bad']));
    expect(PHASE.ready.tone).toBe('good');
    expect(PHASE.error.tone).toBe('bad');
    expect(BOT_STATE.crashed.tone).toBe('bad');
    expect(CHECK_LEVEL.warn.tone).toBe('warn');
    expect(Object.values(SUPPORT_TONE)).not.toContain('accent');
  });
});

describe('지원 현황은 docs/VERIFICATION.md 의 현황표와 같다', () => {
  const doc = readFileSync(join(REPO, 'docs/VERIFICATION.md'), 'utf8');
  const rows = doc
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| 운영체제'));

  it.each(SUPPORT_MATRIX.map((r) => [r.os, r.driver, r.status] as const))(
    '%s · %s → %s',
    (os, driver, statusWord) => {
      const word = driver.split(' ')[0] as string;
      const row = rows.find(
        (line) => line.startsWith(`| ${os} |`) && line.includes(word)
      );
      expect(row, `${os} ${driver} 줄이 문서에 없습니다`).toBeTruthy();
      expect((row as string).split('|')[3]).toContain(statusWord);
    }
  );

  it('운영체제마다 두 방식의 고치는 방법이 있다', () => {
    for (const os of ['linux', 'windows', 'mac'] as const) {
      expect(FIXES[os].direct.length).toBeGreaterThan(0);
      expect(FIXES[os].vm.length).toBeGreaterThan(0);
    }
  });
});

describe('처음 설정 — 이어 하기', () => {
  it('상태에서 끝난 단계를 읽는다', () => {
    expect([...doneFromStatus(absentStatus())]).toEqual([]);
    expect(firstOpenStep(doneFromStatus(absentStatus()))).toBe('notice');
    const stopped = status({
      phase: 'stopped',
      android: { booted: false },
      kakaoTalk: { installed: false, loggedIn: 'unknown' },
    });
    expect(firstOpenStep(doneFromStatus(stopped))).toBe('android');
    expect(firstOpenStep(doneFromStatus(status()))).toBe('verify');
    // 받기·만들기가 중간에 실패했으면(error) 처음부터 — 동의를 다시 받는다
    const failed = status({
      phase: 'error',
      android: { booted: false },
      kakaoTalk: { installed: false, loggedIn: false },
    });
    expect(firstOpenStep(doneFromStatus(failed))).toBe('notice');
  });

  it('받을 것 표: 미정 · 받음 · 받을 것, 안드로이드 이미지 줄', () => {
    const rows = artifactRows(ARTIFACTS.artifacts);
    expect(rows.map((r) => [r.name, r.size, r.tag.text])).toEqual([
      ['QEMU', '미정', '받을 곳 미정'],
      ['scrcpy 5.0.1', '17.9MB', '받을 것'],
      ['Iris-EX APK 0.1.0', '20.0MB', '받음'],
      ['안드로이드 이미지 (redroid)', '약 0.87GB', '받을 것'],
    ]);
  });
});

describe('연결 입력 검사', () => {
  it('새 연결은 토큰이 있어야 하고, 고칠 때는 없어도 된다', () => {
    expect(validateDraft({ name: ' ', url: '', token: '' }, true)).toEqual({
      name: '이름을 넣어 주세요.',
      url: '주소를 넣어 주세요.',
      token: '토큰을 넣어 주세요.',
    });
    expect(
      validateDraft({ name: 'a', url: 'https://h:1', token: '' }, false)
    ).toEqual({});
    expect(
      validateDraft({ name: 'a', url: 'http://h 1', token: 't' }, true).url
    ).toMatch(/http/);
  });
});

describe('오픈 소스 라이선스 목록', () => {
  it('licenses.data.ts 가 패키지 정보에서 만든 것과 같다 (다르면 licenses.ts 를 다시 돌린다)', async () => {
    const committed = readFileSync(join(REPO, DATA_FILE), 'utf8');
    expect(committed).toBe(await render());
  });

  it('Electron 판은 lockfile 의 것', () => {
    const lock = JSON.parse(
      readFileSync(join(REPO, 'package-lock.json'), 'utf8')
    );
    expect(ELECTRON_VERSION).toBe(
      lock.packages['node_modules/electron'].version
    );
  });

  it('글꼴 고지문 파일이 앱에 들어 있다', () => {
    const fontsCss = readFileSync(
      join(REPO, 'packages/ui/src/fonts.css'),
      'utf8'
    );
    for (const [font, file] of [
      ['Pretendard', 'Pretendard-OFL.txt'],
      ['JetBrains Mono', 'JetBrainsMono-OFL.txt'],
    ] as const) {
      expect(FONTS.find((f) => f.name === font)?.license).toBe('OFL-1.1');
      expect(
        readFileSync(join(REPO, 'packages/ui/src/fonts', file), 'utf8')
      ).toMatch(/SIL OPEN FONT LICENSE/i);
    }
    expect(fontsCss).toContain('Pretendard 1.3.9');
    expect(fontsCss).toContain('Google Fonts v24');
  });

  it('저장소 주소를 다듬는다', () => {
    expect(cleanUrl('git+https://github.com/a/b.git')).toBe(
      'https://github.com/a/b'
    );
    expect(cleanUrl('git://github.com/a/b.git#main')).toBe(
      'https://github.com/a/b'
    );
    expect(cleanUrl('ssh://git@github.com/a/b.git')).toBe(
      'https://github.com/a/b'
    );
  });
});
