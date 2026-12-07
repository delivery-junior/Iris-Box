// 화면 5 — 기능 편집. 오른쪽 서랍(dj-drawer-xl), 위에 구획 탭, 아래에 저장 줄.
// - 값은 늘 스키마 모양(Feature)이고, 화면에서 바로 검증해 고칠 곳을 그 입력 아래에 보인다 (백엔드만 아는 것은 저장 뒤).
// - 저장 전 닫기를 막고(useUnsavedCloseGuard), Ctrl/⌘+S 로 저장한다.
// - 직접 고친 기능은 맨 위에 화면 7 의 카드가 붙고 구조 입력이 잠긴다.
import type {
  Feature,
  ManagedState,
  Rooms,
  Step,
  LeafStep,
} from '@iris-box/studio-core';
import { validator } from '@iris-box/studio-core/validate';
import { Button, Tag } from '@iris-box/ui';
import {
  Drawer,
  ModalSaveFooter,
  SaveStateTag,
  SegmentedTabs,
  SettingRow,
  SettingSection,
  SkelCard,
  SkelGroup,
  TextField,
  ToggleSwitch,
  useUnsavedCloseGuard,
  type SaveState,
} from '@iris-box/ui/components';
import { useEffect, useMemo, useState } from 'react';
import { AllowedHosts } from '../AllowedHosts.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import {
  COMMON,
  EDITOR,
  HOSTS,
  SECTION,
  STATE_TAG,
  type SectionKey,
} from '../copy.ts';
import { useStudio } from '../context.ts';
import { HandEdited, useOpenInEditor } from '../HandEdited.tsx';
import { useIrisRooms } from '../iris.ts';
import { errorText } from '../load.ts';
import { ErrorBlock } from '../states.tsx';
import {
  errorCount,
  mergeIssues,
  sectionOf,
  structureChanged,
  type Issue,
  omit,
} from './draft.ts';
import { GuardsEditor } from './GuardsEditor.tsx';
import { IssueList } from './inputs.tsx';
import { knownRooms, RoomsEditor } from './RoomsEditor.tsx';
import { StepsEditor } from './StepsEditor.tsx';
import { TemplatesEditor, type PreviewInput } from './TemplatesEditor.tsx';
import { TriggerEditor } from './TriggerEditor.tsx';

const SECTIONS: readonly SectionKey[] = [
  'when',
  'guards',
  'steps',
  'templates',
  'rooms',
];
const HAND_EDITED: readonly ManagedState[] = ['modified', 'unmarked'];

export interface SaveOutcome {
  restartRequired: boolean;
}

type Target =
  { kind: 'existing'; featureId: string } | { kind: 'new'; feature: Feature };

/** 카드의 "못 보낼 때 문구"가 비어 있는 동작이 있는지 (있으면 저장할 수 없다) */
export function missingFallback(feature: Feature): boolean {
  const empty = (step: Step | LeafStep): boolean => {
    if (step.type === 'kakaolink')
      return (
        step.fallback === '' ||
        (feature.templates[step.fallback] ?? '').trim() === ''
      );
    if (step.type === 'branch')
      return [
        ...step.cases.flatMap((c) => c.do),
        ...(step.otherwise ?? []),
      ].some(empty);
    return false;
  };
  return feature.steps.some(empty);
}

