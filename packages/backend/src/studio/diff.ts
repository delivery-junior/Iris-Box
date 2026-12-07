// 줄 단위 통합 diff (studio.diff — docs/STUDIO.md 4.4 "변경 내용 보기"). 사람의 파일은 글자로만 다룬다.
// 생성 파일은 수백 줄이라 최장 공통 부분열(LCS)을 표로 구한다. 너무 크면 통째로 바뀐 것으로 보여 준다.

/** 표의 칸 수가 이보다 많으면 LCS 를 구하지 않는다 */
export const MAX_DIFF_CELLS = 4_000_000;
export const CONTEXT_LINES = 3;

type Op = { kind: ' ' | '-' | '+'; line: string };

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function operations(a: string[], b: string[]): Op[] {
  if ((a.length + 1) * (b.length + 1) > MAX_DIFF_CELLS) {
    return [
      ...a.map((line): Op => ({ kind: '-', line })),
      ...b.map((line): Op => ({ kind: '+', line })),
    ];
  }
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? (table[(i + 1) * width + j + 1] as number) + 1
          : Math.max(
              table[(i + 1) * width + j] as number,
              table[i * width + j + 1] as number
            );
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: ' ', line: a[i] as string });
      i += 1;
      j += 1;
    } else if (
      (table[(i + 1) * width + j] as number) >=
      (table[i * width + j + 1] as number)
    ) {
      ops.push({ kind: '-', line: a[i] as string });
      i += 1;
    } else {
      ops.push({ kind: '+', line: b[j] as string });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) ops.push({ kind: '-', line: a[i] as string });
  for (; j < b.length; j += 1) ops.push({ kind: '+', line: b[j] as string });
  return ops;
}

function range(start: number, count: number): string {
  // 통합 diff 의 관례: 줄이 없으면 시작은 그 앞 줄
  return `${String(count === 0 ? start - 1 : start)},${String(count)}`;
}

/**
 * 통합 diff. 같으면 빈 글자. before 는 "Studio 가 지금 만들었을 내용", after 는 "디스크의 파일".
 * 줄 끝은 \n 으로 맞춰 비교한다 (CRLF 만 다른 줄은 같은 줄).
 */
export function unifiedDiff(
  before: string,
  after: string,
  labels: { before: string; after: string }
): string {
  const ops = operations(splitLines(before), splitLines(after));
  const changed = ops
    .map((op, index) => (op.kind === ' ' ? -1 : index))
    .filter((index) => index >= 0);
  if (changed.length === 0) return '';

  // 바뀐 줄 앞뒤로 CONTEXT_LINES 줄씩, 겹치면 한 덩어리로
  const hunks: Array<[number, number]> = [];
  for (const index of changed) {
    const from = Math.max(0, index - CONTEXT_LINES);
    const to = Math.min(ops.length, index + CONTEXT_LINES + 1);
    const last = hunks[hunks.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else hunks.push([from, to]);
  }

  const out = [`--- ${labels.before}`, `+++ ${labels.after}`];
  // 덩어리 사이의 줄은 모두 같은 줄이다 (바뀐 줄은 언제나 덩어리 안에 있다)
  let oldLine = 1;
  let newLine = 1;
  let cursor = 0;
  for (const [from, to] of hunks) {
    oldLine += from - cursor;
    newLine += from - cursor;
    const body = ops.slice(from, to);
    const oldCount = body.filter((op) => op.kind !== '+').length;
    const newCount = body.filter((op) => op.kind !== '-').length;
    out.push(
      `@@ -${range(oldLine, oldCount)} +${range(newLine, newCount)} @@`,
      ...body.map((op) => `${op.kind}${op.line}`)
    );
    oldLine += oldCount;
    newLine += newCount;
    cursor = to;
  }
  return `${out.join('\n')}\n`;
}
