// 상태 판정 여섯 가지와 "써도 되는가" (docs/STUDIO.md 4.2, 4.4). 애매하면 언제나 사람의 파일 쪽으로 떨어져야 한다.
import { describe, expect, it } from 'vitest';
import {
  HEADER,
  HEADER_NOTICE,
  MANAGED_STATES,
  WRITABLE_STATES,
  type ManagedState,
} from '@iris-box/studio-core';
import {
  createCodeGenerator,
  generateIndex,
} from '@iris-box/studio-core/codegen';
import {
  bodyHash,
  createManagedFiles,
  inspect,
  inspectBytes,
  inspectUnsupported,
  isHash,
  isWritable,
  planWrite,
  planWriteBytes,
  readHeader,
  renderHeader,
  stripHeader,
  summarize,
} from '@iris-box/studio-core/managed';
import { hello, welcome } from '../fixtures.ts';
import { project } from '../codegen/support.ts';

const generator = createCodeGenerator();
const file = generator.feature(hello, project);
const other = generator.feature(welcome, project);
const HASH = 'a'.repeat(64);
const lines = (text: string) => text.split('\n');
const withLine = (text: string, index: number, line: string) => {
  const all = lines(text);
  all[index] = line;
  return all.join('\n');
};
const state = (text: string | null, id = 'hello', source = file.sourceHash) =>
  inspect(id, text, source).state;

describe('머리 (docs/STUDIO.md 4.2)', () => {
  it('네 줄을 쓰고 그대로 읽는다', () => {
    const header = {
      version: 1 as const,
      featureId: 'hello',
      sourceHash: HASH,
      bodyHash: 'b'.repeat(64),
    };
    const text = renderHeader(header);
    expect(lines(text)).toEqual([
      `${HEADER.managed} — ${HEADER_NOTICE}`,
      `${HEADER.feature}hello`,
      `${HEADER.source}${HASH}`,
      `${HEADER.hash}${'b'.repeat(64)}`,
      '',
    ]);
    expect(readHeader(text)).toEqual(header);
    expect(readHeader(`﻿${text.replace(/\n/g, '\r\n')}`)).toEqual(header);
  });

  it('쓸 때 기능 ID·해시 모양이 틀리면 거절한다', () => {
    const header = {
      version: 1 as const,
      featureId: 'hello',
      sourceHash: HASH,
      bodyHash: HASH,
    };
    expect(() => renderHeader({ ...header, featureId: '../x' })).toThrow(
      /기능 ID/
    );
    expect(() =>
      renderHeader({ ...header, sourceHash: 'A'.repeat(64) })
    ).toThrow(/해시/);
    expect(() => renderHeader({ ...header, bodyHash: 'a'.repeat(63) })).toThrow(
      /해시/
    );
    expect(isHash(HASH)).toBe(true);
    expect(isHash(`${HASH}\n`)).toBe(false);
  });

  it('조금이라도 다르면 머리가 없는 것으로 본다', () => {
    const tampered = [
      withLine(file.text, 0, HEADER.managed), // 안내문 없음
      withLine(file.text, 0, `${HEADER.managed} — 다른 안내`),
      withLine(file.text, 1, `${HEADER.feature}Hello`),
      withLine(file.text, 1, `${HEADER.feature}../hello`),
      withLine(file.text, 1, `// @studio-featur hello`),
      withLine(file.text, 2, `${HEADER.source}${'A'.repeat(64)}`),
      withLine(file.text, 2, `${HEADER.source}${'a'.repeat(63)}`),
      withLine(file.text, 3, `${lines(file.text)[3] ?? ''} `),
      withLine(file.text, 3, `${lines(file.text)[3] ?? ''}0`),
      withLine(file.text, 3, `// @studio-source sha256:${HASH}`), // 순서
      lines(file.text).slice(1).join('\n'), // 세 줄
      lines(file.text).slice(0, 3).join('\n'), // 머리만 세 줄로 잘림
      [
        ...lines(file.text).slice(0, 4),
        '// @studio-extra x',
        ...lines(file.text).slice(4),
      ].join('\n'), // 다섯 줄
      `\n${file.text}`, // 머리 앞에 빈 줄
      `// 사람의 주석\n${file.text}`,
      file.text.replace(/\n/g, '\r'), // CR 만 쓰는 줄 끝: 머리를 나눌 수 없다
      '',
    ];
    for (const text of tampered) {
      expect(readHeader(text)).toBeNull();
      expect(['unmarked', 'modified']).toContain(state(text));
    }
  });
});

