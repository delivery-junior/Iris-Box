// 실행 화면(처음 실행 · 홈 · 화면 보기 · 설정)의 문구. 화면 글은 한 곳에 모은다 (docs/STUDIO.md 7장 "글").
// 합니다체, 짧은 문장, 무슨 일이 일어났는지 → 무엇을 하면 되는지. 확인하지 않은 것을 된다고 쓰지 않는다.
// 용어(사용 가능 / 사용 불가, 실행 중 / 중지됨, 다운로드, 선택 …)와 표기(조사 붙여 쓰기)는 docs/COPY.md 를 따른다.
import type { MethodOutput } from '@iris-box/contract';
import type { Tone } from '@iris-box/ui';

type Status = MethodOutput<'runtime.status'>;
type Phase = Status['phase'];
type DriverId = Status['driver'];
type ConnectionState =
  MethodOutput<'iris.connections'>['connections'][number]['state'];
type BotState = MethodOutput<'bot.status'>['state'];
type CheckLevel =
  MethodOutput<'runtime.probe'>['probes'][number]['checks'][number]['level'];
type ArtifactId = MethodOutput<'runtime.artifacts'>['artifacts'][number]['id'];

export interface TagText {
  tone: Tone;
  text: string;
}

export const COMMON = {
  designStage: '개발 중인 시제품입니다. 실제 운영에는 사용하지 마세요.',
  retry: '다시 시도',
  error: '오류',
  showLog: '로그 보기',
  notImplemented: '이 버전에서는 아직 지원하지 않는 기능입니다.',
  unknownError: '알 수 없는 오류가 발생했습니다. 로그를 확인해 주세요.',
  waiting: '백엔드에 연결하는 중입니다.',
  unavailable: '이 화면은 Iris-Box 앱에서 열어야 백엔드에 연결됩니다.',
  close: '닫기',
  logEmpty: '아직 로그가 없습니다.',
  none: '—',
} as const;

/** 안드로이드 상태 (홈의 첫 칸, 화면 보기) */
export const PHASE: Record<Phase, TagText> = {
  absent: { tone: 'neutral', text: '준비 안 됨' },
  stopped: { tone: 'neutral', text: '중지됨' },
  starting: { tone: 'neutral', text: '시작 중' },
  booting: { tone: 'neutral', text: '부팅 중' },
  ready: { tone: 'good', text: '실행 중' },
  stopping: { tone: 'neutral', text: '중지 중' },
  error: { tone: 'bad', text: '오류' },
};

export const DRIVER_NAME: Record<DriverId, string> = {
  direct: 'direct',
  vm: 'vm',
};

/** 실행 방식 설명 (docs/DESIGN.md 의 드라이버) */
export const DRIVER_TEXT: Record<DriverId, string> = {
  direct:
    '이 컴퓨터의 Linux 커널과 Docker로 안드로이드를 직접 실행합니다. 커널에 binder가 있어야 합니다.',
  vm: 'Linux VM(QEMU)을 만들어 그 안에서 안드로이드를 실행합니다. 가상화 가속(KVM · WHPX · HVF)이 필요합니다.',
};

export const CONNECTION_STATE: Record<ConnectionState, TagText> = {
  connected: { tone: 'good', text: '연결됨' },
  unauthorized: { tone: 'bad', text: '인증 실패' },
  unreachable: { tone: 'bad', text: '응답 없음' },
  'tls-mismatch': { tone: 'bad', text: '인증서 불일치' },
};

export const BOT_STATE: Record<BotState, TagText> = {
  stopped: { tone: 'neutral', text: '중지됨' },
  installing: { tone: 'neutral', text: '설치 중' },
  starting: { tone: 'neutral', text: '시작 중' },
  running: { tone: 'good', text: '실행 중' },
  crashed: { tone: 'bad', text: '비정상 종료' },
  stopping: { tone: 'neutral', text: '중지 중' },
};

export const CHECK_LEVEL: Record<CheckLevel, TagText> = {
  ok: { tone: 'good', text: '정상' },
  warn: { tone: 'warn', text: '주의' },
  fail: { tone: 'bad', text: '실패' },
};

export const ARTIFACT_NAME: Record<ArtifactId, string> = {
  qemu: 'QEMU',
  'guest-image': '게스트 이미지',
  scrcpy: 'scrcpy',
  'iris-ex-apk': 'Iris-EX APK',
};

/** core 의 목록에서 받을 곳을 아직 정하지 않은 항목의 표시 (packages/core/src/artifacts/manifest.ts 의 PENDING) */
export const PENDING_VALUE = '미정';

