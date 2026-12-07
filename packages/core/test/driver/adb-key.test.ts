// 설치마다 만드는 adb 키: 안드로이드 공개 키 형식이 맞는지(adb 의 android_pubkey 와 같은 계산), 파일 권한, 다시 쓰기, 깨진 파일.
import assert from 'node:assert/strict';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  ADB_KEYS_FILE,
  ADB_SESSION_OFF,
  ADB_SESSION_ON,
  androidPublicKey,
  ensureAdbKey,
  generateAdbPrivateKey,
} from '../../src/driver/index.ts';
import { fakeSys, isCli } from './helpers.ts';

/** 작은 쪽 바이트부터 읽은 정수 */
const fromLittleEndian = (b: Buffer) => {
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]!);
  return x;
};

it('androidPublicKey: 단어 수 · n0inv · n · R² mod n · e 를 작은 쪽부터, base64 뒤에 이름', () => {
  const pem = generateAdbPrivateKey();
  assert.match(pem, /^-----BEGIN RSA PRIVATE KEY-----\n/);
  const pub = createPublicKey(createPrivateKey(pem));
  const line = androidPublicKey(pub);
  const [b64, name] = line.split(' ');
  assert.equal(name, 'iris-box');
  const body = Buffer.from(b64!, 'base64');
  assert.equal(body.length, 4 + 4 + 256 + 256 + 4);
  assert.equal(body.readUInt32LE(0), 64);
  const n = BigInt(
    `0x${Buffer.from(pub.export({ format: 'jwk' }).n as string, 'base64url').toString('hex')}`
  );
  assert.equal(fromLittleEndian(body.subarray(8, 264)), n);
  // n0inv · n[0] ≡ -1 (mod 2^32)
  const n0inv = BigInt(body.readUInt32LE(4));
  assert.equal((n0inv * (n % 2n ** 32n)) % 2n ** 32n, 2n ** 32n - 1n);
  assert.equal(fromLittleEndian(body.subarray(264, 520)), 2n ** 4096n % n);
  assert.equal(body.readUInt32LE(520), 65537);
  assert.equal(androidPublicKey(pub, 'me@host').split(' ')[1], 'me@host');
});

it('androidPublicKey: 2048비트가 아닌 키는 받지 않는다', () => {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  assert.throws(() => androidPublicKey(publicKey), isCli(/RSA 2048비트/));
});

it('ensureAdbKey: 없으면 만들고(폴더 700 · 파일 600) 있으면 그대로 쓴다', () => {
  const sys = fakeSys();
  let made = 0;
  const generate = () => {
    made++;
    return generateAdbPrivateKey();
  };
  const first = ensureAdbKey(sys.home, generate);
  assert.equal(first.keyFile, join(sys.home, 'adb', 'adbkey'));
  assert.equal(statSync(first.keyFile).mode & 0o777, 0o600);
  assert.equal(statSync(join(sys.home, 'adb')).mode & 0o777, 0o700);
  const again = ensureAdbKey(sys.home, generate);
  assert.equal(made, 2); // 만들기는 불러도 'wx' 가 기존 파일을 지킨다
  assert.deepEqual(again, first);
  assert.equal(
    createPrivateKey(readFileSync(first.keyFile, 'utf8')).asymmetricKeyType,
    'rsa'
  );
  // 기본 생성기로도
  assert.match(ensureAdbKey(fakeSys().home).publicKey, / iris-box$/);
});

it('ensureAdbKey: 쓰기 오류는 그대로, 깨진 키 파일은 지우라고 알린다', () => {
  const sys = fakeSys();
  assert.throws(
    () =>
      ensureAdbKey(sys.home, () => {
        throw new Error('no entropy');
      }),
    /no entropy/
  );
  mkdirSync(join(sys.home, 'adb'), { recursive: true });
  writeFileSync(join(sys.home, 'adb', 'adbkey'), 'not a key');
  assert.throws(
    () => ensureAdbKey(sys.home),
    isCli(/adb 키 파일을 읽지 못했습니다: .*adbkey — 지우면/)
  );
});

it('adbd 켜기·끄기 명령: 키 파일을 바꿔 넣고 세션 속성으로 켜고 끈다', () => {
  assert.match(ADB_SESSION_ON, new RegExp(`cat > ${ADB_KEYS_FILE}\\.new`));
  assert.match(ADB_SESSION_ON, /chmod 640 .* && mv .*adb_keys\.new .*adb_keys/);
  assert.match(
    ADB_SESSION_ON,
    /setprop iris\.adb\.session 1 && setprop ctl\.start adbd/
  );
  assert.match(ADB_SESSION_ON, /:15B3 .*0A" \/proc\/net\/tcp6/);
  assert.equal(
    ADB_SESSION_OFF,
    'setprop iris.adb.session 0; setprop ctl.stop adbd'
  );
});

it('저장소의 구성: 두 드라이버 모두 ro.adb.secure=1 로 띄우고, 이미지는 세션 밖에서 adbd 를 끈다', () => {
  const repo = (path: string) =>
    readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
  assert.match(repo('compose.yaml'), /^ {6}- ro\.adb\.secure=1$/m);
  // adb 포트는 compose 에서도 내보내지 않는다
  assert.doesNotMatch(repo('compose.yaml'), /:5555"/);
  assert.match(
    repo('vm/guest/rootfs/usr/local/lib/iris-box/android-up'),
    /ro\.build\.characteristics=tablet ro\.adb\.secure=1 \\$/m
  );
  const rc = repo('image/iris-ex.rc');
  assert.match(rc, /^on early-init\n {4}setprop iris\.adb\.session 0$/m);
  assert.match(
    rc,
    /^on property:init\.svc\.adbd=running && property:iris\.adb\.session=0\n {4}stop adbd$/m
  );
});
