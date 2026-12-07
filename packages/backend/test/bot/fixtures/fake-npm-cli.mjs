// 시험용 가짜 npm. 설치는 node_modules/ 만 만들고, 빌드는 bot-source.cjs 를 dist/index.js 로 복사한다.
// 프로젝트 폴더의 fake-npm.json 으로 실패를 고른다. 네트워크에 닿지 않는다.
import fs from 'node:fs';
const args = process.argv.slice(2);
const config = fs.existsSync('fake-npm.json')
  ? JSON.parse(fs.readFileSync('fake-npm.json', 'utf8'))
  : {};
if (args[0] === 'install' || args[0] === 'ci') {
  console.log(`fake npm ${args[0]}`);
  if (config.installExit) {
    console.error('npm ERR! code E404');
    process.exit(config.installExit);
  }
  fs.mkdirSync('node_modules', { recursive: true });
  process.exit(0);
}
if (args[0] === 'run' && args[1] === 'build') {
  if (config.buildExit) {
    console.log("src/app.ts(1,7): error TS2304: Cannot find name 'oops'.");
    process.exit(config.buildExit);
  }
  fs.mkdirSync('dist', { recursive: true });
  fs.copyFileSync('bot-source.cjs', 'dist/index.js');
  console.log('built');
  process.exit(0);
}
process.exit(64);
