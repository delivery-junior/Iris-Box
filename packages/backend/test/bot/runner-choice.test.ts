// 봇 실행기 고르기: 기본은 앱에 든 Node, 이 컴퓨터의 Node.js 는 쓸 수 있는 것을 찾았을 때만 고를 수 있다.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BotAreaModule,
  RUNNER_FILE,
  RUNNER_MESSAGES,
  RunnerChoice,
  bundledNode,
  findSystemNode,
  nodeCandidates,
  nodeProbe,
  systemNode,
  usableVersion,
  type NodeProbe,
  type RunnerInfo,
  type SystemNodeInfo,
} from '../../src/bot/index.ts';
import type { LogRecord } from '../../src/logging/logger.ts';
import { Logger } from '../../src/logging/logger.ts';
import { Redactor } from '../../src/logging/redact.ts';
import { memoryFiles } from '../memory-port.ts';
import { startArea } from './area-client.ts';
import { nodeProcessHost } from './node-host.ts';

const HOME = '/home/test';
const bundled = bundledNode({
  execPath: '/app/iris-box',
  npmCli: '/app/resources/npm/bin/npm-cli.js',
  platform: 'linux',
});
const NEW: SystemNodeInfo = {
  path: '/usr/local/bin/node',
  version: 'v24.1.0',
  usable: true,
};
const OLD: SystemNodeInfo = {
  path: '/usr/bin/node',
  version: 'v18.19.1',
  usable: false,
};

/**
 * 진짜로 실행해 볼 가짜 node: 0755 임시 폴더의 sh 스크립트(-v 에 v22.12.0). 지금 도는 node 를 쓰지 않는 까닭 —
 * CI 의 node(/opt/hostedtoolcache)는 폴더가 아무나 쓸 수 있게 되어 있어 찾기에서 일부러 건너뛴다.
 */
const fakeRoot = mkdtempSync(join(tmpdir(), 'iris-box-fake-node-'));
chmodSync(fakeRoot, 0o755);
const fakeNodeDir = join(fakeRoot, 'bin');
mkdirSync(fakeNodeDir, { mode: 0o755 });
const fakeNode = join(fakeNodeDir, 'node');
writeFileSync(fakeNode, '#!/bin/sh\necho v22.12.0\n', { mode: 0o755 });
// 공식 설치 파일의 배치: <root>/bin/node 옆의 <root>/lib/node_modules/npm/bin/npm-cli.js
const fakeNpmBin = join(fakeRoot, 'lib', 'node_modules', 'npm', 'bin');
mkdirSync(fakeNpmBin, { recursive: true, mode: 0o755 });
writeFileSync(join(fakeNpmBin, 'npm-cli.js'), '', { mode: 0o644 });
afterAll(() => rmSync(fakeRoot, { recursive: true, force: true }));
const posixOnly = process.platform === 'win32' ? it.skip : it;

function choice(
  found: SystemNodeInfo | undefined,
  files = memoryFiles(),
  trusted: (path: string) => boolean = () => true,
  inspect: (path: string) => Promise<SystemNodeInfo | undefined> = async () =>
    undefined
): { runner: RunnerChoice; written: Map<string, string>; logs: LogRecord[] } {
  const logs: LogRecord[] = [];
  const redactor = new Redactor();
  const logger = new Logger({ redactor, clock: () => 0 });
  logger.addSink({ write: (record) => void logs.push(record) });
  const runner = new RunnerChoice({
    bundled,
    find: async () => found,
    trusted,
    inspect,
    files: files.files,
    homeDir: HOME,
    redactor,
    log: logger.for('bot'),
  });
  return { runner, written: files.written, logs };
}

describe('판 확인', () => {
  it('22.12 이상만 쓸 수 있다', () => {
    expect(usableVersion('v22.12.0')).toBe(true);
    expect(usableVersion('v22.12.1')).toBe(true);
    expect(usableVersion('v22.13.0')).toBe(true);
    expect(usableVersion('24.0.0\n')).toBe(true);
    expect(usableVersion('v22.11.9')).toBe(false);
    expect(usableVersion('v20.19.0')).toBe(false);
    expect(usableVersion('not a version')).toBe(false);
  });
});

