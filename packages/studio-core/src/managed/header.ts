// 생성 파일의 머리 네 줄 (docs/STUDIO.md 4.2). 읽기는 엄격하다 — 조금이라도 다르면 "머리 없음"으로 본다.
// 머리는 해시에 들어가지 않으므로, 머리를 느슨하게 읽으면 사람이 머리에 적은 글을 모르고 지우게 된다.
import { isFeatureId } from '../api/layout.ts';
import { HEADER, HEADER_NOTICE, type ManagedHeader } from '../api/managed.ts';
import { splitHeader } from './normalize.ts';

const HASH = /^[0-9a-f]{64}$/;
const MANAGED_LINE = `${HEADER.managed} — ${HEADER_NOTICE}`;

export function isHash(value: string): boolean {
  return HASH.test(value);
}

/** 머리 네 줄. 끝에 줄바꿈이 붙는다 */
export function renderHeader(header: ManagedHeader): string {
  if (!isFeatureId(header.featureId)) {
    throw new RangeError(`기능 ID 로 쓸 수 없는 값입니다: ${header.featureId}`);
  }
  if (!isHash(header.sourceHash) || !isHash(header.bodyHash)) {
    throw new RangeError('해시는 소문자 16진수 64자여야 합니다.');
  }
  return (
    [
      MANAGED_LINE,
      HEADER.feature + header.featureId,
      HEADER.source + header.sourceHash,
      HEADER.hash + header.bodyHash,
    ].join('\n') + '\n'
  );
}

function after(line: string, prefix: string): string | null {
  return line.startsWith(prefix) ? line.slice(prefix.length) : null;
}

/**
 * 파일 머리를 읽는다. 다음 가운데 하나라도 어긋나면 null:
 * 맨 위의 `// @studio-` 줄이 정확히 네 줄, 순서대로 managed · feature · source · hash,
 * 첫 줄은 안내문까지 글자가 같고, 기능 ID 와 해시 두 개의 모양이 맞고, 줄 끝에 다른 글자가 없다.
 */
export function readHeader(text: string): ManagedHeader | null {
  const { headerLines } = splitHeader(text);
  if (headerLines.length !== 4) return null;
  const [managed, feature, source, hash] = headerLines as [
    string,
    string,
    string,
    string,
  ];
  const featureId = after(feature, HEADER.feature);
  const sourceHash = after(source, HEADER.source);
  const bodyHash = after(hash, HEADER.hash);
  if (
    managed !== MANAGED_LINE ||
    featureId === null ||
    sourceHash === null ||
    bodyHash === null ||
    !isFeatureId(featureId) ||
    !isHash(sourceHash) ||
    !isHash(bodyHash)
  ) {
    return null;
  }
  return { version: 1, featureId, sourceHash, bodyHash };
}

/**
 * 코드로 넘기기(eject)에서 `modified` 파일을 옮길 때: 사람의 글자는 그대로 두고 머리 네 줄만 뗀다
 * (docs/STUDIO.md 4.5). 머리가 온전하지 않으면(readHeader 가 null) 아무것도 떼지 않는다.
 */
export function stripHeader(text: string): string {
  return readHeader(text) === null ? text : splitHeader(text).body;
}