describe('상태 여섯 가지', () => {
  it('managed: 생성한 그대로, 원본 구조도 같다', () => {
    expect(state(file.text)).toBe('managed');
    expect(inspect('hello', file.text, file.sourceHash)).toEqual({
      featureId: 'hello',
      file: 'src/studio/generated/hello.ts',
      state: 'managed',
      header: readHeader(file.text),
      currentBodyHash: file.bodyHash,
    });
  });

  it('stale: 생성한 그대로인데 원본 구조가 바뀌었다', () => {
    expect(state(file.text, 'hello', HASH)).toBe('stale');
  });

  it('missing: 파일이 없다', () => {
    expect(inspect('hello', null, HASH)).toEqual({
      featureId: 'hello',
      file: 'src/studio/generated/hello.ts',
      state: 'missing',
    });
  });

  it('modified: 머리는 있는데 본문이 다르다 (원본 구조가 같든 다르든)', () => {
    const edited = file.text.replace('return;', 'return; // 사람');
    expect(state(edited)).toBe('modified');
    expect(state(edited, 'hello', HASH)).toBe('modified');
    expect(state(`${file.text}// 끝에 주석\n`)).toBe('modified');
  });

  it('unmarked: 머리가 없거나, 다른 기능의 머리다', () => {
    expect(state(stripHeader(file.text))).toBe('unmarked');
    expect(state('export {};\n')).toBe('unmarked');
    // 다른 기능의 파일을 통째로 이 자리에 복사
    expect(state(other.text)).toBe('unmarked');
    // 다른 기능의 머리 + 이 기능의 본문
    expect(
      state(
        lines(other.text).slice(0, 4).join('\n') + '\n' + stripHeader(file.text)
      )
    ).toBe('unmarked');
  });

  it('unsupported: 원본의 schemaVersion 이 더 높다 — 파일이 있든 없든', () => {
    expect(inspectUnsupported('hello', null)).toEqual({
      featureId: 'hello',
      file: 'src/studio/generated/hello.ts',
      state: 'unsupported',
    });
    expect(inspectUnsupported('hello', file.text)).toEqual({
      featureId: 'hello',
      file: 'src/studio/generated/hello.ts',
      state: 'unsupported',
      currentBodyHash: file.bodyHash,
    });
  });

  it('상태 목록은 여섯이고, 덮어쓸 수 있는 것은 managed · stale · missing 뿐이다', () => {
    expect([...MANAGED_STATES]).toEqual([
      'managed',
      'stale',
      'missing',
      'modified',
      'unmarked',
      'unsupported',
    ]);
    for (const s of MANAGED_STATES) {
      expect(isWritable(s)).toBe(
        (WRITABLE_STATES as readonly ManagedState[]).includes(s)
      );
    }
  });
});

describe('안전하게 떨어지는 경우', () => {
  it('같은 기능의 다른 판 파일에서 머리를 복사해 붙여도 본문 해시가 달라 modified', () => {
    const before = generator.feature({ ...hello, name: '옛 이름' }, project);
    const spliced =
      lines(before.text).slice(0, 4).join('\n') + '\n' + stripHeader(file.text);
    expect(state(spliced)).toBe('modified');
  });

  it('본문에 해시의 경계 글자(U+0000, U+0001)가 있으면 머리의 해시가 맞아도 modified', () => {
    for (const separator of ['\u0000', '\u0001']) {
      const body = `${stripHeader(file.text)}// ${separator}\n`;
      const forged =
        renderHeader({
          version: 1,
          featureId: 'hello',
          sourceHash: file.sourceHash,
          bodyHash: bodyHash(body),
        }) + body;
      expect(state(forged)).toBe('modified');
    }
  });

  it('BOM: 맨 앞은 무시(공백과 같음), 문자열 안이면 다름', () => {
    expect(state(`﻿${file.text}`)).toBe('managed');
    expect(state(file.text.replace('"hello"', '"﻿hello"'))).toBe('modified');
  });

  it('UTF-8 이 아닌 바이트는 해시를 보지 않고 unmarked', () => {
    const bytes = new TextEncoder().encode(file.text);
    expect(inspectBytes('hello', bytes, file.sourceHash).state).toBe('managed');
    for (const bad of [
      [0xff],
      [0xc3],
      [0xed, 0xa0, 0x80],
      [0xe0, 0x80, 0x80],
    ]) {
      const broken = Uint8Array.from([
        ...bytes.slice(0, 300),
        ...bad,
        ...bytes.slice(300),
      ]);
      expect(inspectBytes('hello', broken, file.sourceHash)).toEqual({
        featureId: 'hello',
        file: 'src/studio/generated/hello.ts',
        state: 'unmarked',
      });
    }
    // UTF-16 으로 저장한 파일
    const utf16 = Uint8Array.from([
      0xff,
      0xfe,
      ...[...file.text].flatMap((c) => [
        c.charCodeAt(0) & 0xff,
        c.charCodeAt(0) >> 8,
      ]),
    ]);
    expect(inspectBytes('hello', utf16, file.sourceHash).state).toBe(
      'unmarked'
    );
    expect(inspectBytes('hello', null, file.sourceHash).state).toBe('missing');
    // UTF-8 BOM 바이트는 글자 BOM 과 같다
    expect(
      inspectBytes(
        'hello',
        Uint8Array.from([0xef, 0xbb, 0xbf, ...bytes]),
        file.sourceHash
      ).state
    ).toBe('managed');
  });

  it('기능 ID 가 경로를 벗어나면 판정하지 않고 RangeError (한국어)', () => {
    expect(() => inspect('../../etc/passwd', file.text, HASH)).toThrow(
      /기능 ID 로 쓸 수 없는 값입니다/
    );
    expect(() => inspectUnsupported('a/b', null)).toThrow(RangeError);
  });
});

