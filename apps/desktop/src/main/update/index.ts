// "새 버전 있음" 알림 (WP-14). 자동 갱신은 없다 — 서명 전에는 받지도 설치하지도 않고 릴리스 페이지 주소만 알린다.
import { checkForUpdate, type FetchLike } from './check.ts';
import { UpdateNotifier, type UpdateNotifierOptions } from './notifier.ts';

export {
  RELEASES_URL,
  RELEASE_PAGE,
  TAG_PREFIX,
  checkForUpdate,
  pickNewerRelease,
  type AvailableRelease,
  type FetchLike,
  type UpdateCheck,
} from './check.ts';
export {
  CHECK_INTERVAL_MS,
  UPDATE_MODE,
  UPDATE_SETTINGS_FILE,
  UpdateNotifier,
  loadUpdateSettings,
  saveUpdateSettings,
} from './notifier.ts';
export { compareVersions, parseVersion } from './version.ts';

export interface CreateUpdateNotifierOptions extends Omit<
  UpdateNotifierOptions,
  'check'
> {
  /** 이 앱의 판 */
  version: string;
  /** main 에서는 electron.net.fetch (시스템 프록시를 따른다) */
  fetch: FetchLike;
  /** 시험용. 기본은 GitHub 의 릴리스 목록 */
  url?: string;
}

export function createUpdateNotifier(
  options: CreateUpdateNotifierOptions
): UpdateNotifier {
  const { version, fetch, url, ...rest } = options;
  return new UpdateNotifier({
    ...rest,
    check: () => checkForUpdate({ currentVersion: version, fetch, url }),
  });
}
