// Studio 화면들이 함께 쓰는 것: 호출 객체, 지금 프로젝트, 알림(토스트), 다른 화면으로 가기.
import type { RpcClient } from '@iris-box/contract';
import type { Project, Rooms } from '@iris-box/studio-core';
import type { ToastInput } from '@iris-box/ui/components';
import { createContext, useContext } from 'react';

/** Studio 가 맡는 화면 (화면 틀의 Route 가운데 Studio 쪽) */
export type StudioRoute = 'features' | 'sandbox' | 'logs';

export interface StudioContextValue {
  client: RpcClient;
  projectId: string;
  project: Project;
  rooms: Rooms;
  /** 방별 설정을 저장한 뒤 새 값으로 바꾼다 */
  setRooms: (rooms: Rooms) => void;
  /** 프로젝트를 저장한 뒤 새 값으로 바꾼다 (허용 주소 등) */
  setProject: (project: Project) => void;
  notify: (toast: ToastInput) => void;
  navigate: (route: StudioRoute) => void;
}

export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  return useContext(StudioContext) as StudioContextValue;
}
