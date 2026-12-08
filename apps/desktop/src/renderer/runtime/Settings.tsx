// 화면 9 — 설정: 화면(테마) · 실행 방식 · 연결(Iris 프로필) · 비밀값 보호 · 봇 실행(Node) · 편집기 · 앱 종료 · Iris-EX 업데이트 · 정보(오픈 소스 라이선스).
// 프로젝트·봇 실행은 Studio(WP-13), 갱신은 WP-14 의 것이라 여기에 없다. docs/STUDIO.md 7장 "화면 9".
import { Button } from '@iris-box/ui';
import {
  Modal,
  SettingChoiceList,
  SettingRow,
  SettingSection,
  SettingSegment,
  SkelCard,
  TabHeader,
  THEME_LABEL,
  THEMES,
  type Theme,
  SkelGroup,
} from '@iris-box/ui/components';
import { useEffect, useState } from 'react';
import { AllowedHostsSection } from './AllowedHosts.tsx';
import { KakaoSection } from './KakaoInstall.tsx';
import type { PickApk } from './Setup.tsx';
import { ConnectionForm, type ConnectionSummary } from './Connections.tsx';
import { AcceleratorPanel } from './Accelerator.tsx';
import { ControlChannelPanel } from './ControlChannel.tsx';
import {
  ACCEL,
  COMMON,
  CONNECTION_FORM,
  CONTROL,
  CONNECTION_STATE,
  DRIVER_NAME,
  DRIVER_TEXT,
  SETTINGS,
  SETUP,
} from './copy.ts';
import type { RuntimeScreenProps } from './Home.tsx';
import {
  effectiveDriver,
  readDriverChoice,
  writeDriverChoice,
  type DriverChoice,
} from './driver-choice.ts';
import { IrisUpdateSection } from './IrisUpdate.tsx';
import { LicensesView } from './Licenses.tsx';
import { DRIVER_CHOICES } from './setup-steps.tsx';
import { LoadError, StateTag, SupportMatrix, WaitingNote } from './parts.tsx';
import { useAction, useCall } from './rpc.ts';

export type SecretProtection = 'os' | 'weak' | 'unavailable';
/** 끝낼 때 실행 중인 것이 있으면: 묻기 / 백그라운드에서 계속 / 모두 중지 (main 의 quit.json) */
export type QuitBehavior = 'ask' | 'background' | 'stop';

export interface QuitBehaviorControl {
  get(): Promise<QuitBehavior>;
  set(behavior: QuitBehavior): Promise<QuitBehavior>;
}

/** 고른 편집기를 두는 곳 (Studio 의 "편집기로 열기"가 읽는다). 없으면 자동 */
export const EDITOR_STORAGE_KEY = 'iris-box.editor';

export interface SettingsScreenProps extends RuntimeScreenProps {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** main 이 알려 준 비밀값 보호 수준. 앱 밖이면 없음 */
  secretProtection?: SecretProtection;
  /** 편집기 선택을 둘 저장소 (테스트용). 기본은 localStorage */
  store?: Pick<Storage, 'getItem' | 'setItem'>;
  /** "설정 → 허용 주소" 로 왔으면 그 자리로 옮기고 포커스를 둔다 */
  focusAllowedHosts?: boolean;
  /** 끝낼 때 동작 설정 (main). 앱 밖이면 없음 — 그 칸을 그리지 않는다 */
  quitBehavior?: QuitBehaviorControl;
  /** 파일 선택 창 (카카오톡 버전 변경). 앱 밖이면 없음 — 그 칸을 그리지 않는다 */
  pick?: PickApk;
}

export function SettingsScreen(props: SettingsScreenProps) {
  const [view, setView] = useState<'settings' | 'licenses'>('settings');
  if (view === 'licenses') {
    return (
      <LicensesView client={props.client} onBack={() => setView('settings')} />
    );
  }
  return <SettingsView {...props} onLicenses={() => setView('licenses')} />;
}

