// 허용 주소 확인 (docs/STUDIO.md 2.6): 이 컴퓨터에서 확인한 목록 그대로일 때만 봇을 시작한다.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AllowedHost } from '@iris-box/studio-core';
import {
  ACKS_FILE,
  AllowedHostsAcks,
  BOT_MESSAGES,
  allowedHostsHash,
} from '../../src/bot/index.ts';
import { memoryFiles } from '../memory-port.ts';
import { until } from './fake-process-host.ts';
import { PROJECT_ID, harness, project, tempProject } from './harness.ts';

const hosts: AllowedHost[] = [
  { host: 'nas.home.arpa', ports: [5000, 80], note: '집 NAS' },
  { host: '192.168.0.20' },
];

describe('목록의 해시', () => {
  it('줄·포트의 순서와 메모는 상관없고, 호스트·포트가 바뀌면 다르다', () => {
    const same = allowedHostsHash([
      { host: '192.168.0.20' },
      { host: 'nas.home.arpa', ports: [80, 5000] },
    ]);
    expect(allowedHostsHash(hosts)).toBe(same);
    expect(allowedHostsHash([...hosts, { host: '192.168.0.21' }])).not.toBe(
      same
    );
    expect(
      allowedHostsHash([
        { host: '192.168.0.20', ports: [80, 443] },
        ...hosts.slice(0, 1),
      ])
    ).not.toBe(same);
    // 같은 호스트가 두 줄이어도 결정적이다 (검증기가 막지만)
    const twice = [
      { host: 'a', ports: [2] },
      { host: 'a', ports: [1] },
    ];
    expect(allowedHostsHash(twice)).toBe(
      allowedHostsHash([...twice].reverse())
    );
  });
});

describe('확인 기록', () => {
  it('허용 주소가 없으면 언제나 확인된 것. 기록하면 같은 목록만 확인된 것', () => {
    const { files, written } = memoryFiles();
    const acks = new AllowedHostsAcks(files, '/home');
    expect(acks.acknowledged('p', undefined)).toBe(true);
    expect(acks.acknowledged('p', [])).toBe(true);
    expect(acks.acknowledged('p', hosts)).toBe(false);
    acks.acknowledge('p', hosts);
    expect(acks.acknowledged('p', hosts)).toBe(true);
    expect(acks.acknowledged('q', hosts)).toBe(false);
    expect(acks.acknowledged('p', [{ host: '192.168.0.99' }])).toBe(false);
    expect(written.get(`/home/${ACKS_FILE}`)).not.toContain('192.168');
  });

  it('깨진 파일·모양이 다른 파일은 아무것도 확인하지 않은 것으로', () => {
    const { files, written } = memoryFiles();
    const acks = new AllowedHostsAcks(files, '/home');
    for (const text of ['{', '[]', 'null', `{"p": 1}`]) {
      written.set(`/home/${ACKS_FILE}`, text);
      expect(acks.acknowledged('p', hosts)).toBe(false);
    }
  });
});

describe('봇 시작', () => {
  it('확인하지 않은 허용 주소가 있으면 띄우지 않고 denied, 확인하면 시작한다', async () => {
    const h = harness({
      dir: tempProject({
        project: { ...project, network: { allowedHosts: hosts } },
      }),
    });
    try {
      await expect(h.manager.start(PROJECT_ID)).rejects.toMatchObject({
        code: 'denied',
        message: BOT_MESSAGES.allowedHostsUnconfirmed,
      });
      expect(h.host.children).toHaveLength(0);
      h.manager.acks.acknowledge(PROJECT_ID, hosts);
      await h.manager.start(PROJECT_ID);
      await until(() => h.statuses.at(-1) === 'running');
    } finally {
      h.cleanup();
    }
  });

  it('실행 중에 목록이 확인하지 않은 것으로 바뀌면 다시 읽히지 않고 재시작 표시, 확인하면 다시 읽는다', async () => {
    const h = harness({ dir: tempProject() });
    const save = (text: string) =>
      writeFileSync(join(h.dir, 'studio/project.json'), text);
    try {
      await h.manager.start(PROJECT_ID);
      await until(() => h.statuses.at(-1) === 'running');
      expect(await h.manager.reload(PROJECT_ID, 'rooms')).toBe(true);
      const sent = h.host.last.sent.length;

      save(JSON.stringify({ ...project, network: { allowedHosts: hosts } }));
      expect(await h.manager.reload(PROJECT_ID, 'project')).toBe(false);
      expect((await h.manager.status(PROJECT_ID)).restartPending).toBe(true);
      // 프로젝트를 읽지 못해도 보내지 않는다
      save('{');
      expect(await h.manager.reload(PROJECT_ID, 'project')).toBe(false);
      expect(h.host.last.sent).toHaveLength(sent);

      save(JSON.stringify({ ...project, network: { allowedHosts: hosts } }));
      h.manager.acks.acknowledge(PROJECT_ID, hosts);
      expect(await h.manager.reload(PROJECT_ID, 'project')).toBe(true);
      expect(h.host.last.sent).toHaveLength(sent + 1);
    } finally {
      h.cleanup();
    }
  });
});