export const HOME = {
  title: '홈',
  kpiLabel: '실행 상태',
  android: '안드로이드',
  kakaoTalk: '카카오톡',
  irisEx: 'Iris-EX',
  bot: '봇',
  recheck: '다시 점검',
  startSetup: '초기 설정 시작',
  resumeSetup: '초기 설정 계속',
  up: '안드로이드 시작',
  down: '안드로이드 중지',
  emptyTitle: '안드로이드가 아직 준비되지 않았습니다',
  emptyDescription:
    '초기 설정에서 시스템을 점검하고 필요한 파일을 다운로드한 뒤 카카오톡을 설치합니다.',
  connections: '연결',
  connectionsCaption: 'Iris-EX 연결',
  connectionsEmpty: '저장된 연결이 없습니다.',
  colName: '이름',
  colOrigin: '주소',
  colState: '상태',
  colBotId: '봇 ID',
  checks: '점검 결과',
  checksEmpty: '점검 결과가 없습니다.',
  activity: '활동 기록',
  activityEmpty: '아직 기록이 없습니다.',
  /** 활동 기록 줄 앞 아이콘의 이름 (화면 낭독기 · 툴팁) */
  activityTone: { good: '정상', warn: '주의', bad: '오류' },
  activityKept: (lines: number) =>
    `최신 기록이 맨 위에 표시됩니다. 최근 ${lines}줄까지 이 컴퓨터에 보관합니다.`,
  openLogs: '전체 로그 보기',
  setupTitle: '초기 설정이 아직 완료되지 않았습니다',
  setupProgress: (done: number, total: number) =>
    `${total}단계 중 ${done}단계를 완료했습니다. 모든 단계를 완료하면 홈에 실행 상태가 표시됩니다.`,
  resumeAt: (number: string, name: string) => `${number} ${name}부터 계속`,
  kakaoNotInstalled: { tone: 'neutral', text: '미설치' } as TagText,
  kakaoLoggedIn: { tone: 'good', text: '로그인됨' } as TagText,
  kakaoLoggedOut: { tone: 'warn', text: '로그인 필요' } as TagText,
  kakaoUnknown: { tone: 'neutral', text: '확인 불가' } as TagText,
  irisReachable: { tone: 'good', text: '연결됨' } as TagText,
  irisUnreachable: { tone: 'neutral', text: '응답 없음' } as TagText,
  botNoProject: '프로젝트 없음',
  botUnknown: '확인 불가',
  backend: '백엔드',
  updated: (ago: string) => `${ago} 갱신`,
  driverSub: (driver: string, accelerator?: string) =>
    accelerator ? `${driver} · ${accelerator}` : driver,
  realtime: (mode: string) => `감지 방식 ${mode}`,
  project: (name: string) => `프로젝트 ${name}`,
} as const;

/** Iris-EX 업데이트 — 홈의 알림과 설정의 "Iris-EX 업데이트" 칸 */
export const IRIS_UPDATE = {
  title: 'Iris-EX 업데이트',
  available: (version: string) => `Iris-EX 새 버전이 있습니다: ${version}`,
  major:
    '큰 변경이 포함된 버전입니다. 릴리스 노트를 확인한 뒤 업데이트해 주세요. 자동 업데이트에서도 이 버전은 직접 업데이트해야 합니다.',
  update: '업데이트',
  updating: '업데이트 중…',
  confirmTitle: 'Iris-EX 업데이트',
  confirmLead: (version: string) =>
    `Iris-EX ${version} 버전을 다운로드하고 SHA-256을 확인한 뒤 적용합니다.`,
  confirmRestart:
    '안드로이드가 실행 중이면 다시 시작합니다. 그동안 봇이 잠시 중지됩니다.',
  cancel: '취소',
  mismatch: (running: string, installed: string) =>
    `실행 중인 Iris-EX(${running})와 다음에 시작할 때 사용할 버전(${installed})이 다릅니다. 안드로이드를 다시 시작하면 적용됩니다.`,
  restart: '안드로이드 다시 시작',
  restarting: '다시 시작하는 중…',
  restartTitle: '안드로이드 다시 시작',
  restartLead:
    '안드로이드를 중지한 뒤 다시 시작합니다. 그동안 봇이 잠시 중지됩니다.',
  section: 'Iris-EX 업데이트',
  sectionDescription:
    'Iris-EX 새 버전은 GitHub의 Iris-EX 릴리스에서 확인합니다. 다운로드한 파일은 릴리스의 SHA-256과 같을 때만 사용합니다.',
  modeRow: '업데이트 방식',
  modeDescription:
    '자동으로 업데이트하면 안드로이드를 시작할 때 새 버전을 다운로드해 바로 사용합니다. 실행 중인 안드로이드를 자동으로 다시 시작하지는 않습니다.',
  modeLabel: 'Iris-EX 업데이트 방식',
  modeNotify: '알림만 (기본)',
  modeAuto: '자동으로 업데이트',
  running: '실행 중인 버전',
  installed: '다음 시작에 사용할 버전',
  latest: '최신 버전',
  upToDate: '최신 버전입니다',
  notChecked: '확인 불가',
  own: '직접 지정한 APK',
  ownDescription:
    '직접 지정한 Iris-EX APK를 사용 중이라 업데이트하지 않습니다.',
  checksOff:
    '새 버전 확인이 꺼져 있습니다. 트레이 메뉴의 "새 버전 확인"을 켜면 Iris-EX 새 버전도 확인합니다.',
  recheck: '다시 확인',
} as const;

