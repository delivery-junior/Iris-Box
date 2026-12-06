// 시험용 편집기 바깥 세계.
import type { EditorHost } from '../../src/app/index.ts';

/** 운영체제별 가짜: files 에 있는 경로만 파일이다. realpath 는 links 를 따른다 */
export function fakeHost(options: {
  platform: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  files?: string[];
  links?: Record<string, string>;
  homeDir?: string;
  /** 띄우기가 실패한 것처럼 onError 를 부른다 */
  failLaunch?: boolean;
}): EditorHost & { launched: [string, readonly string[]][] } {
  const files = new Set(options.files ?? []);
  const launched: [string, readonly string[]][] = [];
  return {
    platform: options.platform,
    env: options.env ?? {},
    homeDir: options.homeDir ?? '/home/u',
    isFile: (path) => files.has(path),
    realpath: async (path) => {
      const target = options.links?.[path];
      if (target !== undefined) return target;
      if (files.has(path) || path.startsWith('/proj')) return path;
      throw new Error(`ENOENT: ${path}`);
    },
    launch: (cmd, args, onError) => {
      launched.push([cmd, args]);
      if (options.failLaunch) onError(new Error('spawn failed'));
    },
    launched,
  };
}
