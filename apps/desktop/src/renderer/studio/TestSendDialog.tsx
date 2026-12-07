// 시험 전송 — 실제로 보낸다. 프로젝트의 시험 방(bot.testRoomIds)으로만, 매번 이 확인 창을 거친 뒤에만.
// 계약의 confirm: true 는 "보내기"를 누른 이 자리에서만 붙인다. 취소가 기본 포커스다.
import type { MethodOutput } from '@iris-box/contract';
import {
  SelectField,
  TextAreaField,
  type ToastInput,
} from '@iris-box/ui/components';
import { useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { TEST_SEND } from './copy.ts';
import { useStudio } from './context.ts';
import { errorText } from './load.ts';

const MAX = 2000;

/**
 * 보낸 결과의 알림. Iris-EX 0.2.0 이상은 결과(result)를 알려 주고, 그 전 판은 /ws 로 본 delivered 만 있다.
 */
export function sentToast(result: MethodOutput<'studio.testSend'>): ToastInput {
  if (result.delivered)
    return {
      tone: 'good',
      title: TEST_SEND.delivered,
      message: TEST_SEND.deliveredBody,
    };
  switch (result.result) {
    case 'timeout':
      return {
        tone: 'warn',
        title: TEST_SEND.timeout,
        message: TEST_SEND.timeoutBody,
      };
    case 'failed':
      return {
        tone: 'bad',
        title: TEST_SEND.rejected,
        message: TEST_SEND.rejectedBody,
      };
    case 'pending':
      return {
        tone: 'warn',
        title: TEST_SEND.pending,
        message: TEST_SEND.pendingBody,
      };
    default:
      return {
        tone: 'warn',
        title: TEST_SEND.unconfirmed,
        message: TEST_SEND.unconfirmedBody,
      };
  }
}

export function TestSendDialog({
  rooms,
  initialText,
  onClose,
}: {
  /** 시험 방 (ID 와 보여 줄 이름). 비어 있으면 이 창을 열지 않는다 */
  rooms: readonly { id: string; name: string }[];
  initialText: string;
  onClose: () => void;
}) {
  const { client, projectId, notify } = useStudio();
  const [roomId, setRoomId] = useState((rooms[0] as { id: string }).id);
  const [text, setText] = useState(initialText.slice(0, MAX));
  const [busy, setBusy] = useState(false);

  return (
    <ConfirmDialog
      title={TEST_SEND.title}
      confirmLabel={busy ? TEST_SEND.sending : TEST_SEND.confirm}
      busy={busy}
      disabled={text.trim() === '' || text.length > MAX}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        client
          .call('studio.testSend', { projectId, roomId, text, confirm: true })
          .then(
            (result) => {
              notify(sentToast(result));
              onClose();
            },
            (error: unknown) => {
              setBusy(false);
              notify({
                tone: 'bad',
                title: TEST_SEND.failed,
                message: errorText(error, ''),
              });
            }
          );
      }}
    >
      <div className="dj-stack">
        <p className="dj-inline" role="note">
          <ToneTag tone="warn" text={TEST_SEND.warn} />
        </p>
        <SelectField
          label={TEST_SEND.room}
          value={roomId}
          options={rooms.map((r) => ({
            value: r.id,
            label: `${r.name} (${r.id})`,
          }))}
          onChange={(event) => setRoomId(event.target.value)}
        />
        <TextAreaField
          label={TEST_SEND.text}
          rows={5}
          value={text}
          hint={`${TEST_SEND.count(text.length)} · ${TEST_SEND.onlyText}`}
          error={text.length > MAX ? TEST_SEND.tooLong : undefined}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}
