// 화면 6 — 샌드박스. "이 방에서 이 사람이 이 글을 보냈다면 봇이 무엇을 하는가"를 카카오톡으로 아무것도 보내지 않고 본다.
// 결과: 맞은 기능, 단계별 기록(막힌 이유), 보내려던 것. 실제 전송은 확인 창(TestSendDialog) 뒤에만 studio.testSend 를 부른다.
// 대화 내용 · 닉네임은 신뢰할 수 없는 글이다 — 모두 React 의 글자로만 그린다.
import { omit } from './editor/draft.ts';
import type { MethodInput, MethodOutput } from '@iris-box/contract';
import type { SandboxResult } from '@iris-box/studio-core';
import { Button, Kicker, Tag } from '@iris-box/ui';
import {
  SelectField,
  SettingEmpty,
  SettingRow,
  SettingSection,
  SettingSegment,
  SkelCard,
  SkelGroup,
  TabHeader,
  Table,
  TextAreaField,
  TextField,
} from '@iris-box/ui/components';
import { useEffect, useRef, useState } from 'react';
import {
  COMMON,
  KIND_LABEL,
  OUTCOME,
  ROOMS,
  SANDBOX,
  SENDER_ROLE_LABEL,
} from './copy.ts';
import { useStudio } from './context.ts';
import type { PreviewInput } from './editor/TemplatesEditor.tsx';
import { useBotStatus } from './FeatureList.tsx';
import { useAllowedHostsGate } from './hostsGate.ts';
import { useIrisRooms } from './iris.ts';
import { errorText, useLoad } from './load.ts';
import { ErrorBlock } from './states.tsx';
import { TestSendDialog } from './TestSendDialog.tsx';
import { traceLabel } from './trace.ts';

type Input = MethodInput<'studio.sandbox'>['input'];
type Message = MethodOutput<'iris.recentMessages'>['messages'][number];
type Run =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'ok'; result: SandboxResult }
  | { state: 'error'; message: string };

const ROLES = ['HOST', 'MANAGER', 'NORMAL', 'REAL_PROFILE'] as const;
const KINDS = ['message', 'join', 'leave', 'kicked'] as const;