export function FeatureEditor({
  target,
  preview,
  onClose,
  onSaved,
}: {
  target: Target;
  preview: PreviewInput;
  onClose: () => void;
  /** 저장 · 지우기 · 되돌리기 뒤 (목록을 새로 고친다) */
  onSaved: (outcome: SaveOutcome) => void;
}) {
  const { client, projectId } = useStudio();
  const [loaded, setLoaded] = useState<
    | { state: 'loading' }
    | { state: 'error'; message: string }
    | { state: 'ok'; feature: Feature; managed: ManagedState; issues: Issue[] }
  >(
    target.kind === 'new'
      ? { state: 'ok', feature: target.feature, managed: 'missing', issues: [] }
      : { state: 'loading' }
  );
  const [tick, setTick] = useState(0);
  const featureId = target.kind === 'existing' ? target.featureId : null;

  useEffect(() => {
    if (featureId === null) return;
    let current = true;
    setLoaded({ state: 'loading' });
    client.call('studio.feature', { projectId, featureId }).then(
      (result) => {
        if (current)
          setLoaded({
            state: 'ok',
            feature: result.feature,
            managed: result.managed,
            issues: result.issues,
          });
      },
      (error: unknown) => {
        if (current)
          setLoaded({
            state: 'error',
            message: errorText(error, EDITOR.loadFailed),
          });
      }
    );
    return () => {
      current = false;
    };
  }, [client, projectId, featureId, tick]);

  if (loaded.state !== 'ok') {
    return (
      <Drawer open size="xl" title={COMMON.loading} onClose={onClose}>
        {loaded.state === 'loading' ? (
          <SkelGroup>
            <SkelCard lines={4} />
            <SkelCard lines={6} />
          </SkelGroup>
        ) : (
          <ErrorBlock
            title={EDITOR.loadFailed}
            message={loaded.message}
            onRetry={() => setTick((n) => n + 1)}
          />
        )}
      </Drawer>
    );
  }
  return (
    <EditorBody
      key={`${featureId ?? 'new'}-${tick}`}
      original={target.kind === 'new' ? null : loaded.feature}
      initial={loaded.feature}
      managed={loaded.managed}
      loadedIssues={loaded.issues}
      preview={preview}
      onClose={onClose}
      onSaved={onSaved}
      onReload={() => setTick((n) => n + 1)}
    />
  );
}

