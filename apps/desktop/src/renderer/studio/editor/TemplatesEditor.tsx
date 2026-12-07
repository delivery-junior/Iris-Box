// "문구" 구획: 문구 목록(이름 · 내용). 편집 칸 아래에 쓸 수 있는 변수 칩과 서식 칩, 오른쪽에 미리보기.
// 미리보기는 런타임과 같은 문구 엔진(@iris-box/studio-core/template)으로 화면에서 바로 그린다.
import { FILTERS, type Feature, type Project } from '@iris-box/studio-core';
import { createTemplateEngine } from '@iris-box/studio-core/template';
import { Button, Kicker, Tag } from '@iris-box/ui';
import {
  SettingSection,
  TextAreaField,
  TextField,
  VariableChip,
} from '@iris-box/ui/components';
import { useMemo, useRef, useState } from 'react';
import { SECTION, TEMPLATES } from '../copy.ts';
import {
  isTemplateKey,
  issuesUnder,
  usedTemplates,
  variablesFor,
  type Issue,
  omit,
} from './draft.ts';
import { IssueList } from './inputs.tsx';

/** 미리보기에 넣을 값 (샌드박스의 마지막 입력이 있으면 그것) */
export interface PreviewInput {
  room: string;
  nickname: string;
  text: string;
}

export const DEFAULT_PREVIEW: PreviewInput = {
  room: '본방',
  nickname: '홍길동',
  text: '',
};

/** 미리보기용 변수 값. 명령이면 글에서 명령 이름과 뒤의 글을 나눈다 */
export function previewVars(
  feature: Feature,
  project: Project,
  input: PreviewInput
): Record<string, unknown> {
  const vars: Record<string, unknown> = {
    room: input.room,
    nickname: input.nickname,
    config: project.config ?? {},
    seconds: 42,
  };
  if (feature.trigger.type === 'command') {
    const [first, ...rest] = input.text.trim().split(/\s+/);
    vars.command = feature.trigger.names[0] ?? first;
    vars.args = rest.join(' ');
  }
  return vars;
}

export function TemplatesEditor({
  feature,
  project,
  preview,
  onChange,
  issues,
}: {
  feature: Feature;
  project: Project;
  preview: PreviewInput;
  onChange: (feature: Feature) => void;
  issues: readonly Issue[];
}) {
  const engine = useMemo(
    () => createTemplateEngine({ timeZone: project.bot.timezone }),
    [project.bot.timezone]
  );
  const [newKey, setNewKey] = useState('');
  // 마지막으로 고르던 문구와 커서 자리 (칩을 누르면 그 자리에 넣는다)
  const caret = useRef<{ key: string; start: number; end: number } | null>(
    null
  );
  const templates = feature.templates;
  const used = usedTemplates(feature);
  const vars = variablesFor(feature, project);
  const values = previewVars(feature, project, preview);
  const keyProblem =
    newKey === ''
      ? undefined
      : !isTemplateKey(newKey)
        ? TEMPLATES.keyInvalid
        : newKey in templates
          ? TEMPLATES.keyTaken
          : undefined;

  const setText = (key: string, text: string) =>
    onChange({ ...feature, templates: { ...templates, [key]: text } });

  /** 마지막으로 고르던 문구의 커서 자리에 넣는다. 고른 문구가 없으면 첫 문구 끝에 */
  const insert = (token: string) => {
    const at =
      caret.current !== null && caret.current.key in templates
        ? caret.current
        : null;
    const key = at === null ? (Object.keys(templates)[0] as string) : at.key;
    const text = templates[key] as string;
    const start = at === null ? text.length : Math.min(at.start, text.length);
    const end = at === null ? text.length : Math.min(at.end, text.length);
    caret.current = {
      key,
      start: start + token.length,
      end: start + token.length,
    };
    setText(key, text.slice(0, start) + token + text.slice(end));
  };
  const remember = (key: string, field: HTMLTextAreaElement) => {
    caret.current = {
      key,
      start: field.selectionStart,
      end: field.selectionEnd,
    };
  };

  const keys = Object.keys(templates);
  return (
    <SettingSection title={SECTION.templates} description={TEMPLATES.intro}>
      <div className="dj-stack dj-pad">
        <div className="dj-stack">
          <Kicker>{TEMPLATES.vars}</Kicker>
          <div className="dj-chips">
            {vars.map((name) => (
              <VariableChip
                key={name}
                name={name}
                disabled={keys.length === 0}
                onInsert={insert}
              />
            ))}
          </div>
          <Kicker>{TEMPLATES.filters}</Kicker>
          <div className="dj-chips">
            {FILTERS.map((name) => (
              <button
                key={name}
                type="button"
                className="dj-chip"
                disabled={keys.length === 0}
                aria-label={TEMPLATES.filterInsert(name)}
                onClick={() => insert(`|${name}`)}
              >
                |{name}
              </button>
            ))}
          </div>
          <p className="dj-hint">
            {TEMPLATES.previewNote(preview.room, preview.nickname)}
          </p>
        </div>
        {keys.length === 0 ? (
          <p className="dj-note">{TEMPLATES.empty}</p>
        ) : null}
        {keys.map((key) => {
          const text = templates[key] as string;
          const keyIssues = issuesUnder(issues, `/templates/${key}`);
          return (
            <div key={key} className="dj-split">
              <div className="dj-stack">
                <div className="dj-row">
                  <span className="dj-mono">{key}</span>
                  {used.has(key) ? null : <Tag>{TEMPLATES.unused}</Tag>}
                  <Button
                    size="sm"
                    aria-label={TEMPLATES.remove(key)}
                    disabled={used.has(key)}
                    onClick={() => {
                      onChange({ ...feature, templates: omit(templates, key) });
                    }}
                  >
                    <span>×</span>
                  </Button>
                </div>
                <TextAreaField
                  label={key}
                  hideLabel
                  rows={3}
                  value={text}
                  onSelect={(event) => remember(key, event.currentTarget)}
                  onChange={(event) => {
                    remember(key, event.target);
                    setText(key, event.target.value);
                  }}
                />
                <IssueList issues={keyIssues} />
              </div>
              <div
                className="dj-card-muted dj-pad"
                aria-label={`${key} ${TEMPLATES.preview}`}
                role="group"
              >
                <Kicker>{TEMPLATES.preview}</Kicker>
                <p className="dj-note" aria-live="polite">
                  {engine.render(text, values, new Date())}
                </p>
              </div>
            </div>
          );
        })}
        <div className="dj-row">
          <TextField
            label={TEMPLATES.key}
            mono
            value={newKey}
            hint={TEMPLATES.keyHint}
            error={keyProblem}
            onChange={(event) => setNewKey(event.target.value)}
          />
          <Button
            disabled={newKey === '' || keyProblem !== undefined}
            onClick={() => {
              onChange({
                ...feature,
                templates: { ...templates, [newKey]: '' },
              });
              setNewKey('');
            }}
          >
            <span>{TEMPLATES.add}</span>
          </Button>
        </div>
      </div>
    </SettingSection>
  );
}
