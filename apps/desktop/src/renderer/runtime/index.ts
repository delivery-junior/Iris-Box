// 실행 화면 묶음 (WP-12): 홈(+ 처음 설정), 화면 보기, 설정. 화면 틀(shell)이 길(route)마다 하나씩 그린다.
export { HomeScreen } from './Home.tsx';
export type { HomeScreenProps, RuntimeScreenProps } from './Home.tsx';
export {
  ACTIVITY_STORAGE_KEY,
  createActivityLog,
  useActivityLog,
} from './activity.ts';
export type { ActivityEntry, ActivityLog } from './activity.ts';
export { newSetupRun, SETUP_STORAGE_KEY } from './setup-progress.ts';
export type { SetupRun } from './setup-progress.ts';
export { ScreenViewerScreen } from './ScreenViewer.tsx';
export { EDITOR_STORAGE_KEY, SettingsScreen } from './Settings.tsx';
export type { SecretProtection, SettingsScreenProps } from './Settings.tsx';
export type { PickApk } from './Setup.tsx';
export { AllowedHostsSection } from './AllowedHosts.tsx';
export type { AllowedHost } from './AllowedHosts.tsx';
/** "설정 → 허용 주소" 자리의 id (Studio 의 HTTP 블록이 이 자리로 보낸다) */
export const ALLOWED_HOSTS_ANCHOR = 'allowed-hosts';
export { DRIVER_STORAGE_KEY, readDriverChoice } from './driver-choice.ts';
export type { DriverChoice } from './driver-choice.ts';
