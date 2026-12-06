// 테스트용 자체 서명 인증서를 실행 중에 만든다. 개인 키를 저장소에 넣지 않으려는 것이다.
// Node 에는 인증서를 만드는 API 가 없고 openssl 명령에 기대고 싶지 않아서, X.509 v1 인증서 하나를 DER 로 직접 짠다
// (EC P-256 키, ecdsa-with-SHA256 서명, 확장 없음). Iris-EX 의 자체 서명 인증서처럼 지문으로 고정해서 쓰는 용도뿐이다.
import {
  X509Certificate,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';

export interface SelfSignedCert {
  /** PKCS#8 PEM */
  key: string;
  cert: string;
  /** "AB:CD:…" — Iris-EX 의 /ex/info tls.fingerprint_sha256 과 같은 꼴 */
  fingerprint256: string;
}

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

const tlv = (tag: number, body: Buffer): Buffer =>
  Buffer.concat([Buffer.from([tag]), length(body.length), body]);
const seq = (...parts: Buffer[]): Buffer => tlv(0x30, Buffer.concat(parts));

function oid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split('.').map(Number) as [number, number];
  const out = [40 * a + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

const utcTime = (d: Date): Buffer =>
  tlv(
    0x17,
    Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-T:]/g, '')}Z`)
  );

/** CN 하나만 있는 이름 */
const name = (cn: string): Buffer =>
  seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));

export function createSelfSignedCert(
  commonName = '127.0.0.1',
  now = new Date()
): SelfSignedCert {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const serial = randomBytes(16);
  serial[0] = ((serial[0] as number) & 0x7f) | 0x01; // 양수, 0 아님
  const algorithm = seq(oid('1.2.840.10045.4.3.2'));
  const day = 24 * 60 * 60 * 1000;
  const tbs = seq(
    tlv(0x02, serial),
    algorithm,
    name(commonName),
    seq(
      utcTime(new Date(now.getTime() - day)),
      utcTime(new Date(now.getTime() + day))
    ),
    name(commonName),
    publicKey.export({ type: 'spki', format: 'der' })
  );
  const signature = sign('sha256', tbs, privateKey);
  const der = seq(
    tbs,
    algorithm,
    tlv(0x03, Buffer.concat([Buffer.from([0]), signature]))
  );
  const cert = `-----BEGIN CERTIFICATE-----\n${der
    .toString('base64')
    .replace(/(.{64})/g, '$1\n')
    .replace(/\n?$/, '\n')}-----END CERTIFICATE-----\n`;
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert,
    fingerprint256: new X509Certificate(cert).fingerprint256,
  };
}