export const SETUP = {
  title: '초기 설정',
  stepsLabel: '설정 단계',
  stepDone: '완료',
  stepNow: '진행 중',
  back: '이전',
  next: '다음',
  exit: '나중에 하기',
  restarted:
    '초기 설정이 완료되기 전에 앱이 종료되어 1단계부터 다시 표시합니다. 완료 체크 표시가 있는 단계는 "다음" 버튼을 눌러 넘어가세요. 다운로드한 파일과 안드로이드 데이터는 그대로 남아 있습니다.',
  steps: {
    notice: '시작 전 안내',
    check: '시스템 점검',
    download: '파일 다운로드',
    android: '안드로이드 시작',
    kakao: '카카오톡 설치',
    login: '로그인',
    verify: '연결 확인',
    remote: '기존 Iris에 연결',
  },
  notice: {
    lead: '시작하기 전에 반드시 읽어 주세요.',
    risk: '카카오톡 데이터를 읽고 메시지를 자동으로 보내는 행위는 카카오 이용약관·운영정책에 위반될 수 있으며, 계정이 제한되거나 정지될 수 있습니다.',
    throwaway:
      '잃어도 되는 계정으로 시작하세요. 사용 중인 개인 계정이나 업무 계정은 사용하지 마세요.',
    sub: '로그인할 때는 휴대폰은 그대로 두고 이 기기를 보조 기기로 연결합니다. 로그인 화면에서 반드시 "서브로 사용하기"를 선택하세요.',
    unrelated:
      '이 프로젝트는 카카오와 관계가 없습니다. 개발 중인 시제품이므로 실제 운영에는 사용하지 마세요.',
    apk: '카카오톡 APK는 앱에 포함되어 있지 않으며, 앱이 대신 다운로드하지도 않습니다. 직접 받은 파일을 5단계에서 선택합니다.',
    host: '안드로이드는 특권 컨테이너로 실행되며, direct 방식에서는 호스트의 커널 설정 일부가 재부팅할 때까지 변경됩니다. 전용 컴퓨터나 VM 사용을 권장합니다.',
    consent: '위 내용을 읽었으며, 잃어도 되는 계정으로 시작합니다.',
  },
  check: {
    lead: '이 컴퓨터에서 안드로이드를 어떤 방식으로 실행할 수 있는지 확인합니다. 시스템은 변경하지 않습니다.',
    running: '점검 중입니다.',
    selected: (driver: string) =>
      `이 컴퓨터에서는 ${driver} 방식으로 실행합니다.`,
    noneUsable:
      '이 컴퓨터에서는 아직 안드로이드를 실행할 수 없습니다. 아래 해결 방법을 적용한 뒤 다시 점검해 주세요.',
    choiceNote:
      '자동을 선택하면 점검 결과에 따라 방식을 정합니다(둘 다 사용 가능하면 direct). 직접 선택한 방식을 이 컴퓨터에서 사용할 수 없으면 안드로이드를 시작하지 않습니다.',
    choiceLabel: '실행 방식 선택',
    choiceAuto: '자동',
    chosenUnusable: (driver: string) =>
      `선택한 ${driver} 방식을 이 컴퓨터에서 사용할 수 없습니다. 아래 해결 방법을 적용하거나 다른 방식을 선택해 주세요.`,
    usable: { tone: 'good', text: '사용 가능' } as TagText,
    unusable: { tone: 'bad', text: '사용 불가' } as TagText,
    chosen: '선택됨',
    accelerator: (name: string) => `가속 ${name}`,
    fixes: '해결 방법',
    matrix: '지원 현황',
    matrixCaption: '운영체제·실행 방식별 확인 현황',
    matrixNote:
      '"일부"는 카카오톡 계정 없이 가능한 항목만 확인했다는 뜻입니다. 카카오톡 로그인과 메시지 송수신은 아직 어떤 환경에서도 확인하지 못했습니다.',
    colOs: '운영체제',
    colDriver: '실행 방식',
    colStatus: '확인 상태',
    remoteLead:
      '다른 곳에서 이미 Iris(-EX)를 실행 중이라면 그 주소에 연결만 해도 됩니다.',
    remote: '기존 Iris에 연결',
    recheck: '다시 점검',
  },
  download: {
    lead: '아래 파일을 다운로드합니다. 처음 한 번만 다운로드하며, 완료 후 해시(SHA-256)를 검증합니다.',
    caption: '다운로드할 파일',
    colWhat: '항목',
    colSize: '크기',
    colLicense: '라이선스',
    colSource: '출처',
    colState: '상태',
    installed: { tone: 'good', text: '완료' } as TagText,
    toDownload: { tone: 'neutral', text: '대기' } as TagText,
    pending: { tone: 'warn', text: '출처 미정' } as TagText,
    pendingNote:
      '"출처 미정" 항목은 다운로드 주소와 해시가 아직 정해지지 않아 다운로드할 수 없습니다. 이 버전에서는 다운로드에 실패할 수 있습니다.',
    androidImage: '안드로이드 이미지 (redroid)',
    androidImageSize: '약 0.87GB',
    androidImageSource: 'Docker Hub (redroid/redroid)',
    androidImageNote: '이 컴퓨터(또는 VM)의 docker가 직접 다운로드합니다',
    noKakao: '카카오톡 APK는 다운로드하지 않습니다. 5단계에서 직접 선택합니다.',
    consent:
      '위 파일의 라이선스와 출처를 확인했으며, 이 컴퓨터에 다운로드하는 데 동의합니다.',
    start: '다운로드 시작',
    done: '필요한 파일을 모두 다운로드했습니다.',
    running: '다운로드 중',
    sizeUnknown: '미정',
  },
  android: {
    lead: '안드로이드 이미지를 만들어 시작한 뒤 부팅이 끝날 때까지 기다립니다. 몇 분 정도 걸릴 수 있습니다.',
    running: '시작 중',
    done: '안드로이드가 시작되었습니다.',
    start: '안드로이드 시작',
    notReady:
      '안드로이드가 시작되지 않았습니다. 로그를 확인한 뒤 다시 시도해 주세요.',
  },
  kakao: {
    lead: '직접 다운로드한 카카오톡 설치 파일을 선택합니다. APK 파일, 분할 APK(파일 여러 개), 묶음 파일(APKM·XAPK·APKS) 모두 사용할 수 있습니다.',
    pick: '설치 파일 선택',
    repick: '다른 파일 선택',
    checking: '설치 파일을 확인하는 중…',
    format: {
      apk: 'APK',
      split: '분할 APK',
      apkm: 'APKM',
      xapk: 'XAPK',
      apks: 'APKS',
      zip: '묶음 파일(zip)',
    },
    fileLine: (version: string, format: string, parts: number) =>
      `선택한 파일: 카카오톡 ${version} · ${format} · APK ${parts}개`,
    installedLine: (version: string | null) =>
      version ? `현재 설치된 버전: ${version}` : '현재 설치된 버전: 미설치',
    change: {
      install: '이 버전을 설치합니다.',
      upgrade:
        '새 버전으로 업데이트합니다. 카카오톡 데이터와 로그인은 유지됩니다.',
      same: '같은 버전을 다시 설치합니다. 카카오톡 데이터와 로그인은 유지됩니다.',
      downgrade:
        '이전 버전으로 변경하려면 카카오톡을 삭제한 뒤 다시 설치해야 합니다.',
    },
    skipped: (count: number) =>
      `이 기기에 필요 없는 분할 APK ${count}개는 설치하지 않습니다.`,
    install: '설치',
    reinstall: '삭제 후 다시 설치',
    confirmTitle: '카카오톡 다시 설치',
    confirm: '계속',
    confirmBody:
      "카카오톡을 삭제하고 다시 설치합니다. 카카오톡 데이터가 지워져 다시 로그인해야 합니다. 로그인은 '화면 보기'에서 합니다.",
    reasonDowngrade: (installed: string, file: string) =>
      `설치된 버전(${installed})보다 낮은 버전(${file})은 덮어 설치할 수 없습니다.`,
    reasonSignature: '설치된 카카오톡과 서명이 달라 덮어 설치할 수 없습니다.',
    reinstalled:
      "카카오톡을 다시 설치했습니다. '화면 보기'에서 다시 로그인하세요.",
    picking: '파일을 선택하는 중입니다.',
    installing: '설치 중',
    installed: (version?: string) =>
      version
        ? `카카오톡 ${version} 버전을 설치했습니다.`
        : '카카오톡을 설치했습니다.',
    notInstalled:
      '설치를 마쳤지만 카카오톡을 찾을 수 없습니다. 카카오톡 APK 파일이 맞는지 확인해 주세요.',
    noPick: '파일 선택은 Iris-Box 앱에서만 할 수 있습니다.',
    noDownload:
      '카카오톡 APK는 앱이 다운로드해 주지 않습니다. 공식 배포처에서 직접 받은 파일을 사용하세요.',
    settingsTitle: '카카오톡',
    settingsDescription:
      '설치 파일을 선택해 카카오톡을 설치하거나 버전을 변경합니다. 안드로이드가 실행 중일 때만 할 수 있습니다.',
  },
  login: {
    lead: '안드로이드 화면을 열어 카카오톡에 로그인합니다. 휴대폰 카카오톡에 표시되는 인증번호가 필요합니다.',
    must: '필수 확인',
    warning:
      '로그인 화면에서 반드시 "서브로 사용하기"를 선택하세요. 이 선택지가 보이지 않으면 진행을 멈추세요. 휴대폰이 로그아웃될 수 있습니다.',
    throwaway: '잃어도 되는 계정으로 로그인하세요.',
    open: '화면 열기',
    opened:
      '화면 창을 열었습니다. 로그인을 마친 뒤 아래 "로그인 확인"을 눌러 주세요.',
    notOpened: '화면 창을 열지 못했습니다.',
    fallback:
      '화면이 열리지 않으면 설정의 점검 결과에서 scrcpy가 다운로드되었는지 확인한 뒤 "화면 보기" 메뉴에서 다시 열어 보세요. 이 컴퓨터에 scrcpy가 설치되어 있으면 그것을 사용합니다.',
    confirm: '로그인 확인',
    notYet:
      '아직 로그인이 확인되지 않았습니다. 로그인을 마친 뒤 다시 눌러 주세요.',
    done: '로그인을 확인했습니다.',
  },
  verify: {
    lead: 'Iris-EX의 응답을 확인합니다: 버전, 실시간 감지 방식, 봇 ID.',
    check: '다시 확인',
    ok: 'Iris-EX가 정상적으로 응답합니다.',
    notReachable:
      'Iris-EX가 응답하지 않습니다. 카카오톡에 로그인한 뒤 Iris-EX가 시작되기까지 몇 초 걸릴 수 있습니다.',
    version: '버전',
    realtime: '실시간 감지 방식',
    botId: '봇 ID',
    finish: '홈으로 이동',
  },
  remote: {
    lead: '다른 곳에서 실행 중인 Iris-EX의 주소와 토큰을 입력합니다. 3~6단계는 건너뜁니다.',
    saved: '연결을 저장했습니다.',
    finish: '홈으로 이동',
  },
} as const;

