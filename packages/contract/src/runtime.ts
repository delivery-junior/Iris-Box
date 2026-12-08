// runtime.* — 안드로이드 인스턴스(드라이버), 내려받기, 화면(scrcpy).
// android 셸, adb 포트, 토큰 값은 이 계약에 없다 — 화면(renderer)은 결과만 받는다.
import {
  ACCEL_REASONS,
  ACCELERATORS,
  APK_FORMATS,
  ARTIFACT_IDS,
  DRIVER_IDS,
  KAKAO_CHANGES,
  RUNTIME_PHASES,
} from '@iris-box/core';
import { Type } from 'typebox';
import { event, method } from './define.ts';

const Empty = Type.Object({}, { additionalProperties: false });

export const HostCheck = Type.Object({
  level: Type.Enum(['ok', 'warn', 'fail']),
  title: Type.String(),
  detail: Type.Optional(Type.String()),
});

export const DriverProbe = Type.Object({
  driver: Type.Enum(DRIVER_IDS),
  usable: Type.Boolean(),
  checks: Type.Array(HostCheck),
  accelerator: Type.Optional(Type.String()),
});

/**
 * vm 드라이버의 가상화 가속 상태 (core 의 AcceleratorStatus). 화면이 "가속 켜기" 단추와, 손으로 할 때의 명령을 그린다.
 * 관리자 권한이 필요한 일은 백엔드가 하지 않고 enableAccelerator 가 UAC 창을 띄워 운영체제에 묻는다.
 */
export const AcceleratorStatus = Type.Object({
  accelerator: Type.Union([Type.Enum(ACCELERATORS), Type.Null()]),
  label: Type.String(),
  available: Type.Boolean(),
  reason: Type.Enum(ACCEL_REASONS),
  detail: Type.String(),
  canEnable: Type.Boolean(),
  slow: Type.Boolean(),
  manual: Type.Optional(
    Type.Object({
      command: Type.String({ minLength: 1 }),
      shell: Type.Enum(['powershell-admin', 'terminal']),
    })
  ),
  resign: Type.Optional(Type.Boolean()),
});

/**
 * vm 드라이버의 제어 채널 (core 의 ControlChannelStatus). required 면 이 운영체제(Windows)에서는 인증 없는 127.0.0.1 TCP 포트로
 * VM 을 다뤄야 해서, 사용자가 허용(allowed)해야 vm 방식이 켜진다.
 */
export const ControlChannelStatus = Type.Object({
  required: Type.Boolean(),
  allowed: Type.Boolean(),
});

export const RuntimeStatus = Type.Object({
  driver: Type.Enum(DRIVER_IDS),
  phase: Type.Enum(RUNTIME_PHASES),
  message: Type.Optional(Type.String()),
  android: Type.Object({ booted: Type.Boolean() }),
  kakaoTalk: Type.Object({
    installed: Type.Boolean(),
    version: Type.Optional(Type.String()),
    loggedIn: Type.Union([Type.Boolean(), Type.Literal('unknown')]),
  }),
  irisEx: Type.Object({
    reachable: Type.Boolean(),
    version: Type.Optional(Type.String()),
    realtimeMode: Type.Optional(Type.String()),
  }),
});

const KakaoVersion = Type.Object({
  versionName: Type.String(),
  versionCode: Type.Number(),
});

/** 고른 카카오톡 설치 파일로 무엇이 바뀌는지 (core 의 KakaoApkPlan). 설치 전에 보여 준다 */
export const KakaoApkPlan = Type.Object({
  format: Type.Enum(APK_FORMATS),
  file: KakaoVersion,
  installed: Type.Union([KakaoVersion, Type.Null()]),
  change: Type.Enum(KAKAO_CHANGES),
  parts: Type.Array(Type.String()),
  skipped: Type.Array(Type.String()),
});

/** 고른 파일의 표 (runtime.installKakaoTalk 참고) */
const ApkGrantList = Type.Array(Type.String(), { minItems: 1, maxItems: 20 });

export const Progress = Type.Object({
  step: Type.String(),
  message: Type.String(),
  fraction: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
});

export const ArtifactInfo = Type.Object({
  id: Type.Enum(ARTIFACT_IDS),
  version: Type.String(),
  bytes: Type.Number(),
  license: Type.String(),
  sourceUrl: Type.String(),
  /** 라이선스·소스 고지 (짧게, 소스 주소 포함). 받기 전에 보여 준다 */
  notice: Type.String(),
  installed: Type.Boolean(),
});

