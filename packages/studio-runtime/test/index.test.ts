import './cwd.ts';
import { getRegisteredControllers } from '@delivery-junior/node-iris';
import { describe, expect, it } from 'vitest';
import { RUNTIME_VERSION, studio } from '../src/index.ts';

describe('@iris-box/studio-runtime', () => {
  it('생성 코드가 쓰는 studio 하나를 내보낸다', () => {
    expect(studio.version).toBe(RUNTIME_VERSION);
    expect(studio.feature('hello').id).toBe('hello');
    expect(studio.feature('hello')).toBe(studio.feature('hello'));
  });

  it('런타임의 컨트롤러(방별 대화 수 세기)는 node-iris의 메시지 컨트롤러로 등록된다', () => {
    const [Counter] = studio.controllers;
    expect(getRegisteredControllers().get('message')).toContain(Counter);
    const method = (
      Counter as unknown as {
        prototype: { count: { __decoratorMetadata?: unknown } };
      }
    ).prototype.count;
    expect(method.__decoratorMetadata).toMatchObject({
      isMessageHandler: true,
    });
  });

  it('닉네임 변경(onNicknameChange)은 계약만 있다 — 부르면 아직 지원하지 않는다고 알린다', () => {
    expect(() => studio.onNicknameChange(() => {})).toThrow(
      /studio\.onNicknameChange/
    );
  });
});
