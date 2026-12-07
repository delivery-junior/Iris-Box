// 앱 설정 폴더(Electron 의 userData)를 제품 이름 "Iris-Box" 로 정하고, rc.1·rc.2 의 옛 폴더가 있으면 한 번 옮긴다.
//
// 왜: Electron 은 userData 를 <appData>/<package.json 의 productName 또는 name> 으로 정한다. 앱의 package.json 에는
// productName 이 없어서(electron-builder 의 productName 은 설치 파일 이름 쪽에만 쓰인다) rc.2 까지는 name 인
// "@iris-box/desktop" 이 폴더 이름이었다 (macOS 실기에서 확인: ~/Library/Application Support/@iris-box/desktop).
//
// 어떻게: main 이 맨 먼저(app 이 준비되기 전, 앱 하나만 잠금보다 먼저) app.setPath('userData', <appData>/Iris-Box) 를 부른다.
// - app.setName 은 쓰지 않는다. Electron 45 에서 setName 은 userData 를 바꾸지 않고, 앱 이름은 macOS 키체인 항목
//   ("<앱 이름> Safe Storage")·Linux 비밀 저장소의 이름에 쓰여서 바꾸면 rc.2 에 저장한 비밀값을 풀 수 없게 된다.
// - --user-data-dir 로 폴더를 준 실행(e2e, 포장 확인)은 그대로 둔다 — setPath 가 그 값을 덮어쓰기 때문이다.
//
// 옮기기는 이름 바꾸기(rename) 한 번뿐이다. 같은 <appData> 안이라 한 번에 되거나 아무것도 바뀌지 않는다 — 복사하고 지우는 일은 없다.
// 옛 폴더를 다른 Iris-Box(rc.2)나 그 폴더의 VM(QEMU)이 쓰고 있거나 이름 바꾸기가 실패하면 옮기지 않고 이번에는 옛 폴더를 쓴다
// (새 폴더를 만들지 않으므로 다음 실행에 다시 시도한다). 무엇을 했는지는 <설정 폴더>/logs/user-data.log 에 한 줄 남긴다.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmdirSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** 설정 폴더 이름 (<appData> 아래) */
export const USER_DATA_DIRNAME = 'Iris-Box';
/** rc.1·rc.2 의 설정 폴더 (<appData> 아래) — package.json 의 name "@iris-box/desktop" 으로 Electron 이 정한 곳 */
export const LEGACY_USER_DATA = ['@iris-box', 'desktop'] as const;
/** 옮긴 일을 적는 파일 (<설정 폴더> 아래) */
export const USER_DATA_LOG = join('logs', 'user-data.log');

/** 쓰는 파일 시스템 일. 기본은 진짜 (nodeUserDataFs) */
export interface UserDataFs {
  exists(path: string): boolean;
  /** 심볼릭 링크가 가리키는 곳. 없으면 undefined */
  readlink(path: string): string | undefined;
  /** 없으면 undefined */
  readFile(path: string): string | undefined;
  rename(from: string, to: string): void;
  /** 빈 폴더만 지운다 (비어 있지 않으면 던진다) */
  rmdir(path: string): void;
  append(path: string, text: string): void;
  isAlive(pid: number): boolean;
  /** 이 컴퓨터의 호스트 이름 (Chromium 이 SingletonLock 에 적는 것과 같은 gethostname) */
  hostname(): string;
}

/** 그 pid 의 프로세스가 살아 있는지. 권한이 없어 신호를 못 보내도(EPERM) 살아 있는 것이다 */
export function processAlive(
  pid: number,
  kill: (pid: number, signal: 0) => void = (target, signal) =>
    process.kill(target, signal)
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const orUndefined = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};

export const nodeUserDataFs: UserDataFs = {
  exists: existsSync,
  readlink: (path) => orUndefined(() => readlinkSync(path)),
  readFile: (path) => orUndefined(() => readFileSync(path, 'utf8')),
  rename: renameSync,
  rmdir: rmdirSync,
  append(path, text) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, text, { mode: 0o600 });
  },
  isAlive: (pid) => processAlive(pid),
  hostname,
};

export interface UserDataChoice {
  /** 이번 실행의 설정 폴더 */
  dir: string;
  /** 로그에 남길 한 줄 (옮겼거나, 옮기지 않은 까닭) */
  note?: string;
}

