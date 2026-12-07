// Iris-EX 연결(프로필): 이름 · 주소 · 토큰. 토큰은 iris.saveConnection 으로만 백엔드에 들어가고, 저장한 뒤에는
// 입력 칸을 비워 다시 보여 주지 않는다. https 면 백엔드가 돌려준 서버 인증서 지문을 사용자가 확인한 뒤에만 저장한다.
import type { MethodOutput, RpcClient } from '@iris-box/contract';
import { Button } from '@iris-box/ui';
import { Modal, TextField } from '@iris-box/ui/components';
import { useRef, useState, type FormEvent } from 'react';
import { CONNECTION_FORM } from './copy.ts';
import { ErrorLine } from './parts.tsx';
import { useAction } from './rpc.ts';

export type ConnectionSummary =
  MethodOutput<'iris.connections'>['connections'][number];

interface Draft {
  name: string;
  url: string;
  token: string;
}

type Errors = Partial<Record<keyof Draft, string>>;

/** 입력 검사 — 계약의 길이 제한 안에서, 주소는 http(s) 만 */
export function validateDraft(draft: Draft, isNew: boolean): Errors {
  const errors: Errors = {};
  if (!draft.name.trim()) errors.name = CONNECTION_FORM.nameRequired;
  const url = draft.url.trim();
  if (!url) errors.url = CONNECTION_FORM.urlRequired;
  else if (!/^https?:\/\/\S+$/i.test(url))
    errors.url = CONNECTION_FORM.urlInvalid;
  if (isNew && !draft.token) errors.token = CONNECTION_FORM.tokenRequired;
  return errors;
}

export function ConnectionForm({
  client,
  existing,
  onSaved,
  onCancel,
}: {
  client: RpcClient | undefined;
  /** 고칠 연결. 없으면 새 연결 */
  existing?: ConnectionSummary;
  onSaved: (connection: ConnectionSummary | undefined) => void;
  onCancel?: () => void;
}) {
  const isNew = !existing;
  const [draft, setDraft] = useState<Draft>({
    name: existing?.name ?? '',
    // 목록에는 호스트·포트만 오고 스킴(http/https)은 오지 않는다 — 짐작해 채우면 https 연결을 http 로 낮출 수 있어 비워 둔다
    url: '',
    token: '',
  });
  const [errors, setErrors] = useState<Errors>({});
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const action = useAction();
  const cancelRef = useRef<HTMLButtonElement>(null);

  const save = async (tlsFingerprint?: string) => {
    const result = await action.run(() =>
      (client as RpcClient).call('iris.saveConnection', {
        ...(existing ? { profileId: existing.profileId } : {}),
        name: draft.name.trim(),
        url: draft.url.trim(),
        ...(draft.token ? { token: draft.token } : {}),
        ...(tlsFingerprint ? { tlsFingerprint } : {}),
      })
    );
    if (!result) return;
    if (result.saved) {
      // 토큰은 다시 보여 주지 않는다 — 칸을 비우고 "저장됨"만
      setDraft((old) => ({ ...old, token: '' }));
      setFingerprint(null);
      setSaved(true);
      onSaved(result.connection);
    } else if (result.confirmFingerprint) {
      setFingerprint(result.confirmFingerprint);
    } else {
      action.setError(CONNECTION_FORM.notSaved);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateDraft(draft, isNew);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    void save();
  };

  const edit = (key: keyof Draft) => (value: string) => {
    setSaved(false);
    setDraft((old) => ({ ...old, [key]: value }));
  };

  return (
    <form className="dj-stack" onSubmit={submit} noValidate>
      <TextField
        label={CONNECTION_FORM.name}
        hint={CONNECTION_FORM.nameHint}
        error={errors.name}
        maxLength={40}
        value={draft.name}
        onChange={(event) => edit('name')(event.target.value)}
      />
      <TextField
        label={CONNECTION_FORM.url}
        hint={
          existing
            ? CONNECTION_FORM.urlAgain(existing.origin)
            : CONNECTION_FORM.urlHint
        }
        error={errors.url}
        mono
        maxLength={300}
        value={draft.url}
        onChange={(event) => edit('url')(event.target.value)}
      />
      <TextField
        label={CONNECTION_FORM.token}
        hint={
          isNew && !saved
            ? CONNECTION_FORM.tokenHint
            : CONNECTION_FORM.tokenKeep
        }
        error={errors.token}
        type="password"
        autoComplete="off"
        spellCheck={false}
        mono
        maxLength={500}
        value={draft.token}
        onChange={(event) => edit('token')(event.target.value)}
      />
      {action.error ? <ErrorLine message={action.error} /> : null}
      <div className="dj-row">
        <Button type="submit" variant="ink" disabled={!client || action.busy}>
          {action.busy ? CONNECTION_FORM.saving : CONNECTION_FORM.save}
        </Button>
        {onCancel ? (
          <Button onClick={onCancel}>{CONNECTION_FORM.cancel}</Button>
        ) : null}
        {saved ? (
          <span className="dj-note" role="status">
            {CONNECTION_FORM.saved}
          </span>
        ) : null}
      </div>
      {fingerprint ? (
        <Modal
          open
          size="sm"
          title={CONNECTION_FORM.fingerprintTitle}
          onClose={() => setFingerprint(null)}
          initialFocusRef={cancelRef}
          closeLabel={CONNECTION_FORM.cancel}
          footer={
            <>
              <button
                ref={cancelRef}
                type="button"
                className="dj-btn dj-btn-line"
                onClick={() => setFingerprint(null)}
              >
                {CONNECTION_FORM.fingerprintCancel}
              </button>
              <Button
                variant="ink"
                disabled={action.busy}
                onClick={() => void save(fingerprint)}
              >
                {CONNECTION_FORM.fingerprintAccept}
              </Button>
            </>
          }
        >
          <p className="dj-note">{CONNECTION_FORM.fingerprintLead}</p>
          <p className="dj-mono" data-testid="fingerprint">
            {fingerprint}
          </p>
        </Modal>
      ) : null}
    </form>
  );
}
