// Studio 기능 모델 v1 — 원본. 여기서 형(Static)과 JSON Schema(schema/*.schema.json)가 함께 나온다.
// 설명과 규칙은 docs/STUDIO.md "기능 모델 v1". 스키마 파일은 `npm run schema:write` 로 다시 만들고,
// 테스트(test/schema.test.ts)가 커밋된 파일이 이 원본과 같은지 확인한다.
//
// 원칙: 모든 객체는 additionalProperties: false. 모르는 필드를 조용히 버리지 않는다
// (더 새로운 Studio 가 쓴 파일은 schemaVersion 으로 먼저 걸러 읽기 전용으로 연다).
import { Type, type Static } from 'typebox';

/** 기능(feature)·방별 설정(rooms) 파일의 스키마 버전 */
export const SCHEMA_VERSION = 1;
/**
 * 프로젝트(project) 파일의 스키마 버전. v2 에서 `network`(HTTP 단계의 허용 주소 목록)를 더했다.
 * 낮은 버전은 읽을 때 `upgradeProject`(api/migrate.ts)로 올리고, 저장할 때 이 버전으로 쓴다.
 */
export const PROJECT_SCHEMA_VERSION = 2;

const RAW =
  'https://raw.githubusercontent.com/delivery-junior/Iris-Box/main/packages/studio-core/schema';
export const FEATURE_SCHEMA_ID = `${RAW}/feature-v1.schema.json`;
export const PROJECT_SCHEMA_ID = `${RAW}/project-v2.schema.json`;
/** 옛 프로젝트 스키마 (지우지 않는다 — docs/STUDIO.md 2.5) */
export const PROJECT_V1_SCHEMA_ID = `${RAW}/project-v1.schema.json`;
export const ROOMS_SCHEMA_ID = `${RAW}/rooms-v1.schema.json`;

// ── 블록 목록 (화면의 고르기 목록과 스키마가 같은 값을 쓴다) ────────────────
export const TRIGGER_TYPES = [
  'command',
  'keyword',
  'join',
  'leave',
  'schedule',
] as const;
export const GUARD_TYPES = [
  'role',
  'botAdmin',
  'throttle',
  'dailyQuota',
  'minActivity',
  'skipIfSameAsLast',
] as const;
export const STEP_TYPES = [
  'reply',
  'send',
  'kakaolink',
  'http',
  'code',
  'branch',
  'stop',
] as const;
/** 카카오 오픈채팅 역할 (node-iris 의 User.getType()) */
export const KAKAO_ROLES = ['HOST', 'MANAGER', 'NORMAL'] as const;
export const KEYWORD_MATCHES = [
  'exact',
  'startsWith',
  'contains',
  'regex',
] as const;
export const LIMIT_KEYS = ['user', 'room', 'roomUser'] as const;
export const CONDITION_OPS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'empty',
  'notEmpty',
] as const;

// ── 식별자 모양 ────────────────────────────────────────────────────────
export const PATTERNS = {
  /** 기능 ID: 파일명·클래스명·로그 키가 된다 */
  featureId: '^[a-z][a-z0-9-]{0,39}$',
  templateKey: '^[a-z][A-Za-z0-9_]{0,39}$',
  varName: '^[a-z][A-Za-z0-9_]{0,31}$',
  /** 방·사람 ID 는 64비트라 문자열로만 다룬다 */
  kakaoId: '^-?[0-9]{1,20}$',
  secretName: '^[A-Z][A-Z0-9_]{0,63}$',
  /** 명령·키워드 이름: 공백 없이 */
  commandName: '^\\S{1,30}$',
  /** 코드 함수 참조: src/hooks 아래 파일 # 내보낸 함수 이름 */
  codeRef: '^src/hooks/[A-Za-z0-9_/-]+\\.ts#[A-Za-z_][A-Za-z0-9_]*$',
  clock: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
  kakaoLinkArg: '^[A-Za-z_][A-Za-z0-9_]{0,39}$',
  /**
   * HTTP 허용 주소 하나: 호스트 이름(소문자), IPv4, IPv6(대괄호 없이), 또는 IPv4/IPv6 범위(`/숫자`).
   * 별표(`*.example.com`)는 받지 않는다. 뜻(사설 대역인지, 범위의 크기)은 검증기(P001)가 본다
   */
  allowedHost: '^[a-z0-9.:-]{1,253}(/[0-9]{1,3})?$',
} as const;