export const SCREEN = {
  title: '화면 보기',
  lead: '안드로이드 화면을 별도 창(scrcpy)으로 엽니다. 로그인처럼 직접 조작해야 할 때 사용합니다.',
  state: '상태',
  open: '화면 열기',
  opened: '화면 창을 열었습니다. 창을 닫으면 adb 연결도 함께 종료됩니다.',
  notOpened: '화면 창을 열지 못했습니다.',
  what: '화면 창 안내',
  whatText:
    '안드로이드 화면이 이 앱과 분리된 별도 창으로 열립니다. 마우스와 키보드로 직접 조작할 수 있습니다.',
  adb: '화면을 여는 동안에만 이 컴퓨터 내부(127.0.0.1)에서 adb를 엽니다. 외부에서는 접속할 수 없으며, 창을 닫으면 함께 닫힙니다.',
  scrcpyReady: (version: string) => `scrcpy ${version} 준비됨`,
  scrcpyMissing: (size: string, license: string) =>
    `scrcpy를 다운로드해야 합니다 (${size}, ${license}). 초기 설정의 "파일 다운로드" 단계에서 함께 다운로드합니다. 이 컴퓨터에 scrcpy가 설치되어 있으면 그것을 사용합니다.`,
  scrcpyUnknown: 'scrcpy 다운로드 여부를 확인하지 못했습니다.',
  androidOn: '안드로이드 실행 중',
  androidOff: (phase: string) =>
    `안드로이드가 실행 중이 아니어서 화면을 열 수 없습니다 (현재: ${phase}). 홈에서 먼저 안드로이드를 시작해 주세요.`,
} as const;