function SettingsView({
  client,
  unavailable,
  theme,
  onTheme,
  secretProtection,
  store = window.localStorage,
  focusAllowedHosts = false,
  quitBehavior,
  pick,
  onLicenses,
}: SettingsScreenProps & { onLicenses: () => void }) {
  const ping = useCall(client, 'app.ping', { nonce: 'settings' });
  return (
    <section className="dj-stack" aria-label={SETTINGS.title}>
      <TabHeader title={SETTINGS.title} description={COMMON.designStage} />
      {!client ? <WaitingNote unavailable={unavailable} /> : null}
      <SettingSection title={SETTINGS.theme}>
        <SettingRow
          title={SETTINGS.themeRow}
          description={SETTINGS.themeDescription}
          layout="stack"
        >
          <SettingSegment
            label={SETTINGS.themeLabel}
            value={theme}
            onChange={onTheme}
            options={THEMES.map((value) => ({
              value,
              label: THEME_LABEL[value],
            }))}
          />
        </SettingRow>
      </SettingSection>
      <DriverSection client={client} store={store} />
      {client && pick ? <KakaoSection client={client} pick={pick} /> : null}
      <ConnectionsSection client={client} />
      <AllowedHostsSection client={client} focus={focusAllowedHosts} />
      <SettingSection
        title={SETTINGS.secrets}
        description={SETTINGS.secretsDescription}
      >
        {secretProtection ? (
          <SettingRow
            title={SETTINGS.secretsNow}
            description={SETTINGS.secretsLevel[secretProtection].detail}
          >
            <StateTag
              value={SETTINGS.secretsLevel[secretProtection]}
              data-testid="secret-protection"
            />
          </SettingRow>
        ) : (
          <SettingRow title={SETTINGS.secretsUnknown} />
        )}
      </SettingSection>
      <RunnerSection client={client} />
      <EditorSection client={client} store={store} />
      {quitBehavior ? <QuitSection control={quitBehavior} /> : null}
      <IrisUpdateSection client={client} />
      <SettingSection
        title={SETTINGS.about}
        description={SETTINGS.aboutDescription}
      >
        <SettingRow title={SETTINGS.backendVersion}>
          <span className="dj-num">
            {ping.load.state === 'ok'
              ? ping.load.data.backendVersion
              : COMMON.none}
          </span>
        </SettingRow>
        <SettingRow title={SETTINGS.licenses}>
          <Button onClick={onLicenses}>{SETTINGS.open}</Button>
        </SettingRow>
      </SettingSection>
    </section>
  );
}

function DriverSection({
  client,
  store,
}: RuntimeScreenProps & { store: Pick<Storage, 'getItem' | 'setItem'> }) {
  const probe = useCall(client, 'runtime.probe', {});
  const slow = probe.load.state === 'loading';
  const [choice, setChoice] = useState<DriverChoice>(() =>
    readDriverChoice(store)
  );
  const selected =
    probe.load.state === 'ok' ? effectiveDriver(choice, probe.load.data) : null;
  const choose = (next: DriverChoice) => {
    writeDriverChoice(next, store);
    setChoice(next);
  };
  return (
    <SettingSection
      title={SETTINGS.driver}
      description={SETTINGS.driverDescription}
      action={
        <Button size="sm" disabled={!client} onClick={probe.reload}>
          {SETTINGS.recheck}
        </Button>
      }
    >
      {slow ? (
        <SkelGroup>
          <SkelCard lines={2} />
        </SkelGroup>
      ) : null}
      {probe.load.state === 'error' ? (
        <LoadError load={probe.load} onRetry={probe.reload} />
      ) : null}
      <SettingRow
        title={SETTINGS.driverChoice}
        description={SETTINGS.driverChoiceDescription}
        layout="stack"
      >
        <SettingSegment
          label={SETUP.check.choiceLabel}
          value={choice}
          onChange={choose}
          options={DRIVER_CHOICES}
        />
      </SettingRow>
      {probe.load.state === 'ok' ? (
        <>
          <SettingRow title={SETTINGS.driverSelected}>
            <span className="dj-mono" data-testid="driver-selected">
              {selected === null ? SETTINGS.driverNone : DRIVER_NAME[selected]}
            </span>
          </SettingRow>
          {probe.load.data.probes.map((p) => (
            <SettingRow
              key={p.driver}
              title={<span className="dj-mono">{DRIVER_NAME[p.driver]}</span>}
              description={DRIVER_TEXT[p.driver]}
            >
              <StateTag
                value={p.usable ? SETUP.check.usable : SETUP.check.unusable}
              />
            </SettingRow>
          ))}
          <SettingRow title={ACCEL.title} layout="block">
            <AcceleratorPanel client={client} />
          </SettingRow>
          {/* Windows 에서만 보인다. 바꾸면 위의 점검을 다시 한다 */}
          <ControlChannelPanel
            client={client}
            onChanged={probe.reload}
            frame={(panel) => (
              <SettingRow title={CONTROL.title} layout="block">
                {panel}
              </SettingRow>
            )}
          />
          <SettingRow title={SETUP.check.matrix} layout="block">
            <SupportMatrix />
          </SettingRow>
        </>
      ) : null}
    </SettingSection>
  );
}

