// "동작" 구획: 블록 줄(위에서 아래로). 동작 종류마다의 입력 (docs/STUDIO.md 화면 5 의 표).
// 직접 고친 기능이면 동작의 종류 · 순서 · 결과 이름 · 코드 함수(구조)는 잠그고, 문구 · 주소 같은 값(내용)만 바꾼다.
import {
  CONDITION_OPS,
  STEP_TYPES,
  type Condition,
  type Feature,
  type HttpStep,
  type LeafStep,
  type Step,
  type StepType,
} from '@iris-box/studio-core';
import { Button, Kicker } from '@iris-box/ui';
import {
  BlockRow,
  SelectField,
  SettingSection,
  SettingSegment,
  TextField,
} from '@iris-box/ui/components';
import { useState } from 'react';
import { ToneTag } from '../../icons.tsx';
import { HOSTS, OP_LABEL, ROOMS, SECTION, STEP, STEP_LABEL } from '../copy.ts';
import { issuesUnder, moveItem, newStep, type Issue, omit } from './draft.ts';
import { HttpBodyField } from './HttpBody.tsx';
import {
  IssueList,
  NumberField,
  PairsEditor,
  TemplateSelect,
} from './inputs.tsx';

export interface StepContext {
  templateKeys: readonly string[];
  /** 프로젝트에 등록한 비밀값 이름 */
  secrets: readonly string[];
  /** 고를 수 있는 방 (Iris 의 최근 방 + 방별 설정의 방) */
  rooms: readonly { id: string; name: string }[];
  issues: readonly Issue[];
  locked: boolean;
  /** 코드 함수 파일을 편집기로 연다 */
  onOpenFile: (file: string) => void;
  /** 프로젝트의 허용 주소 수 (HTTP 단계에 보인다) */
  allowedHosts: number;
  /** 허용 주소 고치기를 연다 */
  onEditHosts: () => void;
}

export function StepsEditor({
  feature,
  onChange,
  context,
}: {
  feature: Feature;
  onChange: (feature: Feature) => void;
  context: StepContext;
}) {
  const [adding, setAdding] = useState<StepType>('reply');
  const steps = feature.steps;
  const setSteps = (next: Step[]) => onChange({ ...feature, steps: next });
  const { locked } = context;
  return (
    <SettingSection title={SECTION.steps}>
      <ol className="dj-block-list dj-pad">
        {steps.length === 0 ? <li className="dj-error">{STEP.empty}</li> : null}
        {steps.map((step, index) => {
          const path = `/steps/${index}`;
          const blockIssues = issuesUnder(context.issues, path);
          return (
            <li key={index}>
              <BlockRow
                index={index + 1}
                title={STEP_LABEL[step.type]}
                invalid={blockIssues.some((i) => i.severity === 'error')}
                actions={
                  locked ? undefined : (
                    <>
                      <Button
                        size="sm"
                        aria-label={STEP.moveUp(index + 1)}
                        disabled={index === 0}
                        onClick={() =>
                          setSteps(moveItem(steps, index, index - 1))
                        }
                      >
                        <span>↑</span>
                      </Button>
                      <Button
                        size="sm"
                        aria-label={STEP.moveDown(index + 1)}
                        disabled={index === steps.length - 1}
                        onClick={() =>
                          setSteps(moveItem(steps, index, index + 1))
                        }
                      >
                        <span>↓</span>
                      </Button>
                      <Button
                        size="sm"
                        aria-label={STEP.remove(index + 1)}
                        onClick={() =>
                          setSteps(steps.filter((_, i) => i !== index))
                        }
                      >
                        <span>×</span>
                      </Button>
                    </>
                  )
                }
              >
                <StepFields
                  step={step}
                  path={path}
                  feature={feature}
                  context={context}
                  onChange={(next, templates) =>
                    onChange({
                      ...feature,
                      templates: templates ?? feature.templates,
                      steps: steps.map((s, i) => (i === index ? next : s)),
                    })
                  }
                />
              </BlockRow>
            </li>
          );
        })}
      </ol>
      {locked ? null : (
        <div className="dj-row">
          <SelectField
            label={STEP.addKind}
            hideLabel
            value={adding}
            options={STEP_TYPES.map((type) => ({
              value: type,
              label: STEP_LABEL[type],
            }))}
            onChange={(event) => setAdding(event.target.value as StepType)}
          />
          <Button
            onClick={() => {
              const { step, templates } = newStep(adding, feature);
              onChange({ ...feature, templates, steps: [...steps, step] });
            }}
          >
            <span>+ {STEP.add}</span>
          </Button>
        </div>
      )}
    </SettingSection>
  );
}