const closed = { additionalProperties: false } as const;
const FeatureId = Type.String({ pattern: PATTERNS.featureId });
const TemplateKey = Type.String({ pattern: PATTERNS.templateKey });
const VarName = Type.String({ pattern: PATTERNS.varName });
const KakaoId = Type.String({ pattern: PATTERNS.kakaoId });
const SecretName = Type.String({ pattern: PATTERNS.secretName });
/** 변수(`{nickname}`)와 서식(`{x|number}`)을 쓸 수 있는 문구 */
const TemplateText = Type.String({ maxLength: 4000 });
const ShortText = Type.String({ minLength: 1, maxLength: 200 });

// ── 트리거 ────────────────────────────────────────────────────────────
export const CommandTrigger = Type.Object(
  {
    type: Type.Literal('command'),
    /** 첫 번째가 대표 이름, 나머지는 별칭 */
    names: Type.Array(Type.String({ pattern: PATTERNS.commandName }), {
      minItems: 1,
      maxItems: 10,
      uniqueItems: true,
    }),
    /** 없으면 프로젝트의 bot.prefix */
    prefix: Type.Optional(Type.String({ maxLength: 5 })),
    args: Type.Enum(['none', 'optional', 'required']),
  },
  closed
);

export const KeywordTrigger = Type.Object(
  {
    type: Type.Literal('keyword'),
    match: Type.Enum(KEYWORD_MATCHES),
    patterns: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), {
      minItems: 1,
      maxItems: 20,
      uniqueItems: true,
    }),
    ignoreCase: Type.Optional(Type.Boolean()),
  },
  closed
);

export const JoinTrigger = Type.Object({ type: Type.Literal('join') }, closed);

export const LeaveTrigger = Type.Object(
  {
    type: Type.Literal('leave'),
    /** left: 스스로 나감, kicked: 내보내짐. 없으면 둘 다 */
    kinds: Type.Optional(
      Type.Array(Type.Enum(['left', 'kicked']), {
        minItems: 1,
        maxItems: 2,
        uniqueItems: true,
      })
    ),
  },
  closed
);

const Clock = Type.String({ pattern: PATTERNS.clock });
export const ScheduleWhen = Type.Union([
  Type.Object(
    {
      kind: Type.Literal('interval'),
      minutes: Type.Integer({ minimum: 1, maximum: 1440 }),
      /** 정각 정렬: 60분이면 매시 00분 */
      alignToClock: Type.Boolean(),
    },
    closed
  ),
  Type.Object(
    {
      kind: Type.Literal('daily'),
      at: Clock,
      /** 0=일 … 6=토. 없으면 매일 */
      days: Type.Optional(
        Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), {
          minItems: 1,
          maxItems: 7,
          uniqueItems: true,
        })
      ),
    },
    closed
  ),
  Type.Object(
    {
      kind: Type.Literal('cron'),
      /** 분 시 일 월 요일 (5칸) */
      expression: Type.String({ minLength: 9, maxLength: 100 }),
    },
    closed
  ),
]);

export const ScheduleTrigger = Type.Object(
  {
    type: Type.Literal('schedule'),
    when: ScheduleWhen,
    /** IANA 시간대. 없으면 프로젝트의 bot.timezone */
    timezone: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    /** 이 시간대에는 보내지 않는다 */
    exclude: Type.Optional(
      Type.Array(Type.Object({ from: Clock, to: Clock }, closed), {
        maxItems: 5,
      })
    ),
  },
  closed
);

