// 시험용 가짜 봇 (빌드가 dist/index.js 로 복사한다). Studio 런타임처럼 IPC 로 ready · reloaded 를 보낸다.
console.log(`token in env: ${process.env.IRIS_TOKEN}`);
console.error(`iris url: ${process.env.IRIS_URL}`);
process.on('message', (message) => {
  if (message.type === 'reload') process.send({ type: 'reloaded', ok: true });
  if (message.type === 'shutdown') {
    console.log('graceful bye');
    process.exit(0);
  }
});
// 부모(백엔드)가 사라지면 끝난다
process.on('disconnect', () => process.exit(0));
if (process.env.FAKE_BOT_CRASH) {
  setTimeout(() => {
    console.error('Error: boom');
    process.exit(3);
  }, 30);
} else {
  process.send({
    type: 'ready',
    runtimeVersion: 'fake-1',
    features: ['hello'],
    codeCommands: [{ names: ['점수'], controller: 'ScoreController' }],
  });
}
