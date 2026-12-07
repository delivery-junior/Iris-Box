// HTTP 본문 편집 칸. 본문은 문구 문법이라 JSON 의 중괄호를 {{ }} 로 적어야 한다 — 그것을 알려 주고,
// 보통의 JSON 을 붙여 넣으면 바꿔 넣는다. 변수를 채운 뒤에도 JSON 인지 바로 보여 준다.
import { Button } from '@iris-box/ui';
import { Modal, TextAreaField } from '@iris-box/ui/components';
import { useState } from 'react';
import { BODY, COMMON } from '../copy.ts';
import { bodyShape, escapeBody } from './bodyBraces.ts';

export function HttpBodyField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (body: string) => void;
  error: string | undefined;
}) {
  const [pasting, setPasting] = useState(false);
  const shape = value === '' ? null : bodyShape(value);
  return (
    <div className="dj-stack">
      <TextAreaField
        label={BODY.label}
        mono
        rows={6}
        value={value}
        hint={BODY.hint}
        error={error}
        onChange={(event) => onChange(event.target.value)}
      />
      {shape === 'json' ? <p className="dj-hint">{BODY.okJson}</p> : null}
      {shape === 'not-json' ? <p className="dj-error">{BODY.notJson}</p> : null}
      <div className="dj-row">
        <Button onClick={() => setPasting(true)}>
          <span>{BODY.paste}</span>
        </Button>
      </div>
      {pasting ? (
        <PasteDialog
          onClose={() => setPasting(false)}
          onPaste={(text) => {
            onChange(text);
            setPasting(false);
          }}
        />
      ) : null}
    </div>
  );
}

function PasteDialog({
  onClose,
  onPaste,
}: {
  onClose: () => void;
  onPaste: (body: string) => void;
}) {
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <Modal
      open
      onClose={onClose}
      title={BODY.pasteTitle}
      subtitle={BODY.pasteHelp}
      size="md"
      footer={
        <>
          <Button onClick={onClose}>
            <span>{COMMON.cancel}</span>
          </Button>
          <Button
            variant="ink"
            disabled={text.trim() === ''}
            onClick={() => {
              const body = escapeBody(text);
              if (bodyShape(body) === 'json') onPaste(body);
              else setInvalid(true);
            }}
          >
            <span>{BODY.pasteSubmit}</span>
          </Button>
        </>
      }
    >
      <TextAreaField
        label={BODY.pasteField}
        mono
        rows={8}
        value={text}
        error={invalid ? BODY.pasteInvalid : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setInvalid(false);
        }}
      />
    </Modal>
  );
}
