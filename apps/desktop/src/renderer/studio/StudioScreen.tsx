// Studio 화면의 입구. 화면 틀(shell)이 Studio 쪽 길(features · rooms · sandbox · logs)일 때 이것 하나를 그린다.
// 프로젝트를 읽고(studio.projects → studio.project), 화면들이 함께 쓰는 것(호출 객체 · 프로젝트 · 알림)을 StudioContext 로 준다.
import type { RpcClient } from '@iris-box/contract';
import type { Rooms } from '@iris-box/studio-core';
import {
  SelectField,
  SettingEmpty,
  SkelCard,
  SkelGroup,
  ToastRegion,
  useToasts,
} from '@iris-box/ui/components';
import { useMemo, useState, type ReactNode } from 'react';
import { BotLogs, useLogBuffer } from './BotLogs.tsx';
import { COMMON, PROJECT } from './copy.ts';
import {
  StudioContext,
  type StudioContextValue,
  type StudioRoute,
} from './context.ts';
import {
  DEFAULT_PREVIEW,
  type PreviewInput,
} from './editor/TemplatesEditor.tsx';
import { FeatureList } from './FeatureList.tsx';
import { useLoad } from './load.ts';
import { Sandbox } from './Sandbox.tsx';
import { ErrorBlock } from './states.tsx';

export type { StudioRoute } from './context.ts';

export interface StudioScreenProps {
  route: StudioRoute;
  /** 백엔드와 연결되지 않았으면 null */
  client: RpcClient | null;
  /** 다른 화면으로 (샌드박스 → 로그 등) */
  onNavigate: (route: StudioRoute) => void;
  /** 설정 → 허용 주소로 (HTTP 블록의 링크) */
  onOpenAllowedHosts: () => void;
}

export function StudioScreen({
  route,
  client,
  onNavigate,
  onOpenAllowedHosts,
}: StudioScreenProps) {
  const { toasts, push, dismiss } = useToasts();
  const projects = useLoad(
    client === null ? null : () => client.call('studio.projects', {}),
    'projects',
    COMMON.loadFailed
  );
  const [picked, setPicked] = useState<string | null>(null);
  const list =
    projects.loaded.state === 'ok' ? projects.loaded.data.projects : [];
  const projectId = picked ?? list[0]?.id ?? null;
  const project = useLoad(
    client === null || projectId === null
      ? null
      : () => client.call('studio.project', { projectId }),
    projectId ?? '',
    COMMON.loadFailed
  );
  // 방별 설정을 저장하면 다시 읽지 않고 새 값으로 바꾼다 (그 프로젝트일 때만)
  const [overrides, setOverrides] = useState<Record<string, Rooms>>({});
  const [preview, setPreview] = useState<PreviewInput>(DEFAULT_PREVIEW);

  const logs = useLogBuffer(
    client,
    project.loaded.state === 'ok' ? projectId : null
  );
  const context = useMemo<StudioContextValue | null>(
    () =>
      client === null || projectId === null || project.loaded.state !== 'ok'
        ? null
        : {
            client,
            projectId,
            project: project.loaded.data.project,
            rooms: overrides[projectId] ?? project.loaded.data.rooms,
            setRooms: (rooms: Rooms) =>
              setOverrides((all) => ({ ...all, [projectId]: rooms })),
            allowedHostsAcknowledged:
              project.loaded.data.allowedHostsAcknowledged,
            openAllowedHosts: onOpenAllowedHosts,
            notify: push,
            logs,
            navigate: onNavigate,
          },
    [
      client,
      projectId,
      project.loaded,
      overrides,
      push,
      onNavigate,
      onOpenAllowedHosts,
      logs,
    ]
  );

  let body: ReactNode;
  if (client === null) {
    body = (
      <SettingEmpty
        title={COMMON.noClient}
        description={COMMON.noClientDetail}
      />
    );
  } else if (projects.loaded.state === 'error') {
    body = (
      <ErrorBlock
        title={COMMON.loadFailed}
        message={projects.loaded.message}
        onRetry={projects.reload}
      />
    );
  } else if (projects.loaded.state === 'ok' && list.length === 0) {
    body = (
      <div className="dj-card">
        <SettingEmpty
          title={PROJECT.emptyTitle}
          description={PROJECT.emptyDescription}
        />
      </div>
    );
  } else if (project.loaded.state === 'error') {
    body = (
      <ErrorBlock
        title={COMMON.loadFailed}
        message={project.loaded.message}
        onRetry={project.reload}
      />
    );
  } else if (context === null) {
    body = (
      <SkelGroup>
        <SkelCard lines={3} />
        <SkelCard lines={6} />
      </SkelGroup>
    );
  } else {
    body = (
      <StudioContext.Provider value={context}>
        {list.length > 1 ? (
          <div className="dj-row">
            <SelectField
              label={PROJECT.pick}
              value={context.projectId}
              options={list.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(event) => setPicked(event.target.value)}
            />
          </div>
        ) : null}
        {route === 'sandbox' ? (
          <Sandbox key={context.projectId} onRan={setPreview} />
        ) : route === 'logs' ? (
          <BotLogs key={context.projectId} />
        ) : (
          <FeatureList key={context.projectId} preview={preview} />
        )}
      </StudioContext.Provider>
    );
  }

  return (
    <>
      <div className="dj-stack">{body}</div>
      <ToastRegion toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
