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
  formatClock,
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
  isSetupComplete,
  LOCAL_STEPS,
  mergeDone,
  newSetupRun,
  openingStep,
  readSetup,
  SETUP_STORAGE_KEY,
  showWizardFirst,
  writeSetup,
} from '../../../src/renderer/runtime/setup-progress.ts';
import {
  ACTIVITY_STORAGE_KEY,
  ACTIVITY_TEXT_LIMIT,
  createActivityLog,
  REPEAT_WINDOW_MS,
} from '../../../src/renderer/runtime/activity.ts';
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

  it('활동 기록의 시각: 오늘이면 시:분:초, 다른 날이면 연도를 넣은 날짜까지', () => {
    const now = new Date(2026, 11, 7, 0, 0, 1).getTime();
    expect(formatClock(new Date(2026, 11, 7, 0, 0, 0).getTime(), now)).toBe(
      '00:00:00'
    );
    expect(formatClock(new Date(2026, 11, 6, 23, 59, 59).getTime(), now)).toBe(
      '2026-12-06 23:59:59'
    );
    expect(formatClock(new Date(2025, 11, 7, 9, 5, 0).getTime(), now)).toBe(
      '2025-12-07 09:05:00'
    );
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
  it('not-implemented는 정해진 안내, 그 밖은 백엔드의 한 줄', () => {
    const notImplemented = Object.assign(new Error('x'), {
      code: 'not-implemented',
    });
    expect(isNotImplemented(notImplemented)).toBe(true);
    expect(errorText(notImplemented)).toBe(
      '이 버전에서는 아직 지원하지 않는 기능입니다.'
    );
    expect(errorText(new Error('연결이 끊어졌습니다.'))).toBe(
      '연결이 끊어졌습니다.'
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

describe('지원 현황은 docs/VERIFICATION.md의 현황표와 같다', () => {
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
      ['QEMU', '미정', '출처 미정'],
      ['scrcpy 5.0.1', '17.9MB', '대기'],
      ['Iris-EX APK 0.1.0', '20.0MB', '완료'],
      ['안드로이드 이미지 (redroid)', '약 0.87GB', '대기'],
    ]);
  });
});

describe('연결 입력 검사', () => {
  it('새 연결은 토큰이 있어야 하고, 고칠 때는 없어도 된다', () => {
    expect(validateDraft({ name: ' ', url: '', token: '' }, true)).toEqual({
      name: '이름을 입력해 주세요.',
      url: '주소를 입력해 주세요.',
      token: '토큰을 입력해 주세요.',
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
  it('licenses.data.ts가 패키지 정보에서 만든 것과 같다 (다르면 licenses.ts를 다시 돌린다)', async () => {
    const committed = readFileSync(join(REPO, DATA_FILE), 'utf8');
    expect(committed).toBe(await render());
  });

  it('Electron 판은 lockfile의 것', () => {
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

/** 시험용 저장소 (localStorage 의 getItem·setItem 만) */
function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('처음 설정 — 저장한 진행', () => {
  it('없거나 망가졌으면 처음부터, 모르는 단계는 버린다', () => {
    const empty = { path: 'local', done: [] };
    expect(readSetup(memoryStore())).toEqual(empty);
    for (const raw of ['{', 'null', '3', '"x"']) {
      expect(readSetup(memoryStore({ [SETUP_STORAGE_KEY]: raw }))).toEqual(
        empty
      );
    }
    expect(
      readSetup(memoryStore({ [SETUP_STORAGE_KEY]: '{"done":"verify"}' }))
    ).toEqual(empty);
    expect(
      readSetup(
        memoryStore({
          [SETUP_STORAGE_KEY]: JSON.stringify({
            path: 'remote',
            done: ['check', 'nope', 'notice', 7],
          }),
        })
      )
    ).toEqual({ path: 'remote', done: ['notice', 'check'] });
  });

  it('쓴 것을 그대로 읽는다, 끝남은 7단계(또는 이미 있는 Iris 연결)뿐', () => {
    const store = memoryStore();
    writeSetup({ path: 'local', done: ['notice', 'login'] }, store);
    expect(readSetup(store)).toEqual({
      path: 'local',
      done: ['notice', 'login'],
    });
    expect(isSetupComplete(readSetup(store))).toBe(false);
    expect(isSetupComplete({ path: 'local', done: ['verify'] })).toBe(true);
    expect(isSetupComplete({ path: 'remote', done: ['remote'] })).toBe(true);
  });

  it('상태로 아는 단계(3~6)는 저장한 값을 믿지 않는다, 1·2·7단계는 저장한 값으로', () => {
    const saved = {
      path: 'local' as const,
      done: [...LOCAL_STEPS],
    };
    expect([...mergeDone(absentStatus(), saved)]).toEqual([
      'notice',
      'check',
      'verify',
    ]);
    // 상태를 모르면 저장한 것만
    expect([
      ...mergeDone(undefined, { path: 'local', done: ['notice'] }),
    ]).toEqual(['notice']);
    // 모두 끝났으면 마지막 단계
    expect(firstOpenStep(new Set(LOCAL_STEPS))).toBe('verify');
    expect(
      firstOpenStep(new Set(['notice', 'check', 'remote']), 'remote')
    ).toBe('remote');
  });
});

describe('처음 설정 — 앱을 다시 열 때', () => {
  it('설정을 마치기 전이면 홈 대신 마법사, 이번 실행에서 "나중에 하기"를 눌렀으면 홈', () => {
    const run = newSetupRun();
    expect(run).toEqual({ deferred: false, opened: false });
    expect(showWizardFirst({ path: 'local', done: [] }, run)).toBe(true);
    expect(
      showWizardFirst({ path: 'local', done: ['notice', 'check'] }, run)
    ).toBe(true);
    expect(showWizardFirst({ path: 'local', done: ['verify'] }, run)).toBe(
      false
    );
    expect(showWizardFirst({ path: 'remote', done: ['remote'] }, run)).toBe(
      false
    );
    expect(
      showWizardFirst(
        { path: 'local', done: ['notice'] },
        { deferred: true, opened: true }
      )
    ).toBe(false);
  });

  it('처음 열면 끝낸 단계가 있어도 1단계, 그 뒤로는 다음에 할 단계', () => {
    const done = new Set(['notice', 'check', 'download'] as const);
    expect(openingStep(done, 'local', true)).toBe('notice');
    expect(openingStep(done, 'local', false)).toBe('android');
    expect(openingStep(new Set(['notice']), 'remote', true)).toBe('notice');
    expect(openingStep(new Set(['notice']), 'remote', false)).toBe('check');
  });
});

describe('활동 기록 — 저장', () => {
  it('저장한 줄을 읽어 새 것이 위로, 망가진 줄은 버린다', () => {
    const store = memoryStore({
      [ACTIVITY_STORAGE_KEY]: JSON.stringify([
        { id: 1, atMs: 100, text: '가' },
        { id: 2, atMs: 300, text: '나', key: 'k' },
        { id: 3, atMs: 'x', text: '다' },
        { id: 4, atMs: 200, text: '라', key: 5 },
        null,
        { id: 5, atMs: 300, text: '마' },
      ]),
    });
    const log = createActivityLog(store);
    expect(log.entries().map((e) => e.text)).toEqual(['마', '나', '가']);
    for (const raw of ['{', '{"a":1}']) {
      expect(
        createActivityLog(
          memoryStore({ [ACTIVITY_STORAGE_KEY]: raw })
        ).entries()
      ).toEqual([]);
    }
  });

  it('상태 아이콘(tone): 모르는 값은 버리고, 아이콘이 생기기 전에 저장한 로그 줄은 표의 수준으로 되살린다', () => {
    const store = memoryStore({
      [ACTIVITY_STORAGE_KEY]: JSON.stringify([
        { id: 1, atMs: 100, text: '경고', key: '100|warn|x|경고' },
        { id: 2, atMs: 200, text: '오류', key: '200|error|x|오류' },
        { id: 3, atMs: 300, text: '정보', key: '300|info|x|정보' },
        {
          id: 4,
          atMs: 400,
          text: '이미 있음',
          key: '400|warn|x|a',
          tone: 'bad',
        },
        { id: 5, atMs: 500, text: '표 없음' },
        { id: 6, atMs: 600, text: '이상한 값', tone: 'accent' },
        { id: 7, atMs: 700, text: '정상', tone: 'good' },
      ]),
    });
    expect(
      createActivityLog(store)
        .entries()
        .map((e) => [e.text, e.tone])
    ).toEqual([
      ['정상', 'good'],
      ['표 없음', undefined],
      ['이미 있음', 'bad'],
      ['정보', undefined],
      ['오류', 'bad'],
      ['경고', 'warn'],
    ]);
  });

  it('정해진 줄 수까지만, 같은 표의 줄은 한 번, 바뀌면 알리고 그만 들으면 알리지 않는다', () => {
    const store = memoryStore();
    const log = createActivityLog(store, 2);
    const heard: number[] = [];
    const stop = log.subscribe(() => heard.push(log.entries().length));
    const before = log.entries();
    log.add({ text: '하나', atMs: 1, key: 'a' });
    log.add({ text: '하나', atMs: 1, key: 'a' });
    expect(log.entries()).not.toBe(before);
    log.add({ text: '둘', atMs: 2, collapse: true });
    log.add({ text: '둘', atMs: 3, collapse: true });
    log.add({ text: '셋', atMs: 4 });
    expect(heard).toEqual([1, 2, 2]);
    expect(log.entries().map((e) => e.text)).toEqual(['셋', '둘']);
    expect(JSON.parse(store.data.get(ACTIVITY_STORAGE_KEY) as string)).toEqual([
      { id: 3, atMs: 4, text: '셋' },
      { id: 2, atMs: 2, text: '둘' },
    ]);
    stop();
    log.add({ text: '넷', atMs: 5 });
    expect(heard).toHaveLength(3);
    // 다시 열면 그대로
    expect(
      createActivityLog(store, 2)
        .entries()
        .map((e) => e.text)
    ).toEqual(['넷', '셋']);
  });
});

describe('활동 기록 — 되풀이 · 긴 줄 · 저장 실패', () => {
  it('되풀이되는 진행만, 잠깐 사이일 때만 한 줄로 — 상태 변화는 같은 글이어도 따로', () => {
    const log = createActivityLog(memoryStore());
    log.add({ text: '다운로드 중', atMs: 0, collapse: true });
    log.add({
      text: '다운로드 중',
      atMs: REPEAT_WINDOW_MS - 1,
      collapse: true,
    });
    log.add({ text: '다운로드 중', atMs: REPEAT_WINDOW_MS, collapse: true });
    log.add({ text: '안드로이드 실행 중', atMs: REPEAT_WINDOW_MS + 1 });
    log.add({ text: '안드로이드 실행 중', atMs: REPEAT_WINDOW_MS + 2 });
    expect(log.entries().map((e) => [e.atMs, e.text])).toEqual([
      [REPEAT_WINDOW_MS + 2, '안드로이드 실행 중'],
      [REPEAT_WINDOW_MS + 1, '안드로이드 실행 중'],
      [REPEAT_WINDOW_MS, '다운로드 중'],
      [0, '다운로드 중'],
    ]);
  });

  it('긴 줄은 줄여 남기고, 저장 공간에 쓰지 못해도 화면의 기록은 이어 간다', () => {
    const store = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const log = createActivityLog(store);
    const heard: string[] = [];
    log.subscribe(() => heard.push('변경됨'));
    log.add({ text: '가'.repeat(ACTIVITY_TEXT_LIMIT + 5), atMs: 1 });
    expect(heard).toEqual(['변경됨']);
    expect(log.entries()[0]?.text).toBe(`${'가'.repeat(ACTIVITY_TEXT_LIMIT)}…`);
  });
});
