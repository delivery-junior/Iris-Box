// 프로젝트가 쓰는 Iris 연결과 그 방 목록. 방 이름 · 대화 내용은 Iris 에서 온 신뢰할 수 없는 글이라 화면은 글자로만 그린다.
// 연결한 Iris-EX 가 0.3.0 이상(features 에 allRooms)이면 최근 대화가 없는 방까지 모두 읽는다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import type { Project } from '@iris-box/studio-core';
import { useEffect, useState } from 'react';

export type IrisConnection =
  MethodOutput<'iris.connections'>['connections'][number];
export type IrisFeature = NonNullable<IrisConnection['features']>[number];

/** 전체 방 목록을 읽을 때 한 번에 받는 방 수와, 넘기는 쪽수의 끝 (방이 아주 많아도 화면이 멈추지 않게) */
export const ALL_ROOMS_PAGE = 100;
export const ALL_ROOMS_MAX_PAGES = 10;

export interface IrisRooms {
  state: 'loading' | 'ok' | 'error';
  /** 프로젝트가 쓰는 연결 (project.connection.profile 과 같은 ID 또는 이름) */
  profileId?: string;
  rooms: { id: string; name: string }[];
  /** 입장 · 퇴장 같은 시스템 이벤트가 꺼져 있으면 false */
  systemEvents?: boolean;
}

/** 연결이 그 기능을 갖췄는가 (연결 상태를 아직 모르면 false) */
export function hasFeature(
  connection: IrisConnection | undefined,
  feature: IrisFeature
): boolean {
  return connection?.features?.includes(feature) === true;
}

/** 프로젝트의 접속 프로필(ID 또는 이름)에 맞는 연결. 없으면 undefined */
export async function findConnection(
  client: RpcClient,
  profile: string
): Promise<IrisConnection | undefined> {
  const result = await client.call('iris.connections', {});
  return result.connections.find(
    (c) => c.profileId === profile || c.name === profile
  );
}

/**
 * 방 목록. 전체 목록 기능이 있으면 ?all=true 를 끝까지(ALL_ROOMS_MAX_PAGES 쪽까지) 읽고,
 * 없으면 최근 대화가 있던 방(iris.rooms)만.
 */
export async function loadRooms(
  client: RpcClient,
  connection: IrisConnection
): Promise<{ id: string; name: string }[]> {
  const profileId = connection.profileId;
  if (!hasFeature(connection, 'allRooms')) {
    const result = await client.call('iris.rooms', { profileId });
    return result.rooms.map(({ id, name }) => ({ id, name }));
  }
  const rooms: { id: string; name: string }[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < ALL_ROOMS_MAX_PAGES; page += 1) {
    const result = await client.call('iris.allRooms', {
      profileId,
      limit: ALL_ROOMS_PAGE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    rooms.push(...result.rooms.map(({ id, name }) => ({ id, name })));
    if (!result.hasMore || result.nextCursor === undefined) break;
    cursor = result.nextCursor;
  }
  return rooms;
}

export function useIrisRooms(client: RpcClient, project: Project): IrisRooms {
  const profile = project.connection.profile;
  const [state, setState] = useState<IrisRooms>({
    state: 'loading',
    rooms: [],
  });
  useEffect(() => {
    let current = true;
    const fail = () => {
      if (current) setState({ state: 'error', rooms: [] });
    };
    findConnection(client, profile)
      .then((connection) => {
        if (connection === undefined || connection.state !== 'connected') {
          fail();
          return;
        }
        return loadRooms(client, connection).then((rooms) => {
          if (!current) return;
          setState({
            state: 'ok',
            profileId: connection.profileId,
            systemEvents: connection.systemEvents,
            rooms,
          });
        });
      })
      .catch(fail);
    return () => {
      current = false;
    };
  }, [client, profile]);
  return state;
}
