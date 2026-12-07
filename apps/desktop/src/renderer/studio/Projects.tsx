// 봇 프로젝트 만들기·열기와 프로젝트 띠 (docs/STUDIO.md 7장 "프로젝트"). 처음 쓰는 사람의 길:
//   빈 화면 → "새 봇 만들기" → 이름 적기 → 만들 곳 고르기(문서 › Iris-Box 에서 열림) → 만들어진 프로젝트의 기능 화면
//   또는 "기존 폴더 열기" → Studio 프로젝트 폴더 고르기 (아니면 무엇이 틀렸는지 한 줄)
// 폴더는 preload 의 고르기 창으로만 고른다 — 화면은 경로가 아니라 표(grant)만 안다.
// 프로젝트 띠는 봇의 상태와 켜기·끄기를 함께 보여 준다. 처음 켤 때의 설치(installing)와 실패를 쉬운 말로 알린다.
import {
  FOLDER_NAME,
  type MethodOutput,
  type RpcClient,
} from '@iris-box/contract';
import { Button, Kicker } from '@iris-box/ui';
import {
  Modal,
  SelectField,
  SettingEmpty,
  TextField,
  type ToastInput,
} from '@iris-box/ui/components';
import { useState } from 'react';
import {
  BOT_BAR,
  BOT_STATE_LABEL,
  COMMON,
  CREATE_PROJECT,
  PROJECT,
} from './copy.ts';
import { ToneTag } from '../icons.tsx';
import { useStudio } from './context.ts';
import { useBotStatus } from './FeatureList.tsx';
import { useAllowedHostsGate } from './hostsGate.ts';
import { errorText, useLoad } from './load.ts';

/** preload 의 irisBox.pick('project-dir'). 돌려받는 것은 경로가 아니라 표(grant) */
export type PickProjectDir = (
  kind: 'project-dir'
) => Promise<{ grants: string[] } | { canceled: true }>;

type ProjectList = MethodOutput<'studio.projects'>['projects'];

const FOLDER = new RegExp(FOLDER_NAME);
/** 폴더 이름에 쓸 수 없는 글자 (contract 의 FOLDER_NAME 과 같은 묶음: 이것들과 U+0000–U+001F 제어 문자) */
const FOLDER_BAD = new Set('/\\:*?"<>|');
const folderChar = (char: string) =>
  !FOLDER_BAD.has(char) && char.charCodeAt(0) >= 0x20;

/** 봇 이름에서 폴더 이름의 기본값을 만든다 (쓸 수 없는 글자를 빼고, 앞뒤의 점·빈칸을 뗀다) */
export function folderFromName(name: string): string {
  return [...name]
    .filter(folderChar)
    .join('')
    .replace(/^[. ]+/, '')
    .slice(0, 60)
    .replace(/[. ]+$/, '');
}

/** 고르기 창을 열어 표 하나. 취소했거나 앱 밖이면 null */
async function pickDir(pick: PickProjectDir | undefined) {
  if (pick === undefined) return null;
  const picked = await pick('project-dir');
  return 'grants' in picked ? (picked.grants[0] ?? null) : null;
}

/** "기존 폴더 열기" — 고른 폴더가 Studio 프로젝트일 때만 목록에 더한다 */
export function useOpenProject(options: {
  client: RpcClient;
  pick: PickProjectDir | undefined;
  notify: (toast: ToastInput) => void;
  onOpened: (projectId: string) => void;
}): { opening: boolean; open: () => void } {
  const [opening, setOpening] = useState(false);
  const open = () => {
    setOpening(true);
    pickDir(options.pick)
      .then((grant) =>
        grant === null
          ? null
          : options.client.call('studio.openProject', { dir: grant })
      )
      .then(
        (opened) => {
          setOpening(false);
          if (opened !== null) options.onOpened(opened.projectId);
        },
        (error: unknown) => {
          setOpening(false);
          options.notify({
            tone: 'bad',
            title: PROJECT.openFailed,
            message: errorText(error, COMMON.loadFailed),
          });
        }
      );
  };
  return { opening, open };
}

