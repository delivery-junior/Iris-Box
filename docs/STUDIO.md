# Iris-Box Studio 명세

> **시제품 — 실기 확인 전입니다.** 이 문서는 Studio 의 명세입니다. 기능 모델·문구 엔진·코드 생성·손수정 감지·런타임·백엔드 처리기·화면,
> 새 봇 프로젝트 만들기와 열기는 코드로 있고 단위 테스트와 끝에서 끝 시험(묶음으로 만든 프로젝트를 빌드·실행하고 샌드박스로 답을 봄)이 있습니다.
> 그러나 실제 Iris-EX·카카오톡에 붙여 돌려 본 것은 **없습니다**. 무엇이 있는지는 [ARCHITECTURE.md 의 "지금 있는 것"](ARCHITECTURE.md#지금-있는-것)에 있습니다.

> **English summary** — Iris-Box Studio is the part of the desktop app where a non-developer builds KakaoTalk bot features by
> clicking, on top of a real Iris(-EX) through [node-iris](https://github.com/delivery-junior/node-iris). The source of truth
> is JSON (`studio/features/*.json`, schema v1 in [`packages/studio-core/schema/`](../packages/studio-core/schema)): a feature
> is **Trigger × Scope × Guards × Steps × Templates**. Studio generates thin TypeScript controllers into
> `src/studio/generated/` of an ordinary node-iris project; structure lives in generated code (regenerate + restart), content
> (texts, rooms, limits) is read at run time (hot reload). Every generated file carries a normalised hash in its header. If a
> human edits the file, Studio shows **"GUI 로 읽을 수 없습니다"**, offers open-in-editor / diff / revert / eject, and **never
> overwrites or parses it**. Hand-written controllers are listed read-only from node-iris's runtime registries. A sandbox runs
> features against a fake incoming message without sending anything; a real test-send needs an explicit confirmation and an
> allow-listed test room. Gaps in node-iris, create-node-iris-app and Iris-EX that Studio needs are filed as issues and linked
> in [section 9](#9-먼저-메워야-할-공백).

## 목차

1. [무엇을 만드나](#1-무엇을-만드나)
2. [기능 모델 v1](#2-기능-모델-v1)
3. [만들어지는 프로젝트](#3-만들어지는-프로젝트)
4. [코드 생성과 손수정 감지](#4-코드-생성과-손수정-감지)
5. [실행 중인 Iris 와 봇](#5-실행-중인-iris-와-봇)
6. [편집기로 열기](#6-편집기로-열기)
7. [화면](#7-화면)
8. [v1 에서 하지 않는 것](#8-v1-에서-하지-않는-것)
9. [먼저 메워야 할 공백](#9-먼저-메워야-할-공백)

---

## 1. 무엇을 만드나

- **누가 쓰나**: 코드를 쓰지 않는 방 운영자, 그리고 반복되는 틀을 손으로 쓰기 싫은 개발자.
- **무엇을 하나**: 실행 중인 Iris(-EX) 에 붙어 "이럴 때(트리거) · 이 조건이면(조건) · 이렇게 한다(동작)"를 클릭으로 만든다.
  만든 것은 평범한 node-iris 프로젝트의 TypeScript 코드가 되고, 언제든 편집기로 열어 손으로 이어서 개발할 수 있다.
- **약속 셋**
  1. **손으로 고친 파일은 절대 덮어쓰지 않는다.**
  2. **손으로 쓴 코드는 해석하지 않는다.** Studio 는 자기가 쓴 JSON 만 읽는다. 사람의 코드를 GUI 로 되돌려 보여 주려 하지 않는다.
  3. **말없이 보내지 않는다.** 시험은 기본이 "보내지 않음"이고, 실제 전송은 허용한 시험 방으로만 확인을 받고 한다.

방향의 근거는 운영 중인 node-iris 봇의 사용 실태 조사다: 기능의 약 3분의 2가 "트리거 + 권한 + 방별 켜짐 + 문구/카드 + 폴백"이라는
같은 껍데기를 가지고 있었고, 나머지(업무 계산, 여러 단계 대화)도 껍데기는 같고 안쪽 계산만 달랐다. Studio 는 껍데기를 소유하고,
안쪽 계산은 사람이 쓰는 **코드 함수**로 남긴다.

---

## 2. 기능 모델 v1

원본은 프로젝트 폴더의 JSON 파일 세 종류이고, Studio 만 쓴다.

| 파일 | 스키마 | 무엇 |
|---|---|---|
| `studio/project.json` | [`project-v2.schema.json`](../packages/studio-core/schema/project-v2.schema.json) (옛 [`v1`](../packages/studio-core/schema/project-v1.schema.json)) | 프로젝트: 봇 이름, 접두사, 시간대, 봇 관리자, 시험 방, 접속 프로필 **이름**, 비밀값 **이름** 목록, HTTP 허용 주소([2.6](#26-http-단계의-허용-주소)) |
| `studio/features/<id>.json` | [`feature-v1.schema.json`](../packages/studio-core/schema/feature-v1.schema.json) | 기능 하나 |
| `studio/rooms.json` | [`rooms-v1.schema.json`](../packages/studio-core/schema/rooms-v1.schema.json) | 방별 설정: 어느 방에서 어떤 기능이 켜져 있는지, 그 방에서만 바꿔 쓸 문구 |

스키마 파일은 [`packages/studio-core/src/api/model.ts`](../packages/studio-core/src/api/model.ts)(TypeBox)에서 만든다. 형과 스키마가
같은 원본에서 나오고, 테스트가 커밋된 파일이 원본과 글자까지 같은지 확인한다. 모든 객체는 `additionalProperties: false` —
모르는 항목을 조용히 버리지 않는다.

**비밀값은 어디에도 값으로 적지 않는다.** 접속 주소·토큰은 앱 설정(OS 키체인)에 있고 `project.json` 에는 프로필 이름만 있다
(스키마에 주소·토큰을 적을 자리가 없다). API 키는 `{ "secret": "이름" }` 으로만 가리킨다.

### 2.1 기능 = 트리거 × 범위 × 조건 × 동작 × 문구

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/delivery-junior/Iris-Box/main/packages/studio-core/schema/feature-v1.schema.json",
  "schemaVersion": 1,
  "id": "hello",                    // 파일명·클래스명·로그 키. ^[a-z][a-z0-9-]{0,39}$
  "name": "인사",
  "description": "인사에 답합니다",   // 도움말과 목록에 보인다
  "category": "일반",
  "enabledByDefault": false,        // 새 방에서 켜진 채로 시작할지. 기본은 꺼짐을 권한다
  "trigger": { … },                 // 언제
  "scope":   { … },                 // 어느 방에서
  "guards":  [ … ],                 // 어떤 조건이면
  "steps":   [ … ],                 // 무엇을 한다 (위에서부터)
  "templates": { "키": "문구" },      // 보낼 글
  "help": { "show": true, "usage": "/점수 [이름]" }
}
```

#### 트리거

| `type` | 항목 | 뜻 | node-iris 대응 |
|---|---|---|---|
| `command` | `names`(1~10, 첫째가 대표·나머지 별칭), `prefix`(없으면 프로젝트 기본), `args`: `none` / `optional` / `required` | 접두사 + 이름으로 시작하는 메시지. 뒤의 글은 `{args}` | `@MessageController` + `@Prefix` + `@BotCommand` (+ `@HasParam`) |
| `keyword` | `match`: `exact` / `startsWith` / `contains` / `regex`, `patterns`(1~20), `ignoreCase` | 접두사 없는 글에 반응 | `@MessageController` + `@OnMessage` + 런타임의 비교 |
| `join` | — | 누가 들어옴 | `@NewMemberController` + `@Command` |
| `leave` | `kinds`: `left`(스스로) / `kicked`(내보내짐), 없으면 둘 다 | 누가 나감 | `@DeleteMemberController` + `@Command` |
| `schedule` | `when`: `interval`(`minutes`, `alignToClock`) / `daily`(`at`, `days`) / `cron`(`expression`), `timezone`, `exclude`(보내지 않을 시간대) | 정해진 때 | `@BatchController` + `@Schedule` (20초마다 깨어나 런타임이 "지금이 그때인지" 판단) |

`keyword` 를 `@BotCommand` 가 아니라 `@OnMessage` 로 만드는 이유: node-iris 의 명령 비교는 "같거나, 뒤에 공백이 오면" 맞는 것으로
보기 때문에 "정확히 일치"를 표현할 수 없고, 명령 이름은 봇 전체에서 하나의 표라 겹치면 뒤의 것만 남는다. 키워드 목록을 다시
시작하지 않고 바꿀 수 있게 하려는 것이기도 하다.

`schedule` 의 시각 계산을 런타임이 하는 이유: node-iris 의 `@Schedule` 은 cron 식에 시간대를 따로 받지 않아 프로세스의 시간대를
따른다. 런타임이 프로젝트의 시간대로 직접 계산하면 실행 환경과 무관하게 같은 시각에 돌고, 시각을 바꿔도 다시 시작할 필요가 없다.

#### 범위

| `rooms` | 뜻 |
|---|---|
| `enabled` | `studio/rooms.json` 에서 이 기능을 켠 방. 방 설정에 값이 없으면 `enabledByDefault` 를 따른다 |
| `list` | `roomIds` 에 적은 방만 (방별 켜짐과 무관하게 고정) |

방 ID 는 64비트라 항상 문자열이다.

#### 조건 (가드)

위에서부터 검사하고, 처음 막힌 곳에서 멈춘다. 순서는 정해져 있다(JSON 의 순서와 무관): 켜짐·범위 → `role` → `botAdmin` →
`throttle` → `dailyQuota`. 스케줄은 시각 → 제외 시간대 → 방마다 켜짐 → `minActivity` → `skipIfSameAsLast`.

| `type` | 항목 | 뜻 |
|---|---|---|
| (항상) | — | 방별 켜짐 + 범위. 막히면 아무 말도 하지 않는다 |
| `role` | `allow`: `HOST` / `MANAGER` / `NORMAL` 중 고르기, `allowNonOpenChat`(기본 true), `onDenied` | 오픈채팅 역할. 일반 단톡방에는 역할이 없으므로 `allowNonOpenChat` 으로 정한다 |
| `botAdmin` | `onDenied` | 프로젝트의 `bot.admins` 에 있는 사람만 |
| `throttle` | `key`: `user` / `room` / `roomUser`, `max`, `windowSeconds`, `onLimited` | 구간 안 횟수 제한. 봇을 다시 시작해도 유지된다 |
| `dailyQuota` | `key`, `max`, `onLimited` | 하루 횟수 제한 (프로젝트 시간대의 자정에 초기화) |
| `minActivity` | `messages` | 스케줄 전용. 마지막 발송 뒤 그 방에 대화가 이만큼 있어야 보낸다 |
| `skipIfSameAsLast` | — | 스케줄 전용. 직전에 보낸 것과 글이 같으면 건너뛴다 |

`onDenied` / `onLimited` 는 문구 키다. 없으면 조용히 무시한다. `onLimited` 문구에서는 `{seconds}`(다시 쓸 수 있을 때까지)를 쓸 수 있다.

#### 동작 (단계)

| `type` | 항목 | 뜻 |
|---|---|---|
| `reply` | `template`, `imageUrl` | 이 방에 글(과 이미지)을 보낸다 |
| `send` | `to`: `scopeRooms` / `adminRoom` / `room`(+`roomId`), `template` | 다른 방으로 보낸다. `adminRoom` 은 방별 설정의 운영진 방 |
| `kakaolink` | `templateId`, `args`, **`fallback`(필수)** | 카카오링크 카드. 못 보내면 `fallback` 문구를 글로 보낸다 |
| `http` | `method`(GET/POST), `url`, `query`, `headers`, `body`, `timeoutMs`, `output`, `onError` | HTTP 요청. JSON 응답을 `output` 변수에 담는다 |
| `code` | `ref`(`src/hooks/파일.ts#함수`), `output`, `onError` | **사람이 쓴 함수를 부른다.** Studio 는 그 파일을 처음 한 번 틀만 만들고 다시는 쓰지 않는다 |
| `branch` | `cases`(`when` + `do`), `otherwise` | 위에서부터 처음 맞는 것 하나만. 분기 안의 분기는 v1 에 없다 |
| `stop` | — | 여기서 끝낸다 |

`branch` 의 조건은 식 언어가 아니라 정해진 모양이다: `{ "left": "{result.items|length}", "op": "eq", "right": 0 }`.
`op`: `eq` `ne` `gt` `gte` `lt` `lte` `empty` `notEmpty`.

**카카오링크의 폴백이 필수인 이유**: 카드는 세션 만료, 수신 방을 못 찾음, 카카오의 발송 한도 등으로 자주 실패한다. 실패했을 때
아무 답도 없는 봇이 되지 않도록, 스키마가 `fallback` 없는 카드를 받지 않는다. 런타임은 한도에 닿았다고 판단하면 그날은 그 방에
카드를 시도하지 않고 바로 폴백을 보낸다(지금은 실패 사유를 알 수 없어 "연속 실패 2번이면 자정까지"로 한다 →
[공백 2](#9-먼저-메워야-할-공백)).

### 2.2 문구와 변수

문구는 글자 그대로이고, 중괄호 안만 바뀐다. 식을 계산하는 언어가 아니다 — **변수 꺼내기와 정해진 서식**뿐이다.

```
{nickname}님 점수: {result.items.0.score|number}점 ({now|date:"YYYY년 M월 D일 H시"} 기준)
```

- `{이름}` — 변수. 점으로 안쪽을 꺼낸다(`{result.items.0.score}`). 없는 값은 빈 글자가 된다.
- `{이름|서식}` · `{이름|서식:"인자"}` — 서식. 여러 개를 이어 쓸 수 있다(`{x|default:"0"|number}`).
- 중괄호 자체를 쓰려면 `{{` 와 `}}`.
- 받은 메시지에서 온 값(`{args}`, `{nickname}`)은 **값으로만** 들어간다. 그 안의 중괄호를 다시 해석하지 않는다.

| 변수 | 쓸 수 있는 곳 | 값 |
|---|---|---|
| `room` | 어디서나 | 방 이름 |
| `now` | 어디서나 | 지금 시각 (`date`·`ago` 서식과 함께) |
| `전체보기` | 어디서나 | 뒤 내용을 카카오톡의 "전체보기"로 접는 보이지 않는 글자 |
| `config.이름` | 어디서나 | 프로젝트의 상수 (`project.json` 의 `config`) |
| `nickname` · `nickname_masked` | 사람이 있는 트리거(`command` `keyword` `join` `leave`) | 보낸 사람(들어온·나간 사람)의 이름 |
| `command` · `args` | `command` | 부른 명령 이름, 뒤의 글 전체 |
| `seconds` | `onLimited` 문구 | 다시 쓸 수 있을 때까지 남은 초 |
| `<output>` | 그 단계 뒤 | `http` · `code` 단계의 결과 |

| 서식 | 예 | 결과 |
|---|---|---|
| `number` | `{12345|number}` | `12,345` |
| `percent:N` | `{0.153|percent:1}` | `15.3%` |
| `mask` | `{nickname|mask}` | `홍길동` → `홍*동`, `홍길` → `홍*`, `남궁민수` → `남*수`, `Martin Kim` → `M*n K*m`. 뒤의 숫자·괄호 표기는 그대로 둔다 |
| `date:"모양"` | `{now|date:"YYYY년 M월 D일 H시"}` | `2026년 12월 7일 13시`. 인자가 없으면 이 모양(연도 포함). 쓸 수 있는 글자: `YYYY` `YY` `M` `MM` `D` `DD` `H` `HH` `m` `mm` `s` `ss` `ddd`(월) `dddd`(월요일). 시간대는 프로젝트의 것 |
| `ago` | `{joinedAt|ago}` | `방금 전` / `3분 전` / `2시간 전` / `5일 전` |
| `length` | `{result.items|length}` | 목록·글자 수 |
| `default:"글"` | `{args|default:"없음"}` | 값이 없을 때 대신 쓸 글 |

### 2.3 방별 설정

```jsonc
// studio/rooms.json — 내용. 저장하면 봇을 다시 시작하지 않고 반영된다
{
  "schemaVersion": 1,
  "rooms": {
    "18400000000000001": {
      "label": "본방",                              // 메모. 방 이름이 바뀌어도 ID 로 찾는다
      "adminRoomId": "18400000000000002",           // 이 방의 알림을 받을 운영진 방
      "features": {
        "hello":   { "enabled": true, "templates": { "reply": "어서 오세요, {nickname}님" } },
        "welcome": { "enabled": true }
      }
    }
  }
}
```

문구를 찾는 순서: 이 방의 `templates` → 기능의 `templates`. 기본 문구를 방마다 복사해 두지 않는다.

### 2.4 검증 규칙

저장할 때마다 검증한다. 오류(`error`)가 있어도 **저장은 된다**(쓰던 것을 잃지 않게). 다만 그 기능은 코드 생성과 실행에서 빠지고
목록에 `dj-tag-bad` "고칠 곳 N" 으로 표시된다. 경고(`warning`)는 실행을 막지 않는다. 오류 번호는
[`validate.ts`](../packages/studio-core/src/api/validate.ts) 에 있다.

| 번호 | 심각도 | 조건 | 화면 문구 |
|---|---|---|---|
| S001 | 오류 | 모양이 스키마와 다름 | `{항목}`의 값이 올바르지 않습니다. *(세부: "필수 항목입니다" / "텍스트여야 합니다" / "{n}자 이하여야 합니다" / "알 수 없는 항목입니다")* |
| S002 | 오류 | `schemaVersion` 이 이 Studio 보다 높음 | 더 새로운 Studio에서 만든 기능입니다. 읽을 수만 있습니다. 앱을 최신 버전으로 업데이트해 주세요. |
| F001 | 오류 | 단계·조건이 쓰는 문구 키가 `templates` 에 없음 | 문구 `{키}`가 없습니다. 문구를 추가하거나 다른 문구를 선택해 주세요. |
| F002 | 오류 | 문구의 중괄호·서식이 잘못됨 | 문구 `{키}`의 {위치}번째 글자: 닫는 중괄호가 없습니다. / 알 수 없는 서식 `{이름}`입니다. |
| F003 | 경고 | 이 트리거에서 값이 없는 변수를 씀 | 문구 `{키}`의 `{변수}`는 이 기능에서 값이 없어 빈칸으로 표시됩니다. |
| F004 | 오류 | 트리거와 단계가 맞지 않음 (스케줄에 `reply` 등) | 정해진 때 실행하는 기능에는 "이 방에 답하기"를 사용할 수 없습니다. "다른 방으로 보내기"를 사용하세요. |
| F005 | 오류 | 스케줄 전용 조건을 다른 트리거에 씀 | "최소 대화 수"와 "같은 내용 건너뛰기"는 정해진 때 실행하는 기능에서만 사용할 수 있습니다. |
| F006 | 오류 | `rooms: list` 인데 `roomIds` 가 비었음 | 방을 하나 이상 선택해 주세요. |
| F007 | 오류 | 스케줄인데 보낼 방을 정할 수 없음 | 보낼 방을 정할 수 없습니다. 방 목록을 선택하거나, 방별 설정에서 이 기능을 켠 방이 있어야 합니다. |
| F008 | 오류 | 정규식이 잘못됐거나 200자를 넘거나 겹친 반복(`(a+)+`)이 있음 | 정규식 `{패턴}`을 사용할 수 없습니다: {이유} |
| F009 | 오류 | cron 식(5칸)·시간대가 잘못됨 | 실행 시각을 읽을 수 없습니다: {이유} |
| F010 | 오류 | `kakaolink` 를 쓰는데 프로젝트에 `kakaoLink` 설정이 없음 | 카드를 보내려면 프로젝트 설정에 카카오링크 앱 키와 도메인이 있어야 합니다. |
| F011 | 오류 | 비밀값 이름이 프로젝트의 `secrets` 에 없음 | 비밀값 `{이름}`이 등록되어 있지 않습니다. 설정 → 비밀값에서 추가해 주세요. |
| F012 | 오류 | `http` 의 주소가 `http(s)` 가 아니거나 이 컴퓨터·사설망을 가리킴 | 이 주소로는 요청할 수 없습니다: {이유} *(Iris 주소, `127.0.0.1`, 사설 대역은 막는다. 설정에서 허용한 호스트만 예외 — [2.6](#26-http-단계의-허용-주소))* |
| F013 | 오류 | 같은 `output` 이름을 두 번 쓰거나 만들기 전에 씀 | 변수 `{이름}`은 {n}번째 단계에서 만들어집니다. 그 앞에서는 사용할 수 없습니다. |
| F014 | 오류 | 조건의 연산자와 `right` 가 맞지 않음 | "비어 있음" 조건에는 비교할 값을 입력하지 않습니다. / 비교할 값을 입력해 주세요. |
| F015 | 오류 | 같은 종류의 조건이 두 번 | 같은 조건이 두 번 있습니다: {종류} |
| F016 | 경고 | `stop` 뒤에 단계가 더 있음 | 이 뒤의 단계는 실행되지 않습니다. |
| P001 | 오류 | 프로젝트 값 문제 (시험 방이 6개 이상 등) | {항목}: {이유} |
| X001 | 오류 | 명령 이름이 다른 기능(손코드 포함)과 겹침 | 명령 `{이름}`은 이미 `{다른 기능}`에서 사용 중입니다. *(node-iris 는 겹치면 뒤의 것만 남긴다)* |
| X002 | 오류 | 기능 ID 가 겹치거나 파일 이름과 다름 | 기능 ID `{id}`가 파일 이름과 다릅니다. |

문구는 평서문·해요체가 아닌 "합니다"체로, 무엇이 문제이고 무엇을 하면 되는지를 한 문장씩 적는다([7장의 글 규칙](#글)).

### 2.5 스키마 버전과 옮기기

- `schemaVersion` 은 정수다. **항목을 더하는 것도 버전을 올린다**(v1 스키마는 모르는 항목을 받지 않으므로).
- Studio 는 자기보다 **높은** 버전의 파일을 읽기 전용으로 연다(S002). 쓰지 않는다.
- 자기보다 **낮은** 버전은 열 때 메모리에서 올려 읽고, **저장할 때** 새 버전으로 쓴다. 올리는 함수는 버전마다 하나씩
  (`migrate1to2(feature)`) 순수 함수로 두고, 옛 버전의 예제 파일을 테스트에 영구히 둔다.
- 버전을 올린 Studio 가 프로젝트를 처음 열면 "이 프로젝트를 새 형식으로 바꿉니다" 를 한 번 묻고, 바꾸기 전 `studio/` 폴더를
  `studio/.backup-v<N>/` 에 복사한다.
- 생성기의 버전(`generator.version`)은 따로다. 생성 코드의 모양만 바뀌면 스키마 버전은 그대로다.
- 스키마 파일의 주소(`$id`)는 버전마다 다른 파일이다(`feature-v2.schema.json`). 옛 파일을 지우지 않는다.
- 버전은 파일 종류마다 따로 센다. 지금은 기능·방별 설정이 v1(`SCHEMA_VERSION`), 프로젝트가 **v2**(`PROJECT_SCHEMA_VERSION`)다.
  프로젝트 v2 는 v1 에 `network`([2.6](#26-http-단계의-허용-주소))를 더한 것이고, v1 → v2 는
  [`migrateProject1to2`](../packages/studio-core/src/api/migrate.ts)가 버전과 `$schema` 주소만 바꾼다. 파일을 읽는 쪽은
  `upgradeProject(값)` 을 먼저 부른다(검증기 `project()` 는 스스로 부른다). 옛 예제는
  [`test/examples/project-v1.json`](../packages/studio-core/test/examples/project-v1.json).

### 2.6 HTTP 단계의 허용 주소

`http` 단계는 기본으로 **공개 인터넷 주소로만** 요청한다. 이 컴퓨터(`127.0.0.1` · `localhost` · `::1`)와 사설망
(`192.168.x.x` 등)을 막는 이유: 이 컴퓨터에는 카카오톡 세션을 내주는 Iris-EX(`127.0.0.1:3000`, `/aot`)와 adb 가 있고,
집·회사 망에는 공유기 관리 화면·NAS 처럼 "같은 망 안이면 믿는" 기기가 있다. 대화방의 글이 단계의 변수로 들어가므로, 막지 않으면
대화방 사람이 봇을 통해 그 기기들을 건드릴 수 있다.

집 NAS 의 API 처럼 사설망의 서버를 꼭 불러야 하면 프로젝트에 **허용 주소**를 적는다:

```jsonc
// studio/project.json (v2)
"network": {
  "allowedHosts": [
    { "host": "nas.home.arpa", "ports": [5000], "note": "집 NAS" },
    { "host": "192.168.0.20" },
    { "host": "192.168.10.0/24", "ports": [8080] }
  ]
}
```

| 항목 | 규칙 |
|---|---|
| `host` | 호스트 이름(소문자, 정확히 일치), IPv4, IPv6(대괄호 없이), IPv4 범위 `/24`~`/32`, IPv6 범위 `/64`~`/128`. 범위는 시작 주소로 적는다(`192.168.10.0/24`). 최대 20개 |
| `ports` | 허용할 포트(1~10개). **없으면 80 과 443 만** |
| `note` | 메모(100자). 화면에만 보인다 |

정한 것과 그 이유:

- **별표(`*.home.arpa`)는 받지 않는다.** 하위 이름을 누가 만들 수 있는지 Studio 가 알 수 없다. 필요한 이름을 하나씩 적는다.
- **범위는 `/24`(256개)보다 넓게 적을 수 없다.** `10.0.0.0/8` 같은 넓은 범위는 사실상 막기를 끄는 것과 같다.
- **IP·범위로 적은 허용은 주소를 IP 로 적은 단계에만 맞는다.** 공개 이름(`api.example.com`)이 어느 날 허용한 사설 주소로
  풀려도(DNS 를 바꿔치기한 경우) 요청하지 않는다. 이름으로 부르려면 그 이름을 적는다.
- **열 수 있는 것은 사설 대역뿐이다**: `10.0.0.0/8` · `172.16.0.0/12` · `192.168.0.0/16` · `100.64.0.0/10`(통신사 NAT·Tailscale 등) ·
  `fc00::/7`. 공개 주소를 적으면 경고(적지 않아도 된다)다.
- **어떻게 적어도 열리지 않는 것**: 이 컴퓨터(`127.0.0.0/8` · `0.0.0.0/8` · `::1` · `::` · `localhost`) — Iris-Box 가 띄운 Iris-EX,
  adb, 개발용 서버가 여기 있다(데스크톱 앱 자체는 포트를 열지 않는다), 링크 로컬(`169.254.0.0/16` 클라우드 메타데이터,
  `fe80::/10`), 멀티캐스트·예약·문서용 대역, IPv4 를 IPv6 안에 넣은 모양(`::ffff:192.168.0.1` 등 — IPv4 로 적는다),
  그리고 **이 프로젝트가 연결한 Iris** 의 호스트(포트와 무관). Iris 주소는 앱 설정에 있어 프로젝트 파일만으로는 모르므로, 검증은
  백엔드가 넘겨 준 `ProjectSnapshot.irisHosts` 로, 실행 중인 봇은 `IRIS_URL` 의 이름과 그 이름이 풀린 주소로 막는다.
  봇이 Iris 의 이름을 풀지 못하면 그 요청에서는 허용 목록을 쓰지 않는다(허용한 이름이 Iris 기기인지 알 수 없으므로 사설 주소는
  모두 막고, 공개 주소는 그대로 된다).

실행할 때(런타임)는 저장할 때(F012)보다 한 번 더 본다:

1. 주소의 이름을 풀어(DNS) 나온 **모든** 주소를 본다. 하나라도 막힌 주소면 요청하지 않는다. 공개 주소는 통과, 사설 주소는 위의 허용에
   맞을 때만 통과.
2. 연결은 **방금 검사한 주소로만** 한다(이름을 다시 풀지 않는다). 검사와 연결 사이에 DNS 가 바뀌어도(재바인딩) 빠져나가지 못한다.
3. 리디렉션(3xx)은 따르지 않는다. 응답 코드가 200번대가 아니면 실패(`onError`)다 — 허용한 서버가 다른 곳으로 보내도 따라가지 않는다.
4. 시간 제한은 단계의 `timeoutMs`(연결부터 마지막 바이트까지), 응답은 1MB 까지 읽고 넘으면 끊는다.

허용 목록은 프로젝트 파일에 있으므로 **프로젝트와 함께 옮겨 다닌다.** 남이 만든 프로젝트를 열 때 그 안의 허용 주소가 내 망을
가리킬 수 있다 → 화면은 허용 주소가 있는 프로젝트를 처음 열 때 목록을 한 번 보여 주고 확인을 받는다(아래 화면 9).

F012 의 {이유} (주소를 IP 로 적은 단계만 저장할 때 판정할 수 있다 — 이름은 실행할 때 푼다):

| 경우 | {이유} |
|---|---|
| 사설 IP 인데 허용 주소에 없음 | 사설망 주소입니다. 설정 → 프로젝트 → 허용 주소에 넣어야 쓸 수 있습니다. |
| 허용 주소에 있지만 포트가 없음 | 허용 주소에 이 포트({port})가 없습니다. |
| 링크 로컬·멀티캐스트·예약·문서용·Teredo, IPv6 안에 넣은 사설 IPv4 | 링크 로컬·멀티캐스트 같은 특수 용도 주소라 허용 주소에 넣어도 쓸 수 없습니다. |
| 이 컴퓨터 | 이 컴퓨터를 가리킵니다. |
| 연결한 Iris | Iris 주소입니다. 허용 주소에 넣어도 쓸 수 없습니다. |

검증(P001, 프로젝트의 `network/allowedHosts/<n>/host`)의 {이유}:

| 경우 | 심각도 | 문구 |
|---|---|---|
| 읽을 수 없는 이름·주소 | 오류 | 호스트 `{host}` 를 읽을 수 없습니다. 이름, IP, 또는 `192.168.0.0/24` 모양으로 적어 주세요. |
| 범위가 넓음 | 오류 | `{host}` 는 범위가 너무 넓습니다. IPv4 는 /24, IPv6 는 /64 보다 좁게 적어 주세요. |
| 범위의 시작이 아님 | 오류 | `{host}` 는 범위의 시작 주소가 아닙니다. `{시작}` 으로 적어 주세요. |
| 이 컴퓨터·링크 로컬·예약 | 오류 | `{host}` 는 이 컴퓨터나 특수 용도 주소라 허용할 수 없습니다. |
| 공개 주소 | 경고 | `{host}` 는 공개 주소라 적지 않아도 요청할 수 있습니다. |
| 같은 호스트 두 번 | 오류 | `{host}` 가 두 번 있습니다. 포트는 한 줄에 모아 적어 주세요. |

#### 화면에 보일 설명 (설정 → 프로젝트 → 허용 주소)

> **사설망 주소 허용**
> HTTP 요청 동작은 기본적으로 인터넷의 공개 주소로만 요청을 보냅니다. 여기에 추가한 주소는 집이나 회사 내부의 기기여도 요청할 수 있게 됩니다.
> 대화방의 메시지가 요청에 포함될 수 있으므로, 대화방 참여자 누구나 봇을 통해 이 기기에 요청을 보낼 수 있다는 뜻입니다.
> 꼭 필요한 기기 하나와 포트 하나만 추가해 주세요. 공유기 관리 화면은 추가하지 마세요.
> 이 컴퓨터(127.0.0.1)와 Iris 주소는 추가해도 허용되지 않습니다.

---

## 3. 만들어지는 프로젝트

Studio 가 만드는 것은 [create-node-iris-app](https://github.com/delivery-junior/create-node-iris-app) 의 `simple` 템플릿과 같은 모양의
**평범한 node-iris 프로젝트**다. Studio 없이 `npm install && npm run dev` 로 돈다.

```
my-bot/
├─ package.json            사람 것 (처음 한 번 만든다)
├─ tsconfig.json           사람 것 (experimentalDecorators, emitDecoratorMetadata, commonjs — 템플릿과 같음)
├─ .env.example            사람 것. IRIS_URL, IRIS_TOKEN, IRIS_TLS_FINGERPRINT, TZ 와 프로젝트가 쓰는 비밀값 이름
├─ .gitignore              사람 것. .env, dist/, node_modules/, .studio/
├─ .prettierignore         사람 것. src/studio/generated/
├─ .vscode/settings.json   사람 것. 생성 폴더를 읽기 전용으로 여는 힌트 (files.readonlyInclude)
├─ src/
│  ├─ index.ts             사람 것 (템플릿 그대로)
│  ├─ app.ts               사람 것 (템플릿 + Studio 컨트롤러를 등록하는 세 줄)
│  ├─ controllers/         사람 것 — 손으로 쓰는 컨트롤러
│  ├─ hooks/               사람 것 — "코드 함수" 단계가 부르는 함수. Studio 는 틀을 한 번만 만든다
│  ├─ features/            사람 것 — "코드로 넘기기"(eject)한 기능이 옮겨 오는 곳
│  └─ studio/generated/    **Studio 것** — 기능마다 <id>.ts, 그리고 index.ts
├─ studio/
│  ├─ project.json         **Studio 것** (원본)
│  ├─ rooms.json           **Studio 것** (원본, 내용)
│  ├─ features/<id>.json   **Studio 것** (원본)
│  ├─ ejected/<id>.json    코드로 넘긴 기능의 원본 보관
│  └─ .manifest.json       **Studio 것** (편의용 기록)
└─ .studio/                실행 중 상태 (횟수 제한 기록, 마지막 발송). git 에 넣지 않는다
```

**Studio 가 쓰는 곳은 `studio/` 와 `src/studio/generated/` 둘뿐이다.** 그 밖의 파일은 프로젝트를 만들 때 한 번, 그리고
`src/hooks/` 의 새 함수 틀을 만들 때(그 파일이 없을 때만) 쓴다. 경로는 [`layout.ts`](../packages/studio-core/src/api/layout.ts) 에 있다.

`app.ts` 가 템플릿과 다른 곳(이 세 가지가 "Studio 컨트롤러를 등록하는 세 줄"이다):

```ts
import { studio } from "@iris-box/studio-runtime";
import { studioControllers } from "./studio/generated";

const controllers = [...studioControllers /* , 손으로 쓴 컨트롤러 */];

// constructor 안 — Iris-EX 는 토큰이 필요하다
this.bot = new Bot(appName, process.env.IRIS_URL, {
  token: process.env.IRIS_TOKEN || undefined,
  tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT || undefined,
  autoRegisterControllers: false,
});
this.bot.registerControllers(controllers);

// start() 안, this.bot.run() 앞
await studio.start({ bot: this.bot });
```

그 밖에 템플릿과 다른 곳은 이것뿐이다(테스트가 템플릿의 사본과 비교해 고정한다):

- `package.json` 의 의존성에 `@iris-box/studio-runtime` 한 줄. `.gitignore` 에 `.studio/` 한 줄.
- `.env.example` 의 `IRIS_URL` 뒤에 `IRIS_TOKEN` · `IRIS_TLS_FINGERPRINT` · `TZ`(프로젝트 시간대)와 프로젝트의 비밀값 이름들.
- 새 파일 `.prettierignore` · `.vscode/settings.json`. 옮기지 않는 파일: `README.md` 와 `src/controllers/` 의 예제 컨트롤러 아홉 개
  (컨트롤러 목록을 Studio 의 것으로 바꾸므로 등록되지 않을 예제를 싣지 않는다).

틀은 [`packages/studio-core/templates/`](../packages/studio-core/templates) 에 있고, `scaffoldProject(project, { runtimeVersion })` 가
값을 채워 `studio/project.json` · `studio/rooms.json` · 빈 `src/studio/generated/index.ts` 와 함께 돌려준다. 이름·설명 같은 값은
JSON·TypeScript 문자열로 이스케이프해서 넣고, `.env` 한 줄에 들어가는 시간대·비밀값 이름은 모양을 검사한다.

Iris-EX 접속 옵션(`BotOptions.token` · `tlsFingerprint`)은 node-iris 1.9.0 부터 배포판에 있다. 그래서 틀의 `package.json` 은
`"@delivery-junior/node-iris": "^1.9.0"`(`NODE_IRIS_VERSION`)이고, 프로젝트 틀 전체(`app.ts` 포함)가 그 판의 형으로 형 검사를 통과한다
([9장](#9-먼저-메워야-할-공백)의 7번 — 닫힘).

이미 있는 node-iris 프로젝트에 Studio 를 더할 때는 `studio/` 와 `src/studio/generated/` 만 만들고, **`app.ts` 는 건드리지 않는다.**
위 줄을 화면에 보여 주고 "편집기로 열기"로 사람이 넣게 한다. 봇이 뜨면 런타임이 `ready` 를 보고하므로 넣었는지 알 수 있다.

런타임([`@iris-box/studio-runtime`](../packages/studio-runtime/src/index.ts))은 npm 으로 받는 일반 라이브러리다. node-iris 를
peerDependency 로 가진다. 생성물이 아니므로 해시 대상이 아니다.

> **npm 에 내기 전까지 — 앱이 묶음을 들고 다닌다.** 런타임의 배포 이름은 아직 소유자 결정이다([ARCHITECTURE.md "배포 이름"](ARCHITECTURE.md#배포-이름)).
> 그동안 데스크톱 앱은 `studio-core` · `studio-runtime` 을 `npm pack` 한 파일을 `resources/studio-packages/` 에 싣고
> ([`build/studio-packages.mjs`](../apps/desktop/build/studio-packages.mjs)), 새 프로젝트를 만들 때 그 파일을 프로젝트의
> `vendor/` 에 넣는다. `package.json` 은 `"@iris-box/studio-runtime": "file:vendor/iris-box-studio-runtime-<판>.tgz"`(studio-core 도 같이)를
> 적는다 — 프로젝트 폴더만 있으면 앱 없이도 `npm install` 이 된다. 이미 있는 node-iris 프로젝트에 더할 때는 `package.json` 이 사람 것이라
> 넣지 않는다. 묶음을 찾지 못하면(포장 전 실행에서 `stage.mjs` 를 돌리지 않음) 판(`0.0.1`)만 적고, 그때는 설치가 실패한다.
> 두 패키지는 `main` · `types` 를 함께 적어, 프로젝트 틀의 `module: commonjs`(옛 모듈 해석)에서도 형이 풀린다.
> 끝에서 끝 확인: [`studio-project.e2e.test.ts`](../apps/desktop/test/studio-project.e2e.test.ts) — 묶음으로 만든 프로젝트를 빌드·실행하고 샌드박스로 답을 본다.

---

## 4. 코드 생성과 손수정 감지

### 4.1 무엇이 코드가 되고 무엇이 실행 중에 읽히나

원본은 JSON 이고, 코드는 JSON 에서 만든다(반대 방향은 없다). 생성 코드는 **얇다**: 데코레이터(트리거 연결)와 단계의 순서·모양만
들어 있고, 문구·주소·한도 같은 값은 런타임이 실행할 때 JSON 에서 읽는다.

| | 구조 → **코드를 다시 만들고 봇을 다시 시작** | 내용 → **저장하면 바로 반영** |
|---|---|---|
| 기능 | `id`, `name`·`description`·`category`(도움말에 들어감), `help.show` | `enabledByDefault` |
| 트리거 | `type`, 명령의 `names`·`prefix`·`args` | 키워드의 `match`·`patterns`·`ignoreCase`, 퇴장의 `kinds`, 스케줄의 `when`·`timezone`·`exclude` |
| 범위 | — | 전부 |
| 조건 | — | 전부 (종류를 더하고 빼는 것도. 런타임이 JSON 을 보고 검사한다) |
| 단계 | 종류와 순서, 분기의 모양, `output` 이름, `code` 의 `ref` | 문구 키, 주소·헤더·본문, 카드의 `templateId`·`args`, 조건의 값 |
| 문구 | — | 전부 |
| 방별 설정 | — | 전부 |

코드에 들어가는 "구조" 부분만 뽑아 해시한 것이 **원본 해시**(`sourceHash`)다. 내용만 바꾸면 원본 해시가 같으므로 코드를 다시
만들지 않는다. 화면은 저장할 때 `restartRequired` 로 "다시 시작해야 반영됩니다" 띠를 띄울지 정한다.

### 4.2 생성 파일의 머리

```ts
// @studio-managed v1 — Iris-Box Studio 가 만든 파일입니다. 직접 고치면 Studio 는 이 기능을 "GUI 로 읽을 수 없습니다" 로 표시하고 다시 덮어쓰지 않습니다.
// @studio-feature hello
// @studio-source sha256:9b1c…(64자)   ← 생성 당시 원본 구조의 해시
// @studio-hash sha256:3f9c…(64자)     ← 생성 당시 이 파일 본문의 정규화 해시
```

네 줄은 파일의 첫 네 줄이고 순서가 정해져 있다([`HEADER`](../packages/studio-core/src/api/managed.ts)). 이 네 줄은 해시 계산에서 뺀다.

### 4.3 본문의 정규화 해시 — 정확한 정의

요구 사항 조사가 제안한 "토큰 단위 해시"를 따르되 세 가지를 바꿨다.

- **TypeScript 컴파일러를 쓰지 않는다.** 앱에 수십 MB 를 싣게 되고, TypeScript 7 부터는 JavaScript API 가 달라진다. 토큰 나누기는
  [`js-tokens`](https://github.com/lydell/js-tokens)(의존성 없음, 수 KB)로 한다. 이 도구는 입력이 무엇이든 실패하지 않고 모든 글자를
  어떤 토큰에든 넣는다 — "해석"이 아니라 글자를 덩어리로 나누는 일만 한다.
- **주석을 해시에 넣는다.** 조사의 제안은 주석을 뺐지만, 그러면 사람이 주석만 단 파일을 Studio 가 "그대로"라고 보고 다시 만들 때
  그 주석을 지운다. 사람이 쓴 글을 말없이 지우는 것은 첫 번째 약속에 어긋난다.
- **뜻이 달라지는 줄바꿈을 차이로 본다.** `return` 뒤에서 줄을 바꾸면 공백만 바꿨는데도 동작이 달라진다.

계산 순서:

1. 파일 글자에서 BOM 을 떼고, 머리 네 줄(`// @studio-` 로 시작하는 맨 위의 연속된 줄)을 뗀다.
2. 나머지를 `js-tokens` 로 나눈다(JSX 아님).
3. 토큰마다 다음과 같이 **정규화한 조각**을 만든다.

   | 토큰 종류 | 조각 |
   |---|---|
   | 공백(`WhiteSpace`), 줄바꿈(`LineTerminatorSequence`) | **버린다.** 단, 두 의미 있는 토큰 사이에 줄바꿈(여러 줄 주석 안의 줄바꿈 포함)이 있고 그 줄바꿈이 뜻을 바꿀 수 있으면 뒤 토큰 앞에 조각 `"\n"` 을 하나 남긴다 — 앞 토큰이 `return` `throw` `break` `continue` `yield` `async` `await` `let` `using`, TypeScript 의 `abstract` `accessor` `declare` `override` `private` `protected` `public` `readonly` `static` `type` `interface` `namespace` `module` `global` `asserts` 중 하나일 때, 또는 뒤 토큰이 `++` `--` `=>` `!` `<` `as` `satisfies` `extends` 이고 앞 토큰에서 식이 끝날 수 있을 때(구두점이 아니거나 `)` `]` `}` `>`) |
   | 주석(`SingleLineComment`, `MultiLineComment`) | 줄마다 앞뒤 공백을 떼어 `\n` 으로 이은 글자 (들여쓰기만 바뀐 것은 같게) |
   | 문자열(`StringLiteral`) | 안에 따옴표(`'` `"`)와 역슬래시가 **없으면** 안의 글자만(따옴표 종류 무시). 있으면 글자 그대로 |
   | 쉼표 `,` | 다음 의미 있는 토큰이 `)` `]` `}` 이고, 앞의 의미 있는 토큰이 `,` `(` `[` `{` 가 **아니면** 버린다(끝 쉼표). 그 밖에는 그대로 |
   | 그 밖의 모든 것(식별자, 숫자, 구두점, 템플릿 조각, 정규식, `Invalid` …) | 글자 그대로 |

4. 조각마다 `종류 이름 + U+0000 + 조각 + U+0001` 을 이어 붙인 글자를 UTF-8 로 바꿔 SHA-256 을 계산한다. 소문자 16진수 64자.

그래서 **무시하는 차이는 정확히 셋**이다([`IGNORED_DIFFERENCES`](../packages/studio-core/src/api/managed.ts)).

| 무시하는 차이 | 예 |
|---|---|
| 공백·들여쓰기·줄바꿈(CRLF 포함)·맨 앞의 BOM — 위 표의 뜻이 달라질 수 있는 줄바꿈은 제외 | Prettier 로 줄을 다시 나눔, Windows 에서 git 이 줄 끝을 바꿈 |
| 따옴표 종류 (안에 따옴표·역슬래시가 없는 문자열만) | `'hello'` ↔ `"hello"` |
| 닫는 괄호 앞의 끝 쉼표 하나 | `f(a, b,)` ↔ `f(a, b)` |

이 밖의 모든 차이 — 식별자·숫자·문자열 내용·연산자·세미콜론·괄호·주석의 글자 — 는 "직접 수정됨"이다.

해시를 믿지 않고 사람의 파일로 보는 경우도 정해 두었다: 머리 네 줄이 순서·안내문까지 글자 그대로가 아니면 `unmarked`(다른 기능의 머리도),
본문에 조각 경계 글자(U+0000·U+0001)가 있으면 `modified`, 디스크의 바이트가 UTF-8 이 아니면 해시를 계산하지 않고 `unmarked`.

**틀리는 방향을 한쪽으로 몰았다.** 서식 도구가 위 셋 말고 다른 것(세미콜론 빼기, 괄호 정리)을 바꾸면 "직접 수정됨"으로 **잘못**
표시될 수 있다. 그때는 "Studio 버전으로 되돌리기"로 풀면 되고 잃는 것이 없다. 반대 방향(사람이 고쳤는데 "그대로"로 보는 것)은
사람의 글을 지우게 되므로 일어나지 않게 정의했다: 버려지는 글자는 위 표의 공백·줄바꿈, 따옴표 한 쌍, 끝 쉼표 하나뿐이고 그 어느
것도 프로그램의 뜻을 바꾸지 않는다. 생성기는 서식 도구가 손대지 않을 모양(Prettier 3 기본값: 큰따옴표, 세미콜론, 80칸, 끝 쉼표)으로
쓰고, 프로젝트의 `.prettierignore` 에 생성 폴더를 넣는다. 생성 결과가 `prettier --check` 를 통과하는지 테스트가 확인한다.

### 4.4 상태 판정

판정은 **파일 머리의 해시로만** 한다. `studio/.manifest.json` 은 편의용 기록(생성 시각, 생성기 버전, eject 목록)이고, 지워지거나
git 병합으로 어긋나도 판정이 달라지지 않는다.

| 상태 | 조건 | Studio 가 하는 일 |
|---|---|---|
| `managed` | 머리가 있고, 본문 해시 = 머리의 `@studio-hash`, 원본 해시 = 머리의 `@studio-source` | GUI 로 편집. 다시 만들 것이 없다 |
| `stale` | 머리가 있고 본문 해시는 맞는데, 원본 해시가 다르다 (JSON 의 구조가 바뀜) | "코드 만들기"가 덮어쓴다 — 파일은 생성한 그대로이므로 안전하다 |
| `missing` | 원본은 있는데 생성 파일이 없다 | "코드 만들기"가 새로 쓴다 |
| `modified` | 머리는 있는데 본문 해시가 다르다 | **"GUI 로 읽을 수 없습니다."** 덮어쓰지 않는다 |
| `unmarked` | 생성 파일 자리에 머리가 없거나 모양이 틀린 파일이 있다 | `modified` 와 같게 다룬다. 덮어쓰지 않는다 |
| `unsupported` | 원본의 `schemaVersion` 이 더 높다 | 읽기 전용. 생성 파일을 건드리지 않는다 |

**덮어쓸 수 있는 상태는 `managed` · `stale` · `missing` 셋뿐이다**([`WRITABLE_STATES`](../packages/studio-core/src/api/managed.ts)).
파일을 쓰는 함수는 하나뿐이고(`writeManagedFile`), 쓰기 직전에 디스크에서 다시 읽어 상태를 다시 판정한다(판정과 쓰기 사이에 사람이
고쳤을 수 있다). 쓰기는 임시 파일에 쓰고 이름을 바꾸는 방식으로 한다. 프로젝트 폴더에서 파일까지 가는 길에 심볼릭 링크가 있거나 파일
자리에 링크·폴더가 있으면 쓰지 않는다. studio-core 는 Node 내장 모듈을 쓰지 않으므로 파일 시스템(`ManagedFs`)은 백엔드가 넘긴다.
처음 한 번만 쓰는 사람의 파일(프로젝트 틀, 코드 함수 틀)은 `writeFileIfAbsent` 가 같은 검사를 하고, 그 자리에 무엇이든 있으면 쓰지 않는다.
남는 한계: 마지막 다시 읽기와 이름 바꾸기 사이의 아주 짧은 틈에 편집기가 같은 파일을 저장하면 그 저장은 덮어써진다(이름 바꾸기가 대상을
덮어쓰므로). 실행해 확인한 것은 테스트의 가짜 경쟁(임시 파일을 쓴 직후 사람이 고침 → 쓰지 않음)까지다.

`modified` 일 때 화면([화면 7](#화면-7--직접-수정됨-카드))이 주는 것:

| 버튼 | 하는 일 |
|---|---|
| **편집기로 열기** | 그 파일을 편집기로 연다([6장](#6-편집기로-열기)) |
| **변경 내용 보기** | "Studio 가 지금 만들었을 내용" 과 "디스크의 파일" 을 줄 단위로 비교해 보여 준다. 사람의 파일은 **글자로만** 읽는다(해석하지 않는다) |
| **Studio 버전으로 되돌리기** | 확인 창("직접 고친 내용이 사라집니다. 되돌릴 수 없습니다") 뒤에 덮어쓴다. 덮어쓰기 전 내용을 `.studio/trash/<id>-<시각>.ts` 에 남긴다 |
| **코드로 넘기기** (eject) | 아래 |

이 상태에서도 **내용**(문구, 방별 켜짐, 한도 값)은 GUI 로 바꿀 수 있다 — 고친 코드가 여전히 `F.reply(…, "steps/0", …)` 처럼 런타임을
부르고 있다면 반영된다. 화면에는 "이 기능의 코드는 직접 고친 상태라, 여기서 바꾼 것이 그대로 적용되는지는 코드에 달려 있습니다" 를 적는다.
**구조**를 바꾸는 편집(단계 추가·삭제, 트리거 종류 바꾸기)은 막는다.

### 4.5 코드로 넘기기 (eject)

기능을 사람의 것으로 완전히 넘긴다. 되돌릴 수 없다(다시 Studio 기능으로 만들려면 새로 만든다).

1. 디스크의 생성 파일을 `src/features/<id>.ts` 로 옮긴다. `managed` 상태였다면 **내용을 글자로 박아 넣은 형태**로 다시 만들어 옮긴다
   (문구가 상수로 들어가 `F` 손잡이 없이 런타임의 도우미 함수만 쓴다). `modified` 상태였다면 사람의 파일을 그대로 옮기고 머리 네 줄만 뗀다
   (`stripHeader`). **박아 넣은 형태는 아직 없다** — 런타임 인터페이스([`StudioRuntime`](../packages/studio-runtime/src/index.ts))에
   `F` 없이 쓸 도우미가 없어 모양을 먼저 정해야 한다.
2. `studio/features/<id>.json` 을 `studio/ejected/<id>.json` 으로 옮긴다(보관용. 런타임은 `modified` 에서 넘어온 파일이 `F` 를 계속
   쓸 수 있도록 이 폴더의 정의도 읽는다).
3. `src/studio/generated/index.ts` 에서 뺀다. 화면에 "`app.ts` 의 컨트롤러 목록에 `src/features/<id>` 를 넣어 주세요" 와 넣을 줄을 보여 준다.
4. 이후 이 기능은 목록에 **"코드 기능"** 으로만 나온다.

### 4.6 손으로 쓴 컨트롤러는 어떻게 보이나

`src/` 의 손코드는 **읽지 않는다.** 봇이 떠 있으면 런타임이 node-iris 의 공개 함수 `getRegisteredCommands()` /
`getRegisteredControllers()` 로 등록표를 읽어 **이름·설명·분류·컨트롤러 이름만** 보고한다([`CodeCommand`](../packages/studio-core/src/api/sandbox.ts)).
Studio 는 그것을 목록에 "코드로 작성됨" 태그와 함께 읽기 전용으로 보여 주고, 명령 이름이 Studio 기능과 겹치면 X001 로 알린다.
봇이 떠 있지 않으면 마지막으로 보고받은 목록을 "봇이 꺼져 있어 최신이 아닐 수 있습니다" 와 함께 보여 준다.

### 4.7 예제 — JSON 에서 TypeScript 로

아래 코드가 쓰는 node-iris 의 이름과 인자는 **node-iris 1.8.3 의 소스**(`src/index.ts`, `src/decorators/core/*.ts`,
`src/types/models/classes.ts`, `src/services/core/IrisLink.ts`)에서 확인했다(지금 틀은 1.9.0 을 적고, 생성 코드의 형 검사도 그 판으로 한다 — [3장](#3-만들어지는-프로젝트)):
`MessageController` `NewMemberController` `BatchController`(클래스 데코레이터, 인자 없음), `Prefix(prefix: string)`,
`BotCommand(commands: string | string[], descriptionOrOptions?: string | { description?, category? })`,
`HasRole(validator: (context) => boolean | Promise<boolean>, label?: string)`, `HasParam` · `OnMessage` · `Command`(인자 없이 붙임),
`Schedule(intervalOrCron: number | string, scheduleId?: string)`, `ChatContext`.
생성 코드는 **실행해 확인한 것이 아니다** — 생성기([WP-05](WORK-BREAKDOWN.md#wp-05))의 테스트가 이 예제들과 블록 종류 전부를
개발 의존성의 node-iris(지금 1.9.0) 형과 런타임 인터페이스에 대고 TypeScript 로 형 검사하고, 아래 코드 블록과 글자까지 비교한다.
`F` 는 런타임의 [`FeatureHandle`](../packages/studio-runtime/src/index.ts) 이다.

생성기가 지키는 것:

- 사람이 쓴 글(이름·설명·분류·명령 이름·접두사)은 문자열로만 들어간다. Prettier 가 폭을 확실히 아는 글자(ASCII, 한글, 자주 쓰는 문장
  부호, 한자·가나·전각)는 그대로, 나머지(이모지, 줄바꿈, 양방향 글자 등)는 `\uXXXX` 로 적는다. 주석에 들어가는 이름·설명은 줄바꿈과
  보이지 않는 글자를 공백으로 바꾼다.
- 기능 ID `index` 는 목록 파일과 겹쳐 만들 수 없다. `index.ts` 의 머리에는 기능 ID 자리에 `index` 를, 원본 해시로 기능 ID 목록의 해시를 적는다.
- 스케줄 트리거에는 받은 메시지가 필요한 단계(`reply` · `kakaolink` · `code`)를 쓸 수 없다(F004 와 같은 판단, 생성기도 거절한다).
  결과 변수 이름이 `toString` 처럼 `Object.prototype` 의 것이면 거절한다.
- `leave` 트리거는 `keyword` 처럼 `F.matches` 를 먼저 부른다(나간 방식 `kinds` 는 내용이라 런타임이 본다).
- `code` 단계는 함수를 `hook1`, `hook2` … 로 별칭을 붙여 import 하고 `F.code(context, 단계, vars, hook1)` 로 넘긴다. 함수의 모양이
  `CodeHook` 과 다르면 빌드 오류가 난다. 함수 파일이 없으면 `hookStub(ref)` 의 틀을 한 번만 쓴다.
- `stop` 뒤의 단계는 만들지 않는다(F016). `help.show` 는 원본 해시에만 들어가고 코드는 같다([9장](#9-먼저-메워야-할-공백)의 8번).

#### 예제 1 — 키워드에 답하기 (방별 켜짐 + 횟수 제한)

```json
{
  "schemaVersion": 1,
  "id": "hello",
  "name": "인사",
  "description": "인사에 답합니다",
  "category": "일반",
  "enabledByDefault": false,
  "trigger": { "type": "keyword", "match": "exact", "patterns": ["안녕", "ㅎㅇ"] },
  "scope": { "rooms": "enabled" },
  "guards": [
    { "type": "throttle", "key": "roomUser", "max": 3, "windowSeconds": 60, "onLimited": "throttled" }
  ],
  "steps": [{ "type": "reply", "template": "reply" }],
  "templates": {
    "reply": "{nickname}님 안녕하세요!",
    "throttled": "{seconds}초 뒤에 다시 해 주세요."
  }
}
```

`src/studio/generated/hello.ts`:

```ts
// @studio-managed v1 — Iris-Box Studio 가 만든 파일입니다. 직접 고치면 Studio 는 이 기능을 "GUI 로 읽을 수 없습니다" 로 표시하고 다시 덮어쓰지 않습니다.
// @studio-feature hello
// @studio-source sha256:…
// @studio-hash sha256:…
import {
  ChatContext,
  MessageController,
  OnMessage,
} from "@delivery-junior/node-iris";
import { studio } from "@iris-box/studio-runtime";

const F = studio.feature("hello");

// 인사 — 인사에 답합니다
@MessageController
export class Studio_hello {
  @OnMessage
  async run(context: ChatContext) {
    if (!F.matches(context)) return;
    if (!(await F.allows(context))) return;
    const vars = await F.vars(context);
    await F.reply(context, "steps/0", vars);
  }
}
```

키워드 목록, 횟수 제한의 값, 문구는 코드에 없다. `F.matches` 와 `F.allows` 가 실행할 때 JSON 에서 읽는다 — 그래서 키워드를 더하거나
한도를 바꿔도 다시 시작하지 않는다. node-iris 는 기본으로 봇 자신의 메시지에는 핸들러를 부르지 않는다(`ignoreOwnMessages`).

#### 예제 2 — 명령 + 인자 → HTTP → 카드 (+ 글 폴백)

```json
{
  "schemaVersion": 1,
  "id": "lookup-score",
  "name": "점수 조회",
  "description": "/점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다",
  "category": "조회",
  "enabledByDefault": false,
  "trigger": { "type": "command", "names": ["점수", "score"], "args": "required" },
  "scope": { "rooms": "enabled" },
  "guards": [
    { "type": "role", "allow": ["HOST", "MANAGER", "NORMAL"] },
    { "type": "dailyQuota", "key": "user", "max": 20, "onLimited": "quota" }
  ],
  "steps": [
    { "type": "http", "method": "GET", "url": "{config.apiBase}/score",
      "query": { "name": "{args}" },
      "headers": { "Authorization": { "secret": "SCORE_API_KEY" } },
      "timeoutMs": 8000, "output": "result", "onError": "error" },
    { "type": "branch", "cases": [
        { "when": { "left": "{result.items|length}", "op": "eq", "right": 0 },
          "do": [{ "type": "reply", "template": "notFound" }, { "type": "stop" }] },
        { "when": { "left": "{result.items|length}", "op": "gt", "right": 1 },
          "do": [{ "type": "reply", "template": "multiple" }, { "type": "stop" }] }
      ] },
    { "type": "kakaolink", "templateId": 12345,
      "args": { "NICKNAME": "{args|mask}",
                "SCORE": "{result.items.0.score|number}",
                "DATE": "{now|date:\"YYYY년 M월 D일 H시\"}" },
      "fallback": "cardFallback" }
  ],
  "templates": {
    "cardFallback": "{args|mask}님 점수: {result.items.0.score|number}점 ({now|date:\"YYYY년 M월 D일 H시\"} 기준)",
    "notFound": "'{args}' 님을 찾지 못했어요.",
    "multiple": "같은 이름이 {result.items|length}명 있어요. 조금 더 정확히 입력해 주세요.",
    "error": "조회 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.",
    "quota": "오늘은 여기까지! 내일 다시 이용해 주세요."
  },
  "help": { "show": true, "usage": "/점수 [이름]" }
}
```

`src/studio/generated/lookup-score.ts` (프로젝트의 접두사가 `/` 일 때):

```ts
// @studio-managed v1 — Iris-Box Studio 가 만든 파일입니다. 직접 고치면 Studio 는 이 기능을 "GUI 로 읽을 수 없습니다" 로 표시하고 다시 덮어쓰지 않습니다.
// @studio-feature lookup-score
// @studio-source sha256:…
// @studio-hash sha256:…
import {
  BotCommand,
  ChatContext,
  HasParam,
  HasRole,
  MessageController,
  Prefix,
} from "@delivery-junior/node-iris";
import { studio } from "@iris-box/studio-runtime";

const F = studio.feature("lookup-score");

// 점수 조회 — /점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다
@Prefix("/")
@MessageController
export class Studio_lookup_score {
  @BotCommand(["점수", "score"], {
    description: "/점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다",
    category: "조회",
  })
  @HasRole((context: ChatContext) => F.isEnabledIn(context), "켜진 방")
  @HasParam
  async run(context: ChatContext) {
    if (!(await F.allows(context))) return;
    const vars = await F.vars(context);

    // steps/0 http → result
    try {
      vars.result = await F.http("steps/0", vars);
    } catch (error) {
      await F.fail(context, "steps/0", vars, error);
      return;
    }

    // steps/1 branch
    if (F.test("steps/1/cases/0/when", vars)) {
      await F.reply(context, "steps/1/cases/0/do/0", vars);
      return;
    } else if (F.test("steps/1/cases/1/when", vars)) {
      await F.reply(context, "steps/1/cases/1/do/0", vars);
      return;
    }

    // steps/2 kakaolink (못 보내면 폴백 문구를 보낸다)
    await F.card(context, "steps/2", vars);
  }
}
```

- `@HasRole` 에는 **부작용이 없는** `F.isEnabledIn` 만 넣는다. node-iris 의 `@HelpCommand` 는 도움말을 만들 때 이 검사 함수를 불러
  꺼진 방에서는 명령을 목록에서 뺀다. 횟수를 깎거나 거절 문구를 보내는 `F.allows` 를 여기에 넣으면 도움말을 볼 때마다 횟수가 깎인다.
- 데코레이터 순서는 create-node-iris-app 템플릿과 같다(`@BotCommand` 가 맨 위).
- `{args}` 는 node-iris 가 명령마다 넣어 주는 `context.message.param` 에서 온다.
- 카드는 런타임이 node-iris 의 `new KakaoLink(irisUrl, appKey, origin, { token, tlsFingerprint })` 와
  `send(방 이름, templateId, args, undefined, undefined, true, "CHATROOMS")` 로 보낸다 — 방 이름 정확히 일치, 채팅방에서만 찾기
  (친구 이름과 겹쳐 엉뚱한 곳으로 가지 않게). `KakaoLinkException` 계열이 나오면 폴백 문구를 `context.reply` 로 보낸다.
- 비밀값 `SCORE_API_KEY` 는 코드에도 JSON 에도 값이 없다. 봇 프로세스의 환경 변수에서 읽는다.

#### 예제 3 — 정해진 시각 공지, 그리고 입장 환영

```json
{
  "schemaVersion": 1,
  "id": "morning-notice",
  "name": "아침 공지",
  "enabledByDefault": false,
  "trigger": { "type": "schedule",
               "when": { "kind": "daily", "at": "09:00", "days": [1, 2, 3, 4, 5] },
               "exclude": [{ "from": "06:00", "to": "06:10" }] },
  "scope": { "rooms": "list", "roomIds": ["18400000000000001"] },
  "guards": [{ "type": "minActivity", "messages": 5 }, { "type": "skipIfSameAsLast" }],
  "steps": [{ "type": "send", "to": { "kind": "scopeRooms" }, "template": "message" }],
  "templates": { "message": "좋은 아침입니다! 오늘은 {now|date:\"M월 D일 dddd\"}입니다." }
}
```

`src/studio/generated/morning-notice.ts`:

```ts
// @studio-managed v1 — …
// @studio-feature morning-notice
// @studio-source sha256:…
// @studio-hash sha256:…
import { BatchController, Schedule } from "@delivery-junior/node-iris";
import { studio } from "@iris-box/studio-runtime";

const F = studio.feature("morning-notice");

// 아침 공지
@BatchController
export class Studio_morning_notice {
  // 20초마다 깨어나 "지금이 보낼 때인지"를 런타임이 프로젝트 시간대로 판단한다 (같은 분에 두 번 보내지 않는다)
  @Schedule(20_000, "studio:morning-notice")
  async tick() {
    if (!(await F.due())) return;
    const vars = await F.vars(null);
    await F.send(null, "steps/0", vars);
  }
}
```

`F.send` 가 `scopeRooms` 의 방마다 켜짐 → 최소 대화 수 → 같은 내용 건너뛰기를 보고 보낸다. 보내는 길은 `studio.start({ bot })` 으로
받은 `bot.api.reply(roomId, text)` 다.

```json
{
  "schemaVersion": 1,
  "id": "welcome",
  "name": "환영 인사",
  "enabledByDefault": false,
  "trigger": { "type": "join" },
  "scope": { "rooms": "enabled" },
  "guards": [],
  "steps": [
    { "type": "reply", "template": "message" },
    { "type": "send", "to": { "kind": "adminRoom" }, "template": "adminNote" }
  ],
  "templates": {
    "message": "{nickname}님 환영해요! 공지를 꼭 읽어 주세요.",
    "adminNote": "[입장] {nickname}"
  }
}
```

`src/studio/generated/welcome.ts`:

```ts
// @studio-managed v1 — …
// @studio-feature welcome
// @studio-source sha256:…
// @studio-hash sha256:…
import {
  ChatContext,
  Command,
  NewMemberController,
} from "@delivery-junior/node-iris";
import { studio } from "@iris-box/studio-runtime";

const F = studio.feature("welcome");

// 환영 인사
@NewMemberController
export class Studio_welcome {
  @Command
  async run(context: ChatContext) {
    if (!(await F.allows(context))) return;
    const vars = await F.vars(context);
    await F.reply(context, "steps/0", vars);
    await F.send(context, "steps/1", vars);
  }
}
```

`src/studio/generated/index.ts` (이 파일도 같은 머리와 해시를 가진다):

```ts
import { studio } from "@iris-box/studio-runtime";
import { Studio_hello } from "./hello";
import { Studio_lookup_score } from "./lookup-score";
import { Studio_morning_notice } from "./morning-notice";
import { Studio_welcome } from "./welcome";

// studio.controllers: 런타임이 가진 컨트롤러 (방별 대화 수 세기 등)
export const studioControllers = [
  ...studio.controllers,
  Studio_hello,
  Studio_lookup_score,
  Studio_morning_notice,
  Studio_welcome,
];
```

`modified` 상태인 기능의 파일도 `index.ts` 에 그대로 남는다(사람이 고친 컨트롤러가 계속 등록되어야 하므로).

---

## 5. 실행 중인 Iris 와 봇

### 5.1 Studio 가 Iris-EX 에서 보여 주는 것

| 보여 주는 것 | Iris-EX | 비고 |
|---|---|---|
| 연결 상태: 이름·버전, 인증, TLS 지문, 봇 ID, 실시간 감지 방식 | `GET /healthz`, `GET /ex/info` | `https` 이면 처음 연결할 때 지문을 보여 주고 확인받아 고정한다 |
| 방 목록 | `GET /rooms?limit=100`, Iris-EX 0.3.0 이상이면 `GET /rooms?all=true&limit&cursor` | 0.3.0 이상이면 최근 대화가 없던 방까지 모두, 방 종류·인원과 함께 나온다. 그 전 판은 **최근 대화가 있던 방만** 나온다 → 목록에 없는 방은 ID 를 직접 넣게 한다([공백 6](#9-먼저-메워야-할-공백)) |
| 멤버 목록 (봇 관리자 고르기, 샌드박스의 보낸 사람, 방 화면) | `GET /room/{id}/members`, 0.3.0 이상이면 `?roles=true` | 0.3.0 이상이면 오픈채팅 역할(방장·부방장·일반·봇)을 함께 보여 준다. 그 전 판은 역할이 없다 → 샌드박스에서 역할은 직접 고른다 |
| 최근 메시지 ("이 메시지로 시험") | `GET /chat/{room}/messages` | 글은 잘라서, 글자로만 보여 준다 |
| 실시간 메시지 | `WS /ws` | 구독자가 여럿이어도 된다(봇과 Studio 가 함께 붙는다) |
| 데몬 로그 (로그 화면의 "Iris-EX 로그") | Iris-EX 0.2.0 이상이면 `GET /ex/logs?since&limit` | 마지막으로 본 줄 뒤부터 이어 읽고, 최근 1,000줄까지 둔다. 버퍼에서 밀려난 줄이 있으면(`gap`) 알린다. 그 전 판은 "0.2.0 이상이 필요"만 보인다 |
| 시험 전송 결과 | Iris-EX 0.2.0 이상이면 `GET /ex/reply/{id}` | 전송 확인됨 · 시간 초과 · 실패 · 확인 중을 알림으로 보인다 |
| 닉네임 변경 알림 켜기·끄기 (방 화면) | Iris-EX 0.3.0 이상이면 `POST /config/memberevents` | 켜는 것은 확인 창을 거친다(그 Iris-EX 에 붙은 모든 봇에 적용). Iris-EX 가 설정을 저장하지 못하면 다시 시작할 때 돌아간다고 알린다 |
| 설정 경고 | `GET /config` | 시스템 이벤트가 꺼져 있으면 "입장·퇴장 기능이 동작하지 않습니다" |

부르지 않는 것: `/aot`, `/query`, `/decrypt`, `DELETE /chat/logs`, `/process-command`
([ARCHITECTURE.md 의 보안 모델](ARCHITECTURE.md#6-보안-모델)). 토큰은 백엔드만 갖고, 화면은 위 표의 결과만 받는다.

### 5.2 샌드박스 — 보내지 않고 시험

"이 방에서 이 사람이 이 글을 보냈다면 봇이 무엇을 하는가"를 **카카오톡으로 아무것도 보내지 않고** 본다.

입력([`SandboxInput`](../packages/studio-core/src/api/sandbox.ts)): 방, 보낸 사람(이름·역할), 종류(메시지 / 입장 / 퇴장 / 내보내짐), 글.
또는 스케줄 기능 하나를 "지금 실행".
결과([`SandboxResult`](../packages/studio-core/src/api/sandbox.ts)): 맞은 기능, **단계별 기록**(트리거 → 범위 → 조건마다 통과/막힘과 이유 →
단계마다 결과·걸린 시간), **보내려던 것**(글·이미지·카드).

**1단계 (v1 — node-iris 를 바꾸지 않고 가능)**: Studio 기능만 시험한다.

- 백엔드가 **샌드박스 전용 프로세스**를 띄운다: 프로젝트를 빌드한 `dist/studio/generated/index.js` 를 읽어 Studio 컨트롤러만 만들고,
  **Iris 에 연결하지 않는다**(`Bot` 을 만들지 않는다).
- 런타임이 가짜 프레임을 만들어 node-iris 의 공개 함수 `ChatContext.fromFrame(frame, api)` 에 **기록용 API** 를 넣어 컨텍스트를 만든다.
  기록용 API 는 보내기 계열(`reply`, `replyMedia`, `replyImageUrl(s)`, `replyFile`)을 기록만 하고, 역할을 묻는 조회에는 입력에서 고른
  역할로 답한다.
- 런타임이 원본 JSON 의 트리거로 맞는 기능을 고르고(명령 비교는 node-iris 와 같은 규칙: 같거나 뒤에 공백), `context.message` 의
  `command` · `param` · `hasParam` 을 채운 뒤 그 컨트롤러의 메서드를 부른다. 데코레이터(`@HasRole`, `@HasParam`)는 메서드에 감겨
  있으므로 실제와 같이 탄다.
- 카드는 런타임이 직접 보내는 것이므로 샌드박스에서는 기록만 한다. 횟수 제한은 따로 둔 임시 기록을 쓴다(실제 횟수를 깎지 않는다).
- `http` 단계는 **기본이 "가짜 응답"**(화면에서 JSON 을 붙여 넣는다)이고, "실제로 요청" 을 고르면 GET 만 보낸다. POST 는 샌드박스에서 보내지 않는다.
- `code` 단계의 사람 함수는 **실제로 실행된다.** 그 함수가 하는 일(DB 쓰기, 다른 서비스 호출)은 Studio 가 막을 수 없다 — 샌드박스
  화면에 "이 기능은 직접 쓴 코드를 실행합니다" 를 `dj-tag-warn` 으로 표시한다.
- 결과의 `codeHandlersRan` 은 `false` 다: 손으로 쓴 컨트롤러는 돌지 않았다.

**2단계 (node-iris 에 이벤트 주입 API 가 생긴 뒤)**: 손코드까지 함께 시험한다.

node-iris 에는 프레임을 실제 수신과 같은 경로로 흘려보내는 공개 함수가 없다(`MessageProcessor.processIrisRequest` 가 `Bot` 의 비공개
필드 뒤에 있다). 필요한 변경을 [node-iris#38](https://github.com/delivery-junior/node-iris/issues/38) 로 제안했다:
`bot.dispatch(frame, { api })` 와 `createRecordingApi()`. 이것이 생기면 떠 있는 봇(또는 연결하지 않은 봇)에 프레임을 넣어 손으로 쓴
컨트롤러·`@OnMessage` 핸들러까지 한 번에 돌리고 `codeHandlersRan: true` 로 보고한다. 그 전까지 화면은 "손으로 쓴 코드는 이 시험에
포함되지 않습니다" 를 적는다.

### 5.3 시험 전송 — 실제로 보내기

- 프로젝트의 `bot.testRoomIds`(최대 5개)에 있는 방으로만. 비어 있으면 버튼이 없다.
- 매번 확인 창: 방 이름, 보낼 글 전체, "실제 카카오톡 방에 보냅니다". 계약의 `confirm: true` 가 없으면 백엔드가 거절한다.
- 글만(2,000자 이하). 카드·이미지 시험 전송은 v1 에 없다.
- Iris-EX 의 응답 "Enqueued" 는 전송 완료가 아니다. `/ws` 로 봇 자신의 메시지가 돌아오는 것을 5초 기다려 "보냄 확인" / "확인하지 못함"
  을 구분해 보여 준다(진행 중인 MCP 전송 정책과 같은 방식).
- 보낸 것은 `logs/sent.log` 에 시각·방 ID·글자 수를 남긴다(글 내용은 남기지 않는다).

### 5.4 저장하면 무슨 일이 일어나나

| 바꾼 것 | 저장 직후 | 봇에 반영 |
|---|---|---|
| 내용 (문구, 방별 켜짐, 한도 값, 키워드, 스케줄 시각 …) | JSON 쓰기 → 검증 | 백엔드가 봇에 `reload` 를 보낸다 → 런타임이 JSON 을 다시 읽어 검증하고 통째로 바꾼다. 검증에 실패하면 **옛 것을 유지**하고 실패를 보고한다. 봇이 Studio 밖에서 돌 때는 런타임이 `studio/` 폴더의 변경을 보고 같은 일을 한다 |
| 구조 (단계 추가, 명령 이름 …) | JSON 쓰기 → 검증 → 위 띠: "코드를 다시 만들고 봇을 다시 시작해야 반영됩니다" | 사용자가 "적용"을 누르면: 코드 만들기 → 빌드 → 봇 다시 시작. 자동으로 다시 시작하지 않는다(운영 중인 봇이 끊기므로) |
| 손코드를 편집기에서 고침 | Studio 는 모른다(읽지 않는다). 생성 파일을 고친 경우만 목록을 새로 고칠 때 상태가 바뀐다 | 사용자가 "다시 시작" |

"코드 만들기"의 결과는 파일마다 `written` / `unchanged` / `skipped`(손으로 고쳐 건드리지 않음)로 보여 준다
([`WriteDecision`](../packages/studio-core/src/api/codegen.ts)).

### 5.5 봇 프로세스

상태: `stopped` → `installing`(처음 한 번, 의존성 설치) → `starting`(빌드 + 실행) → `running` ⇄ `stopping`, 그리고 `crashed`.

- 시작: 의존성이 없으면 설치 → `npm run build` → `node dist/index.js`. 빌드 오류(대개 손코드의 형 오류)는 로그 탭에 그대로 보여 주고
  `crashed` 로 둔다. 설치 실패는 npm 출력에서 흔한 원인(폴더 권한, 인터넷·프록시, 디스크 공간, Node.js·npm 실행 불가)을 골라
  할 일을 한 줄로 보여 준다. npm 캐시는 앱 설정 폴더의 `npm-cache/` 를 쓴다([ARCHITECTURE.md](ARCHITECTURE.md)의 봇 실행).
- 런타임이 `ready` 를 보고하면 `running`. 15초 안에 보고가 없으면 "봇은 떠 있지만 Studio 런타임이 시작되지 않았습니다 —
  `app.ts` 에 `studio.start()` 가 있는지 확인하세요" 를 띄운다(프로세스는 그대로 둔다).
- 죽으면 자동으로 다시 띄우지 않는다([ARCHITECTURE.md](ARCHITECTURE.md#사용자-봇은-항상-별도-프로세스)).
- 로그: 표준 출력·오류를 줄 단위로. 화면에는 최근 5,000줄, 수준별 거르기, 글자 찾기. **대화 내용이 들어 있다**고 탭 머리에 적는다.
- 실행 기록(`bot.trace`): 기능별로 "트리거 맞음 → 조건 결과 → 단계 결과". 로그 탭의 두 번째 보기.

---

## 6. 편집기로 열기

"편집기로 열기"는 프로젝트 폴더를, "이 파일 열기"는 폴더와 함께 그 파일의 줄을 연다.

### 찾는 순서

설정에서 고른 편집기가 있으면 그것. 없으면 아래 표의 위에서부터 처음 찾은 것. 찾은 결과는 `app.editors` 로 화면에 준다.

| 편집기 | Windows | macOS | Linux |
|---|---|---|---|
| VS Code | `%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`, `%ProgramFiles%\Microsoft VS Code\Code.exe`, PATH 의 `code` | `/Applications/Visual Studio Code.app`, `~/Applications/…`, PATH 의 `code` | PATH 의 `code`, `/usr/bin/code`, `/snap/bin/code` |
| Cursor | `%LOCALAPPDATA%\Programs\cursor\Cursor.exe`, PATH 의 `cursor` | `/Applications/Cursor.app`, PATH 의 `cursor` | PATH 의 `cursor` |
| Windsurf | `%LOCALAPPDATA%\Programs\Windsurf\Windsurf.exe`, PATH 의 `windsurf` | `/Applications/Windsurf.app`, PATH 의 `windsurf` | PATH 의 `windsurf` |
| Zed | PATH 의 `zed` | `/Applications/Zed.app`, PATH 의 `zed` | PATH 의 `zed` |

위 경로는 각 편집기의 기본 설치 위치로 알려진 값이고 **이 저장소에서 확인한 것이 아니다.** 구현할 때 실제 설치본으로 확인하고,
틀린 줄은 이 표와 함께 고친다.

### 여는 방법

| 편집기 | 폴더 | 폴더 + 파일의 줄 |
|---|---|---|
| VS Code · Cursor · Windsurf | `<실행 파일> <폴더>` | `<실행 파일> <폴더> --goto <파일>:<줄>` |
| Zed | `zed <폴더>` | `zed <폴더> <파일>:<줄>` |

- 인자는 **배열**로 넘기고 셸을 거치지 않는다(`shell: true` 를 쓰지 않는다). Windows 의 `code.cmd` 같은 배치 파일은 셸 없이는 실행할 수
  없으므로, 배치 파일이 아니라 **실행 파일(`Code.exe`)을 찾아** 실행한다. macOS 의 앱 묶음은 `open -a <앱> --args …` 가 아니라 묶음 안의
  명령줄 도구(`…/Contents/Resources/app/bin/code`)를 실행한다.
- 넘기는 경로는 백엔드가 만든 것뿐이다: 프로젝트 폴더와 그 안의 파일. 화면이 준 경로가 프로젝트 폴더 밖을 가리키면 거절한다
  (`..`, 절대 경로, 심볼릭 링크를 풀어 확인).
- 편집기 프로세스는 떼어 놓고 띄우고 기다리지 않는다.

### 편집기를 찾지 못했을 때

운영체제의 파일 관리자로 프로젝트 폴더를 연다(`app.openInEditor` 가 `opened: 'folder'` 를 돌려준다). 화면은 "편집기를 찾지 못해
폴더를 열었습니다. VS Code 를 설치하면 여기서 바로 열 수 있습니다" 와 설정으로 가는 버튼을 토스트로 보여 준다. 편집기를 대신
설치하지 않는다.

---

## 7. 화면

### 공통 규칙

디자인은 kochat-web 의 "배차 전표" 규칙을 그대로 쓴다. 토큰과 기본 부품은 [`@iris-box/ui`](../packages/ui/src) 에 있고, 화면 코드는
색·글꼴 값을 직접 적지 못한다([ARCHITECTURE.md](ARCHITECTURE.md#디자인-규칙-지키기)).

| 규칙 | 내용 |
|---|---|
| 색 | 종이·잉크 뉴트럴(`--app-bg` `--app-surface` `--app-border` `--app-text` `--app-ink`) + **신호 주황 하나**(`--app-accent`). 밝은·어두운 두 벌, 시스템 설정을 따르고 설정에서 바꿀 수 있다 |
| 주황의 쓰임 | 강조, 포커스(`:focus-visible` 2px 외곽선), 구획 머리 앞 짧은 선, "저장 전" 표시. **상태색으로 쓰지 않는다** |
| 탭 | 고른 탭은 주황이 아니라 **잉크 채움**(`dj-tab[aria-selected="true"]`: 잉크 바탕 + 반전 글자). kochat-web 관리자 화면의 구획 탭과 같다 |
| 상태 | `--app-good` / `--app-warn` / `--app-bad` 만. 태그(`dj-tag-good/warn/bad`)는 흐린 테두리 + 글자색, 채우지 않는다. **"직접 수정됨"은 warn** |
| 모양 | 모서리는 각지게(radius 0 — 모달·서랍·토글·입력 모두), 그림자 대신 1px 헤어라인, 표는 가로선만 |
| 숫자·머리글 | 숫자는 모노 + `tabular-nums`(`dj-num`). 구획 머리는 `dj-kicker`(모노 11px, 넓은 자간, 앞에 주황 짧은 선) |
| 버튼 | 주 버튼은 잉크(`dj-btn-ink`), 보조는 선(`dj-btn-line`), 주황 채움(`dj-btn-accent`)은 화면당 하나 이하. 높이 36px. 아이콘과 글자를 함께 쓸 때 글자는 `<span>` |
| 아이콘 | `lucide-react` 의 선 아이콘을 글자 높이(16px), 선 굵기 1.75, 각진 끝으로(`apps/desktop/src/renderer/icons.tsx`). 사이드바 항목 앞에 하나씩. 글자 없이도 뜻이 분명한 상태(완료 · 진행 중 · 점검 결과 정상/주의/실패 · 활동 기록)는 아이콘 + 상태색만 두고 뜻은 `aria-label` 과 툴팁(`title`)으로 남긴다. 상태 자체가 핵심 정보인 태그(실행 중 · 중지됨 · 통과 · 막힘)는 아이콘 + 짧은 글자 |
| 글꼴 | 본문 Pretendard, 숫자·코드 JetBrains Mono. 앱에 넣고 CDN 을 쓰지 않는다. 한국어는 `word-break: keep-all` |

화면 틀은 kochat-web 의 관리자 셸과 같다: 왼쪽 사이드바(선택한 항목 왼쪽에 주황 막대) + 위 막대(`dj-topbar`) + 본문.

```
┌──────────────┬──────────────────────────────────────────────────────────────┐
│ Iris-Box     │ ● 봇 실행 중 · 막내봇        [다시 시작] [편집기로 열기]  ◐   │  ← dj-topbar (● = dj-live, 상태에 따라 good/warn/bad)
│              ├──────────────────────────────────────────────────────────────┤
│ ─ 실행       │                                                              │
│ ▌홈          │                       (본문)                                 │
│  화면 보기   │                                                              │
│ ─ STUDIO     │                                                              │
│  기능        │                                                              │
│  방          │                                                              │
│  샌드박스    │                                                              │
│  로그        │                                                              │
│ ─            │                                                              │
│  설정        │                                                              │
└──────────────┴──────────────────────────────────────────────────────────────┘
```

### 화면 목록

| # | 화면 | 주요 부품 (kochat-web 의 것) | 계약 |
|---|---|---|---|
| 1 | 처음 실행(설정 마법사) | 단계 표시(`dj-kicker` + 번호), `dj-card`, `LongJobProgress`, `dj-table`(받을 것) | `runtime.probe` `runtime.artifacts` `runtime.up` `runtime.installKakaoTalk` `runtime.openScreen` |
| 2 | 홈(실행 상태) | `TabHeader`, `dj-kpi-grid`, `dj-table`, `PageFreshness` | `runtime.status` `iris.connections` `bot.status` |
| 3 | 화면 보기 | `dj-card`, `dj-btn-ink` | `runtime.openScreen` |
| 4 | 기능 목록 | `TabHeader`(뱃지 "기능 N개", 주 버튼 "기능 만들기"), `dj-table`, `dj-tag` | `studio.features` `studio.generate` |
| 5 | 기능 편집 | `DjModal` 의 서랍(`dj-drawer-xl`), `AdminSegmentedTabs`, `SettingSection` · `SettingRow` · `ToggleSwitch`, `SettingSegment` · `SettingChoiceList` · `SettingSearchInput`, `FIELD_INPUT` · `FIELD_SELECT`, `SaveStateTag`, `ModalSaveFooter` + `useUnsavedCloseGuard` | `studio.feature` `studio.saveFeature` |
| 6 | 샌드박스 | 두 칸 나눔, `dj-card`, `dj-table`(단계별 기록), `[data-ai-pending]` 모양("시험 중" 표시) | `studio.sandbox` `studio.testSend` `iris.recentMessages` |
| 7 | "직접 수정됨" 카드 | `dj-card-muted`, `dj-tag-warn`, `dj-btn-ink` + `dj-btn-line` | `studio.diff` `studio.revert` `studio.eject` `app.openInEditor` |
| 8 | 봇 로그 | `AdminSegmentedTabs`(로그 / 실행 기록 / Iris-EX 로그), 모노 목록, `SettingSearchInput` | `bot.log` `bot.trace` `runtime.log` `iris.daemonLogs` |
| 11 | 방 | `TabHeader`(연결 이름 · Iris-EX 버전 · 답장 상태 뱃지), `SettingSection` · `ToggleSwitch`(닉네임 변경 알림), `dj-table`(방 · 멤버), "더 보기" | `iris.connections` `iris.allRooms` `iris.rooms` `iris.members` `iris.setMemberEvents` |
| 9 | 설정 | `SettingSection` · `SettingRow`, `ToggleSwitch`, `DjModal`(가운데 `sm`) | `iris.saveConnection` `app.editors` |
| 10 | 봇 프로젝트 만들기·열기, 프로젝트 띠 | `SettingEmpty`(빈 화면, 주황 채움 "새 봇 만들기" 하나), `DjModal`(가운데 `md`), `dj-card` 띠 + `dj-tag` | `studio.projects` `studio.createProject` `studio.openProject` `iris.connections` `bot.status` `bot.start` `bot.stop` |

부품 가운데 Studio 를 위해 새로 만드는 것(같은 규칙으로, [WP-10](WORK-BREAKDOWN.md#wp-10)): 블록 줄(트리거 → 조건 → 동작을 위에서 아래로
쌓는 헤어라인 카드), 변수 칩(모노, 누르면 문구에 들어감), 샌드박스 대화 칸, "직접 수정됨" 카드, "코드 기능" 줄.

#### 화면 1 — 처음 실행 (설정 마법사)

흐름은 [ARCHITECTURE.md 의 처음 실행 흐름](ARCHITECTURE.md#처음-실행-흐름) 7단계다. 왼쪽에 단계, 오른쪽에 지금 단계.

```
┌─ 처음 설정 ──────────────────────────────────────────────────────────────────┐
│  ── 01 알아 둘 것     ✓ │  ── 03 받을 것                                      │
│  ── 02 이 컴퓨터 점검 ✓ │  아래 파일을 내려받습니다. 한 번만 받습니다.         │
│  ── 03 받을 것        ● │  ┌────────────┬────────┬───────────┬─────────────┐  │
│  ── 04 안드로이드 켜기  │  │ 무엇        │ 크기   │ 라이선스  │ 받는 곳      │  │
│  ── 05 카카오톡 설치    │  ├────────────┼────────┼───────────┼─────────────┤  │
│  ── 06 로그인           │  │ QEMU        │ 000 MB │ GPL-2.0   │ (주소)       │  │
│  ── 07 연결 확인        │  │ 게스트 이미지│ 000 MB │ GPL-2.0 외│ (주소)       │  │
│                         │  │ 안드로이드   │ 000 MB │ Apache-2.0│ Docker Hub   │  │
│                         │  │ scrcpy      │  00 MB │ Apache-2.0│ (주소)       │  │
│                         │  └────────────┴────────┴───────────┴─────────────┘  │
│                         │  카카오톡 APK 는 받지 않습니다. 5단계에서 직접 고릅니다. │
│                         │  ▓▓▓▓▓▓▓▓▓░░░░░░░░░ 47%  게스트 이미지 받는 중       │
│                         │                              [이전]  [■ 받기 시작]  │
└─────────────────────────┴───────────────────────────────────────────────────┘
```

- 6단계(로그인)는 `dj-card-muted` 안에 `dj-tag-warn` "꼭 확인" 과 함께: **"로그인 화면에서 반드시 '서브로 사용하기'를 고르세요.
  이 선택지가 보이지 않으면 멈추세요 — 휴대폰이 로그아웃될 수 있습니다."**
- 오류: 그 단계 안에 `dj-tag-bad` + 한 줄 이유 + "다시 시도" / "로그 보기". 다른 단계로 넘어가지 않는다.

#### 화면 2 — 홈 (실행 상태)

```
┌─ 홈 ───────────────────────────────────────── [다시 점검] [■ 안드로이드 켜기] ┐
│ 개발 중인 시제품입니다. 실제 운영에는 사용하지 마세요.       3초 전 갱신 ↻    │
├──────────────────────────────────────────────────────────────────────────────┤
│ ┌──────────────┬──────────────┬──────────────┬──────────────┐  ← dj-kpi-grid │
│ │ 안드로이드    │ 카카오톡      │ Iris-EX      │ 봇            │               │
│ │ 켜짐 ●        │ 로그인됨      │ 0.1.0        │ 꺼짐          │               │
│ │ vm · KVM     │ 26.10.0      │ inotify      │ —            │               │
│ └──────────────┴──────────────┴──────────────┴──────────────┘               │
│ ── 연결                                                                      │
│  이름      주소              상태          봇 ID                              │
│  이 컴퓨터  127.0.0.1:3000   [연결됨]      400000001                           │
│ ── 점검                                                                      │
│  [ok]   가상화 가속 (KVM)                                                     │
│  [주의] 화면 인코더: /dev/dma_heap/system 없음 — 화면 보기가 안 될 수 있습니다  │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 처음 설정 전(마지막 단계 "연결 확인"을 마치기 전): 앱을 열면 홈 대신 설정 마법사가 **늘 1단계부터** 보인다. 끝낸 단계는 단계 줄에
  "완료"로 보이고 다시 하지 않으며("다음"으로 넘어간다), 1단계에 "1단계부터 다시 표시합니다" 안내를 붙인다. 받은 파일·VM 디스크는 그대로다.
  같은 실행 안에서 "나중에 하기"를 누르면 홈에 실행 상태 대신 설정 진행 카드 — 7단계마다 완료·진행 중 표시와 주 버튼 하나
  ("초기 설정 시작" 또는 "05 카카오톡 설치부터 계속", 누르면 그 단계부터) — 를 보이고, 메뉴를 옮겨도 그 실행 동안은 홈이다.
  "나중에 하기"는 이 실행 동안만 기억하고 저장하지 않으므로, 설정을 마치지 않은 채 앱을 다시 열면 다시 1단계부터다.
  "나중에 하기"로 나와도 끝났다고 보지 않는다. 상태(`runtime.status`)를 읽지 못해도(쓸 수 있는 실행 방식이 없음 등) 마법사는 오류 + "다시 시도"를
  위에 두고 저장한 진행만으로 단계를 그린다 — 2단계 점검이 해결 방법을 알려 주므로. 진행 카드 버튼은 백엔드와 끊겼을 때만 끈다. 안드로이드가 시작·부팅·실행 중이면 진행 카드에 보조 버튼 "안드로이드 중지"를 함께 둔다
  (첫 부팅 도중 앱을 닫으면 VM 이 남아 계속 부팅하므로, 설정을 마치지 않고도 끌 수 있게). 1·2·7단계와 고른 길은
  상태(`runtime.status`)로 알 수 없어 화면 쪽(localStorage `iris-box.setup`)에 남기고, 3~6단계는 상태로 판단한다
  ([`setup-progress.ts`](../apps/desktop/src/renderer/runtime/setup-progress.ts)).
- 빈 상태(설정을 마친 뒤 안드로이드를 지웠을 때): 본문 대신 `SettingEmpty` 모양의 안내 "안드로이드가 아직 준비되지 않았습니다" + 주 버튼 "초기 설정 시작".
- 활동 기록: 맨 아래. 안드로이드 상태 변화·진행·백엔드 경고/오류 줄을 시각(오늘이면 `14:03:09`, 다른 날이면 `2026-12-06 14:03:09`)과 함께
  새 것이 위로. 화면 틀이 앱이 켜져 있는 동안 내내 받아 최근 100줄을 localStorage(`iris-box.activity`)에 남기므로 메뉴를 옮기거나
  백엔드가 다시 떠도 사라지지 않는다. 길면 칸 안에서 넘기고, "전체 로그 보기"는 로그 화면으로 간다
  ([`activity.ts`](../apps/desktop/src/renderer/runtime/activity.ts)).
- 불러오는 중: KPI 칸과 표 줄이 `Skel*` 로. 오류: 위에 `dj-tag-bad` 띠 "백엔드가 응답하지 않습니다 — 다시 시작하는 중".

#### 화면 3 — 화면 보기

scrcpy 는 별도 창이다(앱 안에 넣지 않는다). 이 화면은 여는 버튼과 안내만 가진다.

```
┌─ 화면 보기 ──────────────────────────────────────────────────────────────────┐
│ 안드로이드 화면을 별도 창으로 엽니다. 로그인처럼 직접 눌러야 하는 일에 씁니다.  │
│                                                                              │
│ ┌──────────────────────────────────────────────┐                            │
│ │ ── 상태                                       │   [■ 화면 열기]            │
│ │ scrcpy 3.x 준비됨 · 안드로이드 켜짐            │                            │
│ │ 화면을 여는 동안만 이 컴퓨터 안에서(127.0.0.1)  │                            │
│ │ adb 를 엽니다. 창을 닫으면 함께 닫힙니다.       │                            │
│ └──────────────────────────────────────────────┘                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

- scrcpy 가 없으면: "scrcpy 를 받아야 합니다 (00MB, Apache-2.0)" + "받기". 안드로이드가 꺼져 있으면 버튼을 끄고 이유를 적는다.

#### 화면 10 — 봇 프로젝트 만들기·열기, 프로젝트 띠

Studio 쪽 길(기능 · 샌드박스 · 로그)의 맨 위. 처음 쓰는 사람이 Node.js 를 설치하지 않고 "간단한 봇을 만들어 켜 보기"까지 가는 입구다.
구현: [`Projects.tsx`](../apps/desktop/src/renderer/studio/Projects.tsx).

```
┌──────────────────────────────────────────────────────────────┐
│                 아직 봇 프로젝트가 없습니다                    │   프로젝트가 없을 때
│  새 봇을 만들거나, 전에 만든 봇 폴더를 열어 주세요. …          │
│            [■ 새 봇 만들기]  [기존 폴더 열기]                  │
└──────────────────────────────────────────────────────────────┘
┌─ ── 프로젝트 핑 봇 ── 봇 [실행 중]  [봇 끄기] [새 봇 만들기] [폴더 열기] ┐   프로젝트가 있을 때
│ (설치 중이면) 처음 한 번 필요한 것을 내려받아 설치하는 중입니다. …        │
│ (멈췄으면) [멈춤] 의존성을 설치하지 못했습니다. … [로그 보기]             │
└──────────────────────────────────────────────────────────────────────────┘
```

- **새 봇 만들기**: 창에서 봇 이름(40자) → 폴더 이름(이름에서 쓸 수 없는 글자를 뺀 것, 고칠 수 있음) → 연결할 Iris(기본 "이 컴퓨터",
  `iris.connections` 의 다른 연결도) → "만들 곳 고르고 만들기". 폴더 고르기 창(preload 의 `pick('project-dir')`)은 **문서 › Iris-Box** 에서
  열린다 — 없으면 main 이 만들고, 만들 수 없으면 문서 폴더에서 연다. 고른 곳 아래에 폴더 이름의 새 폴더를 만들어(`studio.createProject` 의
  `folder`) [3장](#3-만들어지는-프로젝트)의 프로젝트를 넣는다. 같은 이름이 이미 있으면 덮어쓰지 않고 그 한 줄을 창 안에 보여 준다.
  만든 뒤에는 그 프로젝트의 기능 화면으로 가고 "다음: 기능 만들기 → 코드 만들기 → 봇 켜기" 를 알린다.
- **기존 폴더 열기**: 폴더를 고르면 `studio.openProject`. `studio/project.json` 이 없으면 아무것도 쓰지 않고 "Iris-Box 봇 프로젝트가 아닙니다"
  한 줄을 알림으로 보여 준다. 목록은 백엔드의 `<설정 폴더>/studio-projects.json`(프로젝트 id → 폴더)이 기억한다.
- **앱 밖**(브라우저로 화면만 연 경우): 고르기 창이 없으므로 두 단추를 끄고 그 까닭을 적는다.
- **프로젝트 띠**: 프로젝트 이름(여럿이면 고르기), 봇 상태 태그(꺼짐 · 설치 중 · 시작 중 · 실행 중 · 멈춤 · 끄는 중)와 "봇 켜기"(허용 주소 문을
  지난다) / "봇 끄기". 기능 화면에서는 처음 켤 때의 설치(`installing` — 인터넷 필요, 몇 분)와 빌드 중 안내, 로그의 마지막 줄을 보여 주고,
  멈추면 백엔드가 준 한 줄 + "인터넷 연결을 확인한 뒤 다시 켜 보세요" + "로그 보기". 샌드박스·로그 화면은 같은 안내를 자기 자리에서 보여 주므로
  띠에는 태그와 단추만 둔다.
- 봇은 기본으로 앱에 든 Node 로 돈다(설정 → 봇 실행). 처음 켤 때 `npm install` 이 node-iris 등을 인터넷에서 받는다 — 런타임 묶음은 프로젝트의
  `vendor/` 에 이미 있다([3장](#3-만들어지는-프로젝트)).

#### 화면 4 — 기능 목록

```
┌─ 기능 ─────────────────────────── [기능 12개]   [↻] [코드 만들기] [■ 기능 만들기] ┐
│ 클릭으로 만든 기능과 코드로 쓴 기능을 함께 보여 줍니다.                           │
├──────────────────────────────────────────────────────────────────────────────┤
│ ▲ 코드를 다시 만들고 봇을 다시 시작해야 반영되는 변경이 2개 있습니다.   [적용]    │
├──────────────────────────────────────────────────────────────────────────────┤
│ 이름          언제                 켜진 방   상태              최근 실행          │
│ 인사          키워드 "안녕" 외 1    3        [정상]            2분 전            │
│ 점수 조회     명령 /점수            1        [다시 만들기 필요]  —                │
│ 아침 공지     매일 09:00 (월–금)    1        [직접 수정됨]      오늘 09:00        │
│ 환영 인사     입장                 2        [고칠 곳 1]        —                │
│ ping          명령 >>ping          —        [코드]            —                │
└──────────────────────────────────────────────────────────────────────────────┘
```

| 상태 태그 | 색 | 뜻 |
|---|---|---|
| 정상 | `dj-tag-good` | `managed` |
| 다시 만들기 필요 | `dj-tag` (중립) | `stale` / `missing` |
| **직접 수정됨** | **`dj-tag-warn`** | `modified` / `unmarked` — 줄을 누르면 화면 7 |
| 고칠 곳 N | `dj-tag-bad` | 검증 오류 |
| 읽기 전용 | `dj-tag` | `unsupported` |
| 코드 | `dj-tag` | 손으로 쓴 기능 (읽기 전용) |

- 위의 "적용" 띠는 주황 채움이 아니라 헤어라인 띠 + 선 버튼이다(주황 채움은 "기능 만들기" 하나).
- 빈 상태: "아직 기능이 없습니다. 가장 흔한 것부터 만들어 보세요" + 시작 틀 네 개(키워드에 답하기 / 명령 만들기 / 입장 환영 / 정해진 시각 공지).

#### 화면 5 — 기능 편집

오른쪽 서랍(`dj-drawer-xl`, 왼쪽 3px 잉크 선). 위에 구획 탭, 아래에 저장 줄.

```
                                   ┃ 인사                              [저장 전] ✕ ┃
                                   ┃ [언제] [조건] [동작] [문구] [방]              ┃  ← AdminSegmentedTabs
                                   ┃──────────────────────────────────────────────┃
                                   ┃ ── 언제                                      ┃
                                   ┃ 종류   (명령)(■키워드)(입장)(퇴장)(정해진 때)  ┃  ← SettingSegment
                                   ┃ 비교   (■정확히)(시작)(포함)(정규식)           ┃
                                   ┃ 키워드  [안녕 ×] [ㅎㅇ ×] [ 추가…        ]     ┃
                                   ┃ ── 동작                                      ┃
                                   ┃ ┌ 1 이 방에 답하기 ────────────────── ⋮ ┐    ┃  ← 블록 줄
                                   ┃ │ 문구  [reply ▾]                        │    ┃
                                   ┃ │ {nickname}님 안녕하세요!                │    ┃
                                   ┃ └────────────────────────────────────────┘    ┃
                                   ┃ [+ 동작 추가]                                 ┃
                                   ┃──────────────────────────────────────────────┃
                                   ┃ 구조가 바뀌었습니다 — 저장 뒤 "적용"이 필요합니다 ┃
                                   ┃                        [취소]  [■ 저장]        ┃  ← ModalSaveFooter
```

구획별 내용:

| 구획 | 블록 종류마다의 입력 |
|---|---|
| 언제 | 명령: 이름 칩(첫째가 대표), 접두사(프로젝트 기본 / 직접), 인자(없음 / 있어도 됨 / 꼭 있어야 함). 키워드: 비교 방식, 키워드 칩, 대소문자 무시. 입장: 없음. 퇴장: 스스로 / 내보내짐 체크. 정해진 때: 간격(분, 정각 정렬 토글) / 매일(시각, 요일 체크) / cron(한 줄 + 다음 실행 3번 미리보기), 보내지 않을 시간대 |
| 조건 | 역할 체크박스(방장 / 부방장 / 일반) + "일반 단톡방에서는 허용" 토글, 봇 관리자만 토글, 횟수 제한(대상: 사람 / 방 / 방의 사람, 횟수, 초), 하루 한도, (정해진 때) 최소 대화 수, 같은 내용 건너뛰기. 각 조건에 "막혔을 때 문구" 고르기(없음 가능) |
| 동작 | 블록 줄. 이 방에 답하기: 문구, 이미지 주소. 다른 방으로: 대상(범위의 방 / 운영진 방 / 고른 방), 문구. 카드: 템플릿 ID, 인자 표(이름 ↔ 값 식), **못 보낼 때 문구(필수 — 비어 있으면 저장 줄에 오류)**. HTTP: 방식, 주소, 쿼리·헤더 표(값 / 비밀값 고르기), 본문, 시간 제한, 결과 이름, 실패 문구. 코드 함수: 파일#함수(없으면 "틀 만들기"), 결과 이름, 실패 문구. 나누기: 조건 줄(왼쪽 식 · 연산 · 오른쪽 값)과 그 안의 동작. 끝내기 |
| 문구 | 문구 목록(키 · 내용). 편집 칸 아래에 쓸 수 있는 변수 칩과 서식 칩, 오른쪽에 미리보기(샌드박스의 마지막 입력으로 채움) |
| 방 | 방 표: 켜짐 토글, 이 방 전용 문구(있으면 "바뀜" 태그). 범위가 "고른 방만"이면 방 고르기(`SettingSearchInput`) |

- 저장 상태(`SaveStateTag`): 저장됨 / **저장 전**(주황 — 상태가 아니라 "주의를 끄는 표시") / 저장 중 / 저장 실패.
- 저장하지 않고 닫으려 하면 묻는다(`useUnsavedCloseGuard`).
- 검증 오류는 그 입력 바로 아래에 `--app-bad` 글자로, 그리고 구획 탭에 점으로.
- `modified` 인 기능은 "언제" · "조건" · "동작" 의 구조 입력이 잠기고 위에 화면 7 의 카드가 붙는다.

#### 화면 6 — 샌드박스

```
┌─ 샌드박스 ────────────────────────────────────────────── [아무것도 보내지 않습니다] ┐
│ ── 가짜 수신                         │ ── 결과                                     │
│ 방      [본방 ▾]                     │ 맞은 기능  [점수 조회]                       │
│ 보낸 이 [홍*동 ▾] 역할 (방장)(■일반)  │                                             │
│ 종류    (■메시지)(입장)(퇴장)(내보냄)  │  단계              결과     걸린 시간  비고   │
│ ┌──────────────────────────────────┐ │  트리거 /점수       통과                      │
│ │ /점수 홍길동                      │ │  방별 켜짐          통과                      │
│ └──────────────────────────────────┘ │  역할               통과     일반             │
│ HTTP  (■가짜 응답)(실제로 요청)       │  하루 한도          통과     3/20             │
│ ┌ result ─────────────────────────┐ │  1 HTTP             실행     —       가짜 응답 │
│ │ { "items": [{ "score": 1234 }] } │ │  2 나누기           건너뜀                    │
│ └──────────────────────────────────┘ │  3 카드             실행                      │
│ [최근 메시지에서 고르기]   [■ 시험]   │ ── 보내려던 것                               │
│                                      │  ┌ 카드 #12345 → 본방 ─────────────────┐    │
│                                      │  │ NICKNAME 홍*동 · SCORE 1,234 · DATE …│    │
│                                      │  └──────────────────────────────────────┘    │
│                                      │  손으로 쓴 코드는 이 시험에 포함되지 않습니다. │
│                                      │                    [시험 방으로 실제 전송…]   │
└──────────────────────────────────────┴─────────────────────────────────────────────┘
```

- 막힌 조건은 그 줄에 `dj-tag-warn` "막힘" + 이유("부방장 이상만 쓸 수 있습니다", "한도 3/3 — 42초 뒤").
- "시험 방으로 실제 전송…" 은 선 버튼이고, 누르면 확인 창(가운데 `sm`)이 뜬다. 시험 방이 없으면 버튼 대신 "설정에서 시험 방을
  정하면 실제로 보내 볼 수 있습니다".
- 빈 상태(봇 프로젝트를 아직 빌드하지 않음): "먼저 '코드 만들기'를 해 주세요". 오류(빌드 실패): 로그로 가는 버튼.

#### 화면 7 — "직접 수정됨" 카드

기능 목록에서 그 줄을 누르거나 기능 편집을 열면 맨 위에 나온다.

```
┌──────────────────────────────────────────────────────────────────────────────┐  ← dj-card-muted
│ [직접 수정됨]                                                    ← dj-tag-warn │
│ 이 코드는 GUI 로 읽을 수 없습니다                                             │
│ src/studio/generated/morning-notice.ts 를 직접 고치셨습니다.                   │
│ Studio 는 이 파일을 덮어쓰지 않습니다. 문구와 방별 설정은 여기서 계속 바꿀 수   │
│ 있지만, 그대로 적용되는지는 고친 코드에 달려 있습니다.                          │
│                                                                              │
│ [■ 편집기로 열기]  [변경 내용 보기]  [Studio 버전으로 되돌리기]  [코드로 넘기기] │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 경고는 상태이므로 **주황이 아니라 `--app-warn`** 이다. 주 버튼은 잉크 버튼 하나("편집기로 열기"), 나머지는 선 버튼.
- "변경 내용 보기": 서랍에 줄 단위 비교(모노, 지운 줄은 `--app-bad` 글자·더한 줄은 `--app-good` 글자, 바탕은 칠하지 않는다).
- "되돌리기" · "코드로 넘기기": 가운데 확인 창. 버튼 글자는 "되돌리기" · "넘기기"(동사 그대로), 취소가 기본 포커스.

#### 화면 8 — 봇 로그

```
┌─ 로그 ─────────────────────────────────────── [로그] [실행 기록]   [지우기] ┐
│ 이 로그에는 대화 내용이 들어 있습니다. 이 컴퓨터 밖으로 보내지 않습니다.      │
│ 수준 (■전체)(경고 이상)(오류)   찾기 [                    ]   [↓ 따라가기]   │
├──────────────────────────────────────────────────────────────────────────────┤
│ 13:02:11 info  Bot        Connected                                          │
│ 13:02:15 info  hello      트리거 맞음 → 통과 → 답장 1                          │
│ 13:02:40 warn  KakaoLink  카드를 보내지 못해 글로 대신 보냈습니다               │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 실행 기록 보기: 기능별로 묶은 표(시각 · 기능 · 어디서 · 결과 · 비고). 막힘은 `dj-tag-warn`, 오류는 `dj-tag-bad`.
- 빈 상태: "봇이 꺼져 있습니다" + "봇 시작". 봇이 죽었으면 위에 `dj-tag-bad` "멈춤 (종료 코드 1)" + 마지막 오류 줄 + "다시 시작".
- Iris-EX 로그 보기: 프로젝트가 쓰는 Iris-EX 의 데몬 로그(`iris.daemonLogs`, 0.2.0 이상). 새로고침은 마지막 줄 뒤부터 이어 읽는다.
  봇 로그와 달리 지우기는 없다. 연결이 끊겼거나 그 전 판이면 그 이유 한 줄만 보인다.

#### 화면 11 — 방

프로젝트의 접속 프로필로 연결한 Iris 의 방과 멤버. 위 뱃지에 연결 이름, Iris-EX 이름·버전, 답장 상태(`textReply`: 답장 정상 / 답장 주의).

- **닉네임 변경 알림**(Iris-EX 0.3.0 이상): `ToggleSwitch`. 켜면 런타임의 `studio.onNicknameChange` 로 이벤트가 온다.
  Iris-EX 전체 설정이라 켜기는 확인 창을 거친다. 그 전 판이면 꺼진 채 "0.3.0 이상에서 사용할 수 있습니다".
- **방 목록**: 0.3.0 이상이면 전체 방(`iris.allRooms`, 50개씩 "더 보기") — 방 이름 · 종류(오픈채팅 · 그룹 · 1:1 · 나와의 채팅) · 인원 · 최근 대화 · 방 ID.
  그 전 판은 최근 대화가 있던 방만(`iris.rooms`), 종류 · 인원 칸 없이.
- **멤버**: 방의 "멤버"를 누르면 아래에 표(닉네임 · 역할 · 사용자 ID). 역할은 0.3.0 이상의 오픈채팅방에서만.
- 연결이 끊겼으면 `dj-tag-bad` "연결 끊김" + 다시 시도. 방 이름·닉네임은 Iris 에서 온 글이라 글자로만 그린다.

#### 화면 9 — 설정

`SettingSection` 들: **연결**(이름, 주소, 토큰 — 저장하면 다시 보여 주지 않고 "저장됨"만, https 면 인증서 지문 확인 창),
**프로젝트**(봇 이름, 접두사, 시간대, 봇 관리자, 시험 방, **허용 주소**), **비밀값**(이름 목록 + "값 바꾸기" — 값은 보여 주지 않는다),
**편집기**(찾은 편집기 고르기), **봇 실행**(앱에 든 Node / 이 컴퓨터의 Node, 앱을 켤 때 봇 시작), **화면**(테마: 시스템 / 밝게 / 어둡게),
**갱신**(확인 켜기·끄기, 지금 버전), **정보**(라이선스 고지, 내려받은 것의 출처·해시).

허용 주소([2.6](#26-http-단계의-허용-주소)): `dj-table`(호스트 · 포트 · 메모 · 지우기) + "추가". 위에 2.6 의 "화면에 보일 설명"을 둔다.
더하거나 넓히는 저장은 확인 창을 거친다(취소가 기본 포커스). 허용 주소가 있는 프로젝트를 이 앱에서 처음 열면 목록을 보여 주고
"이 주소들을 허용합니다" 확인을 받기 전에는 봇을 시작하지 않는다. 계약은 따로 없다 — `studio.project` 로 읽고
`studio.saveProject` 로 쓴다(`Project.network`). 검증 결과는 그 응답의 `issues`(P001).

### 상태 — 빈 / 오류 / 불러오는 중

| 상태 | 모양 |
|---|---|
| 불러오는 중 | 자리 표시(`Skel*`): 실제 배치와 같은 크기의 흐린 칸. 빙글빙글 도는 표시를 쓰지 않는다. 0.3초 안에 끝나면 보여 주지 않는다 |
| 빈 | 무엇이 없는지 한 문장 + 다음에 할 일 버튼 하나 (`SettingEmpty` 모양) |
| 오류 | 그 자리에 `dj-tag-bad` + 무슨 일인지 한 문장 + 할 수 있는 일("다시 시도", "로그 보기"). 화면 전체를 오류로 바꾸지 않는다 |
| 긴 작업 | `LongJobProgress`: 단계 이름 + 진행 막대(`dj-meter`) + 취소(되는 작업만) |
| 끝남 | 토스트 한 줄(저장했습니다 / 코드 3개를 만들었습니다 · 1개는 직접 수정되어 건너뛰었습니다) |

### 키보드와 접근성

- 모든 동작을 키보드로 할 수 있다. 포커스는 항상 보인다(2px 주황 외곽선, 지우지 않는다).
- 탭 순서는 화면 순서와 같다. 서랍·모달이 열리면 포커스를 그 안에 가두고, 닫으면 연 곳으로 돌려준다. `Esc` 로 닫는다(저장 전이면 묻는다).
- 구획 탭은 `role="tablist"`, 좌우 화살표로 옮긴다. 토글은 `role="switch"` + `aria-checked`. 표는 진짜 `<table>` 이고 머리글에 `scope`.
- 상태를 색만으로 알리지 않는다 — 태그에는 항상 글자가 있다.
- 바뀌는 내용(저장 결과, 진행 상황, 로그 끝)은 `aria-live="polite"` 로 알린다. 오류는 `role="alert"`.
- 글자 대비는 밝은·어두운 테마 모두 WCAG AA(4.5:1) 이상 — 토큰 값이 정해져 있으므로 [WP-10](WORK-BREAKDOWN.md#wp-10) 이 한 번 계산해 테스트로 둔다.
- `prefers-reduced-motion` 이면 전환 효과를 끈다.
- 단축키: `Ctrl/⌘+S` 저장, `Ctrl/⌘+Enter` 샌드박스 시험, `Ctrl/⌘+K` 기능 찾기, `Ctrl/⌘+E` 편집기로 열기.
- 화면 글자 크기는 운영체제 설정을 따른다(rem 기준). 창 너비 960px 까지 틀이 깨지지 않는다(그보다 좁으면 사이드바가 접힌다).

### 글

화면 문구의 용어표와 표기 규칙(조사 붙여 쓰기, 상태·동작 용어)은 [docs/COPY.md](COPY.md) 가 기준이다. 이 장의 화면 그림은 배치를 보이기 위한 것이고,
그림 속 글자가 실제 문구와 다르면 `copy.ts` 와 COPY.md 를 따른다.

- **합니다체**, 짧은 문장. 버튼은 동사 그대로("저장", "되돌리기", "코드 만들기") — "확인/예/아니오"를 쓰지 않는다.
- 무슨 일이 일어났는지 → 무엇을 하면 되는지. 탓하지 않는다("잘못 입력하셨습니다" ✕ → "방을 하나 이상 선택해 주세요" ○).
- 개발 용어를 화면에 쓰지 않는다: 트리거 → "언제", 가드 → "조건", 스텝 → "동작", 템플릿 → "문구", eject → "코드로 넘기기",
  scope → "방". 파일 이름·코드·ID 는 모노 글꼴로 그대로 보여 준다.
- 숫자에는 단위를 붙인다(3회, 60초, 12MB). 시각은 24시간제, 날짜는 연도를 포함한다.
- 확인하지 않은 것을 된다고 쓰지 않는다. 시제품 단계 동안 홈 위에 "개발 중인 시제품입니다. 실제 운영에는 사용하지 마세요." 를 둔다.
- 영어 화면은 v1 에 없다. 문구는 한 파일(`renderer/…/copy.ts`)에 모아 두어 나중에 옮길 수 있게 한다.

---

## 8. v1 에서 하지 않는 것

| 하지 않는 것 | 이유 | 무엇이 되면 v2 로 |
|---|---|---|
| 손코드를 GUI 로 되돌려 읽기(AST 왕복), 손코드 자동 수정 | 두 번째 약속. 사람이 쓴 TypeScript 는 모양이 무한하다 | 하지 않는다 (v2 에도) |
| 손코드까지 포함한 샌드박스 | node-iris 에 이벤트 주입 API 가 없다 | [node-iris#38](https://github.com/delivery-junior/node-iris/issues/38) |
| 닉네임 변경 트리거 | 이벤트가 없다(지금은 봇이 몇 초마다 SQL 로 읽는다) | [Iris-EX#8](https://github.com/delivery-junior/Iris-EX/issues/8), [node-iris#41](https://github.com/delivery-junior/node-iris/issues/41) |
| 삭제·가림·내보내기 피드 트리거, 삭제 원문 알림 | v1 의 블록을 좁게 유지. node-iris 의 `@FeedController` 로 가능하다 | 수요 확인 뒤 스키마 v2 |
| LLM 응답 블록, 여러 단계 대화·게임·포인트 같은 상태 기계 | 상태·비용·실패 처리가 블록 하나의 범위를 넘는다. 지금은 `code` 단계로 | 사용자·방 변수 저장 블록이 먼저 |
| 사용자·방 변수, 카운터·순위 | 내장 저장소 설계가 필요하다(v1 의 `.studio/` 는 JSON 파일) | 저장소를 SQLite 로 바꿀 때 |
| 사용자 지정 역할, 개인별 허용·거부, 권한 만료 | v1 은 카카오 역할 3단계 + 봇 관리자 | 수요 확인 뒤 |
| 채팅으로 설정 바꾸기(`/설정`, `/on`, `/off` 자동 생성) | 운영자는 PC 를 안 켠다는 요구가 있지만 권한 모델이 먼저 굳어야 한다 | v1 사용 뒤 |
| 카드·이미지 시험 전송, 미디어 보내기 블록 | 글만으로 시작 | 수요 확인 뒤 |
| 다중 Iris 연결, 웹훅 모드 | 조사한 운영 봇도 쓰지 않는다 | 수요 확인 뒤 |
| headless Studio(`iris-box studio serve`), MCP 로 기능 만들기 | 전송을 하나 더 만들어야 한다. 서비스 층은 처음부터 전송과 무관하게 만든다 | 데스크톱 v1 이 안정된 뒤 |
| 킥·가리기 같은 능동적 관리 | Iris-EX·node-iris 에 그런 API 가 없다 | 계획 없음 |
| 사용자의 업무 DB 설계·마이그레이션, 이미지 그리기, 문자·알림톡 발송 | 사용자 코드의 몫 | 계획 없음 |
| 영어 화면 | 대상 사용자가 한국어 | 요청이 있으면 |

---

## 9. 먼저 메워야 할 공백

Studio 가 기대는 세 프로젝트에서 찾은 공백과 올린 이슈다. "없을 때"는 그 이슈가 해결되기 전 v1 의 동작이다.

| # | 공백 | 이슈 | 없을 때 Studio v1 |
|---|---|---|---|
| 1 | **이벤트 주입 API** — 프레임을 실제 수신과 같은 경로로 넣는 공개 함수와 기록용 `IIrisAPI` | [node-iris#38](https://github.com/delivery-junior/node-iris/issues/38) | 샌드박스는 Studio 기능만 시험한다([5.2](#52-샌드박스--보내지-않고-시험) 1단계) |
| 2 | **카카오링크 실패 사유** — 발송 한도·잘못된 템플릿 같은 사유가 예외에 없다 | [node-iris#39](https://github.com/delivery-junior/node-iris/issues/39) | 사유와 무관하게 폴백을 보내고, 연속 실패 2번이면 자정까지 그 방에 카드를 시도하지 않는다 |
| 3 | **닉네임 변경 이벤트** — 데몬 쪽은 Iris-EX 0.3.0 에 들어갔고(`member_profile_changed`, 기본 꺼짐), node-iris 는 아직 넘겨주지 않는다 | [Iris-EX#8](https://github.com/delivery-junior/Iris-EX/issues/8) (데몬, 0.3.0), [node-iris#41](https://github.com/delivery-junior/node-iris/issues/41) (받는 쪽) | 기능 편집기의 트리거는 아직 없다. 손으로 쓰는 코드는 런타임의 `studio.onNicknameChange(handler)` 로 받는다 — 런타임이 Iris-EX 의 `/ws` 에 따로 붙는다. 인증서 지문을 고정한 https 연결은 아직 안 된다 |
| 4 | **영속·키 선택·일일 한도가 되는 횟수 제한** — `@Throttle` 은 메모리 전용, 키 고정, 일일 한도 없음 | [node-iris#40](https://github.com/delivery-junior/node-iris/issues/40) | 런타임이 직접 구현한다(`.studio/` 의 파일 저장소). 생성 코드는 `@Throttle` 을 쓰지 않는다 |
| 5 | **생성기 템플릿이 Iris-EX 토큰을 넘기지 않음** — `KakaoLink` 3인자, `Bot` 옵션에 토큰 없음, `IRIS_HOST`/`IRIS_URL` 불일치 | [create-node-iris-app#27](https://github.com/delivery-junior/create-node-iris-app/issues/27) | Studio 의 프로젝트 틀은 처음부터 토큰을 넘긴다([3장](#3-만들어지는-프로젝트)). 카드는 런타임이 4인자로 만든다 |
| 6 | **방 전체 목록과 멤버 역할** — `/rooms` 는 최근 방만, 멤버 응답에 역할 없음. Iris-EX 0.3.0 에 `?all=true`·`?roles=true` 가 들어갔다 | [Iris-EX#9](https://github.com/delivery-junior/Iris-EX/issues/9) (0.3.0) | 백엔드는 연결한 Iris-EX 가 0.3.0 이상이면 `iris.allRooms`·`iris.members`(`roles`)로 쓴다. 그 전 판에서는 목록에 없는 방은 ID 를 직접 넣고, 샌드박스의 역할은 직접 고른다 |
| 7 | ~~**Iris-EX 접속 옵션이 배포판에 없음**~~ — **닫힘**: node-iris 1.9.0 에 `BotOptions.token` · `tlsFingerprint` 와 `KakaoLink` 의 4번째 인자가 들어갔다 | 이슈 아님 — node-iris 1.9.0 배포 | 틀은 `^1.9.0` 을 적고, `app.ts` 까지 형 검사를 통과한다([3장](#3-만들어지는-프로젝트)) |
| 8 | **명령을 도움말에서 숨기기** — `@HelpCommand` 는 등록된 `@BotCommand` 를 모두 보여 준다. 숨기는 길은 `@HasRole` 검사뿐인데 그러면 실행도 막힌다 | 아직 없음 | `help.show: false` 여도 도움말에 보인다 |

이슈 없이 Studio 쪽에서 다루는 것:

- **명령 이름 충돌** — node-iris 는 명령 이름이 봇 전체에서 하나의 표라 겹치면 뒤의 것만 남는다. Studio 가 손코드 명령까지 포함해
  검사한다(X001). 손코드 명령 이름은 런타임이 등록표에서 읽어 보고한다.
- **스케줄의 시간대** — `@Schedule` 의 cron 은 프로세스의 시간대를 따른다. 런타임이 직접 계산한다([2.1](#트리거)).
- **멘션 목록** — 형(`MentionListAttachment`)은 있지만 꺼내는 도우미가 없다. v1 의 블록은 멘션을 쓰지 않는다.