export const SETTINGS = {
  title: '설정',
  theme: '화면',
  themeRow: '테마',
  themeDescription: '시스템 설정을 따르거나 밝게 또는 어둡게 고정합니다.',
  themeLabel: '테마 선택',
  driver: '실행 방식',
  driverDescription:
    '이 컴퓨터에서 안드로이드를 실행하는 방식입니다. 자동을 선택하면 점검 결과에 따라 정합니다.',
  driverSelected: '현재 방식',
  driverChoice: '방식 선택',
  driverChoiceDescription:
    '자동을 선택하면 점검 결과에 따라 정합니다. 변경한 방식은 다음에 안드로이드를 시작할 때부터 적용됩니다(실행 중이면 중지한 뒤).',
  driverNone: '사용 가능한 방식이 없습니다',
  recheck: '다시 점검',
  connections: '연결',
  connectionsDescription:
    'Iris-EX의 주소와 토큰입니다. 토큰은 저장한 뒤 다시 표시하지 않습니다.',
  addConnection: '연결 추가',
  changeToken: '토큰 변경',
  noConnections:
    '저장된 연결이 없습니다. "연결 추가"로 다른 곳에서 실행 중인 Iris-EX를 등록할 수 있습니다.',
  secrets: '비밀값 보호',
  secretsDescription: '토큰 같은 비밀값을 이 컴퓨터에서 보호하는 방식입니다.',
  secretsLevel: {
    os: {
      tone: 'good',
      text: '운영체제 키체인',
      detail: '운영체제의 키체인으로 암호화해 저장합니다.',
    },
    weak: {
      tone: 'warn',
      text: '파일 권한',
      detail:
        '이 컴퓨터에는 운영체제 키체인이 없어 비밀값 파일을 파일 권한(0600)으로만 보호합니다.',
    },
    unavailable: {
      tone: 'bad',
      text: '저장 불가',
      detail:
        '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다. 토큰 저장 기능을 사용할 수 없습니다.',
    },
  } as Record<
    'os' | 'weak' | 'unavailable',
    { tone: Tone; text: string; detail: string }
  >,
  secretsNow: '현재 보호 수준',
  secretsUnknown: '앱 외부에서 열려 있어 확인할 수 없습니다.',
  runner: '봇 실행',
  runnerDescription:
    '봇의 설치·빌드·실행에 사용할 Node입니다. 기본값은 내장 Node이므로 Node.js를 따로 설치하지 않아도 됩니다.',
  runnerChoice: '사용할 Node',
  runnerChoiceLabel: '사용할 Node 선택',
  runnerBundled: '내장 Node',
  runnerSystem: '이 컴퓨터의 Node.js',
  runnerApply: '변경 사항은 다음에 시작하는 봇부터 적용됩니다.',
  runnerFound: '감지된 Node.js',
  runnerNotFound: '찾을 수 없음',
  runnerTooOld:
    '감지된 Node.js가 22.12보다 낮아 사용할 수 없습니다. 내장 Node를 사용하거나 Node.js를 업데이트해 주세요.',
  editors: '편집기',
  editorsDescription: '"편집기로 열기"에 사용할 편집기를 선택합니다.',
  editorsLabel: '편집기 선택',
  editorsEmpty:
    '감지된 편집기가 없습니다. 편집기로 열 때 운영체제의 파일 관리자에서 폴더를 엽니다.',
  editorAuto: '자동 (감지된 순서대로)',
  quit: '앱 종료',
  quitDescription:
    '창을 닫으면 안드로이드나 봇이 실행 중일 때는 창만 닫히고 백그라운드에서 계속 실행됩니다. 트레이(macOS는 메뉴 막대)의 Iris-Box 아이콘에서 다시 열거나 종료할 수 있습니다.',
  quitChoice: '실행 중일 때 종료하면',
  quitChoiceLabel: '종료할 때 동작 선택',
  quitAsk: '묻기',
  quitBackground: '백그라운드에서 계속',
  quitStop: '모두 중지',
  quitHelp: {
    ask: '종료할 때 안드로이드나 봇이 실행 중이면 백그라운드에서 계속 실행할지, 모두 중지하고 종료할지 묻습니다.',
    background:
      '종료해도 창만 닫히고 안드로이드·봇·Iris-EX는 계속 실행됩니다. 완전히 종료하려면 이 설정을 변경하거나 안드로이드와 봇을 먼저 중지해 주세요.',
    stop: '종료할 때 묻지 않고 봇과 안드로이드를 중지한 뒤 종료합니다. 1분 정도 걸릴 수 있습니다.',
  },
  about: '정보',
  aboutDescription:
    '이 앱에 포함된 구성 요소와 다운로드하는 파일의 라이선스 및 출처입니다.',
  backendVersion: '백엔드 버전',
  licenses: '오픈 소스 라이선스',
  open: '보기',
} as const;

