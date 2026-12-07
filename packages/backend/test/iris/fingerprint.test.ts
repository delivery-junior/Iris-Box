// 인증서 지문 읽기: 127.0.0.1 에서만. TLS 핸드셰이크만 하고 HTTP 요청은 보내지 않는다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server, type Socket } from 'node:net';
import tls from 'node:tls';
import {
  createSelfSignedCert,
  startFakeIris,
  type FakeIrisServer,
} from '@iris-box/testkit';
import { tlsFingerprintProbe } from '@iris-box/backend/iris';

const servers: FakeIrisServer[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) await s.close();
});

async function tlsServer() {
  const cert = createSelfSignedCert();
  const server = await startFakeIris({ tls: cert });
  servers.push(server);
  return { cert, server };
}

describe('tlsFingerprintProbe', () => {
  it('서버 인증서의 SHA-256 지문을 "AB:CD:…" 꼴로 읽고, 요청은 보내지 않는다', async () => {
    const { cert, server } = await tlsServer();
    const probe = tlsFingerprintProbe();
    expect(await probe(new URL(server.url))).toBe(cert.fingerprint256);
    // IP 가 아닌 이름(SNI 를 보냄)으로도
    const named = new URL(server.url);
    named.hostname = 'localhost';
    expect(await probe(named)).toBe(cert.fingerprint256);
    expect(server.requests).toEqual([]);
  });

  it('연결하지 못하면 iris 오류 (포트가 없으면 443)', async () => {
    const probe = tlsFingerprintProbe();
    await expect(probe(new URL('https://127.0.0.1:1'))).rejects.toMatchObject({
      code: 'iris',
    });
    await expect(probe(new URL('https://127.0.0.1'))).rejects.toMatchObject({
      code: 'iris',
    });
  });

  it('TLS 로 답하지 않으면 시간이 다 되어 iris 오류', async () => {
    const sockets: Socket[] = [];
    const silent: Server = createServer((s) => void sockets.push(s));
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    const { port } = silent.address() as { port: number };
    try {
      await expect(
        tlsFingerprintProbe(50)(new URL(`https://127.0.0.1:${port}`))
      ).rejects.toMatchObject({ code: 'iris' });
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => silent.close(() => r()));
    }
  });

  it('인증서가 없거나 지문 모양이 아니면 iris 오류', async () => {
    const { server } = await tlsServer();
    vi.spyOn(tls.TLSSocket.prototype, 'getPeerCertificate').mockReturnValue(
      {} as tls.DetailedPeerCertificate
    );
    await expect(
      tlsFingerprintProbe()(new URL(server.url))
    ).rejects.toMatchObject({ code: 'iris' });
  });
});
