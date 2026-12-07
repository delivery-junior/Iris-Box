// adb 인증: 설치마다 만든 RSA 키 하나로만 안드로이드의 adbd 에 붙는다 (docs/SECURITY.md "adb").
//
// 안드로이드 쪽: 이미지가 `ro.adb.secure=1` 로 뜨고(compose.yaml · vm 게스트의 android-up), adbd 는 화면 보기 동안만 켠다
// (image/iris-ex.rc 의 iris.adb.session). 화면을 열 때마다 /data/misc/adb/adb_keys 를 이 설치의 공개 키 한 줄로 덮어쓴다 —
// 누가 화면에서 "USB 디버깅 허용"을 눌러 다른 키가 들어갔어도 다음 화면 보기 때 지워진다.
// 호스트 쪽: 개인 키는 설정 폴더의 adb/adbkey (600). 화면 보기는 그 경로를 scrcpy 의 adb 에 ADB_VENDOR_KEYS 로 넘긴다.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { join } from 'node:path';
import { fail } from './config.ts';

/** adbd 가 받아들일 공개 키 목록 (안드로이드 안). adbd 는 인증할 때마다 이 파일을 다시 읽는다 */
export const ADB_KEYS_FILE = '/data/misc/adb/adb_keys';
const KEY_BITS = 2048;
/** adbSessionOn 이 인증이 꺼진 안드로이드에서 멈출 때 남기는 말 (오류 첫 줄로 사용자에게 보인다) */
export const INSECURE =
  'adb 인증이 꺼진 상태로 실행 중이어서 열지 않습니다 (ro.adb.secure=0). iris-box down 뒤 up으로 다시 시작하세요 (vm은 게스트도 새로 만드세요)';
const WORDS = KEY_BITS / 32;
const COMMENT = 'iris-box';

/** 이 lease 의 표시 (iris.adb.session 의 값). 0 은 "아무 화면도 열려 있지 않음" 이라 쓰지 않는다 */
export function sessionId(): string {
  return `s${randomBytes(6).toString('hex')}`;
}

const SESSION_ID = /^s[0-9a-f]{12}$/;
const checked = (id: string) => {
  if (!SESSION_ID.test(id)) throw new TypeError(`bad adb session id: ${id}`);
  return id;
};

/**
 * 화면 보기를 시작할 때 안드로이드 root 셸에서 실행한다. 표준 입력: adb_keys 한 줄.
 * 키를 넣고, adbd 의 주인을 이 lease 로 적고(iris.adb.session=<id>) 켠 뒤, 5555 를 듣기 시작할 때까지(최대 약 5초) 기다린다.
 * 못 들으면 1 로 끝난다. /proc/net/tcp6 의 `:15B3`(5555) · 상태 `0A`(LISTEN) 줄로 본다.
 */
export function adbSessionOn(id: string): string {
  return [
    // 인증이 꺼진 채 뜬 안드로이드(이 변경 전에 만든 컨테이너·게스트)에서는 켜지 않는다 — 키 없이 누구나 붙는다
    `{ [ "$(getprop ro.adb.secure)" = 1 ] || { echo "${INSECURE}" >&2; exit 3; }; }`,
    `cat > ${ADB_KEYS_FILE}.new`,
    `chown system:shell ${ADB_KEYS_FILE}.new`,
    `chmod 640 ${ADB_KEYS_FILE}.new`,
    `mv ${ADB_KEYS_FILE}.new ${ADB_KEYS_FILE}`,
    `setprop iris.adb.session ${checked(id)}`,
    'setprop ctl.start adbd',
    'i=0; until grep -qE ":15B3 [0-9A-F]+:0000 0A" /proc/net/tcp6 /proc/net/tcp; do i=$((i+1)); [ $i -gt 50 ] && exit 1; sleep 0.1; done',
  ].join(' && ');
}

/**
 * 화면 보기를 끝낼 때. adbd 의 주인이 아직 이 lease 일 때만 끈다 — 그 사이 다른 화면 보기가 열렸으면 그쪽을 끊지 않는다.
 * 새 이미지는 iris.adb.session=0 이 되면 init 이 adbd 를 끄고(image/iris-ex.rc), 그 규칙이 없는 옛 이미지도 끄도록 직접 멈춘다.
 */
export function adbSessionOff(id: string): string {
  return `if [ "$(getprop iris.adb.session)" = ${checked(id)} ]; then setprop iris.adb.session 0; setprop ctl.stop adbd; fi`;
}