/**
 * Iris-EX 업데이트 상태. 새 판 확인은 GitHub 의 Iris-EX 릴리스 목록을 묻는다 — 앱의 "새 버전 확인"을 끄면(또는 포장 전 실행이면)
 * 묻지 않는다(checks: false). 받은 판은 안드로이드를 다시 시작할 때 쓰인다.
 */
export const IrisExUpdate = Type.Object({
  /** 다음에 시작할 때 쓸 판. 사용자가 직접 지정한 APK 를 쓰면 null (그동안은 업데이트하지 않는다) */
  installed: Type.Union([Type.String(), Type.Null()]),
  /** 실행 중인 Iris-EX 의 판 (/ex/info). 꺼져 있거나 모르면 없다 */
  running: Type.Optional(Type.String()),
  /** installed 보다 새 정식 판. major 면 큰 변경이라 자동으로 올리지 않는다 */
  latest: Type.Optional(
    Type.Object({
      version: Type.String(),
      major: Type.Boolean(),
      url: Type.String(),
    })
  ),
  /** notify: 알림만(기본) · auto: 안드로이드를 시작할 때 큰 변경이 아닌 새 판을 받아 바로 쓴다 */
  mode: Type.Enum(['notify', 'auto']),
  /** 새 판을 확인할 수 있는가 (앱의 "새 버전 확인" 설정) */
  checks: Type.Boolean(),
  /** 마지막 확인·업데이트가 실패했으면 한 줄 */
  error: Type.Optional(Type.String()),
});

