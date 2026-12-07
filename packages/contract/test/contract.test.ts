import { describe, expect, it } from 'vitest';
import { Value } from 'typebox/value';
import {
  BOT_STATES,
  DEFAULT_NODE_RUNNER,
  NODE_RUNNERS,
  EDITOR_IDS,
  EVENTS,
  IRIS_EX_FEATURE_NAMES,
  MEMBER_ROLES,
  METHODS,
  PROTOCOL_VERSION,
  event,
  isClientFrame,
  method,
  type MethodInput,
  type MethodOutput,
} from '@iris-box/contract';
import { Type } from 'typebox';

const AREAS = ['app', 'runtime', 'iris', 'studio', 'bot'];

describe('계약', () => {
  it('메서드·이벤트 이름은 "영역.이름" 이고 영역은 정해진 다섯 개다', () => {
    for (const name of [...Object.keys(METHODS), ...Object.keys(EVENTS)]) {
      expect(name).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      expect(AREAS).toContain(name.split('.')[0]);
    }
    expect(PROTOCOL_VERSION).toBe(1);
  });

  it('모든 메서드는 입력·출력 스키마를, 이벤트는 구독 값·받는 값 스키마를 가진다', () => {
    for (const def of Object.values(METHODS)) {
      expect(def.input).toBeTypeOf('object');
      expect(def.output).toBeTypeOf('object');
    }
    for (const def of Object.values(EVENTS)) {
      expect(def.params).toBeTypeOf('object');
      expect(def.payload).toBeTypeOf('object');
    }
  });

  it('입력은 모르는 항목을 받지 않는다', () => {
    for (const [name, def] of Object.entries(METHODS)) {
      expect(
        (def.input as { additionalProperties?: boolean }).additionalProperties,
        name
      ).toBe(false);
    }
  });

  it('app.ping 은 nonce 를 받아 그대로 돌려주는 모양이다', () => {
    const input: MethodInput<'app.ping'> = { nonce: 'abc' };
    const output: MethodOutput<'app.ping'> = {
      nonce: 'abc',
      backendVersion: '0.0.1',
      uptimeMs: 12,
    };
    expect(Value.Check(METHODS['app.ping'].input, input)).toBe(true);
    expect(Value.Check(METHODS['app.ping'].output, output)).toBe(true);
    expect(Value.Check(METHODS['app.ping'].input, { nonce: '' })).toBe(false);
    expect(
      Value.Check(METHODS['app.ping'].input, { nonce: 'a', extra: 1 })
    ).toBe(false);
  });

  it('토큰·세션이 화면으로 나가는 자리가 없다', () => {
    // 토큰은 iris.saveConnection 의 입력으로만 들어간다. 출력·이벤트의 어떤 깊이에도 그런 이름의 항목이 없어야 한다.
    // (비밀값의 "이름"을 담는 secrets / appKeySecret 은 값이 아니므로 괜찮다)
    const forbidden = /^(token|password|aot|.*_token|tokenvalue|secretvalue)$/i;
    const keysOf = (schema: unknown): string[] => {
      if (schema === null || typeof schema !== 'object') return [];
      const out: string[] = [];
      for (const [key, value] of Object.entries(schema)) {
        if (key === 'properties') out.push(...Object.keys(value as object));
        out.push(...keysOf(value));
      }
      return out;
    };
    expect(keysOf(METHODS['iris.saveConnection'].input)).toContain('token');
    for (const [name, def] of Object.entries(METHODS)) {
      expect(
        keysOf(def.output).filter((k) => forbidden.test(k)),
        name
      ).toEqual([]);
    }
    for (const [name, def] of Object.entries(EVENTS)) {
      expect(
        keysOf(def.payload).filter((k) => forbidden.test(k)),
        name
      ).toEqual([]);
    }
  });

  it('되돌릴 수 없는 일과 실제 전송은 confirm: true 가 있어야 한다', () => {
    for (const name of [
      'studio.revert',
      'studio.eject',
      'studio.testSend',
      'studio.acknowledgeAllowedHosts',
    ] as const) {
      const schema = METHODS[name].input;
      expect(
        Value.Check(schema, {
          projectId: 'p',
          featureId: 'f',
          roomId: '1',
          text: 'x',
          allowedHosts: [],
        })
      ).toBe(false);
    }
    expect(
      Value.Check(METHODS['studio.testSend'].input, {
        projectId: 'p',
        roomId: '18400000000000009',
        text: '시험',
        confirm: true,
      })
    ).toBe(true);
  });

  it('프로젝트 만들기의 folder 는 폴더 이름 하나만(끝의 점·빈칸, Windows 장치 이름 거절), 열기는 표(dir)만 받는다', () => {
    const create = METHODS['studio.createProject'].input;
    const base = { dir: 'g', name: '내 봇', connectionProfile: 'local' };
    expect(Value.Check(create, base)).toBe(true);
    for (const folder of [
      '내 봇',
      'my-bot',
      'bot.v2',
      'a',
      'CONSOLE',
      'nul2',
    ]) {
      expect(Value.Check(create, { ...base, folder }), folder).toBe(true);
    }
    for (const folder of [
      '',
      '.',
      '..',
      '.hidden',
      'a/b',
      'a\\b',
      'C:',
      'a*b',
      'a\u0001b',
      'a\n',
      'bot.',
      'bot ',
      ' bot',
      'CON',
      'nul',
      'Com1',
      'lpt9.txt',
      'x'.repeat(61),
    ]) {
      expect(Value.Check(create, { ...base, folder }), folder).toBe(false);
    }
    const open = METHODS['studio.openProject'];
    expect(Value.Check(open.input, { dir: 'g' })).toBe(true);
    expect(Value.Check(open.input, {})).toBe(false);
    expect(Value.Check(open.input, { dir: 'g', name: 'x' })).toBe(false);
    expect(Value.Check(open.output, { projectId: 'my-bot' })).toBe(true);
  });

  it('봇 실행기: 정해진 둘만 고를 수 있고, 찾은 Node.js 는 없어도 된다', () => {
    const set = METHODS['bot.setRunner'];
    expect(Value.Check(set.input, { runner: 'system' })).toBe(true);
    expect(Value.Check(set.input, { runner: 'node' })).toBe(false);
    expect(Value.Check(set.input, {})).toBe(false);
    const runner = METHODS['bot.runner'];
    expect(Value.Check(runner.input, {})).toBe(true);
    // 기본은 앱에 든 Node — 응답에는 늘 들어 있어야 하고(빠지면 거절), 스키마에도 기본값으로 적혀 있다
    expect(DEFAULT_NODE_RUNNER).toBe('bundled');
    expect(Value.Check(runner.output, {})).toBe(false);
    expect(Value.Default(runner.output, {})).toEqual({ selected: 'bundled' });
    expect(Value.Check(runner.output, { selected: 'bundled' })).toBe(true);
    expect(
      Value.Check(runner.output, {
        selected: 'system',
        system: {
          path: '/usr/local/bin/node',
          version: 'v24.1.0',
          usable: true,
        },
      })
    ).toBe(true);
    expect(
      Value.Check(runner.output, { selected: 'system', system: { path: '/n' } })
    ).toBe(false);
  });

  it('가속 상태: 정해진 가속·까닭만, 손으로 할 명령은 없어도 된다. 켜기는 confirm: true 가 있어야 한다', () => {
    const status = METHODS['runtime.accelerator'].output;
    const off = {
      accelerator: 'whpx',
      label: 'Windows 하이퍼바이저 플랫폼(WHPX)',
      available: false,
      reason: 'off',
      detail: '꺼져 있습니다',
      canEnable: true,
      slow: false,
      manual: {
        command:
          'Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart',
        shell: 'powershell-admin',
      },
    };
    expect(Value.Check(status, off)).toBe(true);
    expect(
      Value.Check(status, {
        ...off,
        accelerator: null,
        reason: 'unsupported',
        manual: undefined,
      })
    ).toBe(true);
    expect(Value.Check(status, { ...off, accelerator: 'haxm' })).toBe(false);
    expect(Value.Check(status, { ...off, reason: 'broken' })).toBe(false);
    expect(
      Value.Check(status, {
        ...off,
        manual: { command: '', shell: 'terminal' },
      })
    ).toBe(false);
    const enable = METHODS['runtime.enableAccelerator'];
    expect(Value.Check(enable.input, {})).toBe(false);
    expect(Value.Check(enable.input, { confirm: false })).toBe(false);
    expect(Value.Check(enable.input, { confirm: true })).toBe(true);
    expect(Value.Check(enable.output, { rebootRequired: true })).toBe(true);
  });

  it('제어 채널: 필요한지·허용했는지 둘 다 있어야 하고, 바꾸기는 allowed 하나만 받는다', () => {
    const status = METHODS['runtime.controlChannel'].output;
    expect(Value.Check(status, { required: true, allowed: false })).toBe(true);
    expect(Value.Check(status, { required: true })).toBe(false);
    expect(Value.Check(status, { required: 'yes', allowed: true })).toBe(false);
    const set = METHODS['runtime.setControlChannel'];
    expect(Value.Check(set.input, { allowed: true })).toBe(true);
    expect(Value.Check(set.input, { allowed: false })).toBe(true);
    expect(Value.Check(set.input, {})).toBe(false);
    expect(Value.Check(set.input, { allowed: 1 })).toBe(false);
    expect(Value.Check(set.input, { allowed: true, port: 1 })).toBe(false);
    expect(Value.Check(set.output, { required: false, allowed: false })).toBe(
      true
    );
  });

  it('허용 주소 확인: 올바른 요청에 모르는 항목을 더하면 거절', () => {
    const valid = {
      projectId: 'p',
      allowedHosts: [{ host: '192.168.0.20', ports: [5000], note: 'NAS' }],
      confirm: true,
    };
    const schema = METHODS['studio.acknowledgeAllowedHosts'].input;
    expect(Value.Check(schema, valid)).toBe(true);
    expect(Value.Check(schema, { ...valid, extra: 1 })).toBe(false);
    expect(
      Value.Check(schema, {
        ...valid,
        allowedHosts: [{ host: '*.home.arpa' }],
      })
    ).toBe(false);
  });

  it('받을 것 목록의 항목마다 라이선스·소스 고지(notice)가 있다', () => {
    const schema = METHODS['runtime.artifacts'].output;
    const item = {
      id: 'qemu',
      version: '11.1.4-irisbox.1',
      bytes: 1,
      license: 'GPL-2.0-only',
      sourceUrl: 'https://example.invalid/src',
      notice: 'QEMU(GPL-2.0). 소스: https://example.invalid/src',
      installed: false,
    };
    expect(Value.Check(schema, { artifacts: [item] })).toBe(true);
    const withoutNotice: Record<string, unknown> = { ...item };
    delete withoutNotice.notice;
    expect(Value.Check(schema, { artifacts: [withoutNotice] })).toBe(false);
  });

  it('봉투의 모양만 통과시킨다 (화면에서 온 값을 그대로 믿지 않는다)', () => {
    for (const frame of [
      { t: 'req', id: 1, method: 'app.ping', params: {} },
      { t: 'sub', id: 2, event: 'app.log', params: {} },
      { t: 'unsub', id: 2 },
    ]) {
      expect(isClientFrame(frame)).toBe(true);
    }
    for (const frame of [
      null,
      undefined,
      'req',
      42,
      [],
      {},
      { t: 'req', id: '1', method: 'app.ping' },
      { t: 'req', id: 1.5, method: 'app.ping' },
      { t: 'req', id: 1 },
      { t: 'req', id: 1, method: 7 },
      { t: 'sub', id: 1, method: 'app.log' },
      { t: 'res', id: 1, ok: true },
      { t: 'hello', id: 1 },
    ]) {
      expect(isClientFrame(frame), JSON.stringify(frame)).toBe(false);
    }
  });

  it('Iris-EX 0.2·0.3 기능: 전체 방 목록(페이지), 멤버 역할, 닉네임 변경 이벤트 켜기, 보낸 결과', () => {
    const all = METHODS['iris.allRooms'];
    expect(Value.Check(all.input, { profileId: 'p' })).toBe(true);
    expect(
      Value.Check(all.input, {
        profileId: 'p',
        cursor: '18400000000000001',
        limit: 100,
      })
    ).toBe(true);
    for (const bad of [
      { profileId: 'p', cursor: 'abc' },
      { profileId: 'p', limit: 0 },
      { profileId: 'p', limit: 101 },
      { profileId: 'p', all: true },
    ]) {
      expect(Value.Check(all.input, bad), JSON.stringify(bad)).toBe(false);
    }
    expect(
      Value.Check(all.output, {
        rooms: [
          {
            id: '18400000000000001',
            name: '우리 팀',
            type: 'OM',
            memberCount: 12,
          },
          { id: '18400000000000002', name: '' },
        ],
        nextCursor: '18400000000000002',
        hasMore: true,
      })
    ).toBe(true);
    expect(
      Value.Check(all.output, {
        rooms: [{ id: '1', name: 'a', memberCount: -1 }],
        hasMore: false,
      })
    ).toBe(false);

    const members = METHODS['iris.members'];
    expect(
      Value.Check(members.input, { profileId: 'p', roomId: '1', roles: true })
    ).toBe(true);
    expect(
      Value.Check(members.output, {
        members: [
          { userId: '1', nickname: '방장', role: 'HOST' },
          { userId: '2', nickname: '일반' },
        ],
      })
    ).toBe(true);
    expect(
      Value.Check(members.output, {
        members: [{ userId: '1', nickname: 'a', role: 'OWNER' }],
      })
    ).toBe(false);

    const toggle = METHODS['iris.setMemberEvents'];
    expect(Value.Check(toggle.input, { profileId: 'p', enable: false })).toBe(
      true
    );
    expect(Value.Check(toggle.input, { profileId: 'p', enable: 'on' })).toBe(
      false
    );
    expect(Value.Check(toggle.output, { enabled: true, saved: false })).toBe(
      true
    );

    const connections = METHODS['iris.connections'].output;
    const summary = {
      profileId: 'local',
      name: '이 컴퓨터',
      kind: 'local',
      origin: '127.0.0.1:3000',
      state: 'connected',
    };
    expect(
      Value.Check(connections, {
        connections: [
          {
            ...summary,
            features: [...IRIS_EX_FEATURE_NAMES],
            textReply: 'degraded',
            memberEvents: false,
          },
        ],
      })
    ).toBe(true);
    expect(
      Value.Check(connections, {
        connections: [{ ...summary, features: ['teleport'] }],
      })
    ).toBe(false);

    const sent = METHODS['studio.testSend'].output;
    expect(Value.Check(sent, { delivered: false })).toBe(true);
    for (const result of ['delivered', 'timeout', 'failed', 'pending']) {
      expect(Value.Check(sent, { delivered: false, result })).toBe(true);
    }
    expect(Value.Check(sent, { delivered: true, result: 'sent' })).toBe(false);
    expect(MEMBER_ROLES).toEqual([
      'HOST',
      'MANAGER',
      'NORMAL',
      'BOT',
      'UNKNOWN',
    ]);
  });

  it('도우미는 준 스키마를 그대로 묶는다', () => {
    const input = Type.Object({});
    const output = Type.String();
    expect(method(input, output)).toEqual({ input, output });
    expect(event(input, output)).toEqual({ params: input, payload: output });
    expect(EDITOR_IDS).toContain('vscode');
    expect(BOT_STATES).toContain('crashed');
    expect(NODE_RUNNERS).toEqual(['bundled', 'system']);
  });
});