export const Trigger = Type.Union([
  CommandTrigger,
  KeywordTrigger,
  JoinTrigger,
  LeaveTrigger,
  ScheduleTrigger,
]);

// ── 범위 ──────────────────────────────────────────────────────────────
export const Scope = Type.Object(
  {
    /** enabled: 방별 설정(studio/rooms.json)에서 켠 방, list: 아래 roomIds 만 */
    rooms: Type.Enum(['enabled', 'list']),
    roomIds: Type.Optional(
      Type.Array(KakaoId, { maxItems: 200, uniqueItems: true })
    ),
  },
  closed
);

// ── 조건(가드) ─────────────────────────────────────────────────────────
export const RoleGuard = Type.Object(
  {
    type: Type.Literal('role'),
    allow: Type.Array(Type.Enum(KAKAO_ROLES), {
      minItems: 1,
      maxItems: 3,
      uniqueItems: true,
    }),
    /** 오픈채팅이 아닌 방(역할이 없음)에서는 허용할지. 없으면 true */
    allowNonOpenChat: Type.Optional(Type.Boolean()),
    onDenied: Type.Optional(TemplateKey),
  },
  closed
);

export const BotAdminGuard = Type.Object(
  { type: Type.Literal('botAdmin'), onDenied: Type.Optional(TemplateKey) },
  closed
);

export const ThrottleGuard = Type.Object(
  {
    type: Type.Literal('throttle'),
    key: Type.Enum(LIMIT_KEYS),
    max: Type.Integer({ minimum: 1, maximum: 1000 }),
    windowSeconds: Type.Integer({ minimum: 1, maximum: 86400 }),
    onLimited: Type.Optional(TemplateKey),
  },
  closed
);

export const DailyQuotaGuard = Type.Object(
  {
    type: Type.Literal('dailyQuota'),
    key: Type.Enum(LIMIT_KEYS),
    max: Type.Integer({ minimum: 1, maximum: 100000 }),
    onLimited: Type.Optional(TemplateKey),
  },
  closed
);

/** 스케줄 전용: 마지막 발송 뒤 그 방에 대화가 이만큼 있어야 보낸다 */
export const MinActivityGuard = Type.Object(
  {
    type: Type.Literal('minActivity'),
    messages: Type.Integer({ minimum: 1, maximum: 1000 }),
  },
  closed
);

/** 스케줄 전용: 직전에 보낸 것과 내용이 같으면 건너뛴다 */
export const SkipIfSameAsLastGuard = Type.Object(
  { type: Type.Literal('skipIfSameAsLast') },
  closed
);

export const Guard = Type.Union([
  RoleGuard,
  BotAdminGuard,
  ThrottleGuard,
  DailyQuotaGuard,
  MinActivityGuard,
  SkipIfSameAsLastGuard,
]);

// ── 동작(단계) ─────────────────────────────────────────────────────────
export const ReplyStep = Type.Object(
  {
    type: Type.Literal('reply'),
    template: TemplateKey,
    /** 함께 보낼 이미지 주소 (https). 변수 사용 가능 */
    imageUrl: Type.Optional(Type.String({ maxLength: 2000 })),
  },
  closed
);

export const SendTarget = Type.Union([
  Type.Object({ kind: Type.Literal('scopeRooms') }, closed),
  Type.Object({ kind: Type.Literal('adminRoom') }, closed),
  Type.Object({ kind: Type.Literal('room'), roomId: KakaoId }, closed),
]);

export const SendStep = Type.Object(
  { type: Type.Literal('send'), to: SendTarget, template: TemplateKey },
  closed
);

