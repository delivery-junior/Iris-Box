// bot 영역의 작은 부품: 실행기(앱에 든 Node / 이 컴퓨터의 Node), 봇이 보낸 값의 모양 확인.
import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  botMessageOf,
  clipText,
  codeCommandOf,
  sandboxResultOf,
  traceStepOf,
} from '../../src/bot/bot-messages.ts';
import { bundledNode, npmCliBeside, systemNode } from '../../src/bot/index.ts';
import { harness } from './harness.ts';

describe('실행기', () => {
  it('앱에 든 Electron 을 Node 로: ELECTRON_RUN_AS_NODE=1, npm 은 함께 넣은 npm-cli.js', () => {
    const runner = bundledNode({
      execPath: '/Applications/Iris-Box.app/Contents/MacOS/Iris-Box',
      npmCli:
        '/Applications/Iris-Box.app/Contents/Resources/npm/bin/npm-cli.js',
    });
    expect(runner.kind).toBe('bundled');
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
