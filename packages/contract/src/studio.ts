// studio.* — Studio 프로젝트, 기능, 코드 생성, 샌드박스, 시험 전송.
// 기능·프로젝트의 모양은 @iris-box/studio-core 의 스키마를 그대로 쓴다.
import {
  AllowedHost,
  Feature,
  MANAGED_STATES,
  Project,
  Rooms,
  type SandboxResult,
} from '@iris-box/studio-core';
import { Type } from 'typebox';
import { method } from './define.ts';

const ProjectRef = Type.Object(
  { projectId: Type.String() },
  { additionalProperties: false }
);
const FeatureRef = Type.Object(
  { projectId: Type.String(), featureId: Type.String() },
  { additionalProperties: false }
);

const FOLDER_CHAR = '/\\\\:*?"<>|\\u0000-\\u001f';
const DEVICE_NAMES = ['con', 'prn', 'aux', 'nul', 'com[1-9]', 'lpt[1-9]']
  .map((name) => name.replace(/[a-z]/g, (c) => `[${c.toUpperCase()}${c}]`))
  .join('|');
/** createProject 의 folder: 폴더 이름 하나 (규칙은 그 자리의 주석) */
export const FOLDER_NAME = `^(?!(?:${DEVICE_NAMES})(?:\\.|$))[^. ${FOLDER_CHAR}](?:[^${FOLDER_CHAR}]*[^. ${FOLDER_CHAR}])?$`;

export const Issue = Type.Object({
  code: Type.String(),
  severity: Type.Enum(['error', 'warning']),
  path: Type.String(),
  message: Type.String(),
});

export const FeatureRow = Type.Object({
  id: Type.String(),
  /** studio: Studio 가 관리, code: 손으로 쓴 코드(읽기 전용) */
  origin: Type.Enum(['studio', 'code']),
  name: Type.String(),
  description: Type.Optional(Type.String()),
  triggerLabel: Type.String(),
  /** origin 이 studio 일 때 */
  managed: Type.Optional(Type.Enum(MANAGED_STATES)),
  enabledRooms: Type.Optional(Type.Integer()),
  issues: Type.Array(Issue),
});

export const WriteDecision = Type.Object({
  featureId: Type.String(),
  path: Type.String(),
  before: Type.Enum(MANAGED_STATES),
  action: Type.Enum(['written', 'unchanged', 'skipped']),
});

export const SandboxInput = Type.Object(
  {
    roomId: Type.String(),
    roomName: Type.String(),
    senderId: Type.String(),
    senderName: Type.String(),
    senderRole: Type.Enum(['HOST', 'MANAGER', 'NORMAL', 'REAL_PROFILE']),
    kind: Type.Enum(['message', 'join', 'leave', 'kicked']),
    text: Type.Optional(Type.String({ maxLength: 4000 })),
    runScheduleOf: Type.Optional(Type.String()),
  },
  { additionalProperties: false }
);

