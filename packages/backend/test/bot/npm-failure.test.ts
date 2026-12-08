// 설치 실패의 까닭 고르기 (npm 출력 → 화면의 한 줄)
import { describe, expect, it } from 'vitest';
import { npmFailure, npmFailureHint } from '../../src/bot/npm-failure.ts';

// 사용자의 ~/.npm 에 root 가 만든 파일이 있을 때 npm 11 이 내는 출력 (경로는 일반화)
const ROOT_OWNED_CACHE = [
  'npm notice',
  'npm notice New major version of npm available! 10.9.2 -> 11.6.2',
  'npm error code EACCES',
  'npm error syscall mkdir',
  'npm error path /Users/me/.npm/_cacache/content-v2/sha512/ab/cd',
  'npm error errno -13',
  'npm error',
  'npm error Your cache folder contains root-owned files, due to a bug in',
  'npm error previous versions of npm which has since been addressed.',
  'npm error',
  'npm error To permanently fix this problem, please run:',
  'npm error   sudo chown -R 501:20 "/Users/me/.npm"',
  'npm error A complete log of this run can be found in: /Users/me/.npm/_logs/x.log',
];

describe('npmFailure', () => {
  it('EACCES: npm 이 적은 경로, 캐시 안이면 캐시 폴더 자체', () => {
    expect(npmFailure(ROOT_OWNED_CACHE)).toEqual({
      kind: 'permission',
      path: '/Users/me/.npm',
    });
    expect(
      npmFailure([
        "npm error Error: EACCES: permission denied, mkdir '/work/bot/node_modules'",
      ])
    ).toEqual({ kind: 'permission', path: '/work/bot/node_modules' });
    expect(
      npmFailure(['npm error path C:\\Users\\me\\AppData\\npm-cache\\_cacache'])
    ).toEqual({
      kind: 'other',
      line: 'npm error path C:\\Users\\me\\AppData\\npm-cache\\_cacache',
    });
    expect(
      npmFailure([
        'npm error code EPERM',
        'npm error path C:\\Users\\me\\AppData\\npm-cache\\_cacache\\tmp',
      ])
    ).toEqual({
      kind: 'permission',
      path: 'C:\\Users\\me\\AppData\\npm-cache',
    });
    expect(npmFailure(['npm error code EACCES'])).toEqual({
      kind: 'permission',
      path: undefined,
    });
  });

  it('네트워크 · 디스크 · 실행 불가', () => {
    expect(
      npmFailure([
        'npm error code ENOTFOUND',
        'npm error network request to https://registry.npmjs.org/x failed',
      ])
    ).toEqual({ kind: 'network', code: 'ENOTFOUND' });
    expect(npmFailure(['npm error code ETIMEDOUT'])).toEqual({
      kind: 'network',
      code: 'ETIMEDOUT',
    });
    expect(npmFailure(['npm error code SELF_SIGNED_CERT_IN_CHAIN'])).toEqual({
      kind: 'network',
      code: 'SELF_SIGNED_CERT_IN_CHAIN',
    });
    expect(
      npmFailure(['npm error nospc ENOSPC: no space left on device'])
    ).toEqual({
      kind: 'disk',
    });
    expect(
      npmFailure([
        "Error: Cannot find module '/app/resources/npm/bin/npm-cli.js'",
      ])
    ).toEqual({ kind: 'noNode' });
    expect(npmFailure(['sh: 1: node: not found'])).toEqual({ kind: 'noNode' });
    expect(npmFailure(["env: 'node': No such file or directory"])).toEqual({
      kind: 'noNode',
    });
    expect(npmFailure([], { code: null, signal: null })).toEqual({
      kind: 'noNode',
    });
    // 신호로 끝났거나 종료 코드가 있으면 띄운 것이다
    expect(npmFailure([], { code: null, signal: 'SIGTERM' })).toEqual({
      kind: 'other',
      line: '',
    });
    expect(npmFailure([], { code: 1, signal: null })).toEqual({
      kind: 'other',
      line: '',
    });
  });

  it('그 밖에는 머리 줄을 건너뛴 첫 오류 줄, 없으면 마지막 줄', () => {
    expect(
      npmFailure([
        'npm warn deprecated x@1',
        'npm error code E404',
        'npm error 404 Not Found - GET https://registry.npmjs.org/nope',
        'npm error A complete log of this run can be found in: /x.log',
      ])
    ).toEqual({
      kind: 'other',
      line: 'npm error 404 Not Found - GET https://registry.npmjs.org/nope',
    });
    expect(
      npmFailure([
        'npm error code ERESOLVE',
        'npm error A complete log of this run can be found in: /x.log',
        '  ',
      ])
    ).toEqual({
      kind: 'other',
      line: 'npm error A complete log of this run can be found in: /x.log',
    });
    expect(npmFailure(['npm ERR! 404 Not Found'])).toEqual({
      kind: 'other',
      line: 'npm ERR! 404 Not Found',
    });
  });
});

describe('npmFailureHint', () => {
  it('운영체제에 맞는 안내', () => {
    expect(
      npmFailureHint({ kind: 'permission', path: "/Users/me/it's" }, 'darwin')
    ).toBe(
      `이 폴더에 쓸 권한이 없습니다: /Users/me/it's. 터미널에서 다음 명령을 실행한 뒤 다시 시작해 주세요: sudo chown -R "$(id -u):$(id -g)" '/Users/me/it'\\''s'`
    );
    expect(
      npmFailureHint({ kind: 'permission', path: 'C:\\bot' }, 'win32')
    ).toMatch(/^이 폴더에 쓸 권한이 없습니다: C:\\bot\. 폴더의 보안 설정에서/);
    expect(npmFailureHint({ kind: 'permission' }, 'linux')).toMatch(
      /^폴더에 쓸 권한이 없습니다\. 봇 프로젝트 폴더의/
    );
    expect(
      npmFailureHint({ kind: 'network', code: 'ENOTFOUND' }, 'linux')
    ).toBe(
      'npm 저장소에 연결하지 못했습니다(ENOTFOUND). 인터넷 연결과 프록시 설정을 확인한 뒤 다시 시작해 주세요.'
    );
    expect(npmFailureHint({ kind: 'disk' }, 'linux')).toBe(
      '디스크 공간이 부족합니다. 공간을 확보한 뒤 다시 시작해 주세요.'
    );
    expect(npmFailureHint({ kind: 'noNode' }, 'linux')).toMatch(
      /설정 → 봇 실행/
    );
    expect(npmFailureHint({ kind: 'other', line: 'x' }, 'linux')).toBe('x');
  });
});
