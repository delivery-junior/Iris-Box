// "언제" 구획: 트리거 종류와 종류마다의 입력 (docs/STUDIO.md 화면 5 의 표).
import {
  TRIGGER_TYPES,
  KEYWORD_MATCHES,
  type Trigger,
  type ScheduleTrigger,
  type ScheduleWhen,
} from '@iris-box/studio-core';
import { Button } from '@iris-box/ui';
import {
  Checkbox,
  SettingRow,
  SettingSection,
  SettingSegment,
  TextField,
  ToggleSwitch,
} from '@iris-box/ui/components';
import { SECTION, TRIGGER, TRIGGER_LABEL, WEEKDAYS } from '../copy.ts';
import { issuesUnder, newTrigger, newWhen, type Issue, omit } from './draft.ts';
import { ChipsInput, IssueList, NumberField } from './inputs.tsx';

const MATCH_LABEL = {
  exact: TRIGGER.matchExact,
  startsWith: TRIGGER.matchStartsWith,
  contains: TRIGGER.matchContains,
  regex: TRIGGER.matchRegex,
} as const;

/** 한 경로의 고칠 곳 글 (입력 칸 바로 아래에 보인다) */
function messageAt(issues: readonly Issue[], path: string): string | undefined {
  const found = issuesUnder(issues, path);
  return found.length === 0 ? undefined : found.map((i) => i.message).join(' ');
}