describe('찾을 자리', () => {
  it('POSIX: PATH 의 폴더 뒤에 Homebrew·공식 설치 자리, 같은 것은 한 번', () => {
    expect(
      nodeCandidates(
        { PATH: '/a:/usr/local/bin::.:bin:/b', Path: '/x' },
        'darwin'
      )
    ).toEqual([
      '/a/node',
      '/usr/local/bin/node',
      '/b/node',
      '/opt/homebrew/bin/node',
      '/usr/bin/node',
    ]);
    expect(nodeCandidates({}, 'linux')).toEqual([
      '/opt/homebrew/bin/node',
      '/usr/local/bin/node',
      '/usr/bin/node',
    ]);
  });

  it('Windows: Path(대소문자 무관) 뒤에 Program Files · 사용자 단위 설치 자리', () => {
    expect(
      nodeCandidates(
        {
          Path: 'C:\\Tools;.;tools;C:\\Program Files\\nodejs',
          ProgramFiles: 'C:\\Program Files',
          LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
        },
        'win32'
      )
    ).toEqual([
      'C:\\Tools\\node.exe',
      'C:\\Program Files\\nodejs\\node.exe',
      'C:\\Users\\me\\AppData\\Local\\nodejs\\node.exe',
    ]);
    expect(nodeCandidates({}, 'win32')).toEqual([]);
  });
});

