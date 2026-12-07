// 허용 주소 확인 (docs/STUDIO.md 2.6). 허용 주소(network.allowedHosts)는 프로젝트 파일과 함께 옮겨 다니므로, 남의 프로젝트가
// 내 망을 가리킬 수 있다. 그래서 이 컴퓨터에서 그 목록을 확인하기 전에는 봇을 시작하지 않는다.
// 확인은 프로젝트 파일이 아니라 <설정 폴더>/studio-allowed-hosts.json 에 "프로젝트 id → 목록의 해시" 로 남긴다.
// 목록(호스트·포트)이 바뀌면 해시가 달라져 다시 확인해야 한다. 메모(note)는 화면에만 보이므로 해시에 넣지 않는다.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { AllowedHost } from '@iris-box/studio-core';
import type { BackendFiles } from '../config/files.ts';

export const ACKS_FILE = 'studio-allowed-hosts.json';

/** 목록의 해시. 줄의 순서와 포트의 순서는 뜻이 없으므로 정렬한 뒤 센다. 포트가 없으면 80·443 이라는 뜻이라 그대로 둔다 */
export function allowedHostsHash(hosts: readonly AllowedHost[]): string {
  const canonical = hosts
    .map((item) => ({
      host: item.host,
      ports: item.ports ? [...item.ports].sort((a, b) => a - b) : null,
    }))
    .sort((a, b) =>
      a.host === b.host
        ? JSON.stringify(a.ports).localeCompare(JSON.stringify(b.ports))
        : a.host < b.host
          ? -1
          : 1
    );
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export class AllowedHostsAcks {
  private readonly files: BackendFiles;
  private readonly path: string;

  constructor(files: BackendFiles, homeDir: string) {
    this.files = files;
    this.path = join(homeDir, ACKS_FILE);
  }

  private read(): Record<string, string> {
    const text = this.files.read(this.path);
    try {
      const value = JSON.parse(text ?? '{}') as unknown;
      if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value)
      ) {
        return Object.fromEntries(
          Object.entries(value).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          )
        );
      }
    } catch {
      // 깨진 파일은 아무것도 확인하지 않은 것으로 본다 (다시 묻는 쪽이 안전하다)
    }
    return {};
  }

  /** 허용 주소가 없으면 언제나 true */
  acknowledged(
    projectId: string,
    hosts: readonly AllowedHost[] | undefined
  ): boolean {
    if (!hosts || hosts.length === 0) return true;
    return this.read()[projectId] === allowedHostsHash(hosts);
  }

  acknowledge(projectId: string, hosts: readonly AllowedHost[]): void {
    const acks = this.read();
    acks[projectId] = allowedHostsHash(hosts);
    this.files.writeAtomic(this.path, `${JSON.stringify(acks, null, 2)}\n`);
  }
}