export const KakaoLinkStep = Type.Object(
  {
    type: Type.Literal('kakaolink'),
    /** 카카오 개발자 콘솔의 메시지 템플릿 ID */
    templateId: Type.Integer({ minimum: 1 }),
    args: Type.Record(
      Type.String({ pattern: PATTERNS.kakaoLinkArg }),
      TemplateText,
      closed
    ),
    /** 카드를 못 보냈을 때 대신 보낼 문구. 반드시 있어야 한다 */
    fallback: TemplateKey,
  },
  closed
);

export const SecretRef = Type.Object({ secret: SecretName }, closed);

export const HttpStep = Type.Object(
  {
    type: Type.Literal('http'),
    method: Type.Enum(['GET', 'POST']),
    url: Type.String({ minLength: 1, maxLength: 2000 }),
    query: Type.Optional(Type.Record(Type.String(), TemplateText)),
    headers: Type.Optional(
      Type.Record(Type.String(), Type.Union([TemplateText, SecretRef]))
    ),
    /** POST 본문(JSON 문자열). 변수 사용 가능 */
    body: Type.Optional(TemplateText),
    timeoutMs: Type.Integer({ minimum: 100, maximum: 30000 }),
    /** 응답(JSON)을 담을 변수 이름 */
    output: VarName,
    onError: TemplateKey,
  },
  closed
);

export const CodeStep = Type.Object(
  {
    type: Type.Literal('code'),
    ref: Type.String({ pattern: PATTERNS.codeRef, maxLength: 200 }),
    output: Type.Optional(VarName),
    onError: TemplateKey,
  },
  closed
);

export const StopStep = Type.Object({ type: Type.Literal('stop') }, closed);

/** 분기 안에 넣을 수 있는 단계 (분기 안의 분기는 v1 에 없다) */
export const LeafStep = Type.Union([
  ReplyStep,
  SendStep,
  KakaoLinkStep,
  HttpStep,
  CodeStep,
  StopStep,
]);

export const Condition = Type.Object(
  {
    /** 변수 식. 예: "{result.items|length}" */
    left: Type.String({ minLength: 1, maxLength: 200 }),
    op: Type.Enum(CONDITION_OPS),
    /** empty / notEmpty 에는 쓰지 않는다 */
    right: Type.Optional(
      Type.Union([Type.String({ maxLength: 200 }), Type.Number()])
    ),
  },
  closed
);

export const BranchStep = Type.Object(
  {
    type: Type.Literal('branch'),
    /** 위에서부터 처음 맞는 것 하나만 실행 */
    cases: Type.Array(
      Type.Object(
        {
          when: Condition,
          do: Type.Array(LeafStep, { minItems: 1, maxItems: 10 }),
        },
        closed
      ),
      { minItems: 1, maxItems: 10 }
    ),
    otherwise: Type.Optional(Type.Array(LeafStep, { maxItems: 10 })),
  },
  closed
);

export const Step = Type.Union([
  ReplyStep,
  SendStep,
  KakaoLinkStep,
  HttpStep,
  CodeStep,
  BranchStep,
  StopStep,
]);

// ── 기능 ──────────────────────────────────────────────────────────────
export const Feature = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    schemaVersion: Type.Literal(SCHEMA_VERSION),
    id: FeatureId,
    name: Type.String({ minLength: 1, maxLength: 40 }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
    category: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
    /** 새 방에서 켜진 채로 시작할지. 기본은 꺼짐을 권한다 */
    enabledByDefault: Type.Boolean(),
    trigger: Trigger,
    scope: Scope,
    guards: Type.Array(Guard, { maxItems: 10 }),
    steps: Type.Array(Step, { minItems: 1, maxItems: 30 }),
    templates: Type.Record(TemplateKey, TemplateText, closed),
    help: Type.Optional(
      Type.Object(
        { show: Type.Boolean(), usage: Type.Optional(ShortText) },
        closed
      )
    ),
  },
  {
    ...closed,
    $id: FEATURE_SCHEMA_ID,
    title: 'Iris-Box Studio 기능 (v1)',
    description: 'studio/features/<id>.json — Studio 만 쓰는 원본 파일',
  }
);

