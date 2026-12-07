import { describe, expect, it } from 'vitest';
import {
  ACCEL_REASONS,
  ACCELERATORS,
  ARTIFACT_IDS,
  DEFAULT_HOME_DIRNAME,
  DEVICE_PROFILE,
  DRIVER_IDS,
  ENV_KEYS,
  ERROR_CODES,
  IRIS_FORBIDDEN_ROUTES,
  IRIS_ROUTE_POLICIES,
  IrisBoxError,
  RUNTIME_PHASES,
  isIrisBoxError,
} from '@iris-box/core';

describe('IrisBoxError', () => {
  it('종류(code)와 원인(cause)을 가진다', () => {
    const cause = new Error('ECONNREFUSED');
    const error = new IrisBoxError('iris', 'Iris-EX 에 연결하지 못했습니다', {
      cause,
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('IrisBoxError');
    expect(error.code).toBe('iris');
    expect(error.message).toBe('Iris-EX 에 연결하지 못했습니다');
    expect(error.cause).toBe(cause);
  });

  it('isIrisBoxError 는 다른 오류와 구분한다', () => {
    expect(isIrisBoxError(new IrisBoxError('input', '잘못된 값'))).toBe(true);
    expect(isIrisBoxError(new Error('버그'))).toBe(false);
    expect(isIrisBoxError({ code: 'input', message: '흉내' })).toBe(false);
  });

  it('오류 종류는 겹치지 않는다', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
});

describe('드라이버', () => {
  it('기기 속성은 태블릿(SM-T970, 1200x1920@240)이다', () => {
    // docs/VERIFICATION.md 확인 항목 3 과 같은 값
    expect(DEVICE_PROFILE).toEqual({
      model: 'SM-T970',
      brand: 'Samsung',
      characteristics: 'tablet',
      width: 1200,
      height: 1920,
      density: 240,
    });
  });

  it('드라이버는 direct 와 vm 둘이다', () => {
    expect(DRIVER_IDS).toEqual(['direct', 'vm']);
    expect(ACCELERATORS).toEqual(['kvm', 'whpx', 'hvf', 'tcg']);
    expect(ACCEL_REASONS).toContain('off');
    expect(RUNTIME_PHASES).toContain('ready');
  });
});

describe('Iris-EX 경로 정책', () => {
  it('계정 세션(/aot)과 DB 직접 접근은 어떤 정책에도 넣지 않는다', () => {
    expect(IRIS_FORBIDDEN_ROUTES).toContain('GET /aot');
    expect(IRIS_FORBIDDEN_ROUTES).toContain('POST /query');
    expect(IRIS_FORBIDDEN_ROUTES).toContain('DELETE /chat/logs');
    expect(IRIS_ROUTE_POLICIES).toEqual(['mcp', 'studio']);
  });
});

describe('설정과 내려받는 것', () => {
  it('지금 CLI 가 쓰는 설정 키와 같다', () => {
    expect(DEFAULT_HOME_DIRNAME).toBe('.iris-box');
    expect(ENV_KEYS).toContain('IRIS_TOKEN');
    expect(ENV_KEYS).toContain('IRIS_BOX_BIND');
  });

  it('카카오톡 APK 는 내려받는 목록에 없다', () => {
    expect(ARTIFACT_IDS).toEqual([
      'qemu',
      'guest-image',
      'scrcpy',
      'iris-ex-apk',
    ]);
    expect(ARTIFACT_IDS.some((id) => id.includes('kakao'))).toBe(false);
  });
});