export function Sandbox({ onRan }: { onRan: (input: PreviewInput) => void }) {
  const { client, projectId, project, navigate } = useStudio();
  const { bot, setBot } = useBotStatus();
  const hostsChecked = useAllowedHostsGate();
  const iris = useIrisRooms(client, project);
  const features = useLoad(
    () => client.call('studio.features', { projectId }),
    projectId,
    COMMON.loadFailed
  );
  const [input, setInput] = useState<Input>({
    roomId: '',
    roomName: '',
    senderId: '1',
    senderName: '홍길동',
    senderRole: 'NORMAL',
    kind: 'message',
    text: '',
  });
  const [run, setRun] = useState<Run>({ state: 'idle' });
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);

  // Iris 의 첫 방으로 시작한다
  const firstRoom = iris.rooms[0];
  useEffect(() => {
    if (firstRoom !== undefined)
      setInput((current) => ({
        ...current,
        roomId: firstRoom.id,
        roomName: firstRoom.name,
      }));
  }, [firstRoom]);

  const execute = () => {
    if (run.state === 'running' || input.roomId === '') return;
    setRun({ state: 'running' });
    const sent: Input =
      input.kind === 'message' ? input : { ...input, text: undefined };
    const clean = Object.fromEntries(
      Object.entries(sent).filter(
        ([, value]) => value !== undefined && value !== ''
      )
    ) as Input;
    onRan({
      room: input.roomName,
      nickname: input.senderName,
      text: input.text as string,
    });
    client.call('studio.sandbox', { projectId, input: clean }).then(
      (result) => setRun({ state: 'ok', result }),
      (error: unknown) =>
        setRun({ state: 'error', message: errorText(error, SANDBOX.failed) })
    );
  };

  // Ctrl/⌘+Enter: 시험 (듣기는 한 번만 걸고, 늘 지금의 execute 를 부른다)
  const executeRef = useRef(execute);
  executeRef.current = execute;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        executeRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const header = (
    <TabHeader
      title={SANDBOX.title}
      badges={<Tag>{SANDBOX.nothingSent}</Tag>}
      description={SANDBOX.description}
    />
  );

  if (bot === null)
    return (
      <section className="dj-stack" aria-label={SANDBOX.title}>
        {header}
        <SkelGroup>
          <SkelCard lines={6} />
        </SkelGroup>
      </section>
    );

  if (bot.state !== 'running') {
    const startBot = () => {
      setStarting(true);
      hostsChecked()
        .then((ok) => (ok ? client.call('bot.start', { projectId }) : null))
        .then(
          (status) => {
            setStarting(false);
            if (status) setBot(status);
          },
          (error: unknown) => {
            setStarting(false);
            setRun({
              state: 'error',
              message: errorText(error, SANDBOX.failed),
            });
          }
        );
    };
    return (
      <section className="dj-stack" aria-label={SANDBOX.title}>
        {header}
        {bot.state === 'crashed' ? (
          <ErrorBlock
            title={SANDBOX.botCrashed}
            message={bot.lastError ?? ''}
            extra={
              <Button onClick={() => navigate('logs')}>
                <span>{SANDBOX.viewLogs}</span>
              </Button>
            }
          />
        ) : null}
        {run.state === 'error' ? (
          <ErrorBlock title={SANDBOX.failed} message={run.message} />
        ) : null}
        <div className="dj-card">
          <SettingEmpty
            title={SANDBOX.botOffTitle}
            description={SANDBOX.botOffDescription}
            action={
              <Button
                variant="ink"
                disabled={starting}
                aria-busy={starting || undefined}
                onClick={startBot}
              >
                <span>{SANDBOX.botStart}</span>
              </Button>
            }
          />
        </div>
      </section>
    );
  }

  const studioFeatures =
    features.loaded.state === 'ok'
      ? features.loaded.data.features.filter((row) => row.origin === 'studio')
      : [];
  const nameOf = (id: string) =>
    studioFeatures.find((row) => row.id === id)?.name ?? id;
  const roomOf = (id: string) =>
    iris.rooms.find((room) => room.id === id)?.name ?? ROOMS.unknownRoom(id);
  const testRooms = project.bot.testRoomIds.map((id) => ({
    id,
    name: roomOf(id),
  }));
  const firstText =
    run.state === 'ok'
      ? (run.result.sends.find((send) => send.kind === 'text')?.body ?? '')
      : '';

  return (
    <section className="dj-stack" aria-label={SANDBOX.title}>
      {header}
      <div className="dj-split">
        <SettingSection title={SANDBOX.inputTitle}>
          <InputForm
            input={input}
            onChange={setInput}
            rooms={iris.rooms}
            profileId={iris.profileId}
          />
          <SettingRow title={SANDBOX.schedule} layout="block">
            <SelectField
              label={SANDBOX.schedule}
              hideLabel
              value={input.runScheduleOf ?? ''}
              options={[
                { value: '', label: SANDBOX.scheduleNone },
                ...studioFeatures.map((row) => ({
                  value: row.id,
                  label: `${row.name} (${row.triggerLabel})`,
                })),
              ]}
              onChange={(event) => {
                const rest = omit(input, 'runScheduleOf');
                const value = event.target.value;
                setInput(
                  value === '' ? rest : { ...rest, runScheduleOf: value }
                );
              }}
            />
          </SettingRow>
          <div className="dj-pad">
            <div className="dj-row">
              <Button
                variant="ink"
                disabled={run.state === 'running' || input.roomId === ''}
                aria-busy={run.state === 'running' || undefined}
                onClick={execute}
              >
                <span>
                  {run.state === 'running' ? SANDBOX.running : SANDBOX.run}
                </span>
              </Button>
              <span className="dj-hint">{SANDBOX.runHint}</span>
            </div>
          </div>
        </SettingSection>
        <SettingSection title={SANDBOX.resultTitle}>
          <div className="dj-stack dj-pad" aria-live="polite">
            {run.state === 'idle' ? (
              <p className="dj-note">{SANDBOX.idle}</p>
            ) : null}
            {run.state === 'running' ? (
              <p className="dj-inline">
                <Tag role="status">{SANDBOX.running}</Tag>
              </p>
            ) : null}
            {run.state === 'error' ? (
              <ErrorBlock title={SANDBOX.failed} message={run.message} />
            ) : null}
            {run.state === 'ok' ? (
              <ResultView result={run.result} nameOf={nameOf} roomOf={roomOf} />
            ) : null}
            {testRooms.length === 0 ? (
              <p className="dj-hint">{SANDBOX.noTestRooms}</p>
            ) : (
              <div className="dj-row">
                <Button onClick={() => setSending(true)}>
                  <span>{SANDBOX.testSend}</span>
                </Button>
              </div>
            )}
          </div>
        </SettingSection>
      </div>
      {sending ? (
        <TestSendDialog
          rooms={testRooms}
          initialText={firstText}
          onClose={() => setSending(false)}
        />
      ) : null}
    </section>
  );
}

