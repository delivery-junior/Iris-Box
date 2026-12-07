// 화면 7 — "직접 수정됨" 카드. 기능 목록에서 그 줄을 누르거나 기능 편집을 열면 맨 위에 나온다.
// 주 버튼은 잉크 하나("편집기로 열기"), 나머지는 선 버튼. 되돌리기 · 넘기기는 확인 창을 거친다(취소가 기본 포커스).
import { Button } from '@iris-box/ui';
import {
  DiffView,
  Drawer,
  HandEditedCard,
  SkelCard,
  SkelGroup,
} from '@iris-box/ui/components';
import { EDITOR_IDS } from '@iris-box/contract';
import { useState } from 'react';
import { EDITOR_STORAGE_KEY } from '../runtime/index.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ErrorBlock } from './states.tsx';
import { HAND, generatedFile } from './copy.ts';
import { useStudio } from './context.ts';
import { parseUnifiedDiff } from './diff.ts';
import { errorText, useLoad } from './load.ts';

/** 설정에서 고른 편집기 (설정 → 편집기). 자동이거나 모르는 값이면 undefined — 백엔드가 고른다 */
export function chosenEditor(): (typeof EDITOR_IDS)[number] | undefined {
  const stored = window.localStorage.getItem(EDITOR_STORAGE_KEY);
  return EDITOR_IDS.find((id) => id === stored);
}

/** 프로젝트 안의 파일을 편집기로 연다. 편집기가 없어 폴더를 열었으면 알려 준다 */
export function useOpenInEditor(): (file: string) => void {
  const { client, projectId, notify } = useStudio();
  return (file: string) => {
    const editor = chosenEditor();
    client
      .call('app.openInEditor', {
        projectId,
        file,
        ...(editor ? { editor } : {}),
      })
      .then(
        (result) => {
          if (result.opened === 'folder')
            notify({ tone: 'warn', title: HAND.openedFolder });
        },
        (error: unknown) =>
          notify({
            tone: 'bad',
            title: HAND.openFailed,
            message: errorText(error, ''),
          })
      );
  };
}

export function HandEdited({
  featureId,
  onChanged,
  unsaved = false,
}: {
  featureId: string;
  /** 편집 중인 기능에 저장하지 않은 변경이 있으면 되돌리기 · 넘기기를 막는다 (그 변경이 사라지므로) */
  unsaved?: boolean;
  /** 되돌리거나 넘긴 뒤 (목록 · 편집을 새로 고친다) */
  onChanged: (action: 'reverted' | 'ejected') => void;
}) {
  const { client, projectId, notify } = useStudio();
  const open = useOpenInEditor();
  const [dialog, setDialog] = useState<'diff' | 'revert' | 'eject' | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const file = generatedFile(featureId);

  const run = (action: 'revert' | 'eject') => {
    setBusy(true);
    const done = () => {
      setBusy(false);
      setDialog(null);
    };
    const params = { projectId, featureId, confirm: true } as const;
    const call =
      action === 'revert'
        ? client.call('studio.revert', params).then(() => {
            notify({ tone: 'good', title: HAND.reverted });
            onChanged('reverted');
          })
        : client.call('studio.eject', params).then((result) => {
            notify({ tone: 'good', title: HAND.ejected(result.movedTo) });
            onChanged('ejected');
          });
    call.then(done, (error: unknown) => {
      done();
      notify({
        tone: 'bad',
        title: HAND.actionFailed,
        message: errorText(error, ''),
      });
    });
  };

  return (
    <>
      <HandEditedCard
        file={file}
        actions={
          <>
            <Button variant="ink" onClick={() => open(file)}>
              <span>{HAND.openEditor}</span>
            </Button>
            <Button onClick={() => setDialog('diff')}>
              <span>{HAND.viewDiff}</span>
            </Button>
            <Button disabled={unsaved} onClick={() => setDialog('revert')}>
              <span>{HAND.revert}</span>
            </Button>
            <Button disabled={unsaved} onClick={() => setDialog('eject')}>
              <span>{HAND.eject}</span>
            </Button>
            {unsaved ? <span className="dj-hint">{HAND.saveFirst}</span> : null}
          </>
        }
      />
      {dialog === 'diff' ? (
        <DiffDrawer
          featureId={featureId}
          file={file}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'revert' ? (
        <ConfirmDialog
          title={HAND.revertTitle}
          confirmLabel={HAND.revertConfirm}
          busy={busy}
          onConfirm={() => run('revert')}
          onClose={() => setDialog(null)}
        >
          <p className="dj-note">{HAND.revertBody}</p>
        </ConfirmDialog>
      ) : null}
      {dialog === 'eject' ? (
        <ConfirmDialog
          title={HAND.ejectTitle}
          confirmLabel={HAND.ejectConfirm}
          busy={busy}
          onConfirm={() => run('eject')}
          onClose={() => setDialog(null)}
        >
          <p className="dj-note">{HAND.ejectBody}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function DiffDrawer({
  featureId,
  file,
  onClose,
}: {
  featureId: string;
  file: string;
  onClose: () => void;
}) {
  const { client, projectId } = useStudio();
  const { loaded, reload } = useLoad(
    () => client.call('studio.diff', { projectId, featureId }),
    `${projectId}/${featureId}`,
    HAND.diffFailed
  );
  return (
    <Drawer
      open
      size="lg"
      title={HAND.diffTitle}
      subtitle={HAND.diffSubtitle}
      onClose={onClose}
    >
      {loaded.state === 'loading' ? (
        <SkelGroup>
          <SkelCard lines={6} />
        </SkelGroup>
      ) : loaded.state === 'error' ? (
        <ErrorBlock
          title={HAND.diffFailed}
          message={loaded.message}
          onRetry={reload}
        />
      ) : (
        <DiffView label={file} lines={parseUnifiedDiff(loaded.data.diff)} />
      )}
    </Drawer>
  );
}
