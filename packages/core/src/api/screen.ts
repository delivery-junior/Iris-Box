// 화면 보기: scrcpy 를 별도 창으로 띄운다 (로그인처럼 사람이 직접 해야 하는 일).
// adb 는 드라이버의 openAdb() 로 127.0.0.1 에만, 화면을 보는 동안만 연다.
import type { RuntimeDriver } from './driver.ts';

export interface ScreenSession {
  readonly pid: number | undefined;
  /** scrcpy 창이 닫히면 resolve. adb 도 함께 닫는다 */
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

export interface ScreenViewer {
  /** scrcpy 실행 파일을 찾았는지 (ArtifactStore 또는 PATH) */
  available(): Promise<boolean>;
  open(driver: RuntimeDriver): Promise<ScreenSession>;
}
