// runtime.* — 안드로이드 인스턴스(드라이버), 내려받기, 화면(scrcpy).
// android 셸, adb 포트, 토큰 값은 이 계약에 없다 — 화면(renderer)은 결과만 받는다.
import {
  ACCEL_REASONS,
  ACCELERATORS,
  ARTIFACT_IDS,
  DRIVER_IDS,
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
   * 사용자가 고른 카카오톡 APK 파일을 설치한다.
   * files 는 경로가 아니라 "고른 것"을 가리키는 표(grant)다: 파일 고르기 창은 main 프로세스가 띄우고,
   * 고른 경로는 main 이 백엔드에 직접 알려 준다. 화면이 임의의 경로를 넘길 수 없다.
   */
  'runtime.installKakaoTalk': method(
    Type.Object(
      { files: Type.Array(Type.String(), { minItems: 1, maxItems: 20 }) },
      { additionalProperties: false }
    ),
    RuntimeStatus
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
} as const;

export const runtimeEvents = {
  'runtime.progress': event(Empty, Progress),
  /** 상태가 바뀔 때마다 */
  'runtime.statusChanged': event(Empty, RuntimeStatus),
  'runtime.log': event(
    Type.Object(
      { source: Type.Enum(['iris-ex', 'android', 'vm']) },
      { additionalProperties: false }
    ),
    Type.Object({ line: Type.String() })
  ),
} as const;
