// 홈을 화면 틀(Shell)처럼 그린다: 활동 기록을 만들어 이벤트를 쌓고 홈에 넘긴다.
import {
  HomeScreen,
  useActivityLog,
  type HomeScreenProps,
} from '../../../src/renderer/runtime/index.ts';
import {
  LOCAL_STEPS,
  writeSetup,
  type SetupRun,
} from '../../../src/renderer/runtime/setup-progress.ts';

export function Home(props: Omit<HomeScreenProps, 'activity'>) {
  const activity = useActivityLog(props.client);
  return <HomeScreen {...props} activity={activity} />;
}

/** 처음 설정을 7단계까지 마친 것으로 남긴다 (홈이 실행 상태를 보이게) */
export function completeSetup(): void {
  writeSetup({ path: 'local', done: [...LOCAL_STEPS] });
}

/** 이번 실행에서 이미 "나중에 하기"를 누른 것으로 (홈이 마법사 대신 진행 카드를 보이게) */
export function deferredRun(): SetupRun {
  return { deferred: true, opened: true };
}