export const studioMethods = {
  'studio.projects': method(
    Type.Object({}, { additionalProperties: false }),
    Type.Object({
      projects: Type.Array(
        Type.Object({
          id: Type.String(),
          name: Type.String(),
          dir: Type.String(),
        })
      ),
    })
  ),
  /**
   * 새 봇 프로젝트를 만든다 (create-node-iris-app 의 simple 템플릿 모양 + studio/ 폴더).
   * dir 은 경로가 아니라 main 프로세스의 폴더 고르기 창이 준 표(grant)다.
   * folder 를 주면 dir 은 "만들 곳"이고, 그 아래에 이 이름의 새 폴더를 만들어 거기에 만든다 (처음 쓰는 사람의 길:
   * 이름을 적고 → 둘 곳을 고른다). 그 이름의 폴더가 이미 있으면 덮어쓰지 않고 input 오류다.
   * folder 가 없으면 지금처럼 dir 자체에 만든다 (이미 Studio 프로젝트면 그것을 연다).
   */
  'studio.createProject': method(
    Type.Object(
      {
        dir: Type.String({ minLength: 1, maxLength: 500 }),
        name: Type.String({ minLength: 1, maxLength: 40 }),
        connectionProfile: Type.String(),
        folder: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 60,
            // 폴더 이름 하나: 경로 구분자·Windows 가 막는 글자·제어 글자 없이, 점·빈칸으로 시작하거나 끝나지 않게(.. 도 막힌다),
            // Windows 의 장치 이름(CON, NUL, COM1 …, 확장자가 붙어도)이 아니게. 정규식 깃발을 못 쓰므로 대소문자를 글자마다 적는다
            pattern: FOLDER_NAME,
          })
        ),
      },
      { additionalProperties: false }
    ),
    Type.Object({ projectId: Type.String() })
  ),
  /**
   * 이미 있는 Studio 프로젝트 폴더를 연다(목록에 더한다). dir 은 폴더 고르기 창이 준 표(grant).
   * 그 폴더에 studio/project.json 이 없으면 아무것도 쓰지 않고 input 오류 — createProject 와 달리 틀을 만들지 않는다.
   */
  'studio.openProject': method(
    Type.Object(
      { dir: Type.String({ minLength: 1, maxLength: 500 }) },
      { additionalProperties: false }
    ),
    Type.Object({ projectId: Type.String() })
  ),
  'studio.project': method(
    ProjectRef,
    Type.Object({
      project: Project,
      rooms: Rooms,
      issues: Type.Array(Issue),
      /**
       * 프로젝트의 허용 주소(network.allowedHosts)를 이 컴퓨터에서 확인했는지 (docs/STUDIO.md 2.6).
       * 허용 주소가 없으면 true. false 면 bot.start 가 denied 로 거절한다
       */
      allowedHostsAcknowledged: Type.Optional(Type.Boolean()),
    })
  ),
  /**
   * 허용 주소를 확인했다고 남긴다 (이 컴퓨터의 백엔드 설정에. 프로젝트 파일이 아니다).
   * allowedHosts 는 화면이 보여 준 목록 그대로 — 지금 파일의 목록과 다르면 남기지 않고 acknowledged: false.
   * 목록이 바뀌면 다시 확인해야 한다. 남의 프로젝트가 내 망을 가리킬 수 있으므로 화면의 확인 창을 거친다 (confirm: true)
   */
  'studio.acknowledgeAllowedHosts': method(
    Type.Object(
      {
        projectId: Type.String(),
        allowedHosts: Type.Array(AllowedHost, { maxItems: 20 }),
        confirm: Type.Literal(true),
      },
      { additionalProperties: false }
    ),
    Type.Object({ acknowledged: Type.Boolean() })
  ),
  'studio.saveProject': method(
    Type.Object(
      { projectId: Type.String(), project: Project },
      { additionalProperties: false }
    ),
    Type.Object({ issues: Type.Array(Issue) })
  ),
  /** 방별 설정 저장. 내용이므로 봇을 다시 시작하지 않고 반영된다 */
  'studio.saveRooms': method(
    Type.Object(
      { projectId: Type.String(), rooms: Rooms },
      { additionalProperties: false }
    ),
    Type.Object({ issues: Type.Array(Issue), reloaded: Type.Boolean() })
  ),
  /** Studio 기능과 코드 기능(봇이 보고한 것)을 한 목록으로 */
  'studio.features': method(
    ProjectRef,
    Type.Object({ features: Type.Array(FeatureRow) })
  ),
  'studio.feature': method(
    FeatureRef,
    Type.Object({
      feature: Feature,
      managed: Type.Enum(MANAGED_STATES),
      issues: Type.Array(Issue),
    })
  ),
  /**
   * 기능 저장(원본 JSON). 코드를 만들지는 않는다.
   * restartRequired: 구조가 바뀌어 코드를 다시 만들고 봇을 다시 시작해야 반영되는지.
   */
  'studio.saveFeature': method(
    Type.Object(
      { projectId: Type.String(), feature: Feature },
      { additionalProperties: false }
    ),
    Type.Object({
      issues: Type.Array(Issue),
      restartRequired: Type.Boolean(),
      reloaded: Type.Boolean(),
    })
  ),
  'studio.deleteFeature': method(
    FeatureRef,
    Type.Object({ deleted: Type.Boolean() })
  ),
  /** 코드 만들기. 손으로 고친 파일은 건드리지 않고 skipped 로 알려 준다 */
  'studio.generate': method(
    ProjectRef,
    Type.Object({
      decisions: Type.Array(WriteDecision),
      restartRequired: Type.Boolean(),
    })
  ),
  /** 손으로 고친 파일과 Studio 가 만들었을 내용의 차이 (통합 diff 글자) */
  'studio.diff': method(FeatureRef, Type.Object({ diff: Type.String() })),
  /** Studio 버전으로 되돌린다. 손으로 고친 내용이 사라지므로 화면이 먼저 확인을 받는다 (confirm: true 여야 실행) */
  'studio.revert': method(
    Type.Object(
      {
        projectId: Type.String(),
        featureId: Type.String(),
        confirm: Type.Literal(true),
      },
      { additionalProperties: false }
    ),
    WriteDecision
  ),
  /** 코드로 넘긴다: 생성 파일을 src/features/ 로 옮기고 원본 JSON 은 studio/ejected/ 로 보관한다 */
  'studio.eject': method(
    Type.Object(
      {
        projectId: Type.String(),
        featureId: Type.String(),
        confirm: Type.Literal(true),
      },
      { additionalProperties: false }
    ),
    Type.Object({ movedTo: Type.String() })
  ),
  /** 보내지 않고 시험한다. 봇이 떠 있어야 한다 */
  'studio.sandbox': method(
    Type.Object(
      { projectId: Type.String(), input: SandboxInput },
      { additionalProperties: false }
    ),
    Type.Unsafe<SandboxResult>({ type: 'object' })
  ),
  /**
   * 시험 전송: 실제로 보낸다. 프로젝트의 bot.testRoomIds 에 있는 방으로만, confirm: true 일 때만.
   * delivered 는 /ws 로 봇 자신의 메시지가 돌아왔는지다.
   */
  'studio.testSend': method(
    Type.Object(
      {
        projectId: Type.String(),
        roomId: Type.String(),
        text: Type.String({ minLength: 1, maxLength: 2000 }),
        confirm: Type.Literal(true),
      },
      { additionalProperties: false }
    ),
    Type.Object({
      /** 방에 나간 것을 확인했는가 */
      delivered: Type.Boolean(),
      /**
       * Iris-EX 0.2.0 이상이 알려 준 결과 (GET /ex/reply/{id}): delivered(나감) · timeout(시간 안에 확인하지 못함 — 늦게 나갈 수 있음) ·
       * failed(실패) · pending(기다리는 동안 결과가 나지 않음). 그 전 판이면 없다 — 그때 delivered 는 /ws 메아리로 본 것이다.
       */
      result: Type.Optional(
        Type.Enum(['delivered', 'timeout', 'failed', 'pending'])
      ),
    })
  ),
} as const;
