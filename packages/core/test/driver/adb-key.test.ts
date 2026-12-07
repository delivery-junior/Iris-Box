// 설치마다 만드는 adb 키: 안드로이드 공개 키 형식이 맞는지(adb 의 android_pubkey 와 같은 계산), 파일 권한, 다시 쓰기, 깨진 파일.
import assert from 'node:assert/strict';
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  ADB_KEYS_FILE,
  adbSessionOff,
  adbSessionOn,
  androidPublicKey,
  ensureAdbKey,
  generateAdbPrivateKey,
  sessionId,
} from '../../src/driver/index.ts';
import { INSECURE } from '../../src/driver/adb-key.ts';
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
  // 더 긴 키도 adb 형식(단어 64개)에 맞지 않아 거절된다 — 짧은 키는 CodeQL 이 막으므로 긴 쪽으로 확인
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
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
  assert.equal(made, 1); // 있으면 만들지 않는다
  assert.deepEqual(again, first);
  // 권한이 넓어져 있으면 좁힌다
  chmodSync(first.keyFile, 0o644);
  chmodSync(join(sys.home, 'adb'), 0o755);
  assert.deepEqual(ensureAdbKey(sys.home, generate), first);
  assert.equal(statSync(first.keyFile).mode & 0o777, 0o600);
  assert.equal(statSync(join(sys.home, 'adb')).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(join(sys.home, 'adb')), ['adbkey']);
  assert.equal(
    createPrivateKey(readFileSync(first.keyFile, 'utf8')).asymmetricKeyType,
    'rsa'
  );
  // 기본 생성기로도
  assert.match(ensureAdbKey(fakeSys().home).publicKey, / iris-box$/);
});

it('ensureAdbKey: 동시에 만들면 먼저 내놓은 키 하나만 남고, 임시 파일은 남기지 않는다', () => {
  const sys = fakeSys();
  const keyFile = join(sys.home, 'adb', 'adbkey');
  const winner = generateAdbPrivateKey();
  const got = ensureAdbKey(sys.home, () => {
    // 이 프로세스가 키를 다 만드는 사이 다른 프로세스가 먼저 내놓았다
    writeFileSync(keyFile, winner, { mode: 0o600 });
    return generateAdbPrivateKey();
  });
  assert.equal(readFileSync(keyFile, 'utf8'), winner);
  assert.equal(
    got.publicKey,
    androidPublicKey(createPublicKey(createPrivateKey(winner)))
  );
  assert.deepEqual(readdirSync(join(sys.home, 'adb')), ['adbkey']);
});

it('ensureAdbKey: 키 자리가 심볼릭 링크·폴더면 거절한다', () => {
  for (const plant of [
    (file: string) => symlinkSync(join(file, '..', 'elsewhere'), file),
    (file: string) => mkdirSync(file),
  ]) {
    const sys = fakeSys();
    const keyFile = join(sys.home, 'adb', 'adbkey');
    mkdirSync(join(sys.home, 'adb'), { recursive: true });
    plant(keyFile);
    assert.throws(
      () => ensureAdbKey(sys.home),
      isCli(/adb 키 경로가 보통 파일·폴더가 아닙니다.*adbkey — 지우면/)
    );
    assert.deepEqual(readdirSync(join(sys.home, 'adb')), ['adbkey']);
  }
  // 폴더 자리가 심볼릭 링크여도
  const sys = fakeSys();
  mkdirSync(sys.home, { recursive: true });
  symlinkSync(sys.home, join(sys.home, 'adb'));
  assert.throws(
    () => ensureAdbKey(sys.home),
    isCli(/adb 키 경로가 보통 파일·폴더가 아닙니다/)
  );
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
  assert.deepEqual(readdirSync(join(sys.home, 'adb')), []);
  mkdirSync(join(sys.home, 'adb'), { recursive: true });
  writeFileSync(join(sys.home, 'adb', 'adbkey'), 'not a key');
  assert.throws(
    () => ensureAdbKey(sys.home),
    isCli(/adb 키 파일을 읽지 못했습니다: .*adbkey — 지우면/)
  );
});

