// 허용 주소 확인 문(docs/STUDIO.md 2.6): 허용 주소가 있는 프로젝트는 이 컴퓨터에서 목록을 확인하기 전에는 봇을 시작하지 않는다.
// 부를 때마다 프로젝트를 다시 읽는다 — Studio 를 연 뒤 파일의 목록이 바뀌었을 수 있다.
// 백엔드가 확인 여부를 알려 주면(studio.project 의 allowedHostsAcknowledged) 그것을, 아니면 설정 화면이 남긴 이 앱의 기록을 본다.
// 확인하지 않았으면 알리고 (open 이면) 설정 → 허용 주소로 보낸다. bot.start · bot.restart 를 부르기 직전에 쓴다.
// 같은 이유로 거절하는 것은 백엔드 bot.start 의 몫이기도 하다(#68 계약) — 이것은 화면 쪽 안내다.
import { allowedHostsAcknowledged } from '../runtime/index.ts';
import { HOSTS_GATE } from './copy.ts';
import { useStudio } from './context.ts';

export interface GateOptions {
  /** 확인 전이면 설정 → 허용 주소로 보낸다. 기본 true (화면을 떠나면 잃는 상태가 있으면 false) */
  open?: boolean;
}

/** 봇을 켜도 되면 true. 아니면 알리고 (open 이면) 허용 주소 설정으로 보낸 뒤 false. 읽지 못하면 그 오류로 거절 */
export function useAllowedHostsGate(): (
  options?: GateOptions
) => Promise<boolean> {
  const { client, projectId, notify, openAllowedHosts } = useStudio();
  return async ({ open = true } = {}) => {
    const latest = await client.call('studio.project', { projectId });
    const ok =
      latest.allowedHostsAcknowledged ??
      allowedHostsAcknowledged(
        window.localStorage,
        projectId,
        latest.project.network?.allowedHosts ?? []
      );
    if (ok) return true;
    notify({
      tone: 'warn',
      title: HOSTS_GATE.title,
      message: HOSTS_GATE.message,
    });
    if (open) openAllowedHosts();
    return false;
  };
}
