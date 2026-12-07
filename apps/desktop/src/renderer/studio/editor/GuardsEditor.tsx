// "조건" 구획: 조건 종류마다 켜고 끄는 행 하나 (같은 종류는 한 번만 — F015). 켜면 그 아래에 값.
// 조건은 모두 "내용"이라 직접 고친 기능에서도 바꿀 수 있다 (docs/STUDIO.md 4.1).
import {
  GUARD_TYPES,
  KAKAO_ROLES,
  LIMIT_KEYS,
  type Guard,
  type GuardType,
  type Trigger,
} from '@iris-box/studio-core';
import { GUARD_LABELS } from '@iris-box/studio-core/validate';
import {
  Checkbox,
  SettingRow,
  SettingSection,
  SettingSegment,
  ToggleSwitch,
} from '@iris-box/ui/components';
import { GUARD, ROLE_LABEL, SECTION } from '../copy.ts';
import { issuesUnder, newGuard, type Issue, omit } from './draft.ts';
import { IssueList, NumberField, TemplateSelect } from './inputs.tsx';

const SCHEDULE_ONLY: readonly GuardType[] = ['minActivity', 'skipIfSameAsLast'];
const PEOPLE_ONLY: readonly GuardType[] = [
  'role',
  'botAdmin',
  'throttle',
  'dailyQuota',
];

const KEY_LABEL = {
  user: GUARD.keyUser,
  room: GUARD.keyRoom,
  roomUser: GUARD.keyRoomUser,
} as const;

const HINT: Partial<Record<GuardType, string>> = {
  role: GUARD.roleHint,
  botAdmin: GUARD.botAdminHint,
  minActivity: GUARD.minActivityHint,
  skipIfSameAsLast: GUARD.skipHint,
};

export function GuardsEditor({
  guards,
  trigger,
  templateKeys,
  onChange,
  issues,
}: {
  guards: readonly Guard[];
  trigger: Trigger;
  templateKeys: readonly string[];
  onChange: (guards: Guard[]) => void;
  issues: readonly Issue[];
}) {
  const schedule = trigger.type === 'schedule';
  const replace = (index: number, guard: Guard) =>
    onChange(guards.map((g, i) => (i === index ? guard : g)));
  // 켜 둔 조건은 맞지 않는 트리거여도 보인다 (F005 를 고칠 수 있게)
  const shown = GUARD_TYPES.filter(
    (type) =>
      guards.some((g) => g.type === type) ||
      (schedule ? !PEOPLE_ONLY.includes(type) : !SCHEDULE_ONLY.includes(type))
  );
  const rowPaths = new Set(
    shown
      .map((type) => guards.findIndex((g) => g.type === type))
      .filter((index) => index !== -1)
      .map((index) => `/guards/${index}`)
  );
  return (
    <SettingSection title={SECTION.guards} description={GUARD.intro}>
      {shown.map((type) => {
        const index = guards.findIndex((g) => g.type === type);
        const guard = guards[index];
        const path = `/guards/${index}`;
        return (
          <SettingRow
            key={type}
            title={GUARD_LABELS[type]}
            description={HINT[type]}
            layout="inline"
            extra={
              guard === undefined ? undefined : (
                <div className="dj-stack">
                  <GuardFields
                    guard={guard}
                    templateKeys={templateKeys}
                    onChange={(next) => replace(index, next)}
                  />
                  <IssueList issues={issuesUnder(issues, path)} />
                </div>
              )
            }
          >
            <ToggleSwitch
              label={GUARD_LABELS[type]}
              checked={guard !== undefined}
              onChange={(on) =>
                onChange(
                  on
                    ? [...guards, newGuard(type)]
                    : guards.filter((g) => g.type !== type)
                )
              }
            />
          </SettingRow>
        );
      })}
      {/* 행에 보이지 않은 것 (같은 종류가 두 번 있을 때의 둘째 등) */}
      <IssueList
        issues={issuesUnder(issues, '/guards').filter(
          (issue) => !rowPaths.has(issue.path.split('/').slice(0, 3).join('/'))
        )}
      />
    </SettingSection>
  );
}

function GuardFields({
  guard,
  templateKeys,
  onChange,
}: {
  guard: Guard;
  templateKeys: readonly string[];
  onChange: (guard: Guard) => void;
}) {
  switch (guard.type) {
    case 'role':
      return (
        <>
          <div className="dj-row" role="group" aria-label={GUARD.role}>
            {KAKAO_ROLES.map((role) => {
              const checked = guard.allow.includes(role);
              return (
                <Checkbox
                  key={role}
                  checked={checked}
                  disabled={checked && guard.allow.length === 1}
                  onChange={(on) =>
                    onChange({
                      ...guard,
                      allow: on
                        ? KAKAO_ROLES.filter(
                            (r) => r === role || guard.allow.includes(r)
                          )
                        : guard.allow.filter((r) => r !== role),
                    })
                  }
                >
                  {ROLE_LABEL[role]}
                </Checkbox>
              );
            })}
          </div>
          <SettingRow title={GUARD.allowNonOpenChat}>
            <ToggleSwitch
              label={GUARD.allowNonOpenChat}
              checked={guard.allowNonOpenChat ?? true}
              onChange={(allowNonOpenChat) =>
                onChange({ ...guard, allowNonOpenChat })
              }
            />
          </SettingRow>
          <TemplateSelect
            label={GUARD.onDenied}
            allowNone
            keys={templateKeys}
            value={guard.onDenied}
            onChange={(onDenied) => {
              const rest = omit(guard, 'onDenied');
              onChange(onDenied === undefined ? rest : { ...rest, onDenied });
            }}
          />
        </>
      );
    case 'botAdmin':
      return (
        <TemplateSelect
          label={GUARD.onDenied}
          allowNone
          keys={templateKeys}
          value={guard.onDenied}
          onChange={(onDenied) => {
            const rest = omit(guard, 'onDenied');
            onChange(onDenied === undefined ? rest : { ...rest, onDenied });
          }}
        />
      );
    case 'throttle':
    case 'dailyQuota':
      return (
        <>
          <SettingSegment
            label={GUARD.key}
            value={guard.key}
            options={LIMIT_KEYS.map((key) => ({
              value: key,
              label: KEY_LABEL[key],
            }))}
            onChange={(key) => onChange({ ...guard, key })}
          />
          <div className="dj-row">
            <NumberField
              label={guard.type === 'throttle' ? GUARD.max : GUARD.dailyMax}
              value={guard.max}
              onChange={(max) => onChange({ ...guard, max })}
            />
            {guard.type === 'throttle' ? (
              <NumberField
                label={GUARD.window}
                value={guard.windowSeconds}
                onChange={(windowSeconds) =>
                  onChange({ ...guard, windowSeconds })
                }
              />
            ) : null}
          </div>
          <TemplateSelect
            label={GUARD.onLimited}
            hint={GUARD.onLimitedHint}
            allowNone
            keys={templateKeys}
            value={guard.onLimited}
            onChange={(onLimited) => {
              const rest = omit(guard, 'onLimited');
              onChange(onLimited === undefined ? rest : { ...rest, onLimited });
            }}
          />
        </>
      );
    case 'minActivity':
      return (
        <NumberField
          label={GUARD.messages}
          value={guard.messages}
          onChange={(messages) => onChange({ ...guard, messages })}
        />
      );
    default:
      return null;
  }
}