function EditorBody({
  original: firstOriginal,
  initial,
  managed,
  loadedIssues,
  preview,
  onClose,
  onSaved,
  onReload,
}: {
  original: Feature | null;
  initial: Feature;
  managed: ManagedState;
  loadedIssues: Issue[];
  preview: PreviewInput;
  onClose: () => void;
  onSaved: (outcome: SaveOutcome) => void;
  onReload: () => void;
}) {
  const studio = useStudio();
  const { client, projectId, project, notify } = studio;
  const iris = useIrisRooms(client, project);
  const openInEditor = useOpenInEditor();
  const [original, setOriginal] = useState(firstOriginal);
  const [draft, setDraft] = useState(initial);
  const [roomsDraft, setRoomsDraft] = useState<Rooms>(studio.rooms);
  const [savedIssues, setSavedIssues] = useState<Issue[]>(loadedIssues);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'failed'>(
    'idle'
  );
  const [footerError, setFooterError] = useState<string | null>(null);
  const [tab, setTab] = useState<SectionKey>('when');
  const [deleting, setDeleting] = useState(false);
  const [editingHosts, setEditingHosts] = useState(false);

  const readOnly = managed === 'unsupported';
  const locked = HAND_EDITED.includes(managed);
  const roomsDirty =
    JSON.stringify(roomsDraft) !== JSON.stringify(studio.rooms);
  const dirty =
    original === null ||
    JSON.stringify(draft) !== JSON.stringify(original) ||
    roomsDirty;
  const structural = structureChanged(original, draft, project);

  const localIssues = useMemo(
    () =>
      validator.feature(draft, {
        project,
        rooms: roomsDraft,
        features: [],
        codeCommandNames: [],
      }).issues,
    [draft, project, roomsDraft]
  );
  // 화면이 다시 계산할 수 없는 것(기능 사이 겹침 X001 · X002)만 저장 때 받은 것을 덧붙인다
  const issues = mergeIssues(
    localIssues,
    savedIssues.filter((issue) => issue.code.startsWith('X'))
  );
  const general = issues.filter((issue) => sectionOf(issue.path) === null);

  const save = () => {
    if (readOnly || !dirty || saveState === 'saving') return;
    if (missingFallback(draft)) {
      setFooterError(EDITOR.fallbackMissing);
      setTab('steps');
      return;
    }
    setFooterError(null);
    setSaveState('saving');
    const saving = draft;
    const savingRooms = roomsDraft;
    client
      .call('studio.saveFeature', { projectId, feature: saving })
      .then(async (result) => {
        if (roomsDirty) {
          await client.call('studio.saveRooms', {
            projectId,
            rooms: savingRooms,
          });
          studio.setRooms(savingRooms);
        }
        return result;
      })
      .then(
        (result) => {
          setOriginal(saving);
          setSavedIssues(result.issues);
          setSaveState('idle');
          const errorsAfter = errorCount(result.issues);
          notify({
            tone: errorsAfter > 0 ? 'warn' : 'good',
            title: EDITOR.saved,
            message:
              errorsAfter > 0
                ? EDITOR.savedWithErrors(errorsAfter)
                : result.restartRequired
                  ? EDITOR.savedRestart
                  : result.reloaded
                    ? EDITOR.savedReloaded
                    : undefined,
          });
          onSaved({ restartRequired: result.restartRequired });
        },
        (error: unknown) => {
          setSaveState('failed');
          setFooterError(errorText(error, EDITOR.saveFailed));
        }
      );
  };

  const guard = useUnsavedCloseGuard(dirty && !readOnly, onClose);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const tagState: SaveState =
    saveState === 'saving'
      ? 'saving'
      : saveState === 'failed'
        ? 'failed'
        : dirty
          ? 'dirty'
          : 'saved';
  const known = knownRooms(iris.rooms, roomsDraft);
  const panelId = (key: SectionKey) => `studio-editor-${key}`;
  const templateKeys = Object.keys(draft.templates);

  return (
    <>
      <Drawer
        open
        size="xl"
        title={draft.name || EDITOR.general}
        subtitle={original === null ? EDITOR.newSubtitle : undefined}
        meta={<SaveStateTag state={tagState} />}
        onClose={guard.requestClose}
        footer={
          <ModalSaveFooter
            dirty={dirty}
            saving={saveState === 'saving'}
            disabled={readOnly}
            onSave={save}
            onCancel={guard.requestClose}
            error={footerError !== null}
            status={
              footerError ??
              (dirty
                ? structural
                  ? EDITOR.structureChanged
                  : EDITOR.contentOnly
                : undefined)
            }
          />
        }
      >
        <div className="dj-stack">
          {locked ? (
            <HandEdited
              featureId={draft.id}
              onChanged={(action) => {
                onSaved({ restartRequired: action === 'ejected' });
                if (action === 'ejected') onClose();
                else onReload();
              }}
            />
          ) : null}
          {locked ? <p className="dj-note">{EDITOR.locked}</p> : null}
          {readOnly ? (
            <p className="dj-inline" role="note">
              <Tag>{STATE_TAG.unsupported}</Tag>
              <span className="dj-note">{EDITOR.readOnly}</span>
            </p>
          ) : (
            <>
              <IssueList issues={general} label={EDITOR.issuesTitle} />
              <SegmentedTabs
                label={EDITOR.tabs}
                value={tab}
                onChange={setTab}
                items={SECTIONS.map((key) => ({
                  value: key,
                  label: SECTION[key],
                  panelId: panelId(key),
                  invalid: issues.some(
                    (issue) =>
                      issue.severity === 'error' &&
                      sectionOf(issue.path) === key
                  ),
                }))}
              />
              <div role="tabpanel" id={panelId(tab)} aria-label={SECTION[tab]}>
                {tab === 'when' ? (
                  <div className="dj-stack">
                    <SettingSection title={EDITOR.general}>
                      <SettingRow title={EDITOR.name} layout="stack">
                        <TextField
                          label={EDITOR.name}
                          hideLabel
                          value={draft.name}
                          disabled={locked}
                          error={
                            issues.find((i) => i.path === '/name')?.message
                          }
                          onChange={(event) =>
                            setDraft({ ...draft, name: event.target.value })
                          }
                        />
                      </SettingRow>
                      <SettingRow title={EDITOR.description} layout="stack">
                        <TextField
                          label={EDITOR.description}
                          hideLabel
                          value={draft.description ?? ''}
                          disabled={locked}
                          onChange={(event) => {
                            const rest = omit(draft, 'description');
                            const value = event.target.value;
                            setDraft(
                              value === ''
                                ? rest
                                : { ...rest, description: value }
                            );
                          }}
                        />
                      </SettingRow>
                      <SettingRow title={EDITOR.helpShow}>
                        <ToggleSwitch
                          label={EDITOR.helpShow}
                          disabled={locked}
                          checked={draft.help?.show ?? true}
                          onChange={(show) =>
                            setDraft({
                              ...draft,
                              help: { ...draft.help, show },
                            })
                          }
                        />
                      </SettingRow>
                      <SettingRow
                        title={<span className="dj-mono">{draft.id}</span>}
                      >
                        {original === null ? null : (
                          <Button onClick={() => setDeleting(true)}>
                            <span>{EDITOR.delete}</span>
                          </Button>
                        )}
                      </SettingRow>
                    </SettingSection>
                    <TriggerEditor
                      trigger={draft.trigger}
                      issues={issues}
                      locked={locked}
                      projectPrefix={project.bot.prefix}
                      projectTimezone={project.bot.timezone}
                      systemEvents={iris.systemEvents}
                      onChange={(trigger) => setDraft({ ...draft, trigger })}
                    />
                  </div>
                ) : null}
                {tab === 'guards' ? (
                  <GuardsEditor
                    guards={draft.guards}
                    trigger={draft.trigger}
                    templateKeys={templateKeys}
                    issues={issues}
                    onChange={(guards) => setDraft({ ...draft, guards })}
                  />
                ) : null}
                {tab === 'steps' ? (
                  <StepsEditor
                    feature={draft}
                    onChange={setDraft}
                    context={{
                      templateKeys,
                      secrets: project.secrets ?? [],
                      rooms: known,
                      issues,
                      locked,
                      onOpenFile: openInEditor,
                      allowedHosts: project.network?.allowedHosts.length ?? 0,
                      onEditHosts: () => setEditingHosts(true),
                    }}
                  />
                ) : null}
                {tab === 'templates' ? (
                  <TemplatesEditor
                    feature={draft}
                    project={project}
                    preview={preview}
                    issues={issues}
                    onChange={setDraft}
                  />
                ) : null}
                {tab === 'rooms' ? (
                  <RoomsEditor
                    feature={draft}
                    onChange={setDraft}
                    rooms={roomsDraft}
                    onRoomsChange={setRoomsDraft}
                    known={known}
                    irisFailed={iris.state === 'error'}
                    issues={issues}
                  />
                ) : null}
              </div>
            </>
          )}
        </div>
      </Drawer>
      {guard.confirmNode}
      {editingHosts ? (
        <Drawer
          open
          size="lg"
          title={HOSTS.title}
          onClose={() => setEditingHosts(false)}
        >
          <AllowedHosts
            client={client}
            projectId={projectId}
            project={project}
            notify={notify}
            onSaved={studio.setProject}
          />
        </Drawer>
      ) : null}
      {deleting ? (
        <DeleteDialog
          name={draft.name}
          featureId={draft.id}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            onSaved({ restartRequired: true });
            onClose();
          }}
        />
      ) : null}
    </>
  );
}

function DeleteDialog({
  name,
  featureId,
  onClose,
  onDeleted,
}: {
  name: string;
  featureId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { client, projectId, notify } = useStudio();
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      title={EDITOR.deleteTitle}
      confirmLabel={EDITOR.deleteConfirm}
      busy={busy}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        client.call('studio.deleteFeature', { projectId, featureId }).then(
          () => {
            notify({ tone: 'good', title: EDITOR.deleted });
            onDeleted();
          },
          (error: unknown) => {
            setBusy(false);
            notify({
              tone: 'bad',
              title: EDITOR.saveFailed,
              message: errorText(error, ''),
            });
          }
        );
      }}
    >
      <p className="dj-note">{EDITOR.deleteBody(name)}</p>
    </ConfirmDialog>
  );
}
