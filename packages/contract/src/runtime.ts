// runtime.* — 안드로이드 인스턴스(드라이버), 내려받기, 화면(scrcpy).
// android 셸, adb 포트, 토큰 값은 이 계약에 없다 — 화면(renderer)은 결과만 받는다.
import { ARTIFACT_IDS, DRIVER_IDS, RUNTIME_PHASES } from '@iris-box/core';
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