function ConnectionsSection({ client }: RuntimeScreenProps) {
  const connections = useCall(client, 'iris.connections', {});
  const slow = connections.load.state === 'loading';
  // null: 닫힘, 'new': 새 연결, 그 밖: 고칠 연결
  const [editing, setEditing] = useState<ConnectionSummary | 'new' | null>(
    null
  );
  const close = () => setEditing(null);
  return (
    <SettingSection
      title={SETTINGS.connections}
      description={SETTINGS.connectionsDescription}
      action={
        <Button size="sm" disabled={!client} onClick={() => setEditing('new')}>
          {SETTINGS.addConnection}
        </Button>
      }
    >
      {slow ? (
        <SkelGroup>
          <SkelCard lines={2} />
        </SkelGroup>
      ) : null}
      {connections.load.state === 'error' ? (
        <LoadError load={connections.load} onRetry={connections.reload} />
      ) : null}
      {connections.load.state === 'ok' &&
      connections.load.data.connections.length === 0 ? (
        <SettingRow title={SETTINGS.noConnections} />
      ) : null}
      {connections.load.state === 'ok'
        ? connections.load.data.connections.map((c) => (
            <SettingRow
              key={c.profileId}
              title={c.name}
              description={<span className="dj-mono">{c.origin}</span>}
            >
              <span className="dj-row">
                <StateTag value={CONNECTION_STATE[c.state]} />
                <Button size="sm" onClick={() => setEditing(c)}>
                  {SETTINGS.changeToken}
                </Button>
              </span>
            </SettingRow>
          ))
        : null}
      {editing ? (
        <Modal
          open
          size="sm"
          onClose={close}
          closeLabel={COMMON.close}
          title={
            editing === 'new'
              ? CONNECTION_FORM.title
              : CONNECTION_FORM.editTitle(editing.name)
          }
        >
          <ConnectionForm
            client={client}
            existing={editing === 'new' ? undefined : editing}
            onCancel={close}
            onSaved={() => {
              close();
              connections.reload();
            }}
          />
        </Modal>
      ) : null}
    </SettingSection>
  );
}

