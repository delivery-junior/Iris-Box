// 방 화면 — 프로젝트가 쓰는 Iris 의 방 목록, 방을 고르면 그 방 멤버, 닉네임 변경 알림 스위치.
// 연결한 Iris-EX 의 버전(features)을 보고 기능을 나눈다: 0.3.0 이상이면 조용한 방까지 전체 목록(쪽마다 "더 보기")·멤버 역할·
// 닉네임 변경 알림, 그 전 판이면 최근 대화가 있던 방과 역할 없는 멤버만 보여 주고 무엇이 필요한지 알린다.
// 방 이름·닉네임은 그 방 사람이 정한, 믿을 수 없는 글이라 글자로만 그린다.
import type { MethodOutput } from '@iris-box/contract';
import { Button, Tag } from '@iris-box/ui';
import {
  SettingEmpty,
  SettingRow,
  SettingSection,
  SkelCard,
  SkelGroup,
  TabHeader,
  TabHeaderRefreshButton,
  Table,
  ToggleSwitch,
} from '@iris-box/ui/components';
import { useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import {
  COMMON,
  MEMBER_EVENTS,
  MEMBER_ROLE_LABEL,
  ROOM_SCREEN,
  ROOM_TYPE_LABEL,
} from './copy.ts';
import { useStudio } from './context.ts';
import { findConnection, hasFeature, type IrisConnection } from './iris.ts';
import { errorText, useLoad } from './load.ts';
import { ErrorBlock } from './states.tsx';

/** 전체 방 목록의 한 쪽 */
export const ROOMS_PAGE = 50;

type Room = MethodOutput<'iris.allRooms'>['rooms'][number];
type Member = MethodOutput<'iris.members'>['members'][number];

/** chat_rooms.last_updated_at(초) → "2026-12-08 13:02". 숫자가 아니면 빈칸 */
export function roomTime(updatedAt: string | undefined): string {
  const seconds = Number(updatedAt);
  if (updatedAt === undefined || updatedAt === '' || !Number.isFinite(seconds))
    return '';
  const d = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function RoomsScreen() {
  const { client, project } = useStudio();
  const profile = project.connection.profile;
  const connection = useLoad(
    () => findConnection(client, profile),
    profile,
    COMMON.loadFailed
  );
  const found =
    connection.loaded.state === 'ok' ? connection.loaded.data : undefined;
  // 새로고침은 연결 상태부터 다시 읽는다 (읽는 동안 아래 목록이 내려가고, 다 읽으면 새로 그린다)
  const refresh = connection.reload;

  let body;
  if (connection.loaded.state === 'loading') {
    body = (
      <SkelGroup>
        <SkelCard lines={2} />
        <SkelCard lines={6} />
      </SkelGroup>
    );
  } else if (found === undefined || found.state !== 'connected') {
    body = (
      <ErrorBlock
        title={ROOM_SCREEN.connectionFailed}
        message={
          connection.loaded.state === 'error'
            ? connection.loaded.message
            : ROOM_SCREEN.connectionFailedBody
        }
        onRetry={refresh}
      />
    );
  } else {
    body = <ConnectedRooms key={found.profileId} connection={found} />;
  }

  return (
    <section className="dj-stack" aria-label={ROOM_SCREEN.title}>
      <TabHeader
        title={ROOM_SCREEN.title}
        description={ROOM_SCREEN.description}
        badges={
          found?.state === 'connected' ? (
            <>
              <Tag>{found.name}</Tag>
              {found.serverName && found.serverVersion ? (
                <Tag className="dj-num">{`${found.serverName} ${found.serverVersion}`}</Tag>
              ) : null}
              {found.textReply === 'ok' ? (
                <ToneTag tone="good" text={ROOM_SCREEN.textReplyOk} />
              ) : found.textReply === 'degraded' ? (
                <ToneTag
                  tone="warn"
                  text={ROOM_SCREEN.textReplyDegraded}
                  title={ROOM_SCREEN.textReplyDegradedBody}
                />
              ) : null}
            </>
          ) : undefined
        }
        actions={
          <TabHeaderRefreshButton
            label={ROOM_SCREEN.refresh}
            onClick={refresh}
          />
        }
      />
      {body}
    </section>
  );
}

function ConnectedRooms({ connection }: { connection: IrisConnection }) {
  const [selected, setSelected] = useState<Room | null>(null);
  return (
    <>
      <MemberEvents connection={connection} />
      <RoomList
        connection={connection}
        selectedId={selected?.id}
        onSelect={setSelected}
      />
      {selected ? (
        <Members
          key={selected.id}
          connection={connection}
          room={selected}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

const roomName = (room: { name: string }) => room.name || ROOM_SCREEN.noName;

function RoomList({
  connection,
  selectedId,
  onSelect,
}: {
  connection: IrisConnection;
  selectedId: string | undefined;
  onSelect: (room: Room) => void;
}) {
  const { client, notify } = useStudio();
  const all = hasFeature(connection, 'allRooms');
  const profileId = connection.profileId;
  const first = useLoad(
    () =>
      all
        ? client.call('iris.allRooms', { profileId, limit: ROOMS_PAGE })
        : client
            .call('iris.rooms', { profileId })
            .then((r) => ({ rooms: r.rooms, hasMore: false }) as const),
    profileId,
    COMMON.loadFailed
  );
  /** "더 보기"로 받은 쪽들 (첫 쪽은 first) */
  const [later, setLater] = useState<MethodOutput<'iris.allRooms'>[]>([]);
  const [busy, setBusy] = useState(false);

  if (first.loaded.state === 'loading')
    return (
      <SkelGroup>
        <SkelCard lines={6} />
      </SkelGroup>
    );
  if (first.loaded.state === 'error')
    return (
      <ErrorBlock
        title={COMMON.loadFailed}
        message={first.loaded.message}
        onRetry={first.reload}
      />
    );
  const pages = [first.loaded.data, ...later];
  const rooms = pages.flatMap((page) => page.rooms);
  const last = pages[pages.length - 1] as MethodOutput<'iris.allRooms'>;
  const cursor = last.hasMore ? last.nextCursor : undefined;

  const more = (next: string) => {
    setBusy(true);
    client
      .call('iris.allRooms', { profileId, limit: ROOMS_PAGE, cursor: next })
      .then(
        (page) => {
          setBusy(false);
          setLater((list) => [...list, page]);
        },
        (error: unknown) => {
          setBusy(false);
          notify({
            tone: 'bad',
            title: ROOM_SCREEN.moreFailed,
            message: errorText(error, ''),
          });
        }
      );
  };

  return (
    <SettingSection
      title={ROOM_SCREEN.caption}
      description={all ? ROOM_SCREEN.listAll : ROOM_SCREEN.listRecent}
      meta={
        <Tag className="dj-num">
          {ROOM_SCREEN.count(rooms.length, cursor !== undefined)}
        </Tag>
      }
    >
      <Table
        caption={ROOM_SCREEN.caption}
        rows={rooms}
        rowKey={(room) => room.id}
        empty={<SettingEmpty compact title={ROOM_SCREEN.empty} />}
        columns={[
          {
            key: 'name',
            header: ROOM_SCREEN.colName,
            render: (room) => roomName(room),
          },
          ...(all
            ? [
                {
                  key: 'type',
                  header: ROOM_SCREEN.colType,
                  render: (room: Room) =>
                    room.type === undefined
                      ? ''
                      : (ROOM_TYPE_LABEL[room.type] ?? room.type),
                },
                {
                  key: 'members',
                  header: ROOM_SCREEN.colMembers,
                  numeric: true,
                  render: (room: Room) =>
                    room.memberCount === undefined
                      ? ''
                      : room.memberCount.toLocaleString('ko-KR'),
                },
              ]
            : []),
          {
            key: 'updated',
            header: ROOM_SCREEN.colUpdated,
            numeric: true,
            render: (room) => roomTime(room.updatedAt),
          },
          {
            key: 'id',
            header: ROOM_SCREEN.colId,
            numeric: true,
            render: (room) => room.id,
          },
          {
            key: 'action',
            header: ROOM_SCREEN.colAction,
            render: (room) => (
              <Button
                aria-label={ROOM_SCREEN.showMembers(roomName(room))}
                aria-pressed={room.id === selectedId}
                onClick={() => onSelect(room)}
              >
                <span>{ROOM_SCREEN.members}</span>
              </Button>
            ),
          },
        ]}
      />
      {all ? (
        // 표 아래 줄(전체 목록일 때만 — "더 보기"도 전체 목록에만 있다): 다른 행처럼 안쪽 여백을 둔다
        <div className="dj-setrow dj-stack">
          <p className="dj-hint">{ROOM_SCREEN.memberCountHint}</p>
          {cursor !== undefined ? (
            <div className="dj-row">
              <Button disabled={busy} onClick={() => more(cursor)}>
                <span>{busy ? ROOM_SCREEN.loadingMore : ROOM_SCREEN.more}</span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </SettingSection>
  );
}

function Members({
  connection,
  room,
  onClose,
}: {
  connection: IrisConnection;
  room: Room;
  onClose: () => void;
}) {
  const { client } = useStudio();
  const roles = hasFeature(connection, 'memberRoles');
  const members = useLoad(
    () =>
      client.call('iris.members', {
        profileId: connection.profileId,
        roomId: room.id,
        ...(roles ? { roles: true } : {}),
      }),
    room.id,
    COMMON.loadFailed
  );
  const title = ROOM_SCREEN.membersTitle(roomName(room));
  return (
    <SettingSection
      title={title}
      description={roles ? ROOM_SCREEN.rolesHint : ROOM_SCREEN.rolesNeedVersion}
      action={
        <Button onClick={onClose}>
          <span>{ROOM_SCREEN.closeMembers}</span>
        </Button>
      }
    >
      {members.loaded.state === 'loading' ? (
        <SkelGroup>
          <SkelCard lines={3} />
        </SkelGroup>
      ) : members.loaded.state === 'error' ? (
        <ErrorBlock
          title={ROOM_SCREEN.membersFailed}
          message={members.loaded.message}
          onRetry={members.reload}
        />
      ) : (
        <Table
          caption={ROOM_SCREEN.membersCaption}
          rows={members.loaded.data.members}
          rowKey={(member) => member.userId}
          empty={<SettingEmpty compact title={ROOM_SCREEN.membersEmpty} />}
          columns={[
            {
              key: 'nickname',
              header: ROOM_SCREEN.colNickname,
              render: (member: Member) => member.nickname,
            },
            ...(roles
              ? [
                  {
                    key: 'role',
                    header: ROOM_SCREEN.colRole,
                    render: (member: Member) =>
                      member.role === undefined ? (
                        ''
                      ) : (
                        <Tag>{MEMBER_ROLE_LABEL[member.role]}</Tag>
                      ),
                  },
                ]
              : []),
            {
              key: 'user',
              header: ROOM_SCREEN.colUserId,
              numeric: true,
              render: (member: Member) => member.userId,
            },
          ]}
        />
      )}
    </SettingSection>
  );
}

function MemberEvents({ connection }: { connection: IrisConnection }) {
  const { client, notify } = useStudio();
  const available = hasFeature(connection, 'memberEvents');
  const [enabled, setEnabled] = useState(connection.memberEvents === true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const apply = (enable: boolean) => {
    setBusy(true);
    client
      .call('iris.setMemberEvents', {
        profileId: connection.profileId,
        enable,
      })
      .then(
        (result) => {
          setBusy(false);
          setConfirming(false);
          setEnabled(result.enabled);
          const title = result.enabled
            ? MEMBER_EVENTS.enabled
            : MEMBER_EVENTS.disabled;
          notify(
            result.saved
              ? { tone: 'good', title }
              : { tone: 'warn', title, message: MEMBER_EVENTS.notSaved }
          );
        },
        (error: unknown) => {
          setBusy(false);
          setConfirming(false);
          notify({
            tone: 'bad',
            title: MEMBER_EVENTS.failed,
            message: errorText(error, ''),
          });
        }
      );
  };

  return (
    <SettingSection title={MEMBER_EVENTS.title}>
      <SettingRow
        title={MEMBER_EVENTS.toggle}
        description={
          available ? MEMBER_EVENTS.description : MEMBER_EVENTS.needVersion
        }
        dim={!available}
      >
        <ToggleSwitch
          label={MEMBER_EVENTS.toggle}
          checked={available && enabled}
          disabled={!available || busy}
          onChange={(next) => (next ? setConfirming(true) : apply(false))}
        />
      </SettingRow>
      {confirming ? (
        <ConfirmDialog
          title={MEMBER_EVENTS.confirmTitle}
          confirmLabel={MEMBER_EVENTS.confirm}
          busy={busy}
          onClose={() => setConfirming(false)}
          onConfirm={() => apply(true)}
        >
          <div className="dj-stack">
            <p className="dj-note">{MEMBER_EVENTS.confirmBody}</p>
            <p className="dj-inline" role="note">
              <ToneTag tone="warn" text={MEMBER_EVENTS.confirmClients} />
            </p>
          </div>
        </ConfirmDialog>
      ) : null}
    </SettingSection>
  );
}
