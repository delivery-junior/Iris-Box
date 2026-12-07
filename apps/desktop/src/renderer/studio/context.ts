// Studio 화면들이 함께 쓰는 것: 호출 객체, 지금 프로젝트, 알림(토스트), 다른 화면으로 가기.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import type { Project, Rooms } from '@iris-box/studio-core';
import type { ToastInput } from '@iris-box/ui/components';
import { createContext, useContext } from 'react';
import type { LogBuffer } from './BotLogs.tsx';

/** Studio 가 맡는 화면 (화면 틀의 Route 가운데 Studio 쪽) */
export type StudioRoute = 'features' | 'rooms' | 'sandbox' | 'logs';

export interface StudioContextValue {
  client: RpcClient;
  projectId: string;
  project: Project;
  rooms: Rooms;
  /** 방별 설정을 저장한 뒤 새 값으로 바꾼다 */
  setRooms: (rooms: Rooms) => void;
  /** 설정 → 허용 주소로 간다 (그 화면은 WP-12 의 설정이 맡는다) */
  openAllowedHosts: () => void;
  notify: (toast: ToastInput) => void;
  /** 봇 로그 · 실행 기록 (프로젝트 단위로 모은 것) */
  logs: LogBuffer;
  navigate: (route: StudioRoute) => void;
  /** 봇 상태 (아직 모르면 null). 프로젝트마다 한 번 읽고 바뀜 알림을 받는다 */
  bot: MethodOutput<'bot.status'> | null;
  setBot: (bot: MethodOutput<'bot.status'>) => void;
}

export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  return useContext(StudioContext) as StudioContextValue;
}