describe('찾기', () => {
  const probe = (versions: Record<string, string | undefined>): NodeProbe => ({
    isFile: (path) => path in versions,
    version: async (path) => versions[path],
  });

  it('판이 맞는 첫 것. 없으면 처음 찾은 것(쓸 수 없음 표시), 그것도 없으면 undefined', async () => {
    expect(await findSystemNode(['/x/node'], probe({}))).toBeUndefined();
    expect(
      await findSystemNode(
        ['/broken/node', '/usr/bin/node', '/older/node', '/usr/local/bin/node'],
        probe({
          '/broken/node': undefined,
          '/usr/bin/node': 'v18.19.1',
          '/older/node': 'v16.0.0',
          '/usr/local/bin/node': 'v24.1.0',
        })
      )
    ).toEqual(NEW);
    expect(
      await findSystemNode(
        ['/usr/bin/node'],
        probe({ '/usr/bin/node': 'v18.19.1' })
      )
    ).toEqual(OLD);
  });

  it.skipIf(process.platform === 'win32')(
    '아무나 쓸 수 있는 파일·폴더의 node 는 건너뛴다 (POSIX). Windows 는 권한 비트를 보지 않는다',
    () => {
      const base = mkdtempSync(join(tmpdir(), 'iris-box-probe-'));
      try {
        const safe = join(base, 'safe');
        const open = join(base, 'open');
        mkdirSync(safe, { mode: 0o755 });
        mkdirSync(open);
        chmodSync(open, 0o777);
        for (const dir of [safe, open]) {
          writeFileSync(join(dir, 'node'), '', { mode: 0o755 });
        }
        const loose = join(safe, 'loose');
        writeFileSync(loose, '');
        chmodSync(loose, 0o777);
        const real = nodeProbe('linux');
        expect(real.isFile(join(safe, 'node'))).toBe(true);
        expect(real.isFile(join(open, 'node'))).toBe(false);
        expect(real.isFile(loose)).toBe(false);
        expect(nodeProbe('win32').isFile(loose)).toBe(true);

        // 링크는 풀어서 본다: 믿을 만한 폴더의 링크가 아무나 쓸 수 있는 자리의 파일을 가리키면 안 된다
        const inner = join(open, 'inner');
        mkdirSync(inner, { mode: 0o755 });
        writeFileSync(join(inner, 'node'), '', { mode: 0o755 });
        expect(real.isFile(join(inner, 'node'))).toBe(false);
        symlinkSync(join(inner, 'node'), join(safe, 'linked'));
        expect(real.isFile(join(safe, 'linked'))).toBe(false);
        // 찾은 자리(PATH 의 폴더)가 아무나 쓸 수 있으면 링크가 믿을 만한 파일을 가리켜도 안 된다
        symlinkSync(join(safe, 'node'), join(open, 'to-safe'));
        expect(real.isFile(join(open, 'to-safe'))).toBe(false);
        // sticky 폴더(/tmp 처럼)는 남의 것을 바꿀 수 없으므로 괜찮다
        const sticky = join(base, 'sticky');
        mkdirSync(sticky);
        chmodSync(sticky, 0o1777);
        writeFileSync(join(sticky, 'node'), '', { mode: 0o755 });
        expect(real.isFile(join(sticky, 'node'))).toBe(true);
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    }
  );

  posixOnly(
    '진짜로: 보통 파일이고 -v 가 그 판이다(셸 없이 실행). 없는 것·폴더는 아니다',
    async () => {
      const real = nodeProbe();
      expect(real.isFile(fakeNode)).toBe(true);
      expect(real.isFile(fakeNodeDir)).toBe(false);
      expect(real.isFile(join(fakeNodeDir, 'no-such-node'))).toBe(false);
      expect(await real.version(fakeNode)).toBe('v22.12.0');
      expect(
        await real.version(join(fakeNodeDir, 'no-such-node'))
      ).toBeUndefined();
    }
  );
});

describe('고르기', () => {
  it('기본은 앱에 든 Node. 찾은 Node.js 를 함께 알려 준다', async () => {
    const { runner } = choice(NEW);
    expect(runner.kind).toBe('bundled');
    expect(runner.platform).toBe('linux');
    expect(runner.node(['dist/index.js'])).toEqual(
      bundled.node(['dist/index.js'])
    );
    expect(runner.npm(['ci'])).toEqual(bundled.npm(['ci']));
    expect(await runner.info()).toEqual({ selected: 'bundled', system: NEW });
    expect(await choice(undefined).runner.info()).toEqual({
      selected: 'bundled',
    });
  });

  it('쓸 수 있는 Node.js 가 없으면 system 을 거절하고 아무것도 쓰지 않는다', async () => {
    for (const found of [undefined, OLD]) {
      const { runner, written } = choice(found);
      await expect(runner.select('system')).rejects.toMatchObject({
        code: 'config',
        message: RUNNER_MESSAGES.noSystemNode,
      });
      expect(written.size).toBe(0);
      expect(runner.kind).toBe('bundled');
    }
  });

  it('system 을 고르면 그 경로를 적어 두고 그 Node 로 띄운다. 다시 떠도 그대로, bundled 로 되돌릴 수 있다', async () => {
    const files = memoryFiles();
    const first = choice(NEW, files);
    const chosen: RunnerInfo = await first.runner.select('system');
    expect(chosen).toEqual({ selected: 'system', system: NEW });
    expect(JSON.parse(files.written.get(join(HOME, RUNNER_FILE))!)).toEqual({
      runner: 'system',
      nodePath: NEW.path,
    });
    const expected = systemNode({ nodePath: NEW.path, platform: 'linux' });
    expect(first.runner.kind).toBe('system');
    // 시작할 때 붙잡는 실행기는 지금 고른 것 그대로 (그 뒤에 바꿔도 이미 붙잡은 것은 그대로)
    const snapshot = first.runner.current();
    expect(snapshot.kind).toBe('system');
    expect(snapshot.node(['x'])).toEqual(expected.node(['x']));
    expect(first.runner.node(['-v'])).toEqual(expected.node(['-v']));
    expect(first.runner.npm(['ci'])).toEqual(expected.npm(['ci']));
    expect(first.runner.nodeDir(HOME)).toBe('/usr/local/bin');
    expect(first.logs.map((l) => l.message)).toContain(
      '봇 실행기: 이 컴퓨터의 Node.js'
    );

    // 앱을 다시 띄우면 적어 둔 것을 쓴다 (찾지 못해도 고른 것은 그대로 — 시작하면 그 자리에서 실패가 드러난다)
    const again = choice(undefined, files);
    expect(again.runner.kind).toBe('system');
    expect(await again.runner.info()).toEqual({ selected: 'system' });

    expect(await again.runner.select('bundled')).toEqual({
      selected: 'bundled',
    });
    expect(again.runner.kind).toBe('bundled');
    expect(JSON.parse(files.written.get(join(HOME, RUNNER_FILE))!)).toEqual({
      runner: 'bundled',
    });
    expect(again.logs.map((l) => l.message)).toContain(
      '봇 실행기: 앱에 든 Node'
    );
  });

  it('적어 둔 Node.js 를 앱이 뜰 때 다시 본다: 믿을 수 없으면 경고하고 앱에 든 Node 로 (기록은 그대로)', () => {
    const files = memoryFiles();
    const saved = JSON.stringify({ runner: 'system', nodePath: NEW.path });
    files.written.set(join(HOME, RUNNER_FILE), saved);
    const seen: string[] = [];
    const gone = choice(NEW, files, (path) => {
      seen.push(path);
      return false;
    });
    expect(seen).toEqual([NEW.path]);
    expect(gone.runner.kind).toBe('bundled');
    expect(gone.logs.map((l) => l.message)).toContain(
      RUNNER_MESSAGES.storedNodeGone
    );
    expect(files.written.get(join(HOME, RUNNER_FILE))).toBe(saved);

    // bundled 기록에 경로가 남아 있어도 보지 않는다
    files.written.set(
      join(HOME, RUNNER_FILE),
      JSON.stringify({ runner: 'bundled', nodePath: NEW.path })
    );
    const unused: string[] = [];
    expect(
      choice(NEW, files, (path) => {
        unused.push(path);
        return true;
      }).runner.kind
    ).toBe('bundled');
    expect(unused).toEqual([]);
  });

  it('이 컴퓨터의 Node.js 를 쓰는 동안에는 새로 찾은 것이 아니라 쓰고 있는 실행 파일을 알려 준다', async () => {
    const files = memoryFiles();
    files.written.set(
      join(HOME, RUNNER_FILE),
      JSON.stringify({ runner: 'system', nodePath: OLD.path })
    );
    const asked: string[] = [];
    const { runner } = choice(
      NEW,
      files,
      () => true,
      async (path) => {
        asked.push(path);
        return { path, version: 'v22.12.0', usable: true };
      }
    );
    expect(await runner.info()).toEqual({
      selected: 'system',
      system: { path: OLD.path, version: 'v22.12.0', usable: true },
    });
    expect(asked).toEqual([OLD.path]);
  });

  it('찾은 Node.js 옆에 npm 이 없으면 system 을 거절한다', async () => {
    const seen: string[] = [];
    const { runner, written } = choice(NEW, memoryFiles(), (path) => {
      seen.push(path);
      return false;
    });
    await expect(runner.select('system')).rejects.toMatchObject({
      code: 'config',
      message: RUNNER_MESSAGES.noNpm(
        '/usr/local/lib/node_modules/npm/bin/npm-cli.js'
      ),
    });
    expect(seen).toEqual(['/usr/local/lib/node_modules/npm/bin/npm-cli.js']);
    expect(written.size).toBe(0);
    expect(runner.kind).toBe('bundled');
  });

  it('경로가 빠진 system 기록은 앱에 든 Node 로 읽는다', () => {
    const files = memoryFiles();
    files.written.set(
      join(HOME, RUNNER_FILE),
      JSON.stringify({ runner: 'system' })
    );
    expect(choice(NEW, files).runner.kind).toBe('bundled');
  });
});

describe('bot 영역의 처리기', () => {
  const area = (
    options: { findNode?: () => Promise<SystemNodeInfo> },
    baseEnv: Record<string, string> | null = {
      PATH: fakeNodeDir,
    }
  ) =>
    startArea({
      processHost: nodeProcessHost(),
      areas: {
        bot: BotAreaModule.register({
          runner: bundled,
          ...options,
          connections: { connection: async () => undefined },
          // 기본 찾기는 이 PATH 를 본다: 지금 도는 node 가 있는 폴더
          ...(baseEnv ? { baseEnv } : {}),
        }),
      },
    });

  it('bot.runner · bot.setRunner 를 계약의 이름으로 부른다', async () => {
    // npm 확인은 진짜 파일을 본다: CI 의 /usr/local/bin 옆에는 npm 이 없을 수 있다
    const found = { ...NEW, path: fakeNode };
    const a = await area({ findNode: async () => found });
    try {
      expect(await a.ok('bot.runner', {})).toEqual({
        selected: 'bundled',
        system: found,
      });
      expect(await a.ok('bot.setRunner', { runner: 'system' })).toEqual({
        selected: 'system',
        system: found,
      });
      const bad = await a.call('bot.setRunner', { runner: 'node' });
      expect(bad).toMatchObject({ t: 'res', ok: false });
    } finally {
      await a.backend.close();
    }
  });

  posixOnly(
    '찾기를 주지 않으면 baseEnv 의 PATH 와 공식 설치 자리에서 찾는다',
    async () => {
      const a = await area({});
      try {
        const info = await a.ok<RunnerInfo>('bot.runner', {});
        expect(info.selected).toBe('bundled');
        expect(info.system).toEqual({
          path: fakeNode,
          version: 'v22.12.0',
          usable: true,
        });
        // 고르면(옆에 npm 이 있다) 그 뒤로는 쓰고 있는 실행 파일을 다시 재서 알려 준다
        expect(await a.ok('bot.setRunner', { runner: 'system' })).toEqual({
          selected: 'system',
          system: info.system,
        });
        expect(await a.ok('bot.runner', {})).toEqual({
          selected: 'system',
          system: info.system,
        });
      } finally {
        await a.backend.close();
      }
    }
  );

  it('baseEnv 도 없으면 이 프로세스의 PATH 에서 찾는다', async () => {
    const a = await area({}, null);
    try {
      expect((await a.ok<RunnerInfo>('bot.runner', {})).selected).toBe(
        'bundled'
      );
    } finally {
      await a.backend.close();
    }
  });
});
