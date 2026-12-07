// 부품 모음 — @iris-box/ui 의 부품을 한 화면에 늘어놓는다.
// 쓰임: (1) 테스트가 jsdom 에서 그려 본다(gallery.test.tsx), (2) `node packages/ui/test/gallery/build.mjs` 로 묶어
// 브라우저에서 status.jr.delivery 와 나란히 놓고 눈으로 비교한다(docs/ARCHITECTURE.md "디자인 규칙 지키기").
// 내용은 Iris-Box 문서(docs/STUDIO.md 7장)의 예시 문장만 쓴다.
import { useState } from 'react';
import { Button, Card, Kicker, Tag } from '@iris-box/ui';
import {
  BlockRow,
  Checkbox,
  DiffView,
  Drawer,
  HandEditedCard,
  Kpi,
  KpiGrid,
  LiveDot,
  LongJobProgress,
  Meter,
  Modal,
  ModalSaveFooter,
  SaveStateTag,
  SegmentedTabs,
  SelectField,
  SettingChoiceList,
  SettingEmpty,
  SettingRow,
  SettingSearchInput,
  SettingSection,
  SettingSegment,
  Skel,
  SkelCard,
  SkelGroup,
  SkelKpiStrip,
  SkelTable,
  TabHeader,
  TabHeaderRefreshButton,
  Table,
  TextAreaField,
  TextField,
  ThemeToggle,
  ToastRegion,
  ToggleSwitch,
  VariableChip,
  useTheme,
  useToasts,
  useUnsavedCloseGuard,
  type DiffLine,
  type ToastItem,
} from '@iris-box/ui/components';

interface FeatureRow {
  name: string;
  when: string;
  rooms: number | null;
  state: 'managed' | 'stale' | 'modified' | 'invalid' | 'code';
  lastRun: string;
}

const FEATURES: FeatureRow[] = [
  {
    name: '인사',
    when: '키워드 "안녕" 외 1',
    rooms: 3,
    state: 'managed',
    lastRun: '13:02',
  },
  {
    name: '점수 조회',
    when: '명령 /점수',
    rooms: 1,
    state: 'stale',
    lastRun: '—',
  },
  {
    name: '아침 공지',
    when: '매일 09:00 (월–금)',
    rooms: 1,
    state: 'modified',
    lastRun: '09:00',
  },
  { name: '환영 인사', when: '입장', rooms: 2, state: 'invalid', lastRun: '—' },
  {
    name: 'ping',
    when: '명령 >>ping',
    rooms: null,
    state: 'code',
    lastRun: '—',
  },
];

const STATE_TAG: Record<
  FeatureRow['state'],
  { tone: 'neutral' | 'good' | 'warn' | 'bad'; text: string }
> = {
  managed: { tone: 'good', text: '정상' },
  stale: { tone: 'neutral', text: '다시 만들기 필요' },
  modified: { tone: 'warn', text: '직접 수정됨' },
  invalid: { tone: 'bad', text: '수정 필요 1' },
  code: { tone: 'neutral', text: '코드' },
};

const DIFF: DiffLine[] = [
  {
    kind: 'same',
    text: "import { reply } from '@iris-box/studio-runtime';",
    oldNo: 1,
    newNo: 1,
  },
  { kind: 'del', text: "  await reply(ctx, '좋은 아침입니다');", oldNo: 2 },
  { kind: 'add', text: "  await reply(ctx, '좋은 아침입니다 ☀');", newNo: 2 },
  { kind: 'add', text: '  await log(ctx);', newNo: 3 },
  { kind: 'same', text: '}', oldNo: 3, newNo: 4 },
];

const SECTIONS = [
  { value: 'when', label: '언제' },
  { value: 'guard', label: '조건', invalid: true },
  { value: 'steps', label: '동작' },
  { value: 'copy', label: '문구' },
  { value: 'rooms', label: '방' },
] as const;

type Section = (typeof SECTIONS)[number]['value'];

/** 맨 처음 그릴 때 열어 둘 창 (화면 찍기용: #drawer, #modal) */
export type GalleryOpen = 'none' | 'drawer' | 'modal';

const INITIAL_TOASTS: ToastItem[] = [
  { id: 'a', tone: 'good', title: '저장했습니다', duration: 0 },
  {
    id: 'b',
    tone: 'warn',
    title: '코드 3개를 만들었습니다',
    message: '1개는 직접 수정된 파일이라 건너뛰었습니다.',
    duration: 0,
  },
];

