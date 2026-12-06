// node-iris 는 불러오는 순간 winston 이 process.cwd()/logs 에 로그 파일을 만든다. 테스트가 임시 폴더 밖에 쓰지 않도록,
// node-iris 를 (간접적으로라도) 불러오는 테스트 파일은 이 파일을 맨 먼저 import 한다.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const testCwd = mkdtempSync(join(tmpdir(), 'studio-runtime-cwd-'));
process.chdir(testCwd);
process.on('exit', () => rmSync(testCwd, { recursive: true, force: true }));