it('adbd 켜기·끄기 명령: 키 파일을 바꿔 넣고, 이 lease 의 표시로 켜고, 표시가 그대로일 때만 끈다', () => {
  const id = sessionId();
  assert.match(id, /^s[0-9a-f]{12}$/);
  assert.notEqual(sessionId(), id);
  const on = adbSessionOn(id);
  assert.ok(on.includes(`cat > ${ADB_KEYS_FILE}.new`));
  assert.match(on, /chmod 640 .* && mv .*adb_keys\.new .*adb_keys/);
  assert.ok(
    on.includes(`setprop iris.adb.session ${id} && setprop ctl.start adbd`)
  );
  // 인증이 꺼진 채 뜬 안드로이드에서는 아무것도 하기 전에 멈춘다
  assert.ok(
    on.startsWith(
      `{ [ "$(getprop ro.adb.secure)" = 1 ] || { echo "${INSECURE}" >&2; exit 3; }; } && cat >`
    )
  );
  assert.match(on, /:15B3 .*0A" \/proc\/net\/tcp6/);
  assert.equal(
    adbSessionOff(id),
    `if [ "$(getprop iris.adb.session)" = ${id} ]; then setprop iris.adb.session 0; setprop ctl.stop adbd; fi`
  );
  // 셸에 끼워 넣는 값이라 모양이 다르면 만들지 않는다
  for (const bad of ['0', 's1; reboot', '', 'S0123456789ab'])
    for (const make of [adbSessionOn, adbSessionOff])
      assert.throws(() => make(bad), TypeError);
});

it('adbd 끄기: 그 사이 다른 화면 보기가 주인이 됐으면 건드리지 않는다 (진짜 sh)', () => {
  const dir = fakeSys().home;
  mkdirSync(dir, { recursive: true });
  const prop = join(dir, 'prop');
  const log = join(dir, 'setprop.log');
  // 안드로이드의 getprop/setprop 대신: 값 하나를 파일에 두고, setprop 은 부른 인자를 적는다
  writeFileSync(join(dir, 'getprop'), `#!/bin/sh\ncat "${prop}"\n`);
  writeFileSync(join(dir, 'setprop'), `#!/bin/sh\necho "$1 $2" >> "${log}"\n`);
  chmodSync(join(dir, 'getprop'), 0o755);
  chmodSync(join(dir, 'setprop'), 0o755);
  const mine = sessionId();
  const run = (owner: string) => {
    writeFileSync(prop, `${owner}\n`);
    writeFileSync(log, '');
    const r = spawnSync('sh', ['-c', adbSessionOff(mine)], {
      env: { PATH: `${dir}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0);
    return existsSync(log) ? readFileSync(log, 'utf8') : '';
  };
  assert.equal(run(mine), 'iris.adb.session 0\nctl.stop adbd\n');
  assert.equal(run(sessionId()), '');
  assert.equal(run('0'), '');
});

it('adbd 켜기: 인증이 꺼진 채 뜬 안드로이드에서는 키도 adbd 도 건드리지 않고 3 으로 끝난다 (진짜 sh)', () => {
  const dir = fakeSys().home;
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'calls.log');
  // getprop 은 ro.adb.secure 에 0 을 답하고, 다른 명령은 부른 것만 적는다
  writeFileSync(join(dir, 'getprop'), '#!/bin/sh\necho 0\n');
  for (const name of ['cat', 'setprop', 'chown', 'chmod', 'mv'])
    writeFileSync(join(dir, name), `#!/bin/sh\necho "${name}" >> "${log}"\n`);
  for (const name of ['getprop', 'cat', 'setprop', 'chown', 'chmod', 'mv'])
    chmodSync(join(dir, name), 0o755);
  const r = spawnSync('/bin/sh', ['-c', adbSessionOn(sessionId())], {
    env: { PATH: dir },
    encoding: 'utf8',
  });
  assert.equal(r.status, 3);
  assert.equal(r.stderr, `${INSECURE}\n`);
  assert.equal(existsSync(log), false);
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
