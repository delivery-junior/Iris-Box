// 허용 주소 확인 문(docs/STUDIO.md 2.6): 허용 주소가 있는 프로젝트는 이 컴퓨터에서 목록을 확인하기 전에는 봇을 시작하지 않는다.
// 백엔드가 확인 여부를 알려 주면(studio.project 의 allowedHostsAcknowledged) 그것을, 아니면 설정 화면이 남긴 이 앱의 기록을 본다.
// 확인하지 않았으면 알리고 설정 → 허용 주소로 보낸다. bot.start · bot.restart 를 부르기 직전에 쓴다.
import { allowedHostsAcknowledged } from '../runtime/index.ts';
import { HOSTS_GATE } from './copy.ts';
import { useStudio } from './context.ts';

/** 봇을 켜도 되면 true. 아니면 알리고 허용 주소 설정으로 보낸 뒤 false */
export function useAllowedHostsGate(): () => boolean {
  const {
    projectId,
    project,
    allowedHostsAcknowledged: known,
    notify,
    openAllowedHosts,
  } = useStudio();
  return () => {
    const ok =
      known ??
      allowedHostsAcknowledged(
        window.localStorage,
        projectId,
        project.network?.allowedHosts ?? []
      );
    if (ok) return true;
    notify({
      tone: 'warn',
      title: HOSTS_GATE.title,
      message: HOSTS_GATE.message,
    });
    openAllowedHosts();
    return false;
  };
}
