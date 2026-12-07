// 옛 CLI(lib/cli.mjs)의 main. lib/ 가 있는 동안만 쓸 수 있다 (WP-02 의 마지막 PR 이 lib/ 를 지운다).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Main } from './session.ts';

const LEGACY_CLI = new URL('../../../../lib/cli.mjs', import.meta.url);

export const legacyAvailable = (): boolean =>
  existsSync(fileURLToPath(LEGACY_CLI));

export const legacyMain: Main = async (argv, sys) => {
  const { main } = (await import(LEGACY_CLI.href)) as { main: Main };
  return main(argv, sys);
};