/** 봇을 무엇으로 실행하나: 기본은 앱에 든 Node, 이 컴퓨터의 Node.js 는 22.12 이상을 찾았을 때만 */
function RunnerSection({ client }: RuntimeScreenProps) {
  const runner = useCall(client, 'bot.runner', {});
  const action = useAction();
  const choose = (next: 'bundled' | 'system') => {
    void action
      .run(() => client!.call('bot.setRunner', { runner: next }))
      .then((data) => {
        if (data) runner.set(data);
      });
  };
  const data = runner.load.state === 'ok' ? runner.load.data : null;
  return (
    <SettingSection
      title={SETTINGS.runner}
      description={SETTINGS.runnerDescription}
    >
      {runner.load.state === 'error' ? (
        <LoadError load={runner.load} onRetry={runner.reload} />
      ) : null}
      {data ? (
        <>
          <SettingRow
            title={SETTINGS.runnerChoice}
            description={action.error ?? SETTINGS.runnerApply}
            layout="stack"
          >
            <SettingSegment
              label={SETTINGS.runnerChoiceLabel}
              value={data.selected}
              onChange={choose}
              options={[
                { value: 'bundled', label: SETTINGS.runnerBundled },
                { value: 'system', label: SETTINGS.runnerSystem },
              ]}
            />
          </SettingRow>
          <SettingRow
            title={SETTINGS.runnerFound}
            description={
              data.system && !data.system.usable
                ? SETTINGS.runnerTooOld
                : undefined
            }
          >
            <span className="dj-mono" data-testid="runner-found">
              {data.system
                ? `${data.system.version} · ${data.system.path}`
                : SETTINGS.runnerNotFound}
            </span>
          </SettingRow>
        </>
      ) : null}
    </SettingSection>
  );
}

function EditorSection({
  client,
  store,
}: RuntimeScreenProps & { store: Pick<Storage, 'getItem' | 'setItem'> }) {
  const editors = useCall(client, 'app.editors', {});
  const [choice, setChoice] = useState(
    () => store.getItem(EDITOR_STORAGE_KEY) ?? 'auto'
  );
  const choose = (value: string) => {
    store.setItem(EDITOR_STORAGE_KEY, value);
    setChoice(value);
  };
  return (
    <SettingSection
      title={SETTINGS.editors}
      description={SETTINGS.editorsDescription}
    >
      {editors.load.state === 'error' ? (
        <LoadError load={editors.load} onRetry={editors.reload} />
      ) : null}
      {editors.load.state === 'ok' && editors.load.data.editors.length === 0 ? (
        <SettingRow title={SETTINGS.editorsEmpty} />
      ) : null}
      {editors.load.state === 'ok' && editors.load.data.editors.length > 0 ? (
        <SettingRow title={SETTINGS.editorsLabel} layout="block">
          <SettingChoiceList
            label={SETTINGS.editorsLabel}
            value={choice}
            onChange={choose}
            options={[
              { value: 'auto', label: SETTINGS.editorAuto, muted: true },
              ...editors.load.data.editors.map((e) => ({
                value: e.id,
                label: e.name,
                meta: e.id,
              })),
            ]}
          />
        </SettingRow>
      ) : null}
    </SettingSection>
  );
}

/** 앱을 끝낼 때 안드로이드·봇이 실행 중이면 어떻게 할지. 값은 main 이 쥔다 (끝내기 묻기 창의 "다시 묻지 않기"도 여기에 남는다) */
function QuitSection({ control }: { control: QuitBehaviorControl }) {
  const [value, setValue] = useState<QuitBehavior | null>(null);
  useEffect(() => {
    let live = true;
    control.get().then(
      (behavior) => {
        if (live) setValue(behavior);
      },
      () => {}
    );
    return () => {
      live = false;
    };
  }, [control]);
  const choose = (next: QuitBehavior) => {
    setValue(next);
    void control.set(next).then(setValue, () => {});
  };
  return (
    <SettingSection
      title={SETTINGS.quit}
      description={SETTINGS.quitDescription}
    >
      {value ? (
        <SettingRow
          title={SETTINGS.quitChoice}
          description={SETTINGS.quitHelp[value]}
          layout="stack"
        >
          <SettingSegment
            label={SETTINGS.quitChoiceLabel}
            value={value}
            onChange={choose}
            options={[
              { value: 'ask', label: SETTINGS.quitAsk },
              { value: 'background', label: SETTINGS.quitBackground },
              { value: 'stop', label: SETTINGS.quitStop },
            ]}
          />
        </SettingRow>
      ) : null}
    </SettingSection>
  );
}
