// 프로젝트가 쓰는 Iris 연결과 그 방 목록. 방 이름 · 대화 내용은 Iris 에서 온 신뢰할 수 없는 글이라 화면은 글자로만 그린다.
import type { RpcClient } from '@iris-box/contract';
import type { Project } from '@iris-box/studio-core';
import { useEffect, useState } from 'react';

export interface IrisRooms {
  state: 'loading' | 'ok' | 'error';
  /** 프로젝트가 쓰는 연결 (project.connection.profile 과 같은 ID 또는 이름) */
  profileId?: string;
  rooms: { id: string; name: string }[];
  /** 입장 · 퇴장 같은 시스템 이벤트가 꺼져 있으면 false */
  systemEvents?: boolean;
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
    client
      .call('iris.connections', {})
      .then((result) => {
        const connection = result.connections.find(
          (c) => c.profileId === profile || c.name === profile
        );
        if (connection === undefined || connection.state !== 'connected') {
          fail();
          return;
        }
        return client
          .call('iris.rooms', { profileId: connection.profileId })
          .then((rooms) => {
            if (!current) return;
            setState({
              state: 'ok',
              profileId: connection.profileId,
              systemEvents: connection.systemEvents,
              rooms: rooms.rooms.map((room) => ({
                id: room.id,
                name: room.name,
              })),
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