export function TriggerEditor({
  trigger,
  onChange,
  issues,
  projectPrefix,
  projectTimezone,
  systemEvents,
  locked,
}: {
  trigger: Trigger;
  onChange: (trigger: Trigger) => void;
  issues: readonly Issue[];
  projectPrefix: string;
  projectTimezone: string;
  /** 연결한 Iris 의 시스템 이벤트가 꺼져 있으면 false */
  systemEvents: boolean | undefined;
  /** 직접 고친 기능: 구조(종류 · 명령 이름 · 접두사 · 인자)는 잠근다 */
  locked: boolean;
}) {
  const at = (path: string) => messageAt(issues, `/trigger${path}`);
  return (
    <SettingSection title={SECTION.when}>
      <SettingRow title={TRIGGER.type} layout="block">
        {locked ? (
          <span className="dj-mono">{TRIGGER_LABEL[trigger.type]}</span>
        ) : (
          <SettingSegment
            label={TRIGGER.type}
            value={trigger.type}
            options={TRIGGER_TYPES.map((type) => ({
              value: type,
              label: TRIGGER_LABEL[type],
            }))}
            onChange={(type) => {
              if (type !== trigger.type) onChange(newTrigger(type));
            }}
          />
        )}
      </SettingRow>
      {trigger.type === 'command' ? (
        <>
          <SettingRow
            title={TRIGGER.names}
            description={TRIGGER.namesHint}
            layout="block"
          >
            <ChipsInput
              label={TRIGGER.names}
              values={trigger.names}
              addLabel={TRIGGER.nameAdd}
              disabled={locked}
              error={at('/names')}
              onChange={(names) => onChange({ ...trigger, names })}
            />
          </SettingRow>
          <SettingRow title={TRIGGER.prefix} layout="block">
            <div className="dj-stack">
              <SettingSegment
                label={TRIGGER.prefix}
                value={trigger.prefix === undefined ? 'project' : 'custom'}
                options={[
                  {
                    value: 'project',
                    label: TRIGGER.prefixDefault(projectPrefix),
                  },
                  { value: 'custom', label: TRIGGER.prefixCustom },
                ]}
                onChange={(mode) => {
                  if (locked) return;
                  const rest = omit(trigger, 'prefix');
                  onChange(
                    mode === 'project'
                      ? rest
                      : { ...rest, prefix: projectPrefix }
                  );
                }}
              />
              {trigger.prefix !== undefined ? (
                <TextField
                  label={TRIGGER.prefixValue}
                  mono
                  value={trigger.prefix}
                  disabled={locked}
                  error={at('/prefix')}
                  onChange={(event) =>
                    onChange({ ...trigger, prefix: event.target.value })
                  }
                />
              ) : null}
            </div>
          </SettingRow>
          <SettingRow title={TRIGGER.args} layout="block">
            <SettingSegment
              label={TRIGGER.args}
              value={trigger.args}
              options={[
                { value: 'none', label: TRIGGER.argsNone },
                { value: 'optional', label: TRIGGER.argsOptional },
                { value: 'required', label: TRIGGER.argsRequired },
              ]}
              onChange={(args) => {
                if (!locked) onChange({ ...trigger, args });
              }}
            />
          </SettingRow>
        </>
      ) : null}
      {trigger.type === 'keyword' ? (
        <>
          <SettingRow title={TRIGGER.match} layout="block">
            <SettingSegment
              label={TRIGGER.match}
              value={trigger.match}
              options={KEYWORD_MATCHES.map((match) => ({
                value: match,
                label: MATCH_LABEL[match],
              }))}
              onChange={(match) => onChange({ ...trigger, match })}
            />
          </SettingRow>
          <SettingRow title={TRIGGER.patterns} layout="block">
            <ChipsInput
              label={TRIGGER.patterns}
              values={trigger.patterns}
              addLabel={TRIGGER.patternAdd}
              error={at('/patterns')}
              onChange={(patterns) => onChange({ ...trigger, patterns })}
            />
          </SettingRow>
          <SettingRow title={TRIGGER.ignoreCase}>
            <ToggleSwitch
              label={TRIGGER.ignoreCase}
              checked={trigger.ignoreCase ?? false}
              onChange={(ignoreCase) => onChange({ ...trigger, ignoreCase })}
            />
          </SettingRow>
        </>
      ) : null}
      {trigger.type === 'join' ? (
        <SettingRow title={TRIGGER_LABEL.join} description={TRIGGER.joinNote} />
      ) : null}
      {trigger.type === 'leave' ? (
        <SettingRow title={TRIGGER.leaveKinds} layout="block">
          <div className="dj-row" role="group" aria-label={TRIGGER.leaveKinds}>
            {(['left', 'kicked'] as const).map((kind) => {
              const kinds = trigger.kinds ?? ['left', 'kicked'];
              const checked = kinds.includes(kind);
              return (
                <Checkbox
                  key={kind}
                  checked={checked}
                  // 하나는 남아야 한다 (둘 다 빼면 "둘 다" 와 뜻이 같아 헷갈린다)
                  disabled={checked && kinds.length === 1}
                  onChange={(on) => {
                    const next = on
                      ? [...kinds, kind]
                      : kinds.filter((k) => k !== kind);
                    const rest = omit(trigger, 'kinds');
                    onChange(
                      next.length === 2 ? rest : { ...rest, kinds: next }
                    );
                  }}
                >
                  {kind === 'left' ? TRIGGER.leaveLeft : TRIGGER.leaveKicked}
                </Checkbox>
              );
            })}
          </div>
        </SettingRow>
      ) : null}
      {(trigger.type === 'join' || trigger.type === 'leave') &&
      systemEvents === false ? (
        <p className="dj-error" role="alert">
          {TRIGGER.systemEventsOff}
        </p>
      ) : null}
      {trigger.type === 'schedule' ? (
        <ScheduleFields
          trigger={trigger}
          onChange={onChange}
          at={at}
          projectTimezone={projectTimezone}
        />
      ) : null}
      <IssueList
        issues={issuesUnder(issues, '/trigger').filter(
          (i) => i.path === '/trigger'
        )}
      />
    </SettingSection>
  );
}

