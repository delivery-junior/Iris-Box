// bot 영역의 작은 부품: 실행기(앱에 든 Node / 이 컴퓨터의 Node), 봇이 보낸 값의 모양 확인.
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LIMITS,
  botMessageOf,
  clipText,
  codeCommandOf,
  sandboxResultOf,
  traceStepOf,
} from '../../src/bot/bot-messages.ts';
import {
  bundledNode,
  nodeShim,
  nodeShimDir,
  npmCliBeside,
  systemNode,
  withNodeFirst,
} from '../../src/bot/index.ts';
import { harness } from './harness.ts';

describe('실행기', () => {
  it('앱에 든 Electron 을 Node 로: ELECTRON_RUN_AS_NODE=1, npm 은 함께 넣은 npm-cli.js', () => {
    const runner = bundledNode({
      execPath: '/Applications/Iris-Box.app/Contents/MacOS/Iris-Box',
      npmCli:
        '/Applications/Iris-Box.app/Contents/Resources/npm/bin/npm-cli.js',
      platform: 'darwin',
    });
    expect(runner.kind).toBe('bundled');
    expect(runner.platform).toBe('darwin');
    expect(runner.current()).toBe(runner);
    expect(runner.node(['dist/index.js'])).toEqual({
      cmd: '/Applications/Iris-Box.app/Contents/MacOS/Iris-Box',
      args: ['dist/index.js'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });
    expect(runner.npm(['run', 'build'])).toEqual({
      cmd: '/Applications/Iris-Box.app/Contents/MacOS/Iris-Box',
      args: [
        '/Applications/Iris-Box.app/Contents/Resources/npm/bin/npm-cli.js',
        'run',
        'build',
      ],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });
  });

  it('이 컴퓨터의 Node: 셸 없이 npm-cli.js 를 Node 로 실행한다 (공식 설치 파일의 배치에서 찾는다)', () => {
    const linux = systemNode({
      nodePath: '/usr/local/bin/node',
      platform: 'linux',
    });
    expect(linux.kind).toBe('system');
    expect(linux.platform).toBe('linux');
    expect(linux.current()).toBe(linux);
    // 스크립트가 PATH 에서 찾는 node 도 이 Node 가 되게: node 실행 파일이 있는 폴더 (아무것도 쓰지 않는다)
    expect(linux.nodeDir('/nowhere')).toBe('/usr/local/bin');
    expect(
      systemNode({
        nodePath: 'C:\\Program Files\\nodejs\\node.exe',
        platform: 'win32',
      }).nodeDir('C:\\nowhere')
    ).toBe('C:\\Program Files\\nodejs');
    expect(linux.node(['-v'])).toEqual({
      cmd: '/usr/local/bin/node',
      args: ['-v'],
      env: {},
    });
    expect(linux.npm(['ci'])).toEqual({
      cmd: '/usr/local/bin/node',
      args: ['/usr/local/lib/node_modules/npm/bin/npm-cli.js', 'ci'],
      env: {},
    });
    expect(
      npmCliBeside('C:\\Program Files\\nodejs\\node.exe', 'win32')
    ).toMatch(/node_modules[\\/]npm[\\/]bin[\\/]npm-cli\.js$/);
    expect(
      npmCliBeside('C:\\Program Files\\nodejs\\node.exe', 'win32')
    ).not.toContain('lib');
    const given = systemNode({
      nodePath: '/n/node',
      platform: 'darwin',
      npmCli: '/elsewhere/npm-cli.js',
    });
    expect(given.npm(['install']).args[0]).toBe('/elsewhere/npm-cli.js');
  });
});

describe('node 대리 스크립트 (Node.js 를 설치하지 않은 컴퓨터에서 tsc 같은 스크립트가 찾는 node)', () => {
  const dirs: string[] = [];
  const temp = (name = 'iris-box-shim-') => {
    const dir = mkdtempSync(join(tmpdir(), name));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('POSIX: 빈칸·작은따옴표·$ 가 든 경로도 글자 그대로, ELECTRON_RUN_AS_NODE=1 로 exec 한다', () => {
    expect(nodeShim("/Apps/Iris Box's $HOME/`x`", 'darwin')).toEqual({
      name: 'node',
      text: [
        '#!/bin/sh',
        'ELECTRON_RUN_AS_NODE=1',
        'export ELECTRON_RUN_AS_NODE',
        "exec '/Apps/Iris Box'\\''s $HOME/`x`' \"$@\"",
        '',
      ].join('\n'),
    });
  });

  it('Windows: node.cmd 가 경로를 큰따옴표로 감싸고 % 를 %% 로 바꾼다. 종료 코드를 돌려준다', () => {
    expect(
      nodeShim('C:\\Program Files\\Iris-Box 100%\\Iris-Box.exe', 'win32')
    ).toEqual({
      name: 'node.cmd',
      text: [
        '@ECHO OFF',
        'SETLOCAL',
        'SET "ELECTRON_RUN_AS_NODE=1"',
        '"C:\\Program Files\\Iris-Box 100%%\\Iris-Box.exe" %*',
        'EXIT /B %ERRORLEVEL%',
        '',
      ].join('\r\n'),
    });
  });

  // 권한 비트는 POSIX 에서만 뜻이 있다 (Windows 의 chmod 는 읽기 전용 표시만 바꾼다)
  const posixOnly = process.platform !== 'win32';

  it('설정 폴더 아래 설치(실행 파일 경로)마다 다른 폴더에 0700 으로 만들고, 같은 내용이면 다시 쓰지 않는다', () => {
    // 설정 폴더가 아직 없어도 만든다
    const data = join(temp(), 'new', 'home');
    const execPath = '/Applications/Iris-Box.app/Contents/MacOS/Iris-Box';
    const runner = bundledNode({
      execPath,
      npmCli: '/n.js',
      platform: 'linux',
    });
    const dir = runner.nodeDir(data);
    expect(dir).toBe(nodeShimDir(data, execPath));
    expect(dir.startsWith(join(data, 'node-shim'))).toBe(true);
    expect(nodeShimDir(data, '/other/Iris-Box')).not.toBe(dir);
    const file = join(dir, 'node');
    expect(readFileSync(file, 'utf8')).toBe(nodeShim(execPath, 'linux').text);
    if (posixOnly) {
      expect(statSync(file).mode & 0o777).toBe(0o700);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(join(data, 'node-shim')).mode & 0o777).toBe(0o700);
    }
    const before = statSync(file).ino;
    expect(runner.nodeDir(data)).toBe(dir);
    expect(statSync(file).ino).toBe(before);

    // 내용이 다르면(손댄 파일) 새로 쓴다 — 임시 파일은 남지 않는다
    writeFileSync(file, '#!/bin/sh\necho hacked\n', { mode: 0o755 });
    runner.nodeDir(data);
    expect(readFileSync(file, 'utf8')).toBe(nodeShim(execPath, 'linux').text);
    if (posixOnly) expect(statSync(file).mode & 0o777).toBe(0o700);
    expect(readdirSync(dir)).toEqual(['node']);

    const win = bundledNode({
      execPath: 'C:\\Iris-Box\\Iris-Box.exe',
      npmCli: 'C:\\n.js',
      platform: 'win32',
    });
    const winDir = win.nodeDir(data);
    expect(readFileSync(join(winDir, 'node.cmd'), 'utf8')).toContain(
      '"C:\\Iris-Box\\Iris-Box.exe" %*'
    );
  });

  // 심볼릭 링크를 만들려면 Windows 에서는 따로 권한이 필요하다 — CI 의 단위 테스트는 Linux 에서 돈다
  it.skipIf(process.platform === 'win32')(
    '그 자리가 심볼릭 링크·폴더·파일이면 따라가지 않고 거절한다 (링크 너머에 아무것도 만들지 않는다)',
    () => {
      const execPath = '/app/iris-box';
      const runner = bundledNode({
        execPath,
        npmCli: '/n.js',
        platform: 'linux',
      });

      // 스크립트 자리가 남의 파일을 가리키는 링크
      const linked = temp();
      const outside = join(temp(), 'victim');
      writeFileSync(outside, 'keep');
      mkdirSync(nodeShimDir(linked, execPath), { recursive: true });
      symlinkSync(outside, join(nodeShimDir(linked, execPath), 'node'));
      expect(() => runner.nodeDir(linked)).toThrow(/보통 파일이 아닙니다/);
      expect(readFileSync(outside, 'utf8')).toBe('keep');

      // 스크립트 자리가 폴더
      const folder = temp();
      mkdirSync(join(nodeShimDir(folder, execPath), 'node'), {
        recursive: true,
      });
      expect(() => runner.nodeDir(folder)).toThrow(/보통 파일이 아닙니다/);

      // node-shim 폴더가 밖을 가리키는 링크 — 그 너머에 해시 폴더를 만들지 않는다
      const redirected = temp();
      const elsewhere = temp();
      symlinkSync(elsewhere, join(redirected, 'node-shim'));
      expect(() => runner.nodeDir(redirected)).toThrow(/폴더가 아닙니다/);
      expect(readdirSync(elsewhere)).toEqual([]);

      // 해시 폴더 자리가 파일
      const filed = temp();
      mkdirSync(join(filed, 'node-shim'));
      writeFileSync(nodeShimDir(filed, execPath), '');
      expect(() => runner.nodeDir(filed)).toThrow(/폴더가 아닙니다/);
    }
  );

  it('이 컴퓨터의 Node.js 이름이 node 가 아니면(Debian 의 nodejs) 그것을 부르는 대리를 만든다', () => {
    const data = temp();
    const debian = systemNode({
      nodePath: '/usr/bin/nodejs',
      platform: 'linux',
    });
    const dir = debian.nodeDir(data);
    expect(dir).toBe(nodeShimDir(data, '/usr/bin/nodejs'));
    expect(readFileSync(join(dir, 'node'), 'utf8')).toBe(
      nodeShim('/usr/bin/nodejs', 'linux').text
    );
    // POSIX 는 대소문자를 가린다: NODE 는 node 가 아니다
    const upper = systemNode({ nodePath: '/x/NODE', platform: 'linux' });
    expect(upper.nodeDir(data)).toBe(nodeShimDir(data, '/x/NODE'));
    // Windows 는 가리지 않는다
    expect(
      systemNode({ nodePath: 'C:\\n\\NODE.EXE', platform: 'win32' }).nodeDir(
        data
      )
    ).toBe('C:\\n');
    const winDir = systemNode({
      nodePath: 'C:\\n\\nodejs.exe',
      platform: 'win32',
    }).nodeDir(data);
    expect(readFileSync(join(winDir, 'node.cmd'), 'utf8')).toContain(
      '"C:\\n\\nodejs.exe" %*'
    );
  });

  it.skipIf(process.platform === 'win32')(
    '실제로: PATH 에 대리 폴더만 있어도 셸 스크립트의 node 가 그 실행 파일을 ELECTRON_RUN_AS_NODE=1 로 실행한다 (빈칸 든 경로)',
    () => {
      const data = join(temp(), "Iris Box's data");
      const runner = bundledNode({
        execPath: process.execPath,
        npmCli: '/n.js',
        platform: process.platform,
      });
      const env = withNodeFirst({}, runner.nodeDir(data), process.platform);
      const result = spawnSync(
        '/bin/sh',
        [
          '-c',
          'node -e "console.log(JSON.stringify([process.env.ELECTRON_RUN_AS_NODE, process.argv.slice(1)])); process.exit(3)" "a b" \'$c\'',
        ],
        { env, encoding: 'utf8' }
      );
      expect(result.stdout.trim()).toBe(JSON.stringify(['1', ['a b', '$c']]));
      expect(result.status).toBe(3);
    }
  );
});

describe('PATH 맨 앞에 node 폴더', () => {
  it('POSIX: PATH 앞에 붙이고, 없으면 그 폴더만. 다른 값은 그대로', () => {
    expect(
      withNodeFirst(
        { PATH: '/usr/bin', HOME: '/h', X: undefined },
        '/s',
        'linux'
      )
    ).toEqual({ PATH: '/s:/usr/bin', HOME: '/h', X: undefined });
    expect(withNodeFirst({ HOME: '/h' }, '/s', 'darwin')).toEqual({
      HOME: '/h',
      PATH: '/s',
    });
    expect(withNodeFirst({ PATH: '' }, '/s', 'linux')).toEqual({ PATH: '/s' });
    // POSIX 는 이름의 대소문자를 가린다
    expect(withNodeFirst({ Path: 'x' }, '/s', 'linux')).toEqual({
      Path: 'x',
      PATH: '/s',
    });
  });

  it('Windows: Path·PATH 를 처음 이름 하나로 모으고 ; 로 잇는다', () => {
    expect(
      withNodeFirst(
        { Path: 'C:\\Windows', PATH: 'C:\\dup', SystemRoot: 'C:\\Windows' },
        'C:\\s',
        'win32'
      )
    ).toEqual({ Path: 'C:\\s;C:\\Windows', SystemRoot: 'C:\\Windows' });
    expect(withNodeFirst({}, 'C:\\s', 'win32')).toEqual({ PATH: 'C:\\s' });
  });
});

describe('봇이 보낸 값', () => {
  it('글을 자른다', () => {
    expect(clipText('abc', 2)).toBe('ab…');
    expect(clipText('abc')).toBe('abc');
    expect(clipText('x'.repeat(LIMITS.text + 1))).toHaveLength(LIMITS.text + 1);
  });

  it('손코드 명령: 이름 목록과 컨트롤러가 있어야 한다', () => {
    expect(codeCommandOf(null)).toBeNull();
    expect(codeCommandOf([])).toBeNull();
    expect(codeCommandOf({ names: 'a', controller: 'C' })).toBeNull();
    expect(codeCommandOf({ names: ['a'] })).toBeNull();
    expect(
      codeCommandOf({
        names: ['a', 1, 'b'],
        controller: 'C',
        description: '설명',
        category: 7,
      })
    ).toEqual({ names: ['a', 'b'], controller: 'C', description: '설명' });
    const many = codeCommandOf({
      names: Array.from({ length: 80 }, (_, i) => `n${String(i)}`),
      controller: 'C',
      category: '분류',
    });
    expect(many?.names).toHaveLength(LIMITS.names);
    expect(many?.category).toBe('분류');
  });

  it('실행 기록 한 단계', () => {
    expect(traceStepOf(1)).toBeNull();
    expect(traceStepOf({ featureId: 'a', at: 'b' })).toBeNull();
    expect(traceStepOf({ featureId: 'a', outcome: 'pass' })).toBeNull();
    expect(traceStepOf({ at: 'b', outcome: 'pass' })).toBeNull();
    expect(
      traceStepOf({ featureId: 'a', at: 'b', outcome: 'ran', ms: Number.NaN })
    ).toEqual({ featureId: 'a', at: 'b', outcome: 'ran' });
    expect(
      traceStepOf({
        featureId: 'a',
        at: 'b',
        outcome: 'error',
        ms: 3,
        note: 'n',
      })
    ).toEqual({ featureId: 'a', at: 'b', outcome: 'error', ms: 3, note: 'n' });
  });

  it('샌드박스 결과', () => {
    expect(sandboxResultOf('x')).toBeNull();
    expect(sandboxResultOf({ matched: [], trace: [] })).toBeNull();
    expect(sandboxResultOf({ matched: [], sends: [] })).toBeNull();
    expect(
      sandboxResultOf({
        matched: [],
        trace: [null],
        sends: [
          null,
          { kind: 'image', roomId: '1' },
          { kind: 'image', body: 'u' },
          { roomId: '1', body: 'u' },
          {
            kind: 'kakaolink',
            roomId: '1',
            body: '',
            card: { templateId: 1.5, args: {} },
          },
          {
            kind: 'kakaolink',
            roomId: '1',
            body: '',
            card: { templateId: 1, args: [] },
          },
          { kind: 'kakaolink', roomId: '1', body: '', card: 'x' },
        ],
        codeHandlersRan: true,
      })
    ).toEqual({
      matched: [],
      trace: [],
      sends: [
        { kind: 'kakaolink', roomId: '1', body: '' },
        { kind: 'kakaolink', roomId: '1', body: '' },
        { kind: 'kakaolink', roomId: '1', body: '' },
      ],
      codeHandlersRan: true,
    });
    const long = sandboxResultOf({
      matched: [],
      trace: Array.from({ length: LIMITS.items + 3 }, () => ({
        featureId: 'a',
        at: 'b',
        outcome: 'pass',
      })),
      sends: [],
    });
    expect(long?.trace).toHaveLength(LIMITS.items);
  });

  it('메시지 종류', () => {
    expect(botMessageOf(null)).toBeNull();
    expect(botMessageOf({ type: 'what' })).toBeNull();
    expect(botMessageOf({ type: 'ready' })).toEqual({
      type: 'ready',
      runtimeVersion: '',
      features: [],
      codeCommands: [],
    });
    expect(
      botMessageOf({
        type: 'ready',
        runtimeVersion: 'v'.repeat(60),
        features: ['a'],
      })
    ).toMatchObject({ runtimeVersion: `${'v'.repeat(40)}…`, features: ['a'] });
    expect(botMessageOf({ type: 'reloaded', ok: 'yes', message: 1 })).toEqual({
      type: 'reloaded',
      ok: false,
    });
    expect(botMessageOf({ type: 'sandbox-result', id: '1' })).toBeNull();
    expect(botMessageOf({ type: 'trace' })).toEqual({
      type: 'trace',
      steps: [],
    });
    expect(
      botMessageOf({ type: 'log', level: 'loud', message: 'a' })
    ).toBeNull();
    expect(botMessageOf({ type: 'log', level: 'info' })).toBeNull();
  });
});

describe('Iris 호스트 (검증의 irisHosts)', () => {
  it('접속 주소의 호스트, 모르는 프로필·읽을 수 없는 주소는 undefined', async () => {
    const h = harness({
      connections: {
        connection: async (profile) =>
          profile === 'local'
            ? { url: 'https://iris.home.arpa:3000' }
            : profile === 'bad'
              ? { url: 'not a url' }
              : undefined,
      },
    });
    try {
      expect(await h.manager.irisHosts('local')).toEqual(['iris.home.arpa']);
      expect(await h.manager.irisHosts('bad')).toBeUndefined();
      expect(await h.manager.irisHosts('none')).toBeUndefined();
    } finally {
      h.cleanup();
    }
  });
});
