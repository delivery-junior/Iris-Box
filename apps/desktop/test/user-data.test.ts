import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  USER_DATA_LOG,
  chooseUserData,
  nodeUserDataFs,
  processAlive,
  settleUserData,
  type UserDataFs,
} from '../src/main/user-data.ts';

/** 임시 <appData>. 진짜 홈 폴더는 건드리지 않는다 */
function appData() {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-userdata-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    old: join(dir, '@iris-box', 'desktop'),
    next: join(dir, 'Iris-Box'),
  };
}

/** rc.2 가 남긴 옛 폴더 (설정 파일과 VM 디스크 하나) */
function legacy(old: string) {
  mkdirSync(join(old, 'vm'), { recursive: true });
  writeFileSync(join(old, '.env'), 'IRIS_BOX_DRIVER=vm\n');
  writeFileSync(join(old, 'vm', 'disk.qcow2'), 'disk');
}

const dead = 'dead';
/** 진짜 파일 시스템 + 정해 준 pid 만 살아 있다고 답한다 */
const withAlive = (...alive: number[]): UserDataFs => ({
  ...nodeUserDataFs,
  isAlive: (pid) => alive.includes(pid),
  hostname: () => 'host',
});

describe('설정 폴더 고르기·옮기기 (main/user-data.ts)', () => {
  it('처음 설치: Electron 이 만든 빈 옛 폴더를 치우고 새 폴더를 쓴다', () => {
    const { dir, old, next } = appData();
    mkdirSync(old, { recursive: true });
    expect(chooseUserData(dir, withAlive())).toEqual({ dir: next });
    expect(existsSync(join(dir, '@iris-box'))).toBe(false);
  });

  it('옛 폴더만 있고 아무도 쓰지 않으면 이름을 바꿔 옮긴다 (데이터 그대로)', () => {
    const { dir, old, next } = appData();
    legacy(old);
    const choice = chooseUserData(dir, withAlive());
    expect(choice.dir).toBe(next);
    expect(choice.note).toContain('옮겼습니다');
    expect(readFileSync(join(next, '.env'), 'utf8')).toBe(
      'IRIS_BOX_DRIVER=vm\n'
    );
    expect(readFileSync(join(next, 'vm', 'disk.qcow2'), 'utf8')).toBe('disk');
    expect(existsSync(join(dir, '@iris-box'))).toBe(false);
  });

  it('@iris-box 아래에 다른 것이 있으면 그 폴더는 남긴다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    mkdirSync(join(dir, '@iris-box', 'other'));
    expect(chooseUserData(dir, withAlive()).dir).toBe(next);
    expect(readdirSync(join(dir, '@iris-box'))).toEqual(['other']);
  });

  it.each([
    ['떠 있는 rc.2 의 앱 하나만 잠금', 'host-4242', [4242], '다른 Iris-Box'],
    ['pid 를 읽을 수 없는 잠금', 'weird', [], '다른 Iris-Box'],
    [
      '다른 컴퓨터가 적은 잠금 (공유 홈 폴더)',
      'elsewhere-4242',
      [],
      '다른 Iris-Box',
    ],
  ])('%s → 옮기지 않고 이번에는 옛 폴더를 쓴다', (_, link, alive, reason) => {
    const { dir, old, next } = appData();
    legacy(old);
    const fs: UserDataFs = {
      ...withAlive(...alive),
      readlink: (path) =>
        path === join(old, 'SingletonLock') ? link : undefined,
    };
    const choice = chooseUserData(dir, fs);
    expect(choice.dir).toBe(old);
    expect(choice.note).toContain(reason);
    expect(existsSync(join(old, '.env'))).toBe(true);
    expect(existsSync(next)).toBe(false);
  });

  it('남은 잠금(그 pid 가 죽었다)은 막지 않는다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    const fs: UserDataFs = { ...withAlive(), readlink: () => 'host-4242' };
    expect(chooseUserData(dir, fs).dir).toBe(next);
  });

  it('옛 폴더의 VM(QEMU)이 켜져 있으면 옮기지 않는다. 꺼졌으면(남은 pid 파일) 옮긴다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    writeFileSync(join(old, 'vm', 'qemu.pid'), '777\n');
    const running = chooseUserData(dir, withAlive(777));
    expect(running.dir).toBe(old);
    expect(running.note).toContain('VM(QEMU)');
    expect(existsSync(next)).toBe(false);

    expect(chooseUserData(dir, withAlive()).dir).toBe(next);
    expect(existsSync(join(next, 'vm', 'qemu.pid'))).toBe(true);
  });

  it.each([
    [Object.assign(new Error('busy'), { code: 'EBUSY' }), 'EBUSY'],
    [new Error('no code'), 'unknown'],
  ])(
    '이름 바꾸기가 실패하면 아무것도 지우지 않고 옛 폴더를 쓴다 (%s)',
    (error, code) => {
      const { dir, old, next } = appData();
      legacy(old);
      const fs: UserDataFs = {
        ...withAlive(),
        rename: () => {
          throw error;
        },
      };
      const choice = chooseUserData(dir, fs);
      expect(choice.dir).toBe(old);
      expect(choice.note).toContain(`(${code})`);
      expect(choice.note).toContain('아무것도 지우지 않았고');
      expect(readFileSync(join(old, 'vm', 'disk.qcow2'), 'utf8')).toBe('disk');
      expect(existsSync(next)).toBe(false);
    }
  );

  it('동시에 뜬 다른 실행이 먼저 옮겼으면(이름 바꾸기가 ENOENT) 옮겨진 새 폴더를 쓴다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    const fs: UserDataFs = {
      ...withAlive(),
      rename: (from, to) => {
        nodeUserDataFs.rename(from, to);
        throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      },
    };
    expect(chooseUserData(dir, fs)).toEqual({ dir: next });
    expect(readFileSync(join(next, '.env'), 'utf8')).toBe(
      'IRIS_BOX_DRIVER=vm\n'
    );
  });

  it('둘 다 있으면 새 폴더를 쓰고 옛 폴더는 건드리지 않는다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    mkdirSync(next);
    const choice = chooseUserData(dir, withAlive());
    expect(choice.dir).toBe(next);
    expect(choice.note).toContain('둘 다');
    expect(existsSync(join(old, '.env'))).toBe(true);
  });
});