export const runtimeMethods = {
  /** 이 컴퓨터에서 무엇으로 돌릴 수 있는지 (doctor). 아무것도 바꾸지 않는다 */
  'runtime.probe': method(
    Empty,
    Type.Object({
      selected: Type.Union([Type.Enum(DRIVER_IDS), Type.Null()]),
      probes: Type.Array(DriverProbe),
    })
  ),
  'runtime.status': method(Empty, RuntimeStatus),
  /** 내려받아야 하는 것과 크기·라이선스 (첫 실행 화면이 동의를 받기 전에 보여 준다) */
  'runtime.artifacts': method(
    Empty,
    Type.Object({ artifacts: Type.Array(ArtifactInfo) })
  ),
  /**
   * 준비(내려받기·빌드)부터 부팅까지. 진행은 runtime.progress 로 온다. 이미 켜져 있으면 바로 끝난다.
   * driver 를 주면 점검의 자동 고르기(direct 가 되면 direct) 대신 그 방식으로 켠다 — 그 방식을 이 컴퓨터에서 쓸 수 없으면
   * 'host' 오류, 다른 방식이 켜져 있으면 'runtime' 오류(끈 뒤에 바꾼다). 주지 않으면 지금처럼 자동.
   */
  'runtime.up': method(
    Type.Object(
      { driver: Type.Optional(Type.Enum(DRIVER_IDS)) },
      { additionalProperties: false }
    ),
    RuntimeStatus
  ),
  'runtime.down': method(Empty, RuntimeStatus),
  /**
   * 고른 카카오톡 설치 파일로 무엇이 바뀌는지 본다 (설치된 버전 → 파일의 버전). 아무것도 바꾸지 않고 표도 지우지 않는다.
   * 카카오톡이 아니거나 읽을 수 없는 파일(암호화된 APKM 등)이면 'input' 오류.
   */
  'runtime.inspectKakaoTalk': method(
    Type.Object({ files: ApkGrantList }, { additionalProperties: false }),
    KakaoApkPlan
  ),
  /**
   * 사용자가 고른 카카오톡 설치 파일(APK, 분할 APK 여러 개, 묶음 APKM·XAPK·APKS·zip 하나)로 설치·버전 바꾸기.
   * files 는 경로가 아니라 "고른 것"을 가리키는 표(grant)다: 파일 고르기 창은 main 프로세스가 띄우고,
   * 고른 경로는 main 이 백엔드에 직접 알려 준다. 화면이 임의의 경로를 넘길 수 없다.
   * 낮은 버전·서명이 달라 지우고 다시 설치해야 하면(데이터가 지워진다) reinstall: true 일 때만 한다 — 아니면 아무것도 바꾸지 않고
   * result: 'needsReinstall' 이고 표도 남겨 둔다(사용자가 확인한 뒤 같은 표로 다시 부른다). 그 밖에는 쓴 표를 지운다.
   */
  'runtime.installKakaoTalk': method(
    Type.Object(
      {
        files: ApkGrantList,
        reinstall: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false }
    ),
    Type.Object({
      status: RuntimeStatus,
      result: Type.Enum(['installed', 'reinstalled', 'needsReinstall']),
      reason: Type.Optional(Type.Enum(['downgrade', 'signature'])),
      plan: KakaoApkPlan,
    })
  ),
  /** scrcpy 창을 연다 */
  'runtime.openScreen': method(Empty, Type.Object({ opened: Type.Boolean() })),
  /** vm 드라이버의 가상화 가속(KVM·WHPX·HVF)을 지금 쓸 수 있는지, 없으면 왜이고 무엇을 하면 되는지. 아무것도 바꾸지 않는다 */
  'runtime.accelerator': method(Empty, AcceleratorStatus),
  /**
   * 가속을 켠다 — 지금은 Windows 하이퍼바이저 플랫폼만 (AcceleratorStatus.canEnable). 운영체제가 UAC 창(관리자 권한)을 띄우므로
   * 사용자가 화면에서 누른 뒤에만 부른다(confirm: true). 켰으면 rebootRequired — 컴퓨터를 다시 시작해야 쓸 수 있다.
   * UAC 를 거절했거나 켜지 못하면 'host' 오류, 켤 수 없는 환경이면 'input' 오류.
   */
  'runtime.enableAccelerator': method(
    Type.Object(
      { confirm: Type.Literal(true) },
      { additionalProperties: false }
    ),
    Type.Object({ rebootRequired: Type.Boolean() })
  ),
  /** vm 드라이버의 제어 채널을 허용해야 하는지, 허용했는지. 아무것도 바꾸지 않는다 */
  'runtime.controlChannel': method(Empty, ControlChannelStatus),
  /**
   * 제어 채널 허용을 켜고 끈다 — 이 앱의 설정(<설정 폴더>/.env 의 IRIS_BOX_VM_TCP_CONTROL)에 남긴다. 사용자가 화면에서 고른 뒤에만 부른다.
   * 바뀐 상태를 돌려준다. 이 운영체제에서 필요 없는 일(required: false)이면 'input' 오류,
   * vm 이 켜져 있는 동안 끄려 하면 'runtime' 오류 (끈 채널로는 그 VM 을 다시 다룰 수 없으므로).
   */
  'runtime.setControlChannel': method(
    Type.Object({ allowed: Type.Boolean() }, { additionalProperties: false }),
    ControlChannelStatus
  ),
  /**
   * Iris-EX 업데이트 상태. refresh 면 바로 다시 확인한다(확인할 수 있을 때만). 아니면 마지막 확인이 오래됐을 때만 묻는다
   */
  'runtime.irisExUpdate': method(
    Type.Object(
      { refresh: Type.Optional(Type.Boolean()) },
      { additionalProperties: false }
    ),
    IrisExUpdate
  ),
  /** 업데이트 방식을 바꾼다 (<설정 폴더>/.env 의 IRIS_BOX_IRIS_EX_UPDATE). 사용자가 화면에서 고른 뒤에만 */
  'runtime.setIrisExUpdateMode': method(
    Type.Object(
      { mode: Type.Enum(['notify', 'auto']) },
      { additionalProperties: false }
    ),
    IrisExUpdate
  ),
  /**
   * 그 판을 받아(릴리스의 SHA-256 두 곳과 맞춰 본 뒤) 다음 시작부터 쓴다. 안드로이드가 실행 중이면 바로 다시 시작해 적용한다 —
   * 그동안 봇이 잠시 멈추므로 화면에서 확인을 받은 뒤에만 부른다(confirm: true)
   */
  'runtime.updateIrisEx': method(
    Type.Object(
      {
        confirm: Type.Literal(true),
        version: Type.String({ pattern: '^\\d{1,6}\\.\\d{1,6}\\.\\d{1,6}$' }),
      },
      { additionalProperties: false }
    ),
    IrisExUpdate
  ),
  /** 안드로이드를 중지했다가 다시 시작한다 (받아 둔 Iris-EX 를 적용할 때). 봇이 잠시 멈추므로 확인을 받은 뒤에만 */
  'runtime.restart': method(
    Type.Object(
      { confirm: Type.Literal(true) },
      { additionalProperties: false }
    ),
    RuntimeStatus
  ),
} as const;

export const runtimeEvents = {
  'runtime.progress': event(Empty, Progress),
  /** 상태가 바뀔 때마다 */
  'runtime.statusChanged': event(Empty, RuntimeStatus),
  /** Iris-EX 업데이트 상태가 바뀔 때마다 (새 판을 찾음, 받음, 방식 바꿈) */
  'runtime.irisExUpdateChanged': event(Empty, IrisExUpdate),
  'runtime.log': event(
    Type.Object(
      { source: Type.Enum(['iris-ex', 'android', 'vm']) },
      { additionalProperties: false }
    ),
    Type.Object({ line: Type.String() })
  ),
} as const;