describe('써도 되는가 (planWrite)', () => {
  const stale = generator.feature({ ...hello, name: '새 이름' }, project);

  it('missing → 새로 쓴다', () => {
    expect(planWrite(file, null)).toEqual({
      decision: {
        featureId: 'hello',
        path: file.path,
        before: 'missing',
        action: 'written',
      },
      text: file.text,
    });
  });

  it('managed 이고 본문이 같으면(서식만 달라도) 건드리지 않는다', () => {
    expect(planWrite(file, file.text).decision.action).toBe('unchanged');
    expect(planWrite(file, file.text.replace(/\n/g, '\r\n'))).toEqual({
      decision: {
        featureId: 'hello',
        path: file.path,
        before: 'managed',
        action: 'unchanged',
      },
      text: null,
    });
  });

  it('stale → 새 글자로 덮어쓴다', () => {
    expect(planWrite(stale, file.text)).toEqual({
      decision: {
        featureId: 'hello',
        path: file.path,
        before: 'stale',
        action: 'written',
      },
      text: stale.text,
    });
  });

  it('managed 인데 생성 결과의 본문이 다르면(생성기만 바뀐 경우) 덮어쓴다', () => {
    const regenerated = { ...file, bodyHash: HASH, text: `${file.text}\n` };
    expect(planWrite(regenerated, file.text).decision).toMatchObject({
      before: 'managed',
      action: 'written',
    });
  });

  it('modified · unmarked 에서는 쓸 글자를 돌려주지 않는다', () => {
    for (const current of [
      file.text.replace('return;', 'return 1;'),
      stripHeader(file.text),
      other.text,
    ]) {
      const plan = planWrite(stale, current);
      expect(plan.text).toBeNull();
      expect(plan.decision.action).toBe('skipped');
      expect(['modified', 'unmarked']).toContain(plan.decision.before);
    }
    expect(planWriteBytes(stale, Uint8Array.from([0xff])).text).toBeNull();
  });

  it('생성 파일의 경로가 기능 ID 와 맞지 않으면 거절', () => {
    expect(() => planWrite({ ...file, path: 'src/app.ts' }, null)).toThrow(
      /경로가 기능 ID 와 맞지 않습니다/
    );
  });

  it('index.ts 도 같은 방식으로 판정한다 (기능 ID 자리는 "index")', () => {
    const index = generateIndex(['hello']);
    expect(planWrite(index, index.text).decision.action).toBe('unchanged');
    expect(
      planWrite(generateIndex(['hello', 'welcome']), index.text).decision.before
    ).toBe('stale');
  });

  it('하나라도 썼으면 다시 시작해야 반영된다', () => {
    const written = planWrite(file, null).decision;
    const unchanged = planWrite(file, file.text).decision;
    expect(summarize([unchanged])).toEqual({
      decisions: [unchanged],
      restartRequired: false,
    });
    expect(summarize([unchanged, written]).restartRequired).toBe(true);
  });
});

describe('ManagedFiles 와 eject', () => {
  it('api/managed.ts 의 인터페이스를 채운다', () => {
    const managed = createManagedFiles();
    expect(managed.bodyHash(file.text)).toBe(file.bodyHash);
    expect(managed.readHeader(file.text)?.featureId).toBe('hello');
    expect(managed.inspect('hello', file.text, file.sourceHash).state).toBe(
      'managed'
    );
  });

  it('stripHeader: 머리 네 줄만 떼고 사람의 글자는 그대로, 머리가 온전하지 않으면 아무것도 떼지 않는다', () => {
    const edited = file.text.replace('return;', 'return; // 사람');
    expect(stripHeader(edited)).toBe(lines(edited).slice(4).join('\n'));
    const broken = withLine(edited, 3, '// @studio-hash 고침');
    expect(stripHeader(broken)).toBe(broken);
  });
});