function InputForm({
  input,
  onChange,
  rooms,
  profileId,
}: {
  input: Input;
  onChange: (input: Input) => void;
  rooms: readonly { id: string; name: string }[];
  profileId: string | undefined;
}) {
  const { client } = useStudio();
  const [members, setMembers] = useState<
    { userId: string; nickname: string }[]
  >([]);
  const [recent, setRecent] = useState<
    | { state: 'closed' }
    | { state: 'loading' }
    | { state: 'ok'; messages: Message[] }
    | { state: 'error' }
  >({ state: 'closed' });

  useEffect(() => {
    setMembers([]);
    if (profileId === undefined || input.roomId === '') return;
    let current = true;
    client.call('iris.members', { profileId, roomId: input.roomId }).then(
      (result) => {
        if (current) setMembers(result.members);
      },
      () => {}
    );
    return () => {
      current = false;
    };
  }, [client, profileId, input.roomId]);

  const loadRecent = () => {
    setRecent({ state: 'loading' });
    client
      .call('iris.recentMessages', {
        profileId: profileId as string,
        roomId: input.roomId,
        limit: 20,
      })
      .then(
        (result) => setRecent({ state: 'ok', messages: result.messages }),
        () => setRecent({ state: 'error' })
      );
  };

  return (
    <>
      <SettingRow title={SANDBOX.room} layout="stack">
        {rooms.length > 0 ? (
          <SelectField
            label={SANDBOX.room}
            hideLabel
            value={input.roomId}
            options={rooms.map((room) => ({
              value: room.id,
              label: room.name,
            }))}
            onChange={(event) => {
              const room = rooms.find((r) => r.id === event.target.value) as {
                id: string;
                name: string;
              };
              onChange({ ...input, roomId: room.id, roomName: room.name });
              setRecent({ state: 'closed' });
            }}
          />
        ) : (
          <TextField
            label={SANDBOX.roomManual}
            hideLabel
            mono
            inputMode="numeric"
            placeholder={SANDBOX.roomManual}
            value={input.roomId}
            hint={ROOMS.manualHint}
            onChange={(event) => {
              const roomId = event.target.value.replace(/[^0-9-]/g, '');
              onChange({
                ...input,
                roomId,
                roomName: ROOMS.unknownRoom(roomId),
              });
            }}
          />
        )}
      </SettingRow>
      <SettingRow title={SANDBOX.sender} layout="block">
        <div className="dj-row">
          {members.length > 0 ? (
            <SelectField
              label={SANDBOX.sender}
              hideLabel
              value={input.senderId}
              options={[
                ...(members.some((m) => m.userId === input.senderId)
                  ? []
                  : [{ value: input.senderId, label: input.senderName }]),
                ...members.map((m) => ({ value: m.userId, label: m.nickname })),
              ]}
              onChange={(event) => {
                const member = members.find(
                  (m) => m.userId === event.target.value
                ) as {
                  userId: string;
                  nickname: string;
                };
                onChange({
                  ...input,
                  senderId: member.userId,
                  senderName: member.nickname,
                });
              }}
            />
          ) : null}
          <TextField
            label={SANDBOX.senderManual}
            value={input.senderName}
            onChange={(event) =>
              onChange({ ...input, senderName: event.target.value })
            }
          />
        </div>
      </SettingRow>
      <SettingRow title={SANDBOX.role} layout="block">
        <SettingSegment
          label={SANDBOX.role}
          value={input.senderRole}
          options={ROLES.map((role) => ({
            value: role,
            label: SENDER_ROLE_LABEL[role],
          }))}
          onChange={(senderRole) => onChange({ ...input, senderRole })}
        />
      </SettingRow>
      <SettingRow title={SANDBOX.kind} layout="block">
        <SettingSegment
          label={SANDBOX.kind}
          value={input.kind}
          options={KINDS.map((kind) => ({
            value: kind,
            label: KIND_LABEL[kind],
          }))}
          onChange={(kind) => onChange({ ...input, kind })}
        />
      </SettingRow>
      {input.kind === 'message' ? (
        <SettingRow title={SANDBOX.text} layout="block">
          <div className="dj-stack">
            <TextAreaField
              label={SANDBOX.text}
              hideLabel
              rows={3}
              maxLength={4000}
              placeholder={SANDBOX.textPlaceholder}
              value={input.text as string}
              onChange={(event) =>
                onChange({ ...input, text: event.target.value })
              }
            />
            <div className="dj-row">
              <Button
                disabled={profileId === undefined || input.roomId === ''}
                onClick={loadRecent}
              >
                <span>{SANDBOX.recent}</span>
              </Button>
            </div>
            {recent.state === 'loading' ? (
              <SkelGroup>
                <SkelCard lines={3} />
              </SkelGroup>
            ) : null}
            {recent.state === 'error' ? (
              <p className="dj-error">{SANDBOX.recentFailed}</p>
            ) : null}
            {recent.state === 'ok' ? (
              <div
                className="dj-stack"
                role="group"
                aria-label={SANDBOX.recentTitle}
              >
                <Kicker>{SANDBOX.recentTitle}</Kicker>
                {recent.messages.length === 0 ? (
                  <p className="dj-note">{SANDBOX.recentEmpty}</p>
                ) : null}
                {recent.messages.map((message) => (
                  <button
                    key={message.id}
                    type="button"
                    className="dj-btn dj-btn-line dj-btn-sm"
                    aria-label={SANDBOX.recentPick(message.senderName)}
                    onClick={() => {
                      onChange({
                        ...input,
                        kind: 'message',
                        senderId: message.senderId,
                        senderName: message.senderName,
                        text: message.text,
                      });
                      setRecent({ state: 'closed' });
                    }}
                  >
                    <span>
                      {message.senderName}: {message.text}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </SettingRow>
      ) : null}
    </>
  );
}

function ResultView({
  result,
  nameOf,
  roomOf,
}: {
  result: SandboxResult;
  nameOf: (id: string) => string;
  roomOf: (id: string) => string;
}) {
  const codeRan = result.trace.some(
    (step) => step.at.endsWith(':code') && step.outcome !== 'skipped'
  );
  return (
    <>
      <div className="dj-stack">
        <Kicker>{SANDBOX.matched}</Kicker>
        {result.matched.length === 0 ? (
          <p className="dj-note">{SANDBOX.matchedNone}</p>
        ) : (
          <p className="dj-row">
            {result.matched.map((id) => (
              <Tag key={id}>{nameOf(id)}</Tag>
            ))}
          </p>
        )}
        {codeRan ? (
          <p className="dj-inline">
            <Tag tone="warn">{SANDBOX.codeRan}</Tag>
          </p>
        ) : null}
      </div>
      <Table
        caption={SANDBOX.caption}
        rows={result.trace.map((step, index) => ({ ...step, index }))}
        rowKey={(step) => String(step.index)}
        columns={[
          {
            key: 'at',
            header: SANDBOX.colAt,
            render: (step) =>
              result.matched.length > 1
                ? `${nameOf(step.featureId)} · ${traceLabel(step.at)}`
                : traceLabel(step.at),
          },
          {
            key: 'outcome',
            header: SANDBOX.colOutcome,
            render: (step) => (
              <Tag tone={OUTCOME[step.outcome].tone}>
                {OUTCOME[step.outcome].text}
              </Tag>
            ),
          },
          {
            key: 'ms',
            header: SANDBOX.colMs,
            numeric: true,
            render: (step) =>
              step.ms === undefined ? COMMON.dash : `${step.ms}ms`,
          },
          {
            key: 'note',
            header: SANDBOX.colNote,
            render: (step) => step.note ?? '',
          },
        ]}
      />
      <div className="dj-stack">
        <Kicker>{SANDBOX.sends}</Kicker>
        {result.sends.length === 0 ? (
          <p className="dj-note">{SANDBOX.sendsNone}</p>
        ) : null}
        {result.sends.map((send, index) => {
          const room = roomOf(send.roomId);
          const card = send.card ?? { templateId: 0, args: {} };
          return (
            <div key={index} className="dj-card-muted dj-pad">
              <span className="dj-mono">
                {send.kind === 'kakaolink'
                  ? SANDBOX.sendCard(card.templateId, room)
                  : send.kind === 'image'
                    ? SANDBOX.sendImage(room)
                    : SANDBOX.sendText(room)}
              </span>
              {send.kind === 'kakaolink' ? (
                <p className="dj-mono">
                  {Object.entries(card.args)
                    .map(([name, value]) => `${name} ${String(value)}`)
                    .join(' · ')}
                </p>
              ) : null}
              <p className="dj-note">{send.body}</p>
            </div>
          );
        })}
      </div>
      {result.codeHandlersRan ? null : (
        <p className="dj-hint">{SANDBOX.codeNotIncluded}</p>
      )}
    </>
  );
}
