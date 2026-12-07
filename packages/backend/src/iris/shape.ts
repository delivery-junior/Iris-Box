// Iris-EX 가 준 값을 계약의 요약으로 바꾼다. 대화 내용·이름은 믿을 수 없는 제3자 데이터다:
// - 글은 2,000자, 이름은 100자로 자른다. ID 모양이 아니면 그 항목을 버린다.
// - 프로필 사진 주소처럼 계약에 없는 필드는 옮기지 않는다 (필요한 것만 골라 새로 만든다).
import type { Static } from 'typebox';
import type {
  MemberSummary,
  MessageSummary,
  RoomSummary,
} from '@iris-box/contract';
import type { IrisFrame, IrisMember, IrisRoomSummary } from '@iris-box/core';
import { classify } from '@iris-box/core/mcp';

export const MAX_TEXT_CHARS = 2000;
export const MAX_NAME_CHARS = 100;
/** 방 종류(chat_rooms.type) — 계약의 maxLength */
export const MAX_TYPE_CHARS = 40;

const ID = /^-?[0-9]{1,20}$/;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && ID.test(value);

/** 글자 수(코드 포인트)로 자른다. 서로게이트 쌍을 반으로 가르지 않는다 */
export function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') : text;
}

export function roomSummary(
  room: IrisRoomSummary
): Static<typeof RoomSummary> | undefined {
  if (!isId(room.id)) return undefined;
  return {
    id: room.id,
    name: clip(room.name, MAX_NAME_CHARS),
    ...(room.updated_at ? { updatedAt: room.updated_at } : {}),
    ...(room.type ? { type: clip(room.type, MAX_TYPE_CHARS) } : {}),
    ...(room.member_count === undefined
      ? {}
      : { memberCount: room.member_count }),
  };
}

export function memberSummary(
  member: IrisMember
): Static<typeof MemberSummary> | undefined {
  if (!isId(member.user_id)) return undefined;
  return {
    userId: member.user_id,
    nickname: clip(member.nickname, MAX_NAME_CHARS),
    ...(member.role === undefined ? {} : { role: member.role }),
  };
}

/** created_at 은 초 단위 글자. 숫자가 아니면 0 */
function atMs(createdAt: string | null | undefined): number {
  const seconds = Number(createdAt);
  return Number.isFinite(seconds) ? seconds * 1000 : 0;
}

export function messageSummary(
  frame: IrisFrame,
  botId: string | undefined
): Static<typeof MessageSummary> | undefined {
  const { json } = frame;
  const { id, chat_id: roomId, user_id: senderId } = json;
  if (!isId(id) || !isId(roomId) || !isId(senderId)) return undefined;
  const typeName = frame.extension?.type_name;
  return {
    id,
    roomId,
    senderId,
    senderName: clip(frame.sender, MAX_NAME_CHARS),
    text: clip(frame.msg, MAX_TEXT_CHARS),
    typeName:
      typeof typeName === 'string'
        ? clip(typeName, MAX_NAME_CHARS)
        : classify(json.type, json.v),
    atMs: atMs(json.created_at),
    mine: senderId === botId || frame.extension?.is_mine === true,
  };
}
