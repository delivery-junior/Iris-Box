// 허용 주소 확인 문(docs/STUDIO.md 2.6): 허용 주소가 있는 프로젝트는 이 컴퓨터에서 목록을 확인하기 전에는 봇을 시작하지 않는다.
// 확인 여부는 백엔드가 기억하고(studio.acknowledgeAllowedHosts), 확인 전이면 bot.start 가 denied 로 거절한다.
// 화면은 켜기 직전에 프로젝트를 다시 읽어(Studio 를 연 뒤 파일의 목록이 바뀌었을 수 있다) allowedHostsAcknowledged 가
// false 면 부르지 않고, 그래도 denied 가 오면 같은 안내를 한다: 알리고 (open 이면) 설정 → 허용 주소로 보낸다.
import type { MethodOutput } from '@iris-box/contract';
import { HOSTS_GATE } from './copy.ts';
import { useStudio } from './context.ts';

type Bot = MethodOutput<'bot.start'>;

export interface GateOptions {
  /** 확인 전이면 설정 → 허용 주소로 보낸다. 기본 true (화면을 떠나면 잃는 상태가 있으면 false) */
  open?: boolean;
}

function isDenied(error: unknown): error is Error {
  return (
    error instanceof Error && (error as { code?: unknown }).code === 'denied'
  );
}

/**
 * 봇을 켜는 호출(bot.start · bot.restart)을 허용 주소 문 뒤에서 부른다.
 * 확인 전이라 켜지 않았으면 null. 그 밖의 실패는 그대로 거절한다
 */
export function useAllowedHostsGate(): (
  start: () => Promise<Bot>,
  options?: GateOptions
) => Promise<Bot | null> {
  const { client, projectId, notify, openAllowedHosts } = useStudio();
  const block = (open: boolean, message: string) => {
    notify({ tone: 'warn', title: HOSTS_GATE.title, message });
    if (open) openAllowedHosts();
    return null;
  };
  return async (start, { open = true } = {}) => {
    const latest = await client.call('studio.project', { projectId });
    if (latest.allowedHostsAcknowledged === false) {
      return block(open, HOSTS_GATE.message);
    }
    try {
      return await start();
    } catch (error) {
      if (isDenied(error)) return block(open, error.message);
      throw error;
    }
  };
}
