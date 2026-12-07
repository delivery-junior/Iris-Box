// 화면 3 — 화면 보기. scrcpy 는 앱 밖의 별도 창이고, 이 화면은 여는 단추와 안내만 가진다 (docs/STUDIO.md 7장 "화면 3").
// adb 는 화면을 여는 동안만 127.0.0.1 에서 열린다 (packages/core/src/screen, docs/ARCHITECTURE.md 6장).
import { Button, Card, Kicker } from '@iris-box/ui';
import { SkelCard, TabHeader, SkelGroup } from '@iris-box/ui/components';
import { useState } from 'react';
import { ToneTag } from '../icons.tsx';
import { ARTIFACT_NAME, HOME, PHASE, SCREEN, SETUP } from './copy.ts';
import { formatBytes } from './format.ts';
import type { RuntimeScreenProps } from './Home.tsx';
import { ErrorLine, LoadError, StateTag, WaitingNote } from './parts.tsx';
import { useAction, useCall, useEvent } from './rpc.ts';

export function ScreenViewerScreen({
  client,
  unavailable,
}: RuntimeScreenProps) {
  const status = useCall(client, 'runtime.status', {});
  const artifacts = useCall(client, 'runtime.artifacts', {});
  useEvent(client, 'runtime.statusChanged', {}, status.set);
  const slow = status.load.state === 'loading';
  const action = useAction();
  const [opened, setOpened] = useState<boolean | null>(null);

  const current = status.load.state === 'ok' ? status.load.data : undefined;
  const booted = current?.phase === 'ready' && current.android.booted;
  const scrcpy =
    artifacts.load.state === 'ok'
      ? artifacts.load.data.artifacts.find((a) => a.id === 'scrcpy')
      : undefined;

  const open = async () => {
    setOpened(null);
    const result = await action.run(() =>
      // client 가 없으면 단추가 꺼져 있다
      (client as NonNullable<typeof client>).call('runtime.openScreen', {})
    );
    if (result) setOpened(result.opened);
  };

  return (
    <section className="dj-stack" aria-label={SCREEN.title}>
      <TabHeader title={SCREEN.title} description={SCREEN.lead} />
      {!client ? <WaitingNote unavailable={unavailable} /> : null}
      {status.load.state === 'error' ? (
        <LoadError load={status.load} onRetry={status.reload} />
      ) : null}
      {slow ? (
        <SkelGroup>
          <SkelCard lines={3} />
        </SkelGroup>
      ) : null}
      {current ? (
        <div className="dj-split">
          <Card className="dj-pad">
            <Kicker>{SCREEN.state}</Kicker>
            <p className="dj-row">
              <span>{HOME.android}</span>
              <StateTag
                value={PHASE[current.phase]}
                data-testid="screen-android"
              />
            </p>
            <p className="dj-row" data-testid="scrcpy-state">
              {scrcpy?.installed ? (
                <>
                  <ToneTag tone="good" text={ARTIFACT_NAME.scrcpy} />
                  <span>{SCREEN.scrcpyReady(scrcpy.version)}</span>
                </>
              ) : scrcpy ? (
                <>
                  <ToneTag tone="warn" text={ARTIFACT_NAME.scrcpy} />
                  <span className="dj-note">
                    {SCREEN.scrcpyMissing(
                      formatBytes(scrcpy.bytes) ?? SETUP.download.sizeUnknown,
                      scrcpy.license
                    )}
                  </span>
                </>
              ) : (
                <span className="dj-note">{SCREEN.scrcpyUnknown}</span>
              )}
            </p>
            <Kicker>{SCREEN.what}</Kicker>
            <p className="dj-note">{SCREEN.whatText}</p>
            <p className="dj-note">{SCREEN.adb}</p>
          </Card>
          <div className="dj-stack">
            <div className="dj-row">
              <Button
                variant="ink"
                disabled={!booted || action.busy}
                aria-describedby={booted ? undefined : 'screen-off-reason'}
                onClick={() => void open()}
              >
                {SCREEN.open}
              </Button>
            </div>
            {booted ? null : (
              <p className="dj-note" id="screen-off-reason">
                {SCREEN.androidOff(PHASE[current.phase].text)}
              </p>
            )}
            {opened === true ? <p role="status">{SCREEN.opened}</p> : null}
            {opened === false ? <ErrorLine message={SCREEN.notOpened} /> : null}
            {action.error ? <ErrorLine message={action.error} /> : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
