// 표 — kochat-web .dj-table (관리 화면판): 가로선만, 머리글은 11px 흐린 글자 + 흐린 면, 숫자 칸은 모노 오른쪽 정렬.
// 진짜 <table>, 머리글은 scope="col". 줄이 없으면 empty 를 한 칸으로.
import type { ReactNode } from 'react';
import { cx } from './util.ts';

export interface TableColumn<Row> {
  key: string;
  header: ReactNode;
  /** 칸 내용 */
  render: (row: Row) => ReactNode;
  /** 숫자·시각·ID 칸: 모노, 오른쪽 정렬 */
  numeric?: boolean;
}

export interface TableProps<Row> {
  columns: readonly TableColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** 표 이름 (화면 낭독기). 눈에 보이게 하려면 showCaption */
  caption: string;
  showCaption?: boolean;
  /** 줄이 없을 때 (SettingEmpty 모양 권장) */
  empty?: ReactNode;
  className?: string;
}

export function Table<Row>({
  columns,
  rows,
  rowKey,
  caption,
  showCaption = false,
  empty,
  className,
}: TableProps<Row>) {
  return (
    <div className={cx('dj-table-wrap', className)}>
      <table className="dj-table">
        <caption className={showCaption ? undefined : 'dj-sr-only'}>
          {caption}
        </caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.numeric ? 'dj-cell-num' : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && empty ? (
            <tr>
              <td colSpan={columns.length} className="dj-cell-empty">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={column.numeric ? 'dj-cell-num' : undefined}
                  >
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
