import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Kpi,
  KpiGrid,
  LiveDot,
  LongJobProgress,
  Meter,
  SaveStateTag,
  Skel,
  SkelCard,
  SkelGroup,
  SkelKpiStrip,
  SkelTable,
  Table,
  ToastRegion,
  useToasts,
  type ToastItem,
} from '@iris-box/ui/components';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('LiveDot', () => {
  it('장식이면 숨기고, 이름이 있으면 그림으로 읽힌다', () => {
    const { container } = render(<LiveDot />);
    const dot = container.firstElementChild as HTMLElement;
    expect(dot.className).toBe('dj-live');
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    cleanup();
    render(<LiveDot tone="bad" pulse label="비정상 종료" />);
    const img = screen.getByRole('img', { name: '비정상 종료' });
    expect(img.className).toBe('dj-live dj-live-bad dj-live-pulse');
    expect(img.hasAttribute('aria-hidden')).toBe(false);
  });
});

describe('SaveStateTag', () => {
  it('저장됨(good) + 24시간제 시각', () => {
    render(
      <SaveStateTag state="saved" savedAt={new Date(2026, 11, 7, 9, 5)} />
    );
    const tag = screen.getByRole('status');
    expect(tag.className).toBe('dj-tag dj-tag-good');
    expect(tag.textContent).toBe('저장됨09:05');
    expect(tag.querySelector('.dj-num')?.textContent).toBe('09:05');
  });

  it('저장 전은 주황 표시(상태색이 아니다), 저장 중은 중립, 실패는 bad', () => {
    render(
      <>
        <SaveStateTag state="dirty" />
        <SaveStateTag state="saving" savedAt={new Date()} />
        <SaveStateTag state="failed" />
        <SaveStateTag state="saved" />
      </>
    );
    const tags = screen.getAllByRole('status');
    expect(tags.map((t) => [t.className, t.textContent])).toEqual([
      ['dj-tag dj-tag-dirty', '저장 안 됨'],
      ['dj-tag', '저장 중'],
      ['dj-tag dj-tag-bad', '저장 실패'],
      ['dj-tag dj-tag-good', '저장됨'],
    ]);
  });
});

describe('Toast', () => {
  const items: ToastItem[] = [
    { id: 'a', tone: 'neutral', title: '알림', duration: 0 },
    { id: 'b', tone: 'bad', title: '실패', message: '다시 시도해 주세요' },
    { id: 'c', tone: 'good', title: '저장했습니다' },
  ];

  it('자리는 aria-live, 오류는 role="alert", 상태 막대는 tone으로', () => {
    render(<ToastRegion toasts={items} onDismiss={() => undefined} />);
    const region = screen.getByRole('list', { name: '알림' });
    expect(region.getAttribute('aria-live')).toBe('polite');
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.className)).toEqual([
      'dj-toast',
      'dj-toast dj-toast-bad',
      'dj-toast dj-toast-good',
    ]);
    expect(screen.getByRole('alert').textContent).toContain(
      '다시 시도해 주세요'
    );
    expect(rows[0]?.querySelector('.dj-toast-message')).toBeNull();
  });

  it('저절로 사라진다: 기본 5초, 오류와 0은 남는다, 닫기로 지운다', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <ToastRegion
        toasts={[
          ...items,
          { id: 'd', tone: 'warn', title: '주의', duration: 100 },
        ]}
        onDismiss={onDismiss}
      />
    );
    act(() => vi.advanceTimersByTime(100));
    expect(onDismiss).toHaveBeenCalledWith('d');
    act(() => vi.advanceTimersByTime(4900));
    expect(onDismiss.mock.calls.map((c) => c[0])).toEqual(['d', 'c']);
    act(() => vi.advanceTimersByTime(60_000));
    expect(onDismiss).toHaveBeenCalledTimes(2);
    fireEvent.click(
      screen.getAllByRole('button', { name: '알림 닫기' })[0] as HTMLElement
    );
    expect(onDismiss).toHaveBeenLastCalledWith('a');
  });

  it('useToasts: push가 id를 주고 dismiss로 지운다', () => {
    const { result } = renderHook(() => useToasts());
    let id = '';
    act(() => {
      id = result.current.push({ tone: 'good', title: '하나' });
      result.current.push({ tone: 'good', title: '둘' });
    });
    expect(id).toBe('toast-1');
    expect(result.current.toasts.map((t) => t.title)).toEqual(['하나', '둘']);
    act(() => result.current.dismiss(id));
    expect(result.current.toasts.map((t) => t.id)).toEqual(['toast-2']);
  });
});