// ── 프로젝트 ───────────────────────────────────────────────────────────
/** v1 과 v2 가 같이 쓰는 항목 (schemaVersion 과 network 를 뺀 것) */
const projectFields = {
  id: FeatureId,
  name: Type.String({ minLength: 1, maxLength: 40 }),
  bot: Type.Object(
    {
      name: Type.String({ minLength: 1, maxLength: 40 }),
      /** 명령 접두사 기본값 */
      prefix: Type.String({ maxLength: 5 }),
      timezone: Type.String({ minLength: 1, maxLength: 64 }),
      /** 봇 관리자 (사용자 ID) */
      admins: Type.Array(KakaoId, { maxItems: 50, uniqueItems: true }),
      /** 시험 전송을 허용하는 방. 비어 있으면 시험 전송을 할 수 없다 */
      testRoomIds: Type.Array(KakaoId, { maxItems: 5, uniqueItems: true }),
    },
    closed
  ),
  /** 접속 정보는 앱 설정에 있고 여기에는 이름만 둔다. 주소·토큰을 적지 않는다 */
  connection: Type.Object(
    { profile: Type.String({ minLength: 1, maxLength: 40 }) },
    closed
  ),
  kakaoLink: Type.Optional(
    Type.Object(
      {
        appKeySecret: SecretName,
        origin: Type.String({ minLength: 1, maxLength: 200 }),
      },
      closed
    )
  ),
  /** 비밀이 아닌 상수. 문구에서 {config.이름} 으로 쓴다 */
  config: Type.Optional(
    Type.Record(VarName, Type.String({ maxLength: 500 }), closed)
  ),
  /** 이 프로젝트가 쓰는 비밀값의 이름 목록 (값은 OS 키체인) */
  secrets: Type.Optional(
    Type.Array(SecretName, { maxItems: 50, uniqueItems: true })
  ),
};

/** 마지막으로 코드를 만든 생성기 버전 */
const projectGenerator = Type.Object(
  { version: Type.String({ minLength: 1, maxLength: 20 }) },
  closed
);

/**
 * HTTP 단계가 사설망으로 요청해도 되는 곳 하나 (docs/STUDIO.md 2.6).
 * 공개 주소는 적지 않아도 된다. 이 컴퓨터(127.0.0.1·localhost·::1)·링크 로컬·멀티캐스트·예약 대역과
 * 연결한 Iris 는 여기에 적어도 열리지 않는다.
 */
export const AllowedHost = Type.Object(
  {
    /** `nas.home.arpa` · `192.168.0.10` · `192.168.0.0/24` · `fd00::10` · `fd00:1::/64` */
    host: Type.String({ pattern: PATTERNS.allowedHost }),
    /** 허용할 포트. 없으면 80 과 443 만 */
    ports: Type.Optional(
      Type.Array(Type.Integer({ minimum: 1, maximum: 65535 }), {
        minItems: 1,
        maxItems: 10,
        uniqueItems: true,
      })
    ),
    /** 사람이 읽는 메모 (예: "집 NAS") */
    note: Type.Optional(Type.String({ maxLength: 100 })),
  },
  closed
);

/** HTTP 단계의 네트워크 설정 */
export const ProjectNetwork = Type.Object(
  { allowedHosts: Type.Array(AllowedHost, { maxItems: 20 }) },
  closed
);

/** 옛 프로젝트 (v1). 읽을 때만 쓴다 — 저장은 항상 v2 */
export const ProjectV1 = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    schemaVersion: Type.Literal(1),
    ...projectFields,
    generator: projectGenerator,
  },
  {
    ...closed,
    $id: PROJECT_V1_SCHEMA_ID,
    title: 'Iris-Box Studio 프로젝트 (v1)',
    description: 'studio/project.json',
  }
);