export function Gallery({
  initialOpen = 'none',
  showToasts = true,
}: {
  initialOpen?: GalleryOpen;
  showToasts?: boolean;
}) {
  const [theme, setTheme] = useTheme();
  const [section, setSection] = useState<Section>('when');
  const [kind, setKind] = useState('keyword');
  const [match, setMatch] = useState('exact');
  const [room, setRoom] = useState('main');
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [adminOnly, setAdminOnly] = useState(false);
  const [roles, setRoles] = useState({
    host: true,
    manager: true,
    member: false,
  });
  const [text, setText] = useState('{nickname}님 안녕하세요!');
  const [drawerOpen, setDrawerOpen] = useState(initialOpen === 'drawer');
  const [modalOpen, setModalOpen] = useState(initialOpen === 'modal');
  const [dirty, setDirty] = useState(initialOpen === 'drawer');
  const { toasts, push, dismiss } = useToasts();
  const shown = showToasts ? [...INITIAL_TOASTS, ...toasts] : toasts;
  const guard = useUnsavedCloseGuard(dirty, () => setDrawerOpen(false));

  return (
    <div className="dj-shell">
      <aside className="dj-sidebar" aria-label="메뉴">
        <div className="dj-sidebar-head">Iris-Box</div>
        <nav className="dj-nav">
          <span className="dj-nav-group">
            <Kicker>Runtime</Kicker>
          </span>
          <a className="dj-nav-item" href="#home" aria-current="page">
            홈
          </a>
          <a className="dj-nav-item" href="#screen">
            화면 보기
          </a>
          <span className="dj-nav-group">
            <Kicker>Studio</Kicker>
          </span>
          <a className="dj-nav-item" href="#features">
            기능
          </a>
          <a className="dj-nav-item" href="#sandbox">
            샌드박스
          </a>
          <a className="dj-nav-item" href="#log">
            로그
          </a>
        </nav>
      </aside>
      <div>
        <header className="dj-topbar">
          <span className="dj-topbar-status">
            <LiveDot tone="good" pulse />
            <span>봇 실행 중 · 막내봇</span>
          </span>
          <Button size="sm">
            <span>다시 시작</span>
          </Button>
          <ThemeToggle theme={theme} onChange={setTheme} />
        </header>
        <main className="dj-main dj-stack">
          <p>
            update-visual 라벨 시험용 문단입니다. 이 줄 때문에 아래 내용이 모두
            밀려 화면 비교가 실패해야 합니다. 병합하지 않습니다.
          </p>
          <TabHeader
            title="기능"
            badges={<Tag>기능 5개</Tag>}
            description="화면에서 만든 기능과 코드로 작성한 기능을 함께 표시합니다."
            actions={
              <>
                <TabHeaderRefreshButton onClick={() => undefined} />
                <Button>
                  <span>코드 만들기</span>
                </Button>
                <Button variant="ink" onClick={() => setDrawerOpen(true)}>
                  <span>기능 만들기</span>
                </Button>
              </>
            }
            footer={
              <p className="dj-inline dj-note">
                <Tag tone="warn">적용 필요</Tag>
                <span>
                  코드를 다시 만들고 봇을 다시 시작해야 적용되는 변경 사항이 2개
                  있습니다.
                </span>
              </p>
            }
          />

          <KpiGrid columns={4} label="실행 상태">
            <Kpi
              label="안드로이드"
              value={
                <>
                  <span>켜짐</span>
                  <LiveDot tone="good" />
                </>
              }
              sub="vm · KVM"
            />
            <Kpi label="카카오톡" value="26.10.0" sub="로그인됨" />
            <Kpi label="Iris-EX" value="0.1.0" sub="inotify" />
            <Kpi label="받은 메시지" value="1,234" sub="오늘" />
          </KpiGrid>

          <section className="dj-stack" aria-labelledby="g-features">
            <Kicker id="g-features">Features</Kicker>
            <Card>
              <Table
                caption="기능 목록"
                rows={FEATURES}
                rowKey={(row) => row.name}
                columns={[
                  { key: 'name', header: '이름', render: (row) => row.name },
                  { key: 'when', header: '언제', render: (row) => row.when },
                  {
                    key: 'rooms',
                    header: '켜진 방',
                    numeric: true,
                    render: (row) => row.rooms ?? '—',
                  },
                  {
                    key: 'state',
                    header: '상태',
                    render: (row) => (
                      <Tag tone={STATE_TAG[row.state].tone}>
                        {STATE_TAG[row.state].text}
                      </Tag>
                    ),
                  },
                  {
                    key: 'last',
                    header: '최근 실행',
                    numeric: true,
                    render: (row) => row.lastRun,
                  },
                ]}
              />
            </Card>
          </section>

          <div className="dj-split">
            <SettingSection
              title="연결"
              description="이 컴퓨터 안의 Iris-EX에 연결합니다."
              meta={
                <SaveStateTag
                  state="saved"
                  savedAt={new Date(2026, 11, 7, 14, 2)}
                />
              }
              action={<Button size="sm">연결 확인</Button>}
            >
              <SettingRow
                title="앱을 켤 때 봇 시작"
                description="꺼 두면 홈에서 직접 시작합니다."
              >
                <ToggleSwitch
                  checked={enabled}
                  onChange={setEnabled}
                  label="앱을 켤 때 봇 시작"
                />
              </SettingRow>
              <SettingRow
                title="봇 관리자만 (시험)"
                description="관리자만 쓸 수 있게 합니다."
                more="봇 관리자는 설정의 프로젝트 구획에서 정합니다."
              >
                <ToggleSwitch
                  checked={adminOnly}
                  onChange={setAdminOnly}
                  label="봇 관리자만"
                />
              </SettingRow>
              <SettingRow title="주소" layout="stack">
                <TextField
                  label="주소"
                  hideLabel
                  mono
                  defaultValue="127.0.0.1:3000"
                />
              </SettingRow>
              <SettingRow title="역할" layout="block">
                <div className="dj-row">
                  <Checkbox
                    checked={roles.host}
                    onChange={(v) => setRoles({ ...roles, host: v })}
                  >
                    방장
                  </Checkbox>
                  <Checkbox
                    checked={roles.manager}
                    onChange={(v) => setRoles({ ...roles, manager: v })}
                  >
                    부방장
                  </Checkbox>
                  <Checkbox
                    checked={roles.member}
                    onChange={(v) => setRoles({ ...roles, member: v })}
                  >
                    일반
                  </Checkbox>
                </div>
              </SettingRow>
              <SettingRow title="꺼진 항목" description="흐리게 보입니다." dim>
                <ToggleSwitch
                  checked={false}
                  onChange={() => undefined}
                  label="꺼진 항목"
                  disabled
                />
              </SettingRow>
            </SettingSection>

            <SettingSection
              title="방"
              description="기능이 켜질 방을 고릅니다."
              collapsible
            >
              <SettingRow title="범위" layout="block">
                <SettingSegment
                  label="범위"
                  value={match}
                  onChange={setMatch}
                  options={[
                    { value: 'exact', label: '모든 방', count: 12 },
                    { value: 'some', label: '선택한 방만', count: 3 },
                    { value: 'none', label: '끔' },
                  ]}
                />
              </SettingRow>
              <SettingRow title="방 검색" layout="block">
                <SettingSearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="방 이름"
                  label="방 검색"
                />
              </SettingRow>
              <SettingRow title="테스트 방" layout="block">
                <SettingChoiceList
                  label="테스트 방"
                  value={room}
                  onChange={setRoom}
                  options={[
                    { value: 'main', label: '본방', meta: '18200000001' },
                    { value: 'ops', label: '운영진 방', meta: '18200000002' },
                    { value: '', label: '정하지 않음', muted: true },
                  ]}
                />
              </SettingRow>
              <SettingEmpty
                compact
                title="찾은 방이 없습니다"
                description="이름 일부만 넣어도 찾습니다."
                action={<Button size="sm">모두 보기</Button>}
              />
            </SettingSection>
          </div>

          <section className="dj-stack" aria-labelledby="g-states">
            <Kicker id="g-states">States</Kicker>
            <div className="dj-row">
              <Button variant="ink">
                <span>저장</span>
              </Button>
              <Button>
                <span>취소</span>
              </Button>
              <Button variant="accent">
                <span>기능 만들기</span>
              </Button>
              <Button disabled>
                <span>꺼진 단추</span>
              </Button>
              <Tag>중립</Tag>
              <Tag tone="good">
                <LiveDot tone="good" />
                정상
              </Tag>
              <Tag tone="warn">직접 수정됨</Tag>
              <Tag tone="bad">저장 실패</Tag>
              <SaveStateTag state="dirty" />
              <SaveStateTag state="saving" />
              <SaveStateTag state="failed" />
            </div>
            <div className="dj-split">
              <Card className="dj-pad">
                <Kicker>Meter</Kicker>
                <Meter value={47} label="게스트 이미지" />
                <Meter value={82} label="디스크" level="warn" />
                <Meter value={97} label="메모리" level="bad" />
              </Card>
              <LongJobProgress
                label="게스트 이미지 받는 중"
                done={214}
                total={455}
                unit="MB"
                current="guest-x86_64.qcow2"
                note="이 창을 닫아도 계속 받습니다."
                onCancel={() => undefined}
              />
            </div>
            <div className="dj-split">
              <SelectField
                label="문구"
                options={[
                  { value: 'reply', label: 'reply' },
                  { value: 'blocked', label: 'blocked' },
                ]}
                defaultValue="reply"
                hint="미리보기는 샌드박스의 마지막 입력으로 채웁니다."
              />
              <TextField
                label="키워드"
                placeholder="추가…"
                error="키워드를 하나 이상 넣어 주세요"
              />
            </div>
          </section>

          <section className="dj-stack" aria-labelledby="g-loading">
            <Kicker id="g-loading">Loading</Kicker>
            <SkelGroup className="dj-stack">
              <SkelKpiStrip cells={4} />
              <div className="dj-split">
                <SkelCard lines={3} />
                <SkelTable rows={3} columns={4} />
              </div>
              <Skel width="12rem" />
            </SkelGroup>
          </section>

          <section className="dj-stack" aria-labelledby="g-studio">
            <Kicker id="g-studio">Studio</Kicker>
            <HandEditedCard
              file="src/studio/generated/morning-notice.ts"
              actions={
                <>
                  <Button variant="ink">
                    <span>편집기로 열기</span>
                  </Button>
                  <Button onClick={() => setModalOpen(true)}>
                    <span>변경 내용 보기</span>
                  </Button>
                  <Button>
                    <span>Studio 버전으로 되돌리기</span>
                  </Button>
                  <Button>
                    <span>코드로 넘기기</span>
                  </Button>
                </>
              }
            />
            <div className="dj-split">
              <ol className="dj-block-list">
                <li>
                  <BlockRow
                    index={1}
                    title="이 방에 답하기"
                    actions={
                      <Button
                        size="sm"
                        className="dj-btn-icon"
                        aria-label="블록 삭제"
                      >
                        ×
                      </Button>
                    }
                  >
                    <TextAreaField
                      label="문구"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                    <div className="dj-chips">
                      {['nickname', 'room', 'args'].map((name) => (
                        <VariableChip
                          key={name}
                          name={name}
                          onInsert={(token) => setText(text + token)}
                        />
                      ))}
                    </div>
                  </BlockRow>
                </li>
                <li>
                  <BlockRow index={2} title="카드" invalid>
                    <p className="dj-error">못 보낼 때 문구를 넣어 주세요.</p>
                  </BlockRow>
                </li>
              </ol>
              <DiffView
                label="src/studio/generated/morning-notice.ts"
                lines={DIFF}
              />
            </div>
            <div className="dj-row">
              <Button
                onClick={() => push({ tone: 'good', title: '저장했습니다' })}
              >
                <span>토스트</span>
              </Button>
              <Button
                onClick={() =>
                  setKind(kind === 'keyword' ? 'command' : 'keyword')
                }
              >
                <span>{kind}</span>
              </Button>
            </div>
          </section>
        </main>
      </div>

      <Drawer
        open={drawerOpen}
        onClose={guard.requestClose}
        title="인사"
        size="lg"
        meta={<SaveStateTag state={dirty ? 'dirty' : 'saved'} />}
        footer={
          <ModalSaveFooter
            dirty={dirty}
            saving={false}
            onSave={() => setDirty(false)}
            onCancel={guard.requestClose}
            status={
              dirty
                ? '구조가 변경되었습니다. 저장한 뒤 "적용"을 눌러야 합니다.'
                : undefined
            }
          />
        }
      >
        <div className="dj-stack">
          <SegmentedTabs
            label="구획"
            value={section}
            onChange={setSection}
            items={SECTIONS}
          />
          <Kicker>언제</Kicker>
          <SettingSegment
            label="종류"
            value={kind}
            onChange={(v) => {
              setKind(v);
              setDirty(true);
            }}
            options={[
              { value: 'command', label: '명령' },
              { value: 'keyword', label: '키워드' },
              { value: 'join', label: '입장' },
              { value: 'leave', label: '퇴장' },
              { value: 'schedule', label: '정해진 때' },
            ]}
          />
          <BlockRow index={1} title="이 방에 답하기">
            <p className="dj-mono">{text}</p>
          </BlockRow>
        </div>
      </Drawer>
      {guard.confirmNode}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="되돌리기"
        size="sm"
        subtitle="src/studio/generated/morning-notice.ts"
        footer={
          <>
            <Button onClick={() => setModalOpen(false)}>
              <span>취소</span>
            </Button>
            <Button variant="ink" onClick={() => setModalOpen(false)}>
              <span>되돌리기</span>
            </Button>
          </>
        }
      >
        <p className="dj-note">
          직접 고친 내용은 사라지고 Studio가 만든 코드로 돌아갑니다.
        </p>
      </Modal>

      <ToastRegion toasts={shown} onDismiss={dismiss} />
    </div>
  );
}
