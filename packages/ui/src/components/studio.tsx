// Studio 용 부품 — 같은 규칙으로 새로 만든 것 (docs/STUDIO.md 7장).
// BlockRow: 언제 → 조건 → 동작을 위에서 아래로 쌓는 헤어라인 카드 한 장.
// VariableChip: 모노 칩, 누르면 문구에 변수를 넣는다.
// DiffView: 줄 단위 비교 — 지운 줄은 bad 글자, 더한 줄은 good 글자, 바탕은 칠하지 않는다.
// HandEditedCard: "직접 수정됨" 카드 — 경고는 상태이므로 주황이 아니라 warn.
import { useId, type ReactNode } from 'react';
import { Tag } from '../primitives.tsx';

export function BlockRow({
  index,
  title,
  actions,
  invalid = false,
  children,
}: {
  /** 순서 번호 (모노). 없으면 그리지 않는다 */
  index?: number;
  title: ReactNode;
  /** 오른쪽 작은 단추들 (위로·아래로·지우기 등) */
  actions?: ReactNode;
  /** 이 블록에 고칠 곳이 있으면 테두리를 bad 쪽으로 */
  invalid?: boolean;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      className="dj-card dj-block"
      aria-labelledby={titleId}
      data-invalid={invalid || undefined}
    >
      <div className="dj-block-head">
        {index !== undefined ? (
          <span className="dj-num dj-block-index">{index}</span>
        ) : null}
        <h4 className="dj-block-title" id={titleId}>
          {title}
        </h4>
        {actions ? <div className="dj-block-actions">{actions}</div> : null}
      </div>
      {children ? <div className="dj-block-body">{children}</div> : null}
    </section>
  );
}

export function VariableChip({
  name,
  onInsert,
  disabled = false,
}: {
  /** 변수 이름 (중괄호 없이) */
  name: string;
  onInsert: (token: string) => void;
  disabled?: boolean;
}) {
  const token = `{${name}}`;
  return (
    <button
      type="button"
      className="dj-chip"
      disabled={disabled}
      aria-label={`${token} 삽입`}
      onClick={() => onInsert(token)}
    >
      {token}
    </button>
  );
}

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
  /** 고치기 전 줄 번호 (더한 줄은 없음) */
  oldNo?: number;
  /** 고친 뒤 줄 번호 (지운 줄은 없음) */
  newNo?: number;
}

const SIGN: Record<DiffLine['kind'], string> = {
  same: ' ',
  add: '+',
  del: '-',
};
const SPOKEN: Record<DiffLine['kind'], string> = {
  same: '',
  add: '추가된 줄: ',
  del: '삭제된 줄: ',
};

export function DiffView({
  lines,
  label,
  emptyText = '변경된 내용이 없습니다.',
}: {
  lines: readonly DiffLine[];
  /** 비교 이름 (예: 파일 경로) */
  label: string;
  emptyText?: string;
}) {
  return (
    <div className="dj-diff" role="region" aria-label={label} tabIndex={0}>
      {lines.length === 0 ? (
        <p className="dj-diff-empty">{emptyText}</p>
      ) : (
        lines.map((line, i) => (
          <div
            key={i}
            className={`dj-diff-line${line.kind === 'same' ? '' : ` dj-diff-${line.kind}`}`}
          >
            <span className="dj-diff-no" aria-hidden="true">
              {line.oldNo ?? ''}
            </span>
            <span className="dj-diff-no" aria-hidden="true">
              {line.newNo ?? ''}
            </span>
            <span className="dj-diff-sign" aria-hidden="true">
              {SIGN[line.kind]}
            </span>
            <span>
              {SPOKEN[line.kind] ? (
                <span className="dj-sr-only">{SPOKEN[line.kind]}</span>
              ) : null}
              {line.text}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

export function HandEditedCard({
  file,
  title = '이 코드는 GUI로 읽을 수 없습니다',
  tag = '직접 수정됨',
  children,
  actions,
}: {
  /** 손으로 고친 파일 경로 (모노로 그대로) */
  file: string;
  title?: ReactNode;
  tag?: string;
  /** 설명 (없으면 기본 문장) */
  children?: ReactNode;
  /** 단추들: 잉크 하나("편집기로 열기") + 나머지는 선 버튼 */
  actions?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="dj-card-muted dj-handedit" aria-labelledby={titleId}>
      <Tag tone="warn">{tag}</Tag>
      <h3 className="dj-handedit-title" id={titleId}>
        {title}
      </h3>
      <p className="dj-handedit-body">
        <code>{file}</code>를 직접 수정했습니다.{' '}
        {children ??
          'Studio는 이 파일을 덮어쓰지 않습니다. 문구와 방별 설정은 여기에서 계속 변경할 수 있지만, 그대로 적용되는지는 수정한 코드에 따라 달라집니다.'}
      </p>
      {actions ? <div className="dj-handedit-actions">{actions}</div> : null}
    </section>
  );
}
