// main 이 설정 폴더에 두는 작은 파일(비밀값, 창 위치)을 읽고 쓴다.
// 쓰기는 0600 임시 파일에 쓴 뒤 이름을 바꾼다 — 중간에 끊겨도 옛 파일이 온전히 남는다.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface SmallFiles {
  /** 없으면 undefined */
  read(file: string): Promise<string | undefined>;
  write(file: string, text: string): Promise<void>;
}

export const nodeFiles: SmallFiles = {
  async read(file) {
    try {
      return await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  },
  async write(file, text) {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, text, { mode: 0o600, flag: 'wx' });
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  },
};
