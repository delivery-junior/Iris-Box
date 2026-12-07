// 설정 > 오픈 소스 라이선스. 앱에 든 것(npm 패키지 — 패키지 정보에서 만든 licenses.data.ts, Electron · Chromium, 글꼴)과
// 처음 실행에서 내려받는 것(runtime.artifacts, 안드로이드 이미지, scrcpy 묶음에 함께 든 adb · FFmpeg · SDL · libusb).
import type { RpcClient } from '@iris-box/contract';
import { Button } from '@iris-box/ui';
import {
  SettingRow,
  SettingSection,
  SkelTable,
  TabHeader,
  Table,
  SkelGroup,
} from '@iris-box/ui/components';
import { ARTIFACT_NAME, LICENSES, SETUP } from './copy.ts';
import { BUNDLED_PACKAGES, ELECTRON_VERSION } from './licenses.data.ts';
import { LoadError } from './parts.tsx';
import { useCall } from './rpc.ts';

interface Row {
  name: string;
  version: string;
  license: string;
  source: string;
}

/** 앱에 든 글꼴 (packages/ui/src/fonts 의 파일과 같은 폴더의 *-OFL.txt 고지문) */
export const FONTS: readonly Row[] = [
  {
    name: 'Pretendard',
    version: '1.3.9',
    license: 'OFL-1.1',
    source: 'https://github.com/orioncactus/pretendard',
  },
  {
    name: 'JetBrains Mono',
    version: 'Google Fonts v24',
    license: 'OFL-1.1',
    source: 'https://github.com/JetBrains/JetBrainsMono',
  },
];

/**
 * scrcpy 공식 릴리스 묶음에 함께 든 것. 라이선스는 각 프로젝트가 밝힌 것이다 (버전은 scrcpy 판마다 다르다).
 * adb 는 Android SDK platform-tools 의 것을 그대로 넣은 것이다.
 */
export const SCRCPY_PARTS: readonly Row[] = [
  {
    name: 'adb (Android SDK Platform-Tools)',
    version: '—',
    license: 'Apache-2.0',
    source: 'https://android.googlesource.com/platform/packages/modules/adb',
  },
  {
    name: 'FFmpeg',
    version: '—',
    license: 'LGPL-2.1-or-later',
    source: 'https://ffmpeg.org',
  },
  {
    name: 'SDL',
    version: '—',
    license: 'Zlib',
    source: 'https://github.com/libsdl-org/SDL',
  },
  {
    name: 'libusb',
    version: '—',
    license: 'LGPL-2.1-or-later',
    source: 'https://github.com/libusb/libusb',
  },
];

const COLUMNS = [
  { key: 'name', header: LICENSES.colName, render: (row: Row) => row.name },
  {
    key: 'version',
    header: LICENSES.colVersion,
    numeric: true,
    render: (row: Row) => row.version,
  },
  {
    key: 'license',
    header: LICENSES.colLicense,
    render: (row: Row) => <span className="dj-mono">{row.license}</span>,
  },
  {
    key: 'source',
    header: LICENSES.colSource,
    render: (row: Row) => <span className="dj-mono">{row.source}</span>,
  },
] as const;

function RowTable({
  caption,
  rows,
}: {
  caption: string;
  rows: readonly Row[];
}) {
  return (
    <Table
      caption={caption}
      rows={rows}
      rowKey={(row) => `${row.name}@${row.version}`}
      columns={COLUMNS}
    />
  );
}

export function LicensesView({
  client,
  onBack,
}: {
  client: RpcClient | undefined;
  onBack: () => void;
}) {
  const artifacts = useCall(client, 'runtime.artifacts', {});
  const slow = artifacts.load.state === 'loading';
  const downloaded: Row[] =
    artifacts.load.state === 'ok'
      ? artifacts.load.data.artifacts.map((a) => ({
          name: ARTIFACT_NAME[a.id],
          version: a.version,
          license: a.license,
          source: a.sourceUrl,
        }))
      : [];
  downloaded.push({
    name: SETUP.download.androidImage,
    version: '14',
    license: 'Apache-2.0',
    source: SETUP.download.androidImageSource,
  });

  return (
    <section className="dj-stack" aria-label={LICENSES.title}>
      <TabHeader
        title={LICENSES.title}
        description={LICENSES.lead}
        actions={<Button onClick={onBack}>{LICENSES.back}</Button>}
      />
      <SettingSection title={LICENSES.app}>
        <SettingRow title="Iris-Box" description={LICENSES.appText}>
          <span className="dj-mono">MIT</span>
        </SettingRow>
      </SettingSection>
      <SettingSection title={LICENSES.runtime}>
        <SettingRow
          title={`Electron ${ELECTRON_VERSION}`}
          description={LICENSES.electronText(ELECTRON_VERSION)}
        >
          <span className="dj-mono">MIT</span>
        </SettingRow>
      </SettingSection>
      <SettingSection
        title={LICENSES.bundled}
        meta={<span className="dj-num">{BUNDLED_PACKAGES.length}</span>}
      >
        <RowTable caption={LICENSES.bundledCaption} rows={BUNDLED_PACKAGES} />
      </SettingSection>
      <SettingSection title={LICENSES.fonts}>
        <RowTable caption={LICENSES.fontsCaption} rows={FONTS} />
      </SettingSection>
      <SettingSection
        title={LICENSES.downloaded}
        description={LICENSES.downloadedNote}
      >
        {slow ? (
          <SkelGroup>
            <SkelTable rows={4} columns={4} />
          </SkelGroup>
        ) : null}
        {artifacts.load.state === 'error' ? (
          <LoadError load={artifacts.load} onRetry={artifacts.reload} />
        ) : null}
        {artifacts.load.state === 'loading' ? null : (
          <RowTable caption={LICENSES.downloadedCaption} rows={downloaded} />
        )}
      </SettingSection>
      <SettingSection
        title={LICENSES.scrcpyParts}
        description={LICENSES.scrcpyPartsNote}
      >
        <RowTable caption={LICENSES.scrcpyPartsCaption} rows={SCRCPY_PARTS} />
      </SettingSection>
    </section>
  );
}