/** 문구 고르기에서 "없음"을 고르면 빈 키 (검증이 F001 로 알려 준다) */
const orEmpty = (key: string | undefined) => key ?? '';

type ChangeStep<S> = (step: S, templates?: Record<string, string>) => void;

function StepFields({
  step,
  path,
  feature,
  context,
  onChange,
}: {
  step: Step | LeafStep;
  path: string;
  feature: Feature;
  context: StepContext;
  onChange: ChangeStep<Step>;
}) {
  // 입력 칸 아래에 보인 고칠 곳은 블록 아래 목록에서 뺀다 (같은 글이 두 번 나오지 않게)
  const shown = new Set<Issue>();
  const at = (sub: string) => {
    const found = issuesUnder(context.issues, `${path}${sub}`);
    found.forEach((issue) => shown.add(issue));
    return found.length === 0
      ? undefined
      : found.map((i) => i.message).join(' ');
  };
  const keys = context.templateKeys;
  const fields = fieldsFor();
  return (
    <>
      {fields}
      <IssueList
        issues={issuesUnder(context.issues, path).filter((i) => !shown.has(i))}
      />
    </>
  );

  function fieldsFor() {
    switch (step.type) {
      case 'reply':
        return (
          <>
            <TemplateSelect
              label={STEP.template}
              keys={keys}
              value={step.template}
              error={at('/template')}
              onChange={(template) =>
                onChange({ ...step, template: orEmpty(template) })
              }
            />
            <TextField
              label={STEP.imageUrl}
              mono
              value={step.imageUrl ?? ''}
              hint={STEP.imageUrlHint}
              error={at('/imageUrl')}
              onChange={(event) => {
                const rest = omit(step, 'imageUrl');
                const value = event.target.value;
                onChange(value === '' ? rest : { ...rest, imageUrl: value });
              }}
            />
          </>
        );
      case 'send':
        return (
          <>
            <SettingSegment
              label={STEP.target}
              value={step.to.kind}
              options={[
                { value: 'scopeRooms', label: STEP.targetScope },
                { value: 'adminRoom', label: STEP.targetAdmin },
                { value: 'room', label: STEP.targetRoom },
              ]}
              onChange={(kind) =>
                onChange({
                  ...step,
                  to:
                    kind === 'room'
                      ? { kind, roomId: context.rooms[0]?.id ?? '' }
                      : { kind },
                })
              }
            />
            {step.to.kind === 'room' ? (
              <RoomSelect
                value={step.to.roomId}
                rooms={context.rooms}
                error={at('/to')}
                onChange={(roomId) =>
                  onChange({ ...step, to: { kind: 'room', roomId } })
                }
              />
            ) : null}
            <TemplateSelect
              label={STEP.template}
              keys={keys}
              value={step.template}
              error={at('/template')}
              onChange={(template) =>
                onChange({ ...step, template: orEmpty(template) })
              }
            />
          </>
        );
      case 'kakaolink':
        return (
          <>
            <NumberField
              label={STEP.templateId}
              hint={STEP.templateIdHint}
              value={step.templateId}
              error={at('/templateId')}
              onChange={(templateId) => onChange({ ...step, templateId })}
            />
            <div className="dj-stack" role="group" aria-label={STEP.cardArgs}>
              <span className="dj-label">{STEP.cardArgs}</span>
              <PairsEditor
                what={STEP.cardArgs}
                pairs={step.args}
                nameLabel={STEP.argName}
                valueLabel={STEP.argValue}
                onChange={(args) => onChange({ ...step, args })}
              />
            </div>
            <TemplateSelect
              label={STEP.fallback}
              hint={STEP.fallbackHint}
              keys={keys}
              value={step.fallback}
              error={at('/fallback')}
              onChange={(fallback) =>
                onChange({ ...step, fallback: orEmpty(fallback) })
              }
            />
          </>
        );
      case 'http':
        return httpFields({ step, at, context, onChange });
      case 'code':
        return (
          <>
            <p className="dj-inline">
              <ToneTag tone="warn" text={STEP_LABEL.code} />
              <span className="dj-note">{STEP.codeWarn}</span>
            </p>
            <div className="dj-row">
              <TextField
                label={STEP.codeRef}
                mono
                value={step.ref}
                disabled={context.locked}
                hint={STEP.codeRefHint}
                error={at('/ref')}
                onChange={(event) =>
                  onChange({ ...step, ref: event.target.value })
                }
              />
              <Button
                onClick={() =>
                  context.onOpenFile(step.ref.split('#')[0] as string)
                }
              >
                <span>{STEP.openCode}</span>
              </Button>
            </div>
            <TextField
              label={STEP.output}
              mono
              value={step.output ?? ''}
              disabled={context.locked}
              hint={STEP.outputHint}
              error={at('/output')}
              onChange={(event) => {
                const rest = omit(step, 'output');
                const value = event.target.value;
                onChange(value === '' ? rest : { ...rest, output: value });
              }}
            />
            <TemplateSelect
              label={STEP.onError}
              keys={keys}
              value={step.onError}
              error={at('/onError')}
              onChange={(onError) =>
                onChange({ ...step, onError: orEmpty(onError) })
              }
            />
          </>
        );
      case 'branch':
        // 안쪽 동작의 고칠 곳은 그 블록이 보인다
        for (const issue of issuesUnder(context.issues, path))
          if (
            /^\/(cases\/\d+\/do|otherwise)\/\d+/.test(
              issue.path.slice(path.length)
            )
          )
            shown.add(issue);
        return (
          <div className="dj-stack">
            {step.cases.map((c, i) => (
              <div
                key={i}
                className="dj-card dj-pad"
                role="group"
                aria-label={STEP.branchWhen(i + 1)}
              >
                <Kicker>{STEP.branchWhen(i + 1)}</Kicker>
                {conditionFields({
                  condition: c.when,
                  at: (sub) => at(`/cases/${i}/when${sub}`),
                  onChange: (when) =>
                    onChange({
                      ...step,
                      cases: step.cases.map((x, j) =>
                        j === i ? { ...x, when } : x
                      ),
                    }),
                })}
                <LeafList
                  label={STEP.branchDo}
                  steps={c.do}
                  path={`${path}/cases/${i}/do`}
                  feature={feature}
                  context={context}
                  onChange={(list, templates) =>
                    onChange(
                      {
                        ...step,
                        cases: step.cases.map((x, j) =>
                          j === i ? { ...x, do: list } : x
                        ),
                      },
                      templates
                    )
                  }
                />
                {context.locked ? null : (
                  <div className="dj-row">
                    <Button
                      disabled={step.cases.length === 1}
                      onClick={() =>
                        onChange({
                          ...step,
                          cases: step.cases.filter((_, j) => j !== i),
                        })
                      }
                    >
                      <span>{STEP.branchRemoveCase(i + 1)}</span>
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {context.locked ? null : (
              <div className="dj-row">
                <Button
                  onClick={() => {
                    const { step: reply, templates } = newStep(
                      'reply',
                      feature
                    );
                    onChange(
                      {
                        ...step,
                        cases: [
                          ...step.cases,
                          {
                            when: { left: '{args}', op: 'empty' },
                            do: [reply as LeafStep],
                          },
                        ],
                      },
                      templates
                    );
                  }}
                >
                  <span>{STEP.addCase}</span>
                </Button>
              </div>
            )}
            <div className="dj-card dj-pad">
              <Kicker>{STEP.branchOtherwise}</Kicker>
              <LeafList
                label={STEP.branchOtherwise}
                steps={step.otherwise ?? []}
                path={`${path}/otherwise`}
                feature={feature}
                context={context}
                onChange={(list, templates) => {
                  const rest = omit(step, 'otherwise');
                  onChange(
                    list.length === 0 ? rest : { ...rest, otherwise: list },
                    templates
                  );
                }}
              />
            </div>
          </div>
        );
      default:
        return <p className="dj-note">{STEP.stopNote}</p>;
    }
  }
}

/** 분기 안의 동작 목록 (분기는 넣을 수 없다) */
function LeafList({
  label,
  steps,
  path,
  feature,
  context,
  onChange,
}: {
  label: string;
  steps: readonly LeafStep[];
  path: string;
  feature: Feature;
  context: StepContext;
  onChange: (steps: LeafStep[], templates?: Record<string, string>) => void;
}) {
  const [adding, setAdding] = useState<Exclude<StepType, 'branch'>>('reply');
  return (
    <div className="dj-stack" role="group" aria-label={label}>
      {steps.map((step, index) => (
        <BlockRow
          key={index}
          index={index + 1}
          title={STEP_LABEL[step.type]}
          actions={
            context.locked ? undefined : (
              <Button
                size="sm"
                aria-label={`${label} ${STEP.remove(index + 1)}`}
                onClick={() => onChange(steps.filter((_, i) => i !== index))}
              >
                <span>×</span>
              </Button>
            )
          }
        >
          <StepFields
            step={step}
            path={`${path}/${index}`}
            feature={feature}
            context={context}
            onChange={(next, templates) =>
              onChange(
                steps.map((s, i) => (i === index ? (next as LeafStep) : s)),
                templates
              )
            }
          />
        </BlockRow>
      ))}
      {context.locked ? null : (
        <div className="dj-row">
          <SelectField
            label={`${label} ${STEP.addKind}`}
            hideLabel
            value={adding}
            options={STEP_TYPES.filter((t) => t !== 'branch').map((type) => ({
              value: type,
              label: STEP_LABEL[type],
            }))}
            onChange={(event) =>
              setAdding(event.target.value as Exclude<StepType, 'branch'>)
            }
          />
          <Button
            onClick={() => {
              const { step, templates } = newStep(adding, feature);
              onChange([...steps, step as LeafStep], templates);
            }}
          >
            <span>
              + {label} {STEP.add}
            </span>
          </Button>
        </div>
      )}
    </div>
  );
}

/** 함수로 부른다 (httpFields 와 같은 이유) */
function conditionFields({
  condition,
  at,
  onChange,
}: {
  condition: Condition;
  at: (sub: string) => string | undefined;
  onChange: (condition: Condition) => void;
}) {
  const noRight = condition.op === 'empty' || condition.op === 'notEmpty';
  return (
    <div className="dj-row">
      <TextField
        label={STEP.branchLeft}
        mono
        value={condition.left}
        error={at('/left')}
        onChange={(event) =>
          onChange({ ...condition, left: event.target.value })
        }
      />
      <SelectField
        label={STEP.branchOp}
        value={condition.op}
        options={CONDITION_OPS.map((op) => ({
          value: op,
          label: OP_LABEL[op],
        }))}
        onChange={(event) => {
          const op = event.target.value as Condition['op'];
          const { right, ...rest } = condition;
          onChange(
            op === 'empty' || op === 'notEmpty'
              ? { ...rest, op }
              : { ...rest, op, right: right ?? '' }
          );
        }}
      />
      {noRight ? null : (
        <TextField
          label={STEP.branchRight}
          mono
          value={String(condition.right ?? '')}
          error={at('/right')}
          onChange={(event) =>
            onChange({ ...condition, right: event.target.value })
          }
        />
      )}
    </div>
  );
}

function RoomSelect({
  value,
  rooms,
  onChange,
  error,
}: {
  value: string;
  rooms: readonly { id: string; name: string }[];
  onChange: (roomId: string) => void;
  error: string | undefined;
}) {
  const options = rooms.map((room) => ({
    value: room.id,
    label: `${room.name} (${room.id})`,
  }));
  if (!rooms.some((room) => room.id === value))
    options.unshift({ value, label: value === '' ? '—' : value });
  return (
    <div className="dj-row">
      <SelectField
        label={STEP.targetRoomId}
        mono
        value={value}
        options={options}
        error={error}
        onChange={(event) => onChange(event.target.value)}
      />
      <TextField
        label={STEP.targetRoomManual}
        mono
        inputMode="numeric"
        value={value}
        hint={ROOMS.manualHint}
        onChange={(event) =>
          onChange(event.target.value.replace(/[^0-9-]/g, ''))
        }
      />
    </div>
  );
}

/** 컴포넌트가 아니라 함수로 부른다 — 같은 렌더에서 at() 이 불려야 블록 아래 목록에서 뺄 수 있다 */
function httpFields({
  step,
  at,
  context,
  onChange,
}: {
  step: HttpStep;
  at: (sub: string) => string | undefined;
  context: StepContext;
  onChange: ChangeStep<Step>;
}) {
  const headers = step.headers ?? {};
  const headerEntries = Object.entries(headers);
  const setHeaders = (next: NonNullable<HttpStep['headers']>) => {
    const rest = omit(step, 'headers');
    onChange(
      Object.keys(next).length === 0 ? rest : { ...rest, headers: next }
    );
  };
  return (
    <>
      <SettingSegment
        label={STEP.method}
        value={step.method}
        options={[
          { value: 'GET', label: 'GET' },
          { value: 'POST', label: 'POST' },
        ]}
        onChange={(method) => {
          const rest = omit(step, 'body');
          onChange(
            method === 'GET' ? { ...rest, method } : { ...step, method }
          );
        }}
      />
      <TextField
        label={STEP.url}
        mono
        value={step.url}
        hint={STEP.urlHint}
        error={at('/url')}
        onChange={(event) => onChange({ ...step, url: event.target.value })}
      />
      <div className="dj-row">
        <span className="dj-hint">{HOSTS.summary(context.allowedHosts)}</span>
        <Button size="sm" onClick={context.onEditHosts}>
          <span>{HOSTS.open}</span>
        </Button>
      </div>
      <div className="dj-stack" role="group" aria-label={STEP.query}>
        <span className="dj-label">{STEP.query}</span>
        <PairsEditor
          what={STEP.query}
          pairs={step.query ?? {}}
          onChange={(query) => {
            const rest = omit(step, 'query');
            onChange(
              Object.keys(query).length === 0 ? rest : { ...rest, query }
            );
          }}
        />
      </div>
      <div className="dj-stack" role="group" aria-label={STEP.headers}>
        <span className="dj-label">{STEP.headers}</span>
        {headerEntries.map(([name, value], index) => {
          const secret = typeof value !== 'string';
          return (
            <div key={index} className="dj-row">
              <TextField
                label={`${STEP.headers} ${index + 1} ${STEP.rowName}`}
                mono
                value={name}
                onChange={(event) =>
                  setHeaders(
                    Object.fromEntries(
                      headerEntries.map(([n, v]) => [
                        n === name ? event.target.value : n,
                        v,
                      ])
                    )
                  )
                }
              />
              <SelectField
                label={`${STEP.headers} ${index + 1} ${STEP.rowKind}`}
                value={secret ? 'secret' : 'text'}
                options={[
                  { value: 'text', label: STEP.rowKindText },
                  {
                    value: 'secret',
                    label: STEP.rowKindSecret,
                    disabled: context.secrets.length === 0,
                  },
                ]}
                onChange={(event) =>
                  setHeaders({
                    ...headers,
                    [name]:
                      event.target.value === 'secret'
                        ? { secret: context.secrets[0] as string }
                        : '',
                  })
                }
              />
              {secret ? (
                <SelectField
                  label={`${STEP.headers} ${index + 1} ${STEP.rowSecret}`}
                  mono
                  value={value.secret}
                  options={context.secrets.map((s) => ({ value: s, label: s }))}
                  error={at(`/headers/${name}`)}
                  onChange={(event) =>
                    setHeaders({
                      ...headers,
                      [name]: { secret: event.target.value },
                    })
                  }
                />
              ) : (
                <TextField
                  label={`${STEP.headers} ${index + 1} ${STEP.rowValue}`}
                  value={value}
                  onChange={(event) =>
                    setHeaders({ ...headers, [name]: event.target.value })
                  }
                />
              )}
              <Button
                aria-label={STEP.rowRemove(STEP.headers, name)}
                onClick={() =>
                  setHeaders(
                    Object.fromEntries(
                      headerEntries.filter(([n]) => n !== name)
                    )
                  )
                }
              >
                <span>×</span>
              </Button>
            </div>
          );
        })}
        {context.secrets.length === 0 ? (
          <p className="dj-hint">{STEP.noSecrets}</p>
        ) : null}
        <div className="dj-row">
          <Button
            onClick={() => {
              let n = headerEntries.length + 1;
              while (`X-Header-${n}` in headers) n += 1;
              setHeaders({ ...headers, [`X-Header-${n}`]: '' });
            }}
          >
            <span>{STEP.rowAdd(STEP.headers)}</span>
          </Button>
        </div>
      </div>
      {step.method === 'POST' ? (
        <HttpBodyField
          value={step.body ?? ''}
          error={at('/body')}
          onChange={(body) => {
            const rest = omit(step, 'body');
            onChange(body === '' ? rest : { ...rest, body });
          }}
        />
      ) : null}
      <div className="dj-row">
        <NumberField
          label={STEP.timeout}
          value={step.timeoutMs}
          error={at('/timeoutMs')}
          onChange={(timeoutMs) => onChange({ ...step, timeoutMs })}
        />
        <TextField
          label={STEP.output}
          mono
          value={step.output}
          disabled={context.locked}
          hint={STEP.outputHint}
          error={at('/output')}
          onChange={(event) =>
            onChange({ ...step, output: event.target.value })
          }
        />
      </div>
      <TemplateSelect
        label={STEP.onError}
        keys={context.templateKeys}
        value={step.onError}
        error={at('/onError')}
        onChange={(onError) => onChange({ ...step, onError: orEmpty(onError) })}
      />
    </>
  );
}
