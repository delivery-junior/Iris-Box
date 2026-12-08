// 카카오톡 APK 고르기의 표(grant). docs/ARCHITECTURE.md 6장 "preload 가 내놓는 것": 파일 고르기 창은 main 이 띄우고,
// 화면은 경로가 아니라 표만 받는다. 고른 경로는 main 이 백엔드에 직접 알린다 — 그 받는 쪽이 이 표다.
// runtime.installKakaoTalk 는 이 표에 있는 값만 받고, 한 번 쓴 표는 지운다(같은 표로 두 번 설치하지 않는다).
// 설치 전에 버전을 보는 runtime.inspectKakaoTalk 와, 사용자 확인을 기다리는 설치(needsReinstall)는 표를 지우지 않고 본다(peek).
import { randomUUID } from 'node:crypto';

export interface ApkGrants {
  /**
   * 표 여럿을 한꺼번에 경로로 바꾼다. 하나라도 모르거나 같은 표가 두 번 있으면 undefined 이고 아무것도 지우지 않는다.
   * 모두 알면 지우고 경로를 같은 순서로 돌려준다.
   */
  take(grants: readonly string[]): string[] | undefined;
  /** take 와 같지만 지우지 않는다 */
  peek(grants: readonly string[]): string[] | undefined;
}

/** main 이 알려 준 경로를 기억하는 표. 데스크톱의 backend-host 가 main 의 "고른 경로" 알림을 grant() 로 넣는다 */
export class ApkGrantTable implements ApkGrants {
  private readonly paths = new Map<string, string>();
  private readonly newId: () => string;

  constructor(newId: () => string = randomUUID) {
    this.newId = newId;
  }

  /** 고른 경로 하나를 표로 바꾼다. 화면에는 이 표만 간다 */
  grant(path: string): string {
    const id = this.newId();
    this.paths.set(id, path);
    return id;
  }

  peek(grants: readonly string[]): string[] | undefined {
    if (new Set(grants).size !== grants.length) return undefined;
    if (!grants.every((grant) => this.paths.has(grant))) return undefined;
    return grants.map((grant) => this.paths.get(grant) as string);
  }

  take(grants: readonly string[]): string[] | undefined {
    const paths = this.peek(grants);
    if (paths) for (const grant of grants) this.paths.delete(grant);
    return paths;
  }
}

/** 표를 받는 곳이 아직 없을 때 (데스크톱 연결 전, headless). 모든 표를 모른다 */
export const noApkGrants: ApkGrants = {
  take: () => undefined,
  peek: () => undefined,
};
