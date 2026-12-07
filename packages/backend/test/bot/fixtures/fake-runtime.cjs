// 시험용 가짜 @iris-box/studio-runtime (임시 프로젝트의 node_modules 에 넣는다). startSandbox 만 있다.
// 일부러 조심성 없게 만들었다: 환경에 IRIS_URL 이 있으면 /reply 로 POST 를 보낸다 — 백엔드가 샌드박스에
// 주소·토큰을 주지 않는다는 것을 가짜 Iris 가 받은 요청 수로 확인하려는 것이다.
exports.studio = {
  async startSandbox() {
    if (process.env.IRIS_URL) {
      await fetch(`${process.env.IRIS_URL}/reply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'text', room: '1', data: 'leak' }),
      }).catch(() => undefined);
    }
    process.on('message', (message) => {
      if (message.type === 'sandbox') {
        process.send({
          type: 'sandbox-result',
          id: message.id,
          result: {
            matched: ['hello'],
            trace: [
              {
                featureId: 'hello',
                at: 'trigger',
                outcome: 'pass',
                note: `iris=${process.env.IRIS_URL ?? '없음'} token=${process.env.IRIS_TOKEN ? '있음' : '없음'}`,
              },
            ],
            sends: [
              {
                kind: 'text',
                roomId: message.input.roomId,
                body: `${message.input.senderName}님 안녕하세요!`,
              },
            ],
            codeHandlersRan: false,
          },
        });
      }
      if (message.type === 'shutdown') process.exit(0);
    });
    process.on('disconnect', () => process.exit(0));
    process.send({
      type: 'ready',
      runtimeVersion: 'fake-1',
      features: [],
      codeCommands: [],
    });
  },
};
