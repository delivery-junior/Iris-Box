// `iris-box` 진입점. 저장소의 bin/iris-box.mjs 가 이 파일을 불러온다 (빌드하면 dist/bin.js).
import { fileURLToPath } from 'node:url';
import { createSystem } from '@iris-box/core/host';
import { main } from './main.ts';
import { quietOnBrokenPipe } from './pipe.ts';

// 패키지 최상위 폴더 (compose.yaml, image/ 가 있는 곳): packages/cli/{src,dist}/ 에서 세 단계 위
const root = fileURLToPath(new URL('../../../', import.meta.url));
const argv = process.argv.slice(2);
// `iris-box status | head -1` 처럼 받는 쪽이 먼저 끝나도 스택을 찍지 않는다 (pipe.ts)
quietOnBrokenPipe(
  argv,
  { stdout: process.stdout, stderr: process.stderr },
  () => process.exit(process.exitCode ?? 0)
);
process.exitCode = await main(argv, createSystem(process, root));