describe('Skeleton', () => {
  it('Skel: 크기만 받는 옅은 막대, 읽히지 않는다', () => {
    const { container } = render(<Skel width="3rem" className="x" />);
    const bar = container.firstElementChild as HTMLElement;
    expect(bar.className).toBe('dj-skel x');
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.style.width).toBe('3rem');
    expect(bar.style.height).toBe('0.875rem');
  });

  it('SkelGroup: "불러오는 중"을 한 번만 알린다', () => {
    render(
      <SkelGroup className="x">
        <Skel />
      </SkelGroup>
    );
    const group = screen.getByRole('status');
    expect(group.className).toBe('dj-skel-screen x');
    expect(group.getAttribute('aria-busy')).toBe('true');
    expect(group.textContent).toBe('불러오는 중');
    cleanup();
    render(
      <SkelGroup label="기능 목록을 불러오는 중">
        <Skel />
      </SkelGroup>
    );
    expect(screen.getByRole('status').textContent).toBe(
      '기능 목록을 불러오는 중'
    );
  });

  it('숫자 띠 · 카드 · 표 자리', () => {
    const { container } = render(
      <>
        <SkelKpiStrip cells={3} />
        <SkelKpiStrip cells={2} withSub={false} />
        <SkelCard />
        <SkelCard lines={4} />
        <SkelTable />
        <SkelTable rows={2} columns={3} />
      </>
    );
    const strips = container.querySelectorAll('.dj-kpi-grid');
    expect(
      (strips[0] as HTMLElement).style.getPropertyValue('--dj-kpi-cols')
    ).toBe('3');
    expect(strips[0]?.querySelectorAll('.dj-kpi')).toHaveLength(3);
    expect(strips[0]?.querySelectorAll('.dj-skel')).toHaveLength(9);
    expect(strips[1]?.querySelectorAll('.dj-skel')).toHaveLength(4);
    const cards = container.querySelectorAll('.dj-card.dj-pad');
    expect(cards[0]?.querySelectorAll('.dj-skel')).toHaveLength(3);
    expect(cards[1]?.querySelectorAll('.dj-skel')).toHaveLength(5);
    const tables = [...container.querySelectorAll('.dj-card')].filter((c) =>
      c.querySelector('.dj-skel-row')
    );
    expect(tables[0]?.querySelectorAll('.dj-skel-row')).toHaveLength(7);
    expect(tables[0]?.querySelectorAll('.dj-skel-head')).toHaveLength(1);
    expect(tables[1]?.querySelectorAll('.dj-skel-row')).toHaveLength(3);
    expect(tables[1]?.querySelectorAll('.dj-skel-row .dj-skel')).toHaveLength(
      9
    );
  });
});

describe('Table', () => {
  const rows = [
    { id: 'a', name: '인사', runs: 3 },
    { id: 'b', name: '점수', runs: 12 },
  ];
  const columns = [
    {
      key: 'name',
      header: '이름',
      render: (r: (typeof rows)[number]) => r.name,
    },
    {
      key: 'runs',
      header: '실행됨',
      numeric: true,
      render: (r: (typeof rows)[number]) => r.runs,
    },
  ];

  it('진짜 <table>, 머리글 scope="col", 숫자 칸은 오른쪽 모노', () => {
    render(
      <Table
        caption="기능 목록"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        className="x"
      />
    );
    const table = screen.getByRole('table', { name: '기능 목록' });
    expect(table.parentElement?.className).toBe('dj-table-wrap x');
    expect(table.querySelector('caption')?.className).toBe('dj-sr-only');
    const heads = screen.getAllByRole('columnheader');
    expect(heads.map((h) => [h.getAttribute('scope'), h.className])).toEqual([
      ['col', ''],
      ['col', 'dj-cell-num'],
    ]);
    expect(screen.getByRole('cell', { name: '12' }).className).toBe(
      'dj-cell-num'
    );
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });

  it('줄이 없으면 empty를 한 칸으로, empty도 없으면 빈 본문', () => {
    render(
      <Table
        caption="빈 표"
        showCaption
        columns={columns}
        rows={[]}
        rowKey={(r) => r.id}
        empty={<p>아직 없습니다</p>}
      />
    );
    expect(screen.getByRole('table').querySelector('caption')?.className).toBe(
      ''
    );
    const cell = screen.getByText('아직 없습니다')
      .parentElement as HTMLTableCellElement;
    expect(cell.colSpan).toBe(2);
    expect(cell.className).toBe('dj-cell-empty');
    cleanup();
    render(
      <Table caption="빈 표" columns={columns} rows={[]} rowKey={(r) => r.id} />
    );
    expect(screen.getAllByRole('row')).toHaveLength(1);
  });
});

