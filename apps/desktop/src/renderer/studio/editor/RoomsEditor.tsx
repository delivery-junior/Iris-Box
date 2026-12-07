// "방" 구획: 범위(켠 방 / 고른 방만), 새 방의 기본 켜짐, 방별 켜짐 표, 고른 방 목록.
// 방 목록은 Iris 가 알려 준 최근 방 + 방별 설정에 이미 있는 방. 목록에 없는 방은 ID 를 직접 넣는다 (Iris-EX#9).
import type { Feature, Rooms } from '@iris-box/studio-core';
import { Button, Tag } from '@iris-box/ui';
import {
  Checkbox,
  SettingRow,
  SettingSearchInput,
  SettingSection,
  SettingSegment,
  Table,
  TextField,
  ToggleSwitch,
} from '@iris-box/ui/components';
import { useState } from 'react';
import { ROOMS, SECTION } from '../copy.ts';
import { isKakaoId, issuesUnder, type Issue } from './draft.ts';
import { IssueList } from './inputs.tsx';

export interface KnownRoom {
  id: string;
  name: string;
}

/** Iris 의 방과 방별 설정의 방을 하나로 (이름은 Iris 것 → 메모 → "방 ID") */
export function knownRooms(
  iris: readonly KnownRoom[],
  rooms: Rooms
): KnownRoom[] {
  const out = new Map<string, KnownRoom>();
  for (const room of iris) out.set(room.id, room);
  for (const [id, settings] of Object.entries(rooms.rooms))
    if (!out.has(id))
      out.set(id, { id, name: settings.label ?? ROOMS.unknownRoom(id) });
  return [...out.values()];
}

export function RoomsEditor({
  feature,
  onChange,
  rooms,
  onRoomsChange,
  known,
  irisFailed,
  issues,
}: {
  feature: Feature;
  onChange: (feature: Feature) => void;
  rooms: Rooms;
  onRoomsChange: (rooms: Rooms) => void;
  known: readonly KnownRoom[];
  irisFailed: boolean;
  issues: readonly Issue[];
}) {
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState('');
  const scope = feature.scope;
  const selected = scope.roomIds ?? [];
  const listed = [
    ...known,
    ...selected
      .filter((id) => !known.some((room) => room.id === id))
      .map((id) => ({ id, name: ROOMS.unknownRoom(id) })),
  ];
  const q = query.trim().toLowerCase();
  const shown = listed.filter(
    (room) =>
      q === '' || room.name.toLowerCase().includes(q) || room.id.includes(q)
  );

  const setEnabled = (roomId: string, enabled: boolean) => {
    const room = rooms.rooms[roomId] ?? { features: {} };
    const current = room.features[feature.id] ?? {};
    onRoomsChange({
      ...rooms,
      rooms: {
        ...rooms.rooms,
        [roomId]: {
          ...room,
          features: { ...room.features, [feature.id]: { ...current, enabled } },
        },
      },
    });
  };
  const setSelected = (ids: string[]) =>
    onChange({ ...feature, scope: { ...scope, roomIds: ids } });
  const manualProblem =
    manual === '' || isKakaoId(manual) ? undefined : ROOMS.manualInvalid;

  return (
    <SettingSection title={SECTION.rooms}>
      <SettingRow
        title={ROOMS.scope}
        description={
          scope.rooms === 'enabled'
            ? ROOMS.scopeEnabledHint
            : ROOMS.scopeListHint
        }
        layout="block"
      >
        <SettingSegment
          label={ROOMS.scope}
          value={scope.rooms}
          options={[
            { value: 'enabled', label: ROOMS.scopeEnabled },
            { value: 'list', label: ROOMS.scopeList },
          ]}
          onChange={(mode) =>
            onChange({
              ...feature,
              scope:
                mode === 'list'
                  ? { rooms: mode, roomIds: selected }
                  : { rooms: mode },
            })
          }
        />
      </SettingRow>
      <IssueList issues={issuesUnder(issues, '/scope')} />
      {irisFailed ? <p className="dj-hint">{ROOMS.irisFailed}</p> : null}
      {scope.rooms === 'enabled' ? (
        <>
          <SettingRow
            title={ROOMS.enabledByDefault}
            description={ROOMS.enabledByDefaultHint}
          >
            <ToggleSwitch
              label={ROOMS.enabledByDefault}
              checked={feature.enabledByDefault}
              onChange={(enabledByDefault) =>
                onChange({ ...feature, enabledByDefault })
              }
            />
          </SettingRow>
          <Table
            caption={ROOMS.caption}
            rows={known}
            rowKey={(room) => room.id}
            empty={<p className="dj-note">{ROOMS.noRooms}</p>}
            columns={[
              {
                key: 'room',
                header: ROOMS.colRoom,
                render: (room) => (
                  <span className="dj-stack">
                    <span>{room.name}</span>
                    <span className="dj-mono dj-muted">{room.id}</span>
                  </span>
                ),
              },
              {
                key: 'enabled',
                header: ROOMS.colEnabled,
                render: (room) => {
                  const value =
                    rooms.rooms[room.id]?.features[feature.id]?.enabled;
                  return (
                    <span className="dj-row">
                      <ToggleSwitch
                        label={ROOMS.toggle(room.name)}
                        checked={value ?? feature.enabledByDefault}
                        onChange={(on) => setEnabled(room.id, on)}
                      />
                      {value === undefined ? (
                        <span className="dj-hint">{ROOMS.followsDefault}</span>
                      ) : null}
                    </span>
                  );
                },
              },
              {
                key: 'templates',
                header: ROOMS.colTemplates,
                render: (room) => {
                  const own =
                    rooms.rooms[room.id]?.features[feature.id]?.templates;
                  return own && Object.keys(own).length > 0 ? (
                    <Tag>{ROOMS.changed}</Tag>
                  ) : (
                    <span className="dj-muted">—</span>
                  );
                },
              },
            ]}
          />
        </>
      ) : (
        <SettingRow title={ROOMS.pick} layout="block">
          <div className="dj-stack">
            <SettingSearchInput
              label={ROOMS.pickSearch}
              placeholder={ROOMS.pickPlaceholder}
              value={query}
              onChange={setQuery}
            />
            <div className="dj-stack" role="group" aria-label={ROOMS.pick}>
              {shown.length === 0 ? (
                <p className="dj-note">{ROOMS.noRooms}</p>
              ) : null}
              {shown.map((room) => (
                <Checkbox
                  key={room.id}
                  checked={selected.includes(room.id)}
                  onChange={(on) =>
                    setSelected(
                      on
                        ? [...selected, room.id]
                        : selected.filter((id) => id !== room.id)
                    )
                  }
                >
                  {room.name}{' '}
                  <span className="dj-mono dj-muted">{room.id}</span>
                </Checkbox>
              ))}
            </div>
            <div className="dj-row">
              <TextField
                label={ROOMS.manual}
                mono
                inputMode="numeric"
                value={manual}
                hint={ROOMS.manualHint}
                error={manualProblem}
                onChange={(event) => setManual(event.target.value.trim())}
              />
              <Button
                disabled={
                  manual === '' ||
                  manualProblem !== undefined ||
                  selected.includes(manual)
                }
                onClick={() => {
                  setSelected([...selected, manual]);
                  setManual('');
                }}
              >
                <span>{ROOMS.manualAdd}</span>
              </Button>
            </div>
          </div>
        </SettingRow>
      )}
    </SettingSection>
  );
}