export const CONNECTION_FORM = {
  title: '연결 추가',
  editTitle: (name: string) => `연결 수정 — ${name}`,
  name: '이름',
  nameHint: '화면에 표시할 이름 (최대 40자)',
  url: '주소',
  urlHint: '예: http://127.0.0.1:3000 · 다른 컴퓨터라면 https를 권장합니다',
  urlAgain: (origin: string) =>
    `현재: ${origin} — http:// 또는 https://를 포함해 주소를 다시 입력해 주세요`,
  token: '토큰',
  tokenHint: '저장한 뒤에는 다시 표시하지 않습니다.',
  tokenKeep: '저장됨. 변경할 때만 입력하세요',
  save: '저장',
  saving: '저장 중',
  saved: '저장됨',
  cancel: '취소',
  nameRequired: '이름을 입력해 주세요.',
  urlRequired: '주소를 입력해 주세요.',
  urlInvalid: '주소는 http:// 또는 https://로 시작해야 합니다.',
  tokenRequired: '토큰을 입력해 주세요.',
  notSaved: '연결을 저장하지 못했습니다. 주소와 토큰을 확인해 주세요.',
  fingerprintTitle: '서버 인증서 지문 확인',
  fingerprintLead:
    '이 서버의 인증서 지문입니다. Iris-EX를 실행하는 컴퓨터에 표시된 지문과 한 글자도 다르지 않은지 확인하세요. 다르면 저장하지 마세요.',
  fingerprintAccept: '이 지문으로 저장',
  fingerprintCancel: '저장 안 함',
} as const;

export const LICENSES = {
  title: '오픈 소스 라이선스',
  back: '설정으로 돌아가기',
  lead: '이 앱에 포함된 구성 요소와 초기 설정에서 다운로드하는 파일의 라이선스입니다. 고지문 전문은 각 출처에 있습니다.',
  app: '이 앱',
  appText:
    'Iris-Box는 MIT 라이선스로 공개된 소프트웨어입니다. 카카오와 관계가 없습니다.',
  bundled: '앱에 포함된 구성 요소',
  bundledCaption: '앱에 포함된 npm 패키지',
  runtime: 'Electron · Chromium',
  electronText: (version: string) =>
    `Electron ${version}(MIT) 위에서 실행됩니다. Electron에는 Chromium(BSD-3-Clause 외)과 Node.js(MIT)가 포함되어 있으며, 해당 구성 요소의 고지문은 Electron 배포물에 포함된 LICENSES.chromium.html에 있습니다.`,
  fonts: '글꼴',
  fontsCaption: '앱에 포함된 글꼴',
  downloaded: '초기 설정에서 다운로드하는 파일',
  downloadedCaption: '다운로드하는 파일',
  downloadedNote:
    '이 파일들은 앱에 포함하지 않으며, 사용자가 동의한 뒤 각 공식 출처에서 다운로드합니다.',
  scrcpyParts: 'scrcpy 묶음의 구성 요소',
  scrcpyPartsCaption: 'scrcpy 묶음에 포함된 구성 요소',
  scrcpyPartsNote:
    'scrcpy 공식 릴리스를 수정 없이 그대로 사용합니다. 라이선스는 각 프로젝트가 명시한 것이며, 고지문은 각 출처에 있습니다.',
  colName: '이름',
  colVersion: '버전',
  colLicense: '라이선스',
  colSource: '출처',
  artifactsError: '다운로드 파일 목록을 불러오지 못했습니다.',
} as const;

/** 처음 실행 2단계 · 설정의 지원 현황 — docs/VERIFICATION.md 의 현황표를 옮긴 것 (테스트가 문서와 맞는지 본다) */
export const SUPPORT_MATRIX: readonly {
  os: string;
  driver: string;
  status: '일부' | '미검증' | '불가';
  note: string;
}[] = [
  {
    os: 'Linux (x86_64)',
    driver: 'direct',
    status: '일부',
    note: '확인 항목 1~5 통과 (Ubuntu 26.04)',
  },
  {
    os: 'Linux (x86_64)',
    driver: 'vm',
    status: '일부',
    note: '확인 항목 1~4 통과 (Ubuntu 24.04, 중첩 KVM)',
  },
  {
    os: 'Linux (ARM64)',
    driver: 'direct',
    status: '미검증',
    note: '아직 검증되지 않았습니다',
  },
  {
    os: 'macOS (Apple Silicon)',
    driver: 'vm',
    status: '미검증',
    note: 'HVF 환경에서는 아직 검증되지 않았습니다',
  },
  {
    os: 'macOS (Intel)',
    driver: 'vm',
    status: '미검증',
    note: '아직 검증되지 않았습니다',
  },
  {
    os: 'macOS',
    driver: 'Docker Desktop · OrbStack에서 direct',
    status: '불가',
    note: 'VM 커널에 binder가 없습니다',
  },
  {
    os: 'Windows 10/11',
    driver: 'vm',
    status: '미검증',
    note: 'WHPX 환경에서는 아직 검증되지 않았습니다',
  },
  {
    os: 'Windows',
    driver: 'WSL2 · Docker Desktop에서 direct',
    status: '불가',
    note: 'WSL2 공식 커널에 binder가 없습니다',
  },
];

export const SUPPORT_TONE: Record<
  (typeof SUPPORT_MATRIX)[number]['status'],
  Tone
> = {
  일부: 'warn',
  미검증: 'neutral',
  불가: 'bad',
};

export type HostOs = 'windows' | 'mac' | 'linux';

