// studio 영역의 작은 부품: 통합 diff, "언제" 칸, 프로젝트 목록, 시험 전송 주입.
import { describe, expect, it } from 'vitest';
import type { Feature } from '@iris-box/studio-core';
import {
  MAX_PROJECTS,
  ProjectRegistry,
  REGISTRY_FILE,
  TEST_SENDER,
  slugOf,
  testSenderProvider,
  triggerLabel,
  unifiedDiff,
} from '../../src/studio/index.ts';
import { CONTEXT_LINES, MAX_DIFF_CELLS } from '../../src/studio/diff.ts';
import { memoryFiles } from '../memory-port.ts';

const labels = { before: 'a', after: 'b' };

describe('통합 diff', () => {
  it('같으면 빈 글자 (CRLF 만 다른 것도 같다)', () => {
    expect(unifiedDiff('a\nb\n', 'a\r\nb\r\n', labels)).toBe('');
    expect(unifiedDiff('', '', labels)).toBe('');
  });

  it('바뀐 줄 앞뒤 3줄을 붙이고, 떨어진 변경은 덩어리를 나눈다', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${String(i)}`).join(
      '\n'
    );
    const after = before.replace('l2', 'L2').replace('l17', 'L17');
    expect(unifiedDiff(before, after, labels)).toBe(
      [
        '--- a',
        '+++ b',
        '@@ -1,6 +1,6 @@',
        ' l0',
        ' l1',
        '-l2',
        '+L2',
        ' l3',
        ' l4',
        ' l5',
        '@@ -15,6 +15,6 @@',
        ' l14',
        ' l15',
        ' l16',
        '-l17',
        '+L17',
        ' l18',
        ' l19',
        '',
      ].join('\n')
    );
    expect(CONTEXT_LINES).toBe(3);
  });

  it('가까운 변경은 한 덩어리, 빈 파일과의 비교, 더하기만', () => {
    expect(unifiedDiff('a\nb\nc\n', '', labels)).toBe(
      '--- a\n+++ b\n@@ -1,3 +0,0 @@\n-a\n-b\n-c\n'
    );
    expect(unifiedDiff('', 'x\n', labels)).toBe(
      '--- a\n+++ b\n@@ -0,0 +1,1 @@\n+x\n'
    );
    expect(unifiedDiff('a\nb\nc\nd', 'a\nB\nc\nD', labels)).toBe(
      '--- a\n+++ b\n@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n-d\n+D\n'
    );
    expect(unifiedDiff('a\nc', 'a\nb\nc', labels)).toBe(
      '--- a\n+++ b\n@@ -1,2 +1,3 @@\n a\n+b\n c\n'
    );
  });

  it('너무 크면 통째로 바뀐 것으로', () => {
    const side = Math.ceil(Math.sqrt(MAX_DIFF_CELLS));
    const a = Array.from({ length: side }, (_, i) => `a${String(i)}`).join(
      '\n'
    );
    const b = Array.from({ length: side }, (_, i) => `a${String(i)}`).join(
      '\n'
    );
    const diff = unifiedDiff(a, `${b}\nz`, labels);
    expect(diff.split('\n').filter((l) => l.startsWith('-'))).toHaveLength(
      side + 1
    );
  });
});

describe('언제 칸', () => {
  const project = { bot: { prefix: '/' } } as never;
  const label = (trigger: Feature['trigger']) => triggerLabel(trigger, project);

  it('키워드·명령·입장·퇴장', () => {
    expect(label({ type: 'keyword', match: 'exact', patterns: ['안녕'] })).toBe(
      '키워드 "안녕"'
    );
    expect(label({ type: 'command', names: ['점수'], args: 'none' })).toBe(
      '명령 /점수'
    );
    expect(
      label({ type: 'command', names: ['ping'], prefix: '>>', args: 'none' })
    ).toBe('명령 >>ping');
    expect(label({ type: 'join' })).toBe('입장');
    expect(label({ type: 'leave' })).toBe('퇴장');
    expect(label({ type: 'leave', kinds: ['left'] })).toBe('퇴장 (나감)');
    expect(label({ type: 'leave', kinds: ['kicked'] })).toBe('퇴장 (내보내짐)');
    expect(label({ type: 'leave', kinds: ['left', 'kicked'] })).toBe('퇴장');
  });

  it('스케줄', () => {
    const at = (days?: number[]) =>
      label({
        type: 'schedule',
        when: { kind: 'daily', at: '09:00', ...(days ? { days } : {}) },
      });
    expect(at()).toBe('매일 09:00');
    expect(at([0, 1, 2, 3, 4, 5, 6])).toBe('매일 09:00');
    expect(at([5, 1, 2, 3, 4])).toBe('매일 09:00 (월–금)');
    expect(at([0, 6])).toBe('매일 09:00 (일·토)');
    expect(at([1, 3, 5])).toBe('매일 09:00 (월·수·금)');
    expect(
      label({
        type: 'schedule',
        when: { kind: 'interval', minutes: 30, alignToClock: true },
      })
    ).toBe('30분마다');
    expect(
      label({
        type: 'schedule',
        when: { kind: 'cron', expression: '0 9 * * 1-5' },
      })
    ).toBe('cron 0 9 * * 1-5');
  });
});

describe('프로젝트 목록', () => {
  it('폴더 이름에서 id 를 짓는다', () => {
    expect(slugOf('My Bot_2')).toBe('my-bot-2');
    expect(slugOf('우리봇')).toBe('bot');
    expect(slugOf('2024-bot')).toBe('bot');
    expect(slugOf('---')).toBe('bot');
    expect(slugOf(`a${'b'.repeat(40)}`)).toHaveLength(32);
    expect(slugOf(`a${'b'.repeat(30)}-c`)).toBe(`a${'b'.repeat(30)}`);
  });

  it('깨진 파일·모양이 틀린 파일은 빈 목록으로, 같은 폴더는 같은 id, 겹치면 수를 붙인다', async () => {
    const { files, written } = memoryFiles();
    const registry = new ProjectRegistry(files, '/home');
    const path = `/home/${REGISTRY_FILE}`;
    written.set(path, '{');
    expect(registry.list()).toEqual([]);
    written.set(path, '{"projects":[{"id":"Bad","dir":"/x"}]}');
    expect(registry.list()).toEqual([]);
    written.delete(path);
    expect(registry.add('/p/a', 'bot')).toBe('bot');
    expect(registry.add('/p/a', 'other')).toBe('bot');
    expect(registry.add('/p/b', 'bot')).toBe('bot-2');
    expect(registry.add('/p/c', 'bot')).toBe('bot-3');
    expect(registry.add('/p/d', 'Not An Id')).toBe('bot-4');
    expect(await registry.resolve('bot-2')).toBe('/p/b');
    expect(await registry.resolve('nope')).toBeUndefined();
  });

  it(`${String(MAX_PROJECTS)}개까지`, () => {
    const { files } = memoryFiles();
    const registry = new ProjectRegistry(files, '/home');
    for (let i = 0; i < MAX_PROJECTS; i += 1)
      registry.add(`/p/${String(i)}`, 'p');
    expect(() => registry.add('/p/last', 'p')).toThrow(/100개/);
  });
});

describe('시험 전송 주입', () => {
  it('값 그대로, 또는 다른 영역이 내놓은 것의 토큰', () => {
    const sender = { sendTest: async () => ({ delivered: false }) };
    expect(testSenderProvider(sender)).toEqual({
      provide: TEST_SENDER,
      useValue: sender,
    });
    const IRIS = Symbol('iris');
    expect(testSenderProvider({ useExisting: IRIS })).toEqual({
      provide: TEST_SENDER,
      useExisting: IRIS,
    });
  });
});
