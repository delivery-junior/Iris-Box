// 상태 판정과 "써도 되는가" (docs/STUDIO.md 4.4).
// 판정은 파일 머리의 해시로만 한다. 애매하면 언제나 "사람이 고쳤다" 쪽으로 떨어진다.
import type { GeneratedFile, WriteDecision } from '../api/codegen.ts';
import { generatedFile } from '../api/layout.ts';
import {
  WRITABLE_STATES,
  type ManagedInspection,
  type ManagedState,
} from '../api/managed.ts';
import { readHeader } from './header.ts';
import { bodyHash, splitHeader } from './normalize.ts';

/**
 * 해시에 넣을 글자를 만들 때 조각을 나누는 데 쓰는 두 글자(U+0000, U+0001).
 * 생성기는 이 글자를 쓰지 않는다. 파일에 이 글자가 있으면 조각의 경계를 흉내 낼 수 있으므로 해시를 믿지 않는다.
 */
const SEPARATORS = /[\0\x01]/;

export function isWritable(state: ManagedState): boolean {
  return (WRITABLE_STATES as readonly ManagedState[]).includes(state);
}

/**
 * 생성 파일의 현재 글자와 원본 구조 해시로 상태를 판정한다. text 가 null 이면 파일 없음.
 * featureId 가 기능 ID 모양이 아니면(경로를 벗어나는 값 등) RangeError.
 */
export function inspect(
  featureId: string,
  text: string | null,
  currentSourceHash: string
): ManagedInspection {
  const file = generatedFile(featureId);
  if (text === null) return { featureId, file, state: 'missing' };

  const currentBodyHash = bodyHash(text);
  const header = readHeader(text);
  // 머리가 없거나 모양이 틀렸거나, 다른 기능의 파일을 이 자리에 복사해 둔 경우
  if (header === null || header.featureId !== featureId) {
    return { featureId, file, state: 'unmarked', currentBodyHash };
  }
  let state: ManagedState;
  if (
    header.bodyHash !== currentBodyHash ||
    SEPARATORS.test(splitHeader(text).body)
  ) {
    state = 'modified';
  } else if (header.sourceHash !== currentSourceHash) {
    state = 'stale';
  } else {
    state = 'managed';
  }
  return { featureId, file, state, header, currentBodyHash };
}

/**
 * 디스크에서 읽은 바이트로 판정한다. UTF-8 이 아닌 바이트가 있으면 글자로 바꾸는 순간 서로 다른 바이트가
 * 같은 글자(U+FFFD)가 되어 해시를 믿을 수 없으므로, 해시를 보지 않고 `unmarked`(사람의 파일)로 둔다.
 */
export function inspectBytes(
  featureId: string,
  bytes: Uint8Array | null,
  currentSourceHash: string
): ManagedInspection {
  if (bytes === null) return inspect(featureId, null, currentSourceHash);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes
    );
  } catch {
    return { featureId, file: generatedFile(featureId), state: 'unmarked' };
  }
  return inspect(featureId, text, currentSourceHash);
}

/**
 * 원본의 schemaVersion 이 이 Studio 보다 높을 때. 원본을 읽을 수 없어 구조 해시도 없다.
 * 생성 파일이 있든 없든 건드리지 않는다.
 */
export function inspectUnsupported(
  featureId: string,
  text: string | null
): ManagedInspection {
  const file = generatedFile(featureId);
  if (text === null) return { featureId, file, state: 'unsupported' };
  return {
    featureId,
    file,
    state: 'unsupported',
    currentBodyHash: bodyHash(text),
  };
}

export interface WritePlan {
  decision: WriteDecision;
  /** 디스크에 쓸 글자. 쓰면 안 되거나 쓸 필요가 없으면 null */
  text: string | null;
}

/**
 * 방금 디스크에서 읽은 글자(current)를 보고, 생성 결과를 써도 되는지 정한다.
 * `text` 가 null 이 아닌 것은 상태가 managed · stale · missing 일 때뿐이다.
 */
export function planWrite(
  generated: GeneratedFile,
  current: string | null
): WritePlan {
  return plan(
    generated,
    inspect(generated.featureId, current, generated.sourceHash)
  );
}

/** planWrite 와 같지만 디스크의 바이트를 받는다 (UTF-8 이 아니면 쓰지 않는다) */
export function planWriteBytes(
  generated: GeneratedFile,
  current: Uint8Array | null
): WritePlan {
  return plan(
    generated,
    inspectBytes(generated.featureId, current, generated.sourceHash)
  );
}

function plan(generated: GeneratedFile, found: ManagedInspection): WritePlan {
  if (found.file !== generated.path) {
    throw new RangeError(
      `생성 파일의 경로가 기능 ID 와 맞지 않습니다: ${generated.path}`
    );
  }
  const decision = (action: WriteDecision['action']): WriteDecision => ({
    featureId: generated.featureId,
    path: generated.path,
    before: found.state,
    action,
  });
  if (!isWritable(found.state))
    return { decision: decision('skipped'), text: null };
  // 생성한 그대로이고 구조도 같다 → 사람이 서식만 바꿨더라도 건드리지 않는다
  if (
    found.state === 'managed' &&
    found.currentBodyHash === generated.bodyHash
  ) {
    return { decision: decision('unchanged'), text: null };
  }
  return { decision: decision('written'), text: generated.text };
}

/** 한 번의 "코드 만들기" 결과. 하나라도 썼으면 봇을 다시 시작해야 반영된다 */
export function summarize(decisions: readonly WriteDecision[]): {
  decisions: WriteDecision[];
  restartRequired: boolean;
} {
  return {
    decisions: [...decisions],
    restartRequired: decisions.some((d) => d.action === 'written'),
  };
}