/** 실행 방식을 쓸 수 없을 때 운영체제별로 고치는 방법 (docs/HOSTS.md, ARCHITECTURE.md 의 처음 실행 흐름) */
export const FIXES: Record<HostOs, Record<DriverId, readonly string[]>> = {
  linux: {
    direct: [
      'Ubuntu: sudo apt install linux-modules-extra-$(uname -r) 뒤 sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"',
      'Docker를 설치하고, 현재 사용자가 docker를 사용할 수 있도록 설정합니다.',
      '16K 페이지 커널(Raspberry Pi 5 기본 커널 등)에서는 direct를 사용할 수 없습니다. vm을 사용하세요.',
    ],
    vm: [
      'BIOS/UEFI 설정에서 가상화(Intel VT-x · AMD-V)를 켭니다.',
      '/dev/kvm이 있는지 확인하고, 현재 사용자를 kvm 그룹에 추가합니다: sudo usermod -aG kvm $USER (이후 다시 로그인)',
    ],
  },
  windows: {
    direct: [
      'Windows에서는 direct를 사용할 수 없습니다(WSL2 공식 커널에 binder가 없음). vm을 사용합니다.',
    ],
    vm: [
      'BIOS/UEFI 설정에서 가상화(Intel VT-x · AMD-V)를 켭니다.',
      '위의 "가속 켜기" 버튼으로 "Windows 하이퍼바이저 플랫폼"을 켜고(관리자 권한 창에서 "예" 선택) 컴퓨터를 다시 시작합니다.',
      '혼자 쓰는 PC라면 아래 "제어 채널" 항목에서 "이 PC는 나 혼자 사용합니다 — 제어 채널 켜기"에 체크합니다.',
    ],
  },
  mac: {
    direct: [
      'macOS에서는 direct를 사용할 수 없습니다(Docker Desktop · OrbStack의 VM 커널에 binder가 없음). vm을 사용합니다.',
    ],
    vm: [
      'Hypervisor.framework를 사용하므로 따로 설정할 것은 없습니다. 위의 "가상화 가속" 항목이 "사용 불가"로 표시되면 함께 표시된 사유를 확인해 주세요. macOS에서는 아직 검증되지 않았습니다.',
    ],
  },
};

type AccelStatus = MethodOutput<'runtime.accelerator'>;

/** 가상화 가속 (처음 설정의 점검 단계, 설정 → 실행 방식). 관리자 권한이 필요한 일은 운영체제가 묻는다 (UAC) */
export const ACCEL = {
  title: '가상화 가속',
  lead: 'vm 방식은 CPU의 가상화 기능을 사용해야 충분한 속도로 실행됩니다.',
  /** 상태 태그 */
  tag: (s: AccelStatus): TagText => {
    if (s.available)
      return s.slow
        ? { tone: 'warn', text: '가속 없음 · 느림' }
        : { tone: 'good', text: '사용 가능' };
    if (s.reason === 'reboot') return { tone: 'warn', text: '다시 시작 필요' };
    if (s.reason === 'unknown') return { tone: 'warn', text: '확인 불가' };
    return { tone: 'bad', text: '사용 불가' };
  },
  slow: '가속 없이 CPU를 에뮬레이션합니다(tcg). 시작은 되지만 실사용이 어려울 만큼 느립니다. 설정 파일(.env)에서 IRIS_BOX_VM_ACCEL을 삭제하면 가속을 사용합니다.',
  enable: '가속 켜기 (관리자 권한 창이 표시됩니다)',
  enabling:
    '관리자 권한 창(UAC)에서 "예"를 눌러 주세요. 창이 보이지 않으면 작업 표시줄에서 깜빡이는 아이콘을 눌러 주세요.',
  enableNote:
    '처음 한 번만 하면 됩니다. "예"를 누르면 Windows가 "Windows 하이퍼바이저 플랫폼" 기능을 켭니다.',
  rebootTitle: '다시 시작 필요',
  reboot:
    '가속을 켰습니다. 컴퓨터를 다시 시작해야 적용됩니다. 작업 중인 내용을 저장한 뒤 시작 → 전원 → 다시 시작을 선택하세요. 다시 시작한 뒤 Iris-Box를 열면 이 화면에서 가속 상태를 다시 확인합니다.',
  already: '이미 사용 가능합니다. 추가로 할 일은 없습니다.',
  recheck: '다시 확인',
  resign:
    '다운로드한 QEMU에 하이퍼바이저 권한 서명이 없습니다. 안드로이드를 시작할 때 Iris-Box가 자동으로 다시 서명합니다.',
  manualTitle: '직접 설정하는 방법',
  manualLead: '버튼으로 켜지 못했다면 아래 순서대로 직접 설정할 수 있습니다.',
  steps: {
    'powershell-admin': [
      '화면 왼쪽 아래의 시작 버튼을 누르고 "PowerShell"을 검색합니다.',
      '"Windows PowerShell"에서 "관리자 권한으로 실행"을 누르고, 확인 창에서 "예"를 누릅니다.',
      '아래 명령을 "복사" 버튼으로 복사한 뒤, 파란색 PowerShell 창에서 마우스 오른쪽 버튼을 눌러 붙여 넣고 Enter를 누릅니다.',
      '완료되면 컴퓨터를 다시 시작합니다.',
    ],
    terminal: [
      '터미널을 엽니다.',
      '아래 명령을 복사해 붙여 넣고 Enter를 누릅니다 (비밀번호를 물으면 이 컴퓨터의 로그인 비밀번호를 입력).',
      '로그아웃한 뒤 다시 로그인하고 "다시 확인"을 누릅니다.',
    ],
  } as const,
  command: '명령',
  copy: '복사',
  copied: '복사됨',
  copyFailed:
    '복사하지 못했습니다. 명령을 마우스로 드래그해 선택한 뒤 Ctrl+C로 복사하세요.',
} as const;

