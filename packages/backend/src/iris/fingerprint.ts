// https Iris-EX 의 인증서 지문 읽기. iris.saveConnection 이 "확인받을 지문"을 화면에 보여 주는 데 쓴다.
// TLS 핸드셰이크만 하고 아무것도 보내지 않은 채 끊는다 — 토큰은 이 연결에 쓰지 않는다.
// 지문이 맞는지는 사람이 본다(Iris-EX 의 /ex/info 나 서버 화면과 비교). 그 뒤 연결은 core 의 지문 고정 전송이 한다.
import { isIP } from 'node:net';
import tls from 'node:tls';
import { IrisBoxError } from '@iris-box/core';
import { normalizeFingerprint } from '@iris-box/core/iris';

/** 주소의 인증서 지문("AB:CD:…")을 읽는다 */
export type FingerprintProbe = (url: URL) => Promise<string>;

export const FINGERPRINT_TIMEOUT_MS = 10_000;

const failed = (host: string) =>
  new IrisBoxError(
    'iris',
    `Iris-EX 의 인증서를 읽지 못했습니다 (${host}). 주소와 포트를 확인해 주세요.`
  );

export function tlsFingerprintProbe(
  timeoutMs = FINGERPRINT_TIMEOUT_MS
): FingerprintProbe {
  return (url) =>
    new Promise<string>((resolve, reject) => {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const socket = tls.connect({
        host,
        port: Number(url.port) || 443,
        servername: isIP(host) ? undefined : host,
        // 인증 기관 검사를 하지 않고 지문만 읽는다. 아무것도 쓰지 않고 끊는다.
        rejectUnauthorized: false,
        ALPNProtocols: ['http/1.1'],
      });
      const finish = (error: IrisBoxError | undefined, value = '') => {
        socket.destroy();
        if (error) reject(error);
        else resolve(value);
      };
      socket.setTimeout(timeoutMs, () => finish(failed(url.host)));
      socket.once('error', () => finish(failed(url.host)));
      socket.once('secureConnect', () => {
        try {
          finish(
            undefined,
            normalizeFingerprint(socket.getPeerCertificate().fingerprint256)
          );
        } catch {
          finish(failed(url.host));
        }
      });
    });
}