/** 프로젝트가 하나도 없을 때 — 무엇이 없는지 한 문장 + 할 일 두 개 */
export function ProjectEmpty({
  canPick,
  opening,
  onCreate,
  onOpen,
}: {
  canPick: boolean;
  opening: boolean;
  onCreate: () => void;
  onOpen: () => void;
}) {
  return (
    <div className="dj-card">
      <SettingEmpty
        title={PROJECT.emptyTitle}
        description={canPick ? PROJECT.emptyDescription : PROJECT.noPicker}
        action={
          <div className="dj-row">
            <Button variant="accent" disabled={!canPick} onClick={onCreate}>
              <span>{PROJECT.create}</span>
            </Button>
            <Button
              disabled={!canPick || opening}
              aria-busy={opening || undefined}
              onClick={onOpen}
            >
              <span>{opening ? PROJECT.opening : PROJECT.open}</span>
            </Button>
          </div>
        }
      />
    </div>
  );
}

/** 새 봇 만들기 창: 이름 → (폴더 이름) → 연결할 Iris → 만들 곳 고르기 → 만들기 */
export function CreateProjectDialog({
  client,
  pick,
  onClose,
  onCreated,
}: {
  client: RpcClient;
  pick: PickProjectDir | undefined;
  onClose: () => void;
  onCreated: (projectId: string, name: string) => void;
}) {
  const [name, setName] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [profile, setProfile] = useState('local');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [canceled, setCanceled] = useState(false);
  const connections = useLoad(
    () => client.call('iris.connections', {}),
    'connections',
    COMMON.loadFailed
  );
  const folderName = folder ?? folderFromName(name.trim());
  const nameProblem =
    tried && name.trim() === '' ? CREATE_PROJECT.nameRequired : undefined;
  const folderProblem =
    (tried || folder !== null) && !FOLDER.test(folderName)
      ? CREATE_PROJECT.folderInvalid
      : undefined;
  const known =
    connections.loaded.state === 'ok'
      ? connections.loaded.data.connections
      : [];
  const options = [
    ...(known.some((c) => c.profileId === 'local')
      ? []
      : [{ value: 'local', label: CREATE_PROJECT.local }]),
    ...known.map((c) => ({ value: c.profileId, label: c.name })),
  ];

  const submit = () => {
    setTried(true);
    const trimmed = name.trim();
    if (trimmed === '' || !FOLDER.test(folderName)) return;
    setBusy(true);
    setFailure(null);
    setCanceled(false);
    pickDir(pick)
      .then((grant) =>
        grant === null
          ? null
          : client.call('studio.createProject', {
              dir: grant,
              name: trimmed,
              connectionProfile: profile,
              folder: folderName,
            })
      )
      .then(
        (created) => {
          setBusy(false);
          if (created === null) setCanceled(true);
          else onCreated(created.projectId, trimmed);
        },
        (error: unknown) => {
          setBusy(false);
          setFailure(errorText(error, CREATE_PROJECT.failed));
        }
      );
  };

  // 만드는 중에는 닫지 않는다 — 닫아도 요청은 계속되어 프로젝트가 생기는데 화면은 모르게 된다
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal
      open
      size="md"
      title={CREATE_PROJECT.title}
      onClose={close}
      dismissible={!busy}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            <span>{COMMON.cancel}</span>
          </Button>
          <Button
            variant="ink"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={submit}
          >
            <span>
              {busy ? CREATE_PROJECT.creating : CREATE_PROJECT.submit}
            </span>
          </Button>
        </>
      }
    >
      <form
        className="dj-stack"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField
          label={CREATE_PROJECT.name}
          value={name}
          maxLength={40}
          placeholder={CREATE_PROJECT.namePlaceholder}
          hint={CREATE_PROJECT.nameHint}
          error={nameProblem}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={CREATE_PROJECT.folder}
          value={folderName}
          maxLength={60}
          hint={CREATE_PROJECT.folderHint}
          error={folderProblem}
          onChange={(event) => setFolder(event.target.value)}
        />
        <SelectField
          label={CREATE_PROJECT.connection}
          hint={CREATE_PROJECT.connectionHint}
          value={profile}
          options={options}
          onChange={(event) => setProfile(event.target.value)}
        />
        <p className="dj-note">{CREATE_PROJECT.where}</p>
        <p className="dj-hint">{CREATE_PROJECT.network}</p>
        {canceled ? (
          <p className="dj-note" role="status">
            {CREATE_PROJECT.pickCanceled}
          </p>
        ) : null}
        {failure !== null ? (
          <p className="dj-inline" role="alert">
            <ToneTag tone="bad" text={CREATE_PROJECT.failed} />
            <span className="dj-note">{failure}</span>
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

/**
 * 프로젝트 띠 (Studio 화면 맨 위): 지금 프로젝트(여럿이면 고르기), 새로 만들기·열기, 봇 상태와 켜기·끄기.
 * 처음 켤 때의 설치와 빌드는 "무엇을 하는 중인지" + 로그의 마지막 줄로, 멈추면 백엔드가 준 한 줄 + 할 일로 보여 준다.
 */
export function ProjectBar({
  projects,
  details,
  canPick,
  opening,
  onPick,
  onCreate,
  onOpen,
}: {
  projects: ProjectList;
  /** 설치·빌드 중의 안내와 멈춘 까닭을 보일지 (샌드박스·로그 화면은 자기 자리에서 보여 준다) */
  details: boolean;
  canPick: boolean;
  opening: boolean;
  onPick: (projectId: string) => void;
  onCreate: () => void;
  onOpen: () => void;
}) {
  const { client, projectId, project, notify, logs, navigate } = useStudio();
  const { bot, setBot } = useBotStatus();
  const guarded = useAllowedHostsGate();
  const [busy, setBusy] = useState(false);
  const state = bot?.state;
  const last = logs.lines.at(-1);

  const act = (stop: boolean) => {
    setBusy(true);
    (stop
      ? client.call('bot.stop', { projectId })
      : guarded(() => client.call('bot.start', { projectId }))
    ).then(
      (status) => {
        setBusy(false);
        if (status) setBot(status);
      },
      (error: unknown) => {
        setBusy(false);
        notify({
          tone: 'bad',
          title: stop ? BOT_BAR.stopFailed : BOT_BAR.startFailed,
          message: errorText(error, ''),
        });
      }
    );
  };

  return (
    <section className="dj-card dj-pad dj-stack" aria-label={PROJECT.region}>
      <div className="dj-row">
        {projects.length > 1 ? (
          <SelectField
            label={PROJECT.pick}
            value={projectId}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(event) => onPick(event.target.value)}
          />
        ) : (
          <p className="dj-inline">
            <Kicker>{PROJECT.pick}</Kicker>
            <span>{project.name}</span>
          </p>
        )}
        <p className="dj-inline">
          <Kicker>{BOT_BAR.label}</Kicker>
          {state === undefined ? null : (
            <ToneTag
              tone={
                state === 'running'
                  ? 'good'
                  : state === 'crashed'
                    ? 'bad'
                    : 'neutral'
              }
              text={BOT_STATE_LABEL[state]}
            />
          )}
        </p>
        {state === 'stopped' || state === 'crashed' ? (
          <Button variant="ink" disabled={busy} onClick={() => act(false)}>
            <span>{BOT_BAR.start}</span>
          </Button>
        ) : (
          <Button
            disabled={busy || state === undefined || state === 'stopping'}
            onClick={() => act(true)}
          >
            <span>{BOT_BAR.stop}</span>
          </Button>
        )}
        <Button disabled={!canPick} onClick={onCreate}>
          <span>{PROJECT.create}</span>
        </Button>
        <Button
          disabled={!canPick || opening}
          aria-busy={opening || undefined}
          onClick={onOpen}
        >
          <span>{opening ? PROJECT.opening : PROJECT.openShort}</span>
        </Button>
      </div>
      {details && (state === 'installing' || state === 'starting') ? (
        <div className="dj-stack" role="status">
          <p className="dj-note">
            {state === 'installing' ? BOT_BAR.installing : BOT_BAR.starting}
          </p>
          {last ? (
            <p className="dj-hint dj-mono" aria-label={BOT_BAR.lastLine}>
              {last.line}
            </p>
          ) : null}
        </div>
      ) : null}
      {details && state === 'crashed' ? (
        <div className="dj-stack" role="alert">
          <p className="dj-inline">
            <ToneTag tone="bad" text={BOT_STATE_LABEL.crashed} />
            <span className="dj-note">{bot?.lastError ?? ''}</span>
          </p>
          <p className="dj-hint">{BOT_BAR.crashedHint}</p>
          <span>
            <Button size="sm" onClick={() => navigate('logs')}>
              <span>{BOT_BAR.logs}</span>
            </Button>
          </span>
        </div>
      ) : null}
    </section>
  );
}