describe('KpiGrid · Kpi', () => {
  it('칸 수와 이름', () => {
    render(
      <KpiGrid columns={4} label="실행 상태">
        <Kpi label="봇" value="중지됨" sub="—" />
        <Kpi label="방" value={3} />
      </KpiGrid>
    );
    const grid = screen.getByRole('group', { name: '실행 상태' });
    expect(grid.className).toBe('dj-kpi-grid');
    expect(grid.style.getPropertyValue('--dj-kpi-cols')).toBe('4');
    expect(screen.getByText('중지됨').className).toBe('dj-kpi-value');
    expect(screen.getByText('—').className).toBe('dj-kpi-sub');
    expect(grid.querySelectorAll('.dj-kpi-sub')).toHaveLength(1);
    cleanup();
    const { container } = render(
      <KpiGrid columns={2}>
        <Kpi label="a" value="b" />
      </KpiGrid>
    );
    expect(container.firstElementChild?.hasAttribute('role')).toBe(false);
  });
});

describe('Meter', () => {
  it('progressbar, 범위 밖 값은 자르고 평소는 잉크', () => {
    render(<Meter value={150} label="받기" className="x" />);
    const bar = screen.getByRole('progressbar', { name: '받기' });
    expect(bar.className).toBe('dj-meter x');
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.hasAttribute('data-level')).toBe(false);
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('100%');
  });

  it('주의 · 위험은 상태색, 음수 · 0 이하 최대도 견딘다', () => {
    render(
      <>
        <Meter value={-5} max={0} label="a" level="warn" />
        <Meter value={1} max={4} label="b" level="bad" />
      </>
    );
    const [a, b] = screen.getAllByRole('progressbar');
    expect(a?.getAttribute('aria-valuenow')).toBe('0');
    expect(a?.getAttribute('aria-valuemax')).toBe('1');
    expect(a?.getAttribute('data-level')).toBe('warn');
    expect(b?.getAttribute('data-level')).toBe('bad');
    expect((b?.firstElementChild as HTMLElement).style.width).toBe('25%');
  });
});

describe('Meter (모를 때)', () => {
  it('value가 없으면 숫자(aria-valuenow) 없이 움직이는 막대, 상태색은 그대로', () => {
    render(<Meter label="시작 중" level="warn" />);
    const bar = screen.getByRole('progressbar', { name: '시작 중' });
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(bar.hasAttribute('data-indeterminate')).toBe(true);
    expect(bar.getAttribute('data-level')).toBe('warn');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('');
  });
});

describe('LongJobProgress', () => {
  it('단계 이름 · 숫자(모노) · 막대 · 지금 것 · 안내 · 취소', () => {
    const onCancel = vi.fn();
    const { container } = render(
      <LongJobProgress
        label="다운로드 중"
        done={214}
        total={455}
        unit="MB"
        current="guest.qcow2"
        note="닫아도 됩니다"
        onCancel={onCancel}
        cancelLabel="그만 받기"
      />
    );
    expect(container.firstElementChild?.getAttribute('aria-live')).toBe(
      'polite'
    );
    expect(screen.getByText('214 / 455MB · 47%').className).toBe(
      'dj-num dj-job-count'
    );
    expect(
      screen
        .getByRole('progressbar', { name: '진행' })
        .getAttribute('aria-valuenow')
    ).toBe('214');
    expect(screen.getByText('guest.qcow2').className).toBe('dj-num');
    expect(container.querySelector('.dj-job-note')?.textContent).toBe(
      'guest.qcow2 · 닫아도 됩니다'
    );
    fireEvent.click(screen.getByRole('button', { name: '그만 받기' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('아래 줄은 있을 때만, 하나만 있으면 가운뎃점 없이', () => {
    const { container, rerender } = render(
      <LongJobProgress label="a" done={0} total={0} />
    );
    expect(container.querySelector('.dj-job-foot')).toBeNull();
    expect(screen.getByText('0 / 0 · 0%')).toBeTruthy();
    rerender(<LongJobProgress label="a" done={1} total={2} current="x" />);
    expect(container.querySelector('.dj-job-note')?.textContent).toBe('x');
    rerender(<LongJobProgress label="a" done={1} total={2} note="n" />);
    expect(container.querySelector('.dj-job-note')?.textContent).toBe('n');
    rerender(
      <LongJobProgress
        label="a"
        done={1}
        total={2}
        onCancel={() => undefined}
      />
    );
    expect(screen.getByRole('button', { name: '취소' })).toBeTruthy();
  });
});