function ScheduleFields({
  trigger,
  onChange,
  at,
  projectTimezone,
}: {
  trigger: ScheduleTrigger;
  onChange: (trigger: Trigger) => void;
  at: (path: string) => string | undefined;
  projectTimezone: string;
}) {
  const when = trigger.when;
  const setWhen = (next: ScheduleWhen) => onChange({ ...trigger, when: next });
  const exclude = trigger.exclude ?? [];
  const setExclude = (next: { from: string; to: string }[]) => {
    const rest = omit(trigger, 'exclude');
    onChange(next.length === 0 ? rest : { ...rest, exclude: next });
  };
  return (
    <>
      <SettingRow title={TRIGGER.when} layout="block">
        <SettingSegment
          label={TRIGGER.when}
          value={when.kind}
          options={[
            { value: 'interval', label: TRIGGER.whenInterval },
            { value: 'daily', label: TRIGGER.whenDaily },
            { value: 'cron', label: TRIGGER.whenCron },
          ]}
          onChange={(kind) => {
            if (kind !== when.kind) setWhen(newWhen(kind));
          }}
        />
      </SettingRow>
      {when.kind === 'interval' ? (
        <>
          <SettingRow title={TRIGGER.minutes} layout="stack">
            <NumberField
              label={TRIGGER.minutes}
              value={when.minutes}
              error={at('/when/minutes')}
              onChange={(minutes) => setWhen({ ...when, minutes })}
            />
          </SettingRow>
          <SettingRow title={TRIGGER.align} description={TRIGGER.alignHint}>
            <ToggleSwitch
              label={TRIGGER.align}
              checked={when.alignToClock}
              onChange={(alignToClock) => setWhen({ ...when, alignToClock })}
            />
          </SettingRow>
        </>
      ) : null}
      {when.kind === 'daily' ? (
        <>
          <SettingRow title={TRIGGER.at} layout="stack">
            <TextField
              label={TRIGGER.at}
              type="time"
              mono
              value={when.at}
              error={at('/when/at')}
              onChange={(event) => setWhen({ ...when, at: event.target.value })}
            />
          </SettingRow>
          <SettingRow
            title={TRIGGER.days}
            description={TRIGGER.daysHint}
            layout="block"
          >
            <div className="dj-row" role="group" aria-label={TRIGGER.days}>
              {WEEKDAYS.map((label, day) => {
                const days = when.days ?? [];
                return (
                  <Checkbox
                    key={label}
                    checked={days.includes(day)}
                    onChange={(on) => {
                      const next = on
                        ? [...days, day].sort((a, b) => a - b)
                        : days.filter((d) => d !== day);
                      const rest = omit(when, 'days');
                      setWhen(
                        next.length === 0 ? rest : { ...rest, days: next }
                      );
                    }}
                  >
                    {label}
                  </Checkbox>
                );
              })}
            </div>
          </SettingRow>
        </>
      ) : null}
      {when.kind === 'cron' ? (
        <SettingRow title={TRIGGER.cron} layout="block">
          <TextField
            label={TRIGGER.cron}
            hideLabel
            mono
            value={when.expression}
            hint={TRIGGER.cronHint}
            error={at('/when/expression')}
            onChange={(event) =>
              setWhen({ ...when, expression: event.target.value })
            }
          />
        </SettingRow>
      ) : null}
      <SettingRow title={TRIGGER.timezone} layout="stack">
        <TextField
          label={TRIGGER.timezone}
          mono
          value={trigger.timezone ?? ''}
          placeholder={projectTimezone}
          hint={TRIGGER.timezoneHint(projectTimezone)}
          error={at('/timezone')}
          onChange={(event) => {
            const rest = omit(trigger, 'timezone');
            const value = event.target.value;
            onChange(value === '' ? rest : { ...rest, timezone: value });
          }}
        />
      </SettingRow>
      <SettingRow title={TRIGGER.exclude} layout="block">
        <div className="dj-stack">
          {exclude.map((range, index) => (
            <div key={index} className="dj-row">
              <TextField
                label={`${index + 1} ${TRIGGER.excludeFrom}`}
                type="time"
                mono
                value={range.from}
                error={at(`/exclude/${index}/from`)}
                onChange={(event) =>
                  setExclude(
                    exclude.map((r, i) =>
                      i === index ? { ...r, from: event.target.value } : r
                    )
                  )
                }
              />
              <TextField
                label={`${index + 1} ${TRIGGER.excludeTo}`}
                type="time"
                mono
                value={range.to}
                error={at(`/exclude/${index}/to`)}
                onChange={(event) =>
                  setExclude(
                    exclude.map((r, i) =>
                      i === index ? { ...r, to: event.target.value } : r
                    )
                  )
                }
              />
              <Button
                aria-label={TRIGGER.excludeRemove(index + 1)}
                onClick={() =>
                  setExclude(exclude.filter((_, i) => i !== index))
                }
              >
                <span>×</span>
              </Button>
            </div>
          ))}
          <div className="dj-row">
            <Button
              disabled={exclude.length >= 5}
              onClick={() =>
                setExclude([...exclude, { from: '22:00', to: '08:00' }])
              }
            >
              <span>{TRIGGER.excludeAdd}</span>
            </Button>
          </div>
        </div>
      </SettingRow>
    </>
  );
}