export interface AdbKey {
  /** 개인 키 파일 (PEM, 600). adb 의 ADB_VENDOR_KEYS 로 넘긴다 */
  keyFile: string;
  /** adb_keys 에 넣을 한 줄 (안드로이드 형식 공개 키 + 이름) */
  publicKey: string;
}

/** 작은 쪽 바이트부터 len 바이트 */
function littleEndian(value: bigint, length: number): Buffer {
  const out = Buffer.alloc(length);
  let rest = value;
  for (let i = 0; i < length; i++) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

/**
 * adb 가 쓰는 안드로이드 RSA 공개 키 형식 (system/core 의 android_pubkey):
 * 단어 수 · -1/n[0] mod 2^32 · n · R^2 mod n (R = 2^2048) · e — 모두 작은 쪽부터. base64 뒤에 이름을 붙인다.
 */
export function androidPublicKey(key: KeyObject, comment = COMMENT): string {
  const jwk = key.export({ format: 'jwk' });
  const n = BigInt(
    `0x${Buffer.from(jwk.n as string, 'base64url').toString('hex')}`
  );
  const e = BigInt(
    `0x${Buffer.from(jwk.e as string, 'base64url').toString('hex')}`
  );
  if (n >> BigInt(KEY_BITS - 1) !== 1n)
    fail(`adb 키는 RSA ${KEY_BITS}비트여야 합니다.`, 'config');
  const word = 1n << 32n;
  const n0 = n % word;
  // n0 의 2^32 에 대한 역원 (뉴턴 반복 — 홀수 n0 에서 5번이면 32비트가 맞는다)
  let inverse = 1n;
  for (let i = 0; i < 5; i++) inverse = (inverse * (2n - n0 * inverse)) % word;
  const n0inv = (word - inverse) % word;
  const rr = (1n << BigInt(KEY_BITS * 2)) % n;
  const body = Buffer.concat([
    littleEndian(BigInt(WORDS), 4),
    littleEndian(n0inv, 4),
    littleEndian(n, KEY_BITS / 8),
    littleEndian(rr, KEY_BITS / 8),
    littleEndian(e, 4),
  ]);
  return `${body.toString('base64')} ${comment}`;
}

/** 새 RSA 키 (PKCS#1 PEM). 테스트에서 바꿀 수 있게 따로 둔다 */
export function generateAdbPrivateKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: KEY_BITS,
    publicExponent: 0x10001,
  });
  return privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
}

/**
 * 이 설치의 adb 키. 없으면 만든다 (home/adb/adbkey, 폴더 700 · 파일 600).
 * 새 키는 옆 임시 파일에 다 쓴 뒤 하드 링크로 내놓는다 — 다른 프로세스는 다 쓴 키만 보고, 동시에 만들면 먼저 건 쪽 하나만 남는다.
 * 이미 있으면 보통 파일인지 보고(심볼릭 링크 등은 거절) 권한이 넓어져 있으면 700 · 600 으로 좁힌다.
 */
export function ensureAdbKey(
  home: string,
  generate: () => string = generateAdbPrivateKey
): AdbKey {
  const dir = join(home, 'adb');
  const keyFile = join(dir, 'adbkey');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  narrow(dir, 0o700, (s) => s.isDirectory());
  // 끊긴 심볼릭 링크도 없는 것으로 보지만, 링크는 EEXIST 로 실패하고 아래에서 거절된다
  if (!existsSync(keyFile)) {
    const temp = `${keyFile}.${process.pid}.${randomBytes(4).toString('hex')}`;
    try {
      writeFileSync(temp, generate(), { flag: 'wx', mode: 0o600 });
      linkSync(temp, keyFile);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    } finally {
      rmSync(temp, { force: true });
    }
  }
  narrow(keyFile, 0o600, (s) => s.isFile());
  let key: KeyObject;
  try {
    key = createPublicKey(createPrivateKey(readFileSync(keyFile, 'utf8')));
  } catch {
    fail(
      `adb 키 파일을 읽지 못했습니다: ${keyFile}. 삭제하면 다음 화면 보기 때 새로 만듭니다.`,
      'config'
    );
  }
  return { keyFile, publicKey: androidPublicKey(key) };
}

/** 기대한 종류가 아니면 거절하고, 다른 사용자에게 열린 권한이 있으면 mode 로 좁힌다 */
function narrow(path: string, mode: number, kind: (s: Stats) => boolean): void {
  const stat = lstatSync(path);
  if (!kind(stat))
    fail(
      `adb 키 경로가 일반 파일·폴더가 아닙니다(심볼릭 링크 등): ${path}. 삭제하면 다음 화면 보기 때 새로 만듭니다.`,
      'config'
    );
  if (stat.mode & 0o077) chmodSync(path, mode);
}