/** 옛 폴더를 지금 누가 쓰고 있으면 그 까닭, 아니면 undefined */
function busyReason(old: string, fs: UserDataFs): string | undefined {
  // macOS·Linux 의 Chromium 은 앱 하나만 잠금을 <설정 폴더>/SingletonLock → "<호스트>-<pid>" 링크로 둔다.
  // Windows 에는 이 링크가 없고, 떠 있는 앱이 폴더 안 파일을 열고 있어 이름 바꾸기가 실패한다.
  const lock = fs.readlink(join(old, 'SingletonLock'));
  if (lock !== undefined) {
    // 다른 컴퓨터가 적은 잠금(공유 홈 폴더)은 그 pid 를 여기서 확인할 수 없으므로 쓰고 있다고 본다
    const [, host, pid] = /^(.*)-(\d+)$/.exec(lock) ?? [];
    if (
      pid === undefined ||
      host !== fs.hostname() ||
      fs.isAlive(Number(pid))
    ) {
      return '다른 Iris-Box가 해당 폴더를 사용 중이어서';
    }
  }
  // vm 드라이버의 QEMU 는 앱과 떨어져 돈다(detached). 그 폴더의 소켓·디스크를 쓰고 있으면 옮기지 않는다
  const qemu = Number(fs.readFile(join(old, 'vm', 'qemu.pid'))?.trim());
  if (qemu > 0 && fs.isAlive(qemu))
    return '해당 폴더의 VM(QEMU)이 실행 중이어서';
  return undefined;
}

/** 빈 폴더면 지운다. 비어 있지 않거나 없으면 그대로 */
function removeIfEmpty(dir: string, fs: UserDataFs): void {
  try {
    fs.rmdir(dir);
  } catch {
    // 비어 있지 않다(사용자 데이터) — 지우지 않는다
  }
}

/** 이번 실행의 설정 폴더를 고르고, 옛 폴더만 있으면 새 이름으로 옮긴다 */
export function chooseUserData(
  appData: string,
  fs: UserDataFs = nodeUserDataFs
): UserDataChoice {
  const next = join(appData, USER_DATA_DIRNAME);
  const old = join(appData, ...LEGACY_USER_DATA);
  // Electron 은 main 코드보다 먼저 package.json 의 name 으로 빈 옛 폴더를 만든다 (Linux 의 Electron 45 에서 확인).
  // 비어 있으면 치운다 — rmdir 은 빈 폴더만 지운다
  removeIfEmpty(old, fs);
  removeIfEmpty(dirname(old), fs);
  if (!fs.exists(old)) return { dir: next };
  if (fs.exists(next)) {
    return {
      dir: next,
      note: `이전 설정 폴더와 새 설정 폴더가 모두 있어 새 폴더를 사용합니다. 이전 폴더는 변경하지 않았습니다: ${old}`,
    };
  }
  const busy = busyReason(old, fs);
  if (busy !== undefined) {
    return {
      dir: old,
      note: `${busy} 이전 설정 폴더를 옮기지 않았습니다. 이번 실행에는 이전 폴더를 사용하고, 다음 실행 때 다시 시도합니다: ${old}`,
    };
  }
  try {
    fs.rename(old, next);
  } catch (error) {
    // 동시에 뜬 다른 실행이 방금 옮겼다 — 옮겨진 새 폴더를 쓴다 (그쪽과 앱 하나만 잠금으로 겨루게)
    if (!fs.exists(old) && fs.exists(next)) return { dir: next };
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
    return {
      dir: old,
      note: `이전 설정 폴더를 옮기지 못했습니다(${code}). 삭제한 것은 없으며, 이번 실행에는 이전 폴더를 사용하고 다음 실행 때 다시 시도합니다: ${old}`,
    };
  }
  removeIfEmpty(dirname(old), fs);
  return { dir: next, note: `설정 폴더를 옮겼습니다: ${old} → ${next}` };
}

/** Electron app 가운데 쓰는 부분 */
export interface UserDataApp {
  commandLine: { hasSwitch(name: string): boolean };
  getPath(name: 'appData' | 'userData'): string;
  setPath(name: 'userData', path: string): void;
}

/**
 * 설정 폴더를 정해 app 에 알리고 그 경로를 돌려준다. app 이 준비되기 전, 다른 무엇보다 먼저 부른다.
 * --user-data-dir 로 폴더를 준 실행은 그 폴더를 그대로 쓴다.
 */
export function settleUserData(
  app: UserDataApp,
  fs: UserDataFs = nodeUserDataFs,
  now: () => Date = () => new Date()
): string {
  if (app.commandLine.hasSwitch('user-data-dir'))
    return app.getPath('userData');
  const choice = chooseUserData(app.getPath('appData'), fs);
  app.setPath('userData', choice.dir);
  if (choice.note !== undefined) {
    try {
      fs.append(
        join(choice.dir, USER_DATA_LOG),
        `${now().toISOString()} ${choice.note}\n`
      );
    } catch {
      // 로그를 못 남겨도 앱은 뜬다
    }
  }
  return choice.dir;
}
