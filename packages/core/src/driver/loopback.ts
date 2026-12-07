// 127.0.0.1 에만 여는 작은 도구 두 개: 빈 포트 고르기, 포트 하나를 다른 주소로 이어 주는 중계.
// adb 를 화면 보기 동안만 이 컴퓨터 안에 열 때 쓴다 (direct 드라이버의 openAdb, 화면 보기의 adb 서버 포트).
// 바깥 주소(0.0.0.0, ::)에는 절대 열지 않는다 — 주소를 인자로 받지 않는다.
import net from 'node:net';

export const LOOPBACK = '127.0.0.1';

/** 지금 비어 있는 127.0.0.1 포트 하나. 잠깐 열었다 닫아 알아낸다 (그 사이 다른 프로그램이 가져갈 수는 있다) */
export function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

export interface LoopbackForward {
  readonly port: number;
  /** 듣기를 멈추고 이어져 있던 연결도 모두 끊는다. 여러 번 불러도 된다 */
  close(): Promise<void>;
}

/**
 * 127.0.0.1 의 빈 포트에서 받은 연결을 upstream 으로 그대로 잇는다 (바이트를 해석하지 않는다).
 * 한쪽이 끊기면 다른 쪽도 끊는다.
 */
export function forwardLoopback(upstream: {
  host: string;
  port: number;
}): Promise<LoopbackForward> {
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.once('close', () => {
      sockets.delete(socket);
    });
  };
  const server = net.createServer((client) => {
    const remote = net.connect(upstream.port, upstream.host);
    track(client);
    track(remote);
    const end = () => {
      client.destroy();
      remote.destroy();
    };
    client.on('error', end);
    remote.on('error', end);
    client.on('close', end);
    remote.on('close', end);
    client.pipe(remote);
    remote.pipe(client);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      const { port } = server.address() as net.AddressInfo;
      let closed: Promise<void> | undefined;
      resolve({
        port,
        close: () =>
          (closed ??= new Promise<void>((done) => {
            server.close(() => {
              done();
            });
            for (const s of sockets) s.destroy();
          })),
      });
    });
  });
}