/**
 * vm 방식의 제어 채널 (처음 설정의 점검 단계, 설정 → 실행 방식). Windows 에서만 보인다: 앱이 VM 을 다루는 통로를
 * 인증 없는 127.0.0.1 TCP 포트로 열어야 해서, 사용자가 "이 PC 는 나 혼자 쓴다"고 골라야 켠다 (core 의 CONTROL_TEXT).
 */
export const CONTROL = {
  title: '제어 채널',
  lead: 'Windows에서 vm 방식을 사용하려면 제어 채널을 켜야 합니다. 앱이 안드로이드 VM을 제어하는 통로를 이 컴퓨터 내부의 포트(127.0.0.1)로 엽니다.',
  risk: '이 통로에는 비밀번호가 없어서, 이 PC에서 실행되는 모든 프로그램이(이 PC를 함께 쓰는 다른 사람의 Windows 계정에서 실행되는 프로그램 포함) 안드로이드를 제어할 수 있습니다.',
  consent: '이 PC는 나 혼자 사용합니다 — 제어 채널 켜기',
  on: { tone: 'warn', text: '켜짐' } satisfies TagText,
  off: { tone: 'bad', text: '꺼짐' } satisfies TagText,
  offNote:
    '다른 사람과 함께 쓰는 PC라면 켜지 마세요. 이 경우 Windows에서 vm 방식을 사용할 수 없습니다.',
  onNote:
    '제어 채널이 켜져 있습니다. 나중에 이 PC를 다른 사람과 함께 쓰게 되면 체크를 해제해 끄세요 (안드로이드를 중지한 뒤).',
  saving: '변경 중…',
} as const;

/** 설정 → 프로젝트 → 허용 주소 (docs/STUDIO.md 2.6, 화면 9) */
export const ALLOWED = {
  section: '허용 주소',
  /** Studio(WP-13)의 HTTP 블록이 "설정 → 허용 주소"로 보낼 때 쓰는 자리 이름 */
  anchor: 'allowed-hosts',
  title: '사설망 주소 허용',
  explain: [
    'HTTP 요청 동작은 기본적으로 인터넷의 공개 주소로만 요청을 보냅니다. 여기에 추가한 주소는 집이나 회사 내부의 기기여도 요청할 수 있게 됩니다.',
    '대화방의 메시지가 요청에 포함될 수 있으므로, 대화방 참여자 누구나 봇을 통해 이 기기에 요청을 보낼 수 있다는 뜻입니다.',
    '꼭 필요한 기기 하나와 포트 하나만 추가해 주세요. 공유기 관리 화면은 추가하지 마세요.',
    '이 컴퓨터(127.0.0.1)와 Iris 주소는 추가해도 허용되지 않습니다.',
  ],
  project: '프로젝트',
  noProject:
    '아직 봇 프로젝트가 없습니다. Studio에서 프로젝트를 만들면 여기에서 허용 주소를 추가할 수 있습니다.',
  caption: '허용 주소',
  colHost: '호스트',
  colPorts: '포트',
  colNote: '메모',
  colRemove: '삭제',
  remove: '삭제',
  removeLabel: (host: string) => `${host} 삭제`,
  empty:
    '허용된 사설망 주소가 없습니다. HTTP 요청 동작은 공개 주소로만 요청을 보냅니다.',
  defaultPorts: '80, 443 (기본값)',
  add: '추가',
  host: '호스트',
  hostHint:
    '호스트 이름 · IP · 대역(예: nas.home.arpa, 192.168.0.20, 192.168.10.0/24)',
  ports: '포트',
  portsHint: '쉼표로 구분합니다. 비워 두면 80과 443만 허용합니다.',
  note: '메모',
  hostInvalid:
    '호스트 이름, IP 또는 192.168.0.0/24 형식으로 입력해 주세요. 별표(*)는 사용할 수 없습니다.',
  hostDuplicate:
    '이미 추가된 호스트입니다. 포트는 한 줄에 모아서 입력해 주세요.',
  portsInvalid:
    '포트는 1~65535 범위의 숫자를 최대 10개까지 쉼표로 구분해 입력해 주세요.',
  full: '허용 주소는 최대 20개까지 추가할 수 있습니다.',
  save: '저장',
  saving: '저장 중',
  saved: '저장했습니다.',
  dirty: '저장하지 않은 변경 사항이 있습니다.',
  confirmTitle: '이 주소를 허용할까요?',
  confirmLead:
    '봇이 아래 주소로 요청할 수 있게 됩니다. 대화방 참여자 누구나 봇을 통해 이 기기에 요청을 보낼 수 있습니다.',
  confirmAccept: '허용하고 저장',
  confirmCancel: '취소',
  issueError: '오류',
  issueWarning: '주의',
  ackTitle: '이 프로젝트에 허용 주소가 있습니다',
  ackLead:
    '이 앱에서 처음 여는 프로젝트입니다. 다른 사람이 만든 프로젝트라면 이 주소가 내 네트워크의 기기를 가리킬 수 있습니다. 목록을 확인한 뒤 봇을 시작하세요.',
  ackAccept: '이 주소를 허용합니다',
  ackStale:
    '그 사이 프로젝트 파일의 허용 주소가 변경되어 확인을 저장하지 않았습니다. 변경된 목록을 다시 불러왔으니 확인해 주세요.',
} as const;