export const Project = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    schemaVersion: Type.Literal(PROJECT_SCHEMA_VERSION),
    ...projectFields,
    /** HTTP 단계의 허용 주소 목록. 없으면 사설망으로는 한 곳도 요청하지 않는다 */
    network: Type.Optional(ProjectNetwork),
    generator: projectGenerator,
  },
  {
    ...closed,
    $id: PROJECT_SCHEMA_ID,
    title: 'Iris-Box Studio 프로젝트 (v2)',
    description: 'studio/project.json',
  }
);

// ── 방별 설정 (내용: 다시 시작하지 않고 반영) ─────────────────────────────
export const RoomSettings = Type.Object(
  {
    /** 화면에 보여 줄 이름 (메모). 방 이름이 바뀌어도 ID 로 찾는다 */
    label: Type.Optional(Type.String({ maxLength: 60 })),
    /** 이 방의 알림을 받을 운영진 방 */
    adminRoomId: Type.Optional(KakaoId),
    features: Type.Record(
      FeatureId,
      Type.Object(
        {
          enabled: Type.Optional(Type.Boolean()),
          /** 이 방에서만 바꿔 쓸 문구 */
          templates: Type.Optional(
            Type.Record(TemplateKey, TemplateText, closed)
          ),
        },
        closed
      ),
      closed
    ),
  },
  closed
);

export const Rooms = Type.Object(
  {
    $schema: Type.Optional(Type.String()),
    schemaVersion: Type.Literal(SCHEMA_VERSION),
    rooms: Type.Record(KakaoId, RoomSettings, closed),
  },
  {
    ...closed,
    $id: ROOMS_SCHEMA_ID,
    title: 'Iris-Box Studio 방별 설정 (v1)',
    description: 'studio/rooms.json',
  }
);

// ── 형 ────────────────────────────────────────────────────────────────
export type Feature = Static<typeof Feature>;
export type Project = Static<typeof Project>;
export type ProjectV1 = Static<typeof ProjectV1>;
export type AllowedHost = Static<typeof AllowedHost>;
export type ProjectNetwork = Static<typeof ProjectNetwork>;
export type Rooms = Static<typeof Rooms>;
export type RoomSettings = Static<typeof RoomSettings>;
export type Trigger = Static<typeof Trigger>;
export type CommandTrigger = Static<typeof CommandTrigger>;
export type KeywordTrigger = Static<typeof KeywordTrigger>;
export type LeaveTrigger = Static<typeof LeaveTrigger>;
export type ScheduleTrigger = Static<typeof ScheduleTrigger>;
export type ScheduleWhen = Static<typeof ScheduleWhen>;
export type Scope = Static<typeof Scope>;
export type Guard = Static<typeof Guard>;
export type Step = Static<typeof Step>;
export type LeafStep = Static<typeof LeafStep>;
export type BranchStep = Static<typeof BranchStep>;
export type Condition = Static<typeof Condition>;
export type KakaoLinkStep = Static<typeof KakaoLinkStep>;
export type HttpStep = Static<typeof HttpStep>;
export type CodeStep = Static<typeof CodeStep>;
export type SendTarget = Static<typeof SendTarget>;
export type TriggerType = (typeof TRIGGER_TYPES)[number];
export type GuardType = (typeof GUARD_TYPES)[number];
export type StepType = (typeof STEP_TYPES)[number];
export type KakaoRole = (typeof KAKAO_ROLES)[number];

/** 스키마 파일 이름 → 내용. scripts/write-schema.mjs 와 테스트가 함께 쓴다 */
export const SCHEMA_FILES = {
  'feature-v1.schema.json': Feature,
  'project-v1.schema.json': ProjectV1,
  'project-v2.schema.json': Project,
  'rooms-v1.schema.json': Rooms,
} as const;

/** 커밋하는 스키마 파일의 글자 그대로 */
export function renderSchemaFile(name: keyof typeof SCHEMA_FILES): string {
  return (
    JSON.stringify(
      {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        ...SCHEMA_FILES[name],
      },
      null,
      2
    ) + '\n'
  );
}
