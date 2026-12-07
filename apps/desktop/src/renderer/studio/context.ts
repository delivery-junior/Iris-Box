// Studio 화면들이 함께 쓰는 것: 호출 객체, 지금 프로젝트, 알림(토스트), 다른 화면으로 가기.
import type { RpcClient } from '@iris-box/contract';
import type { Project, Rooms } from '@iris-box/studio-core';
import type { ToastInput } from '@iris-box/ui/components';
import { createContext, useContext } from 'react';
import type { LogBuffer } from './BotLogs.tsx';

/** Studio 가 맡는 화면 (화면 틀의 Route 가운데 Studio 쪽) */
export type StudioRoute = 'features' | 'sandbox' | 'logs';

export interface StudioContextValue {
  client: RpcClient;
  projectId: string;
  project: Project;
  rooms: Rooms;
  /** 방별 설정을 저장한 뒤 새 값으로 바꾼다 */
  setRooms: (rooms: Rooms) => void;
  /**
   * 백엔드가 아는 허용 주소 확인 여부 (studio.project 의 allowedHostsAcknowledged).
   * 아직 백엔드가 알려 주지 않으면 undefined — 그때는 이 앱의 기록(localStorage)으로 판단한다
   */
  allowedHostsAcknowledged?: boolean;
  /** 설정 → 허용 주소로 간다 (그 화면은 WP-12 의 설정이 맡는다) */
  openAllowedHosts: () => void;
  notify: (toast: ToastInput) => void;
  /** 봇 로그 · 실행 기록 (프로젝트 단위로 모은 것) */
  logs: LogBuffer;
  navigate: (route: StudioRoute) => void;
}

export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  return useContext(StudioContext) as StudioContextValue;
}