describe('settleUserData', () => {
  const fakeApp = (appDataDir: string, switched = false) => ({
    commandLine: { hasSwitch: vi.fn(() => switched) },
    getPath: (name: 'appData' | 'userData') =>
      name === 'appData' ? appDataDir : join(appDataDir, dead),
    setPath: vi.fn(),
  });
  const now = () => new Date('2026-12-07T00:00:00.000Z');

  it('--user-data-dir 로 준 폴더(e2e)는 그대로 쓰고 옮기지 않는다', () => {
    const { dir, old } = appData();
    legacy(old);
    const app = fakeApp(dir, true);
    expect(settleUserData(app)).toBe(join(dir, dead));
    expect(app.commandLine.hasSwitch).toHaveBeenCalledWith('user-data-dir');
    expect(app.setPath).not.toHaveBeenCalled();
    expect(existsSync(join(old, '.env'))).toBe(true);
  });

  it('고른 폴더를 Electron 에 알리고, 한 일을 새 폴더의 로그에 한 줄 남긴다', () => {
    const { dir, old, next } = appData();
    legacy(old);
    const app = fakeApp(dir);
    expect(settleUserData(app, withAlive(), now)).toBe(next);
    expect(app.setPath).toHaveBeenCalledWith('userData', next);
    expect(readFileSync(join(next, USER_DATA_LOG), 'utf8')).toMatch(
      /^2026-12-07T00:00:00\.000Z 설정 폴더를 옮겼습니다: .+\n$/
    );
  });

  it('남길 것이 없으면 로그를 만들지 않고, 로그를 못 써도 앱은 뜬다', () => {
    const { dir, old, next } = appData();
    const quiet = fakeApp(dir);
    expect(settleUserData(quiet)).toBe(next);
    expect(existsSync(next)).toBe(false);

    legacy(old);
    const fs: UserDataFs = {
      ...withAlive(),
      append: () => {
        throw new Error('read-only');
      },
    };
    expect(settleUserData(fakeApp(dir), fs)).toBe(next);
  });
});

describe('processAlive', () => {
  it('신호를 보낼 수 있거나 권한만 없으면(EPERM) 살아 있다', () => {
    expect(nodeUserDataFs.isAlive(process.pid)).toBe(true);
    expect(nodeUserDataFs.hostname()).toBe(hostname());
    const fail = (code: string) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(processAlive(1, fail('EPERM'))).toBe(true);
    expect(processAlive(1, fail('ESRCH'))).toBe(false);
  });
});
