// 기능 하나의 손잡이: 생성 코드의 `const F = studio.feature("hello")`.
// 단계의 순서와 모양은 생성 코드에 있고, 내용(문구·주소·한도·키워드)은 부를 때마다 지금의 JSON 에서 읽는다.
// 한 번의 실행(메시지 하나, 스케줄 한 번)은 vars 에 붙여 둔 같은 내용 덩어리를 끝까지 쓴다.
import type {
  CodeStep,
  Condition,
  Feature,
  Guard,
  HttpStep,
  KakaoLinkStep,
  LeafStep,
  ScheduleTrigger,
  TraceStep,
} from '@iris-box/studio-core';
import { REGEX_TIME_LIMIT_MS, testInBudget } from './regex.ts';
import { clockOf, dayKey, localTime, msUntilNextDay } from './clock.ts';
import type { Content } from './content.ts';
import {
  addressCheck,
  httpTargetPolicy,
  resolveIrisHosts,
} from './http-allow.ts';
import type {
  ChatContextLike,
  CodeHook,
  FeatureHandle,
  Vars,
} from './index.ts';
import { isExcluded, timeMatches } from './schedule.ts';
import { type Shared, sandboxRuns } from './shared.ts';

const CONTENT = Symbol('studio.content');
/** 키워드 정규식에 넣는 글의 최대 길이 (느린 정규식의 피해를 줄인다) */
const REGEX_INPUT_LIMIT = 1000;
const HTTP_MAX_BYTES = 1024 * 1024;
const FOLD = '\u200b'.repeat(500);

type Outcome = TraceStep['outcome'];
type ReplyStep = Extract<LeafStep, { type: 'reply' }>;
type SendStep = Extract<LeafStep, { type: 'send' }>;

/** 조건(branch)의 비교. 양쪽이 모두 수이면 수로, 아니면 글자로 비교한다 */
export function compare(
  left: string,
  op: Condition['op'],
  right: Condition['right']
): boolean {
  if (op === 'empty') return left.trim() === '';
  if (op === 'notEmpty') return left.trim() !== '';
  const r = String(right ?? '');
  const numeric =
    left.trim() !== '' &&
    r.trim() !== '' &&
    Number.isFinite(Number(left)) &&
    Number.isFinite(Number(r));
  const order = numeric
    ? Math.sign(Number(left) - Number(r))
    : left < r
      ? -1
      : left > r
        ? 1
        : 0;
  switch (op) {
    case 'eq':
      return order === 0;
    case 'ne':
      return order !== 0;
    case 'gt':
      return order > 0;
    case 'gte':
      return order >= 0;
    case 'lt':
      return order < 0;
    case 'lte':
      return order <= 0;
  }
}

/** 겹친 반복((a+)+ 모양)은 쓰지 않는다 — 검증(F008)이 먼저 막지만 실행 중에도 한 번 더 */
export function compileKeyword(
  pattern: string,
  ignoreCase: boolean
): RegExp | null {
  if (/\((?:[^()\\]|\\.)*[+*}]\)[+*{]/.test(pattern)) return null;
  try {
    return new RegExp(pattern, ignoreCase ? 'iu' : 'u');
  } catch {
    return null;
  }
}

function resolve(feature: Feature, pointer: string): unknown {
  let node: unknown = feature;
  for (const part of pointer.split('/')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function messageText(context: ChatContextLike): string {
  const msg = context.message.msg;
  return typeof msg === 'string' ? msg : '';
}

interface FeedLike {
  feedType?: unknown;
  kicked?: unknown;
  member?: { nickName?: unknown };
  members?: Array<{ nickName?: unknown }>;
}

/** 변수에 그 실행이 쓰는 내용 덩어리를 (보이지 않게) 붙인다 */
function pin(vars: Vars, content: Content | null): Vars {
  return Object.defineProperty(vars, CONTENT, {
    value: content,
    enumerable: false,
  });
}

function feedOf(context: ChatContextLike): FeedLike {
  const msg = context.message.msg;
  return typeof msg === 'object' && msg !== null ? (msg as FeedLike) : {};
}

export class Handle implements FeatureHandle {
  readonly id: string;
  private readonly shared: Shared;
  private readonly pinned = new WeakMap<ChatContextLike, Content>();
  private readonly regexes = new Map<string, RegExp | null>();
  private readonly warned = new Set<string>();

  constructor(id: string, shared: Shared) {
    this.id = id;
    this.shared = shared;
  }

  // ── 내용 찾기 ──

  private contentFor(vars: Vars): Content | null {
    const pinned = (vars as Record<symbol, Content | undefined>)[CONTENT];
    return pinned ?? this.shared.content();
  }

  private require(vars: Vars): { content: Content; feature: Feature } {
    const content = this.contentFor(vars);
    const feature = content?.features.get(this.id);
    if (!content || !feature) {
      throw new Error(`기능 ${this.id}를 불러오지 못했습니다`);
    }
    return { content, feature };
  }

  private step<T extends { type: string }>(
    feature: Feature,
    pointer: string,
    type: T['type']
  ): T {
    const node = resolve(feature, pointer) as { type?: unknown } | undefined;
    if (node?.type !== type) {
      throw new Error(
        `기능 ${this.id}의 ${pointer}는 ${type} 단계가 아닙니다. 코드를 다시 만들고 봇을 다시 시작해 주세요`
      );
    }
    return node as T;
  }

  private at(pointer: string, type: string): string {
    return `step:${pointer.replace(/^steps\//, '')}:${type}`;
  }

  private trace(at: string, outcome: Outcome, note?: string, ms?: number) {
    this.shared.trace({
      featureId: this.id,
      at,
      outcome,
      ...(note === undefined ? {} : { note: this.shared.redact(note) }),
      ...(ms === undefined ? {} : { ms }),
    });
  }

  private timezone(content: Content, trigger: ScheduleTrigger): string {
    return trigger.timezone ?? content.project.bot.timezone;
  }

  private enabledIn(content: Content, feature: Feature, roomId: string) {
    if (feature.scope.rooms === 'list') {
      return (feature.scope.roomIds ?? []).includes(roomId);
    }
    const setting = content.rooms.rooms[roomId]?.features[this.id];
    return setting?.enabled ?? feature.enabledByDefault;
  }

  private template(
    content: Content,
    feature: Feature,
    roomId: string,
    key: string
  ): string | undefined {
    const room = content.rooms.rooms[roomId]?.features[this.id];
    return room?.templates?.[key] ?? feature.templates[key];
  }

  private render(text: string, vars: Vars): string {
    return this.shared
      .engine(this.require(vars).content)
      .render(text, vars, new Date(this.shared.env.now()));
  }

  private renderFor(roomId: string, key: string, vars: Vars): string {
    const { content, feature } = this.require(vars);
    const text = this.template(content, feature, roomId, key);
    return text === undefined ? '' : this.render(text, vars);
  }

  // ── 트리거와 조건 ──

  private triggerMatches(feature: Feature, context: ChatContextLike) {
    const trigger = feature.trigger;
    switch (trigger.type) {
      case 'keyword': {
        const ignoreCase = trigger.ignoreCase === true;
        const text = messageText(context);
        const fold = (s: string) => (ignoreCase ? s.toLowerCase() : s);
        return trigger.patterns.some((pattern) => {
          switch (trigger.match) {
            case 'exact':
              return fold(text) === fold(pattern);
            case 'startsWith':
              return fold(text).startsWith(fold(pattern));
            case 'contains':
              return fold(text).includes(fold(pattern));
            case 'regex': {
              const key = `${ignoreCase}:${pattern}`;
              if (!this.regexes.has(key)) {
                const compiled = compileKeyword(pattern, ignoreCase);
                if (compiled === null) {
                  this.shared.log(
                    'warn',
                    `기능 ${this.id}: 정규식 ${pattern}을 쓸 수 없어 건너뜁니다`
                  );
                }
                this.regexes.set(key, compiled);
              }
              const regex = this.regexes.get(key);
              if (!regex) return false;
              const matched = testInBudget(
                context,
                regex,
                text.slice(0, REGEX_INPUT_LIMIT)
              );
              if (matched === null) {
                // 받은 글은 로그에 남기지 않는다
                this.shared.log(
                  'warn',
                  `기능 ${this.id}: 정규식 ${pattern}이 메시지 하나의 정규식 시간(${String(REGEX_TIME_LIMIT_MS)}ms) 안에 끝나지 않아 일치하지 않는 것으로 처리합니다`
                );
                return false;
              }
              return matched;
            }
          }
        });
      }
      case 'leave': {
        const feed = feedOf(context);
        const kind =
          Number(feed.feedType) === 6 || feed.kicked === true
            ? 'kicked'
            : 'left';
        return (trigger.kinds ?? ['left', 'kicked']).includes(kind);
      }
      case 'schedule':
        return false;
      default:
        return true;
    }
  }

  matches(context: ChatContextLike): boolean {
    const feature = this.shared.content()?.features.get(this.id);
    return feature ? this.triggerMatches(feature, context) : false;
  }

  async isEnabledIn(context: ChatContextLike): Promise<boolean> {
    const content = this.shared.content();
    const feature = content?.features.get(this.id);
    if (!content || !feature) return false;
    return this.enabledIn(content, feature, context.room.getIdAsString());
  }

  private limitKey(
    guard: Extract<Guard, { key: string }>,
    roomId: string,
    userId: string
  ): string {
    const subject =
      guard.key === 'user'
        ? `u:${userId}`
        : guard.key === 'room'
          ? `r:${roomId}`
          : `r:${roomId}:u:${userId}`;
    return `${this.id}|${guard.type}|${subject}`;
  }

  private async deny(
    context: ChatContextLike,
    key: string | undefined,
    extra: Vars
  ): Promise<void> {
    if (key === undefined) return;
    const vars = await this.vars(context, extra);
    const text = this.renderFor(context.room.getIdAsString(), key, vars);
    await this.shared.sendText(context, context.room.getIdAsString(), text);
  }

  async allows(context: ChatContextLike): Promise<boolean> {
    const content = this.shared.content();
    const feature = content?.features.get(this.id);
    if (!content || !feature) return false;
    if (!this.triggerMatches(feature, context)) return false;
    this.pinned.set(context, content);
    this.trace('trigger', 'pass');

    const roomId = context.room.getIdAsString();
    const userId = context.sender.getIdAsString();
    if (!this.enabledIn(content, feature, roomId)) {
      this.trace('scope', 'block', '이 방에서는 꺼져 있습니다');
      return false;
    }
    this.trace('scope', 'pass');

    const find = <T extends Guard['type']>(type: T) =>
      feature.guards.find((g) => g.type === type) as
        Extract<Guard, { type: T }> | undefined;

    const role = find('role');
    if (role) {
      // 오픈채팅 프로필이 아니면(일반 단톡방) node-iris 는 REAL_PROFILE 을 준다. 모르면 같게 본다
      const type = (await context.sender.getType()) ?? 'REAL_PROFILE';
      const ok =
        type === 'REAL_PROFILE'
          ? (role.allowNonOpenChat ?? true)
          : (role.allow as string[]).includes(type);
      if (!ok) {
        this.trace('guard:role', 'block', `${type}은 사용할 수 없습니다`);
        await this.deny(context, role.onDenied, {});
        return false;
      }
      this.trace('guard:role', 'pass', type);
    }

    const admin = find('botAdmin');
    if (admin) {
      if (!content.project.bot.admins.includes(userId)) {
        this.trace('guard:botAdmin', 'block', '봇 관리자가 아닙니다');
        await this.deny(context, admin.onDenied, {});
        return false;
      }
      this.trace('guard:botAdmin', 'pass');
    }

    // 횟수 제한과 하루 한도는 둘 다 통과할 때만 함께 센다 (한쪽에서 막혔는데 다른 쪽이 깎이지 않게)
    const store = this.shared.store();
    const now = this.shared.env.now();
    const throttle = find('throttle');
    let hits: number[] = [];
    let throttleKey = '';
    if (throttle) {
      throttleKey = this.limitKey(throttle, roomId, userId);
      const windowMs = throttle.windowSeconds * 1000;
      const saved = store.data.throttle[throttleKey];
      hits = (saved ?? []).filter((at) => at > now - windowMs && at <= now);
      if (hits.length >= throttle.max) {
        const seconds = Math.ceil(
          ((hits[hits.length - throttle.max] as number) + windowMs - now) / 1000
        );
        this.trace(
          'guard:throttle',
          'block',
          `한도 ${hits.length}/${throttle.max} · ${seconds}초 후`
        );
        await this.deny(context, throttle.onLimited, { seconds });
        return false;
      }
      this.trace(
        'guard:throttle',
        'pass',
        `${hits.length + 1}/${throttle.max}`
      );
    }

    const quota = find('dailyQuota');
    let quotaKey = '';
    let count = 0;
    const today = dayKey(now, content.project.bot.timezone);
    if (quota) {
      quotaKey = this.limitKey(quota, roomId, userId);
      const saved = store.data.daily[quotaKey];
      count = saved?.day === today ? saved.count : 0;
      if (count >= quota.max) {
        const seconds = Math.ceil(
          msUntilNextDay(now, content.project.bot.timezone) / 1000
        );
        this.trace('guard:dailyQuota', 'block', `${count}/${quota.max}`);
        await this.deny(context, quota.onLimited, { seconds });
        return false;
      }
      this.trace('guard:dailyQuota', 'pass', `${count + 1}/${quota.max}`);
    }

    if (throttle) store.data.throttle[throttleKey] = [...hits, now];
    if (quota) store.data.daily[quotaKey] = { day: today, count: count + 1 };
    if (throttle || quota) await store.save();
    return true;
  }

  // ── 변수와 문구 ──

  async vars(context: ChatContextLike | null, extra: Vars = {}): Promise<Vars> {
    const content =
      (context ? this.pinned.get(context) : undefined) ?? this.shared.content();
    const feature = content?.features.get(this.id);
    const now = new Date(this.shared.env.now());
    const vars: Vars = {
      room: context ? context.room.name : '',
      now,
      전체보기: FOLD,
      config: { ...content?.project.config },
    };
    const type = feature?.trigger.type;
    if (context && type !== undefined && type !== 'schedule') {
      const feed = feedOf(context);
      const named = feed.members?.[0]?.nickName ?? feed.member?.nickName;
      const nickname =
        typeof named === 'string'
          ? named
          : ((await context.sender.getName()) ?? '');
      vars.nickname = nickname;
      vars.nickname_masked = this.shared
        .engine(content as Content)
        .render('{nickname|mask}', { nickname }, now);
      if (type === 'command') {
        vars.command = context.message.command;
        vars.args = context.message.param ?? '';
      }
    }
    Object.assign(vars, extra);
    return pin(vars, content);
  }

  text(context: ChatContextLike, templateKey: string, vars: Vars): string {
    return this.renderFor(context.room.getIdAsString(), templateKey, vars);
  }

  // ── 단계 ──

  async reply(
    context: ChatContextLike,
    pointer: string,
    vars: Vars
  ): Promise<void> {
    const { feature } = this.require(vars);
    const step = this.step<ReplyStep>(feature, pointer, 'reply');
    const roomId = context.room.getIdAsString();
    await this.shared.sendText(
      context,
      roomId,
      this.renderFor(roomId, step.template, vars)
    );
    if (step.imageUrl !== undefined) {
      const url = this.render(step.imageUrl, vars);
      if (!url.startsWith('https://')) {
        this.trace(
          this.at(pointer, 'reply'),
          'error',
          '이미지 주소는 https로 시작해야 합니다'
        );
        return;
      }
      await this.shared.sendImage(context, roomId, url);
    }
    this.trace(this.at(pointer, 'reply'), 'ran');
  }

  private targets(
    content: Content,
    feature: Feature,
    context: ChatContextLike | null,
    to: SendStep['to']
  ): string[] {
    const scopeRooms = () =>
      feature.scope.rooms === 'list'
        ? (feature.scope.roomIds ?? [])
        : Object.keys(content.rooms.rooms).filter((roomId) =>
            this.enabledIn(content, feature, roomId)
          );
    switch (to.kind) {
      case 'room':
        return [to.roomId];
      case 'scopeRooms':
        return scopeRooms();
      case 'adminRoom': {
        const from = context ? [context.room.getIdAsString()] : scopeRooms();
        const admins = from.map(
          (roomId) => content.rooms.rooms[roomId]?.adminRoomId
        );
        return [
          ...new Set(admins.filter((id): id is string => id !== undefined)),
        ];
      }
    }
  }

  async send(
    context: ChatContextLike | null,
    pointer: string,
    vars: Vars
  ): Promise<void> {
    const { content, feature } = this.require(vars);
    const step = this.step<SendStep>(feature, pointer, 'send');
    const at = this.at(pointer, 'send');
    const targets = this.targets(content, feature, context, step.to);
    if (targets.length === 0) {
      this.trace(at, 'skipped', '보낼 방이 없습니다');
      return;
    }
    const scheduled = feature.trigger.type === 'schedule';
    const minActivity = feature.guards.find((g) => g.type === 'minActivity');
    const skipSame = feature.guards.some((g) => g.type === 'skipIfSameAsLast');
    const store = this.shared.store();
    for (const roomId of targets) {
      // 스케줄은 받은 방이 없으므로 {room} 은 방별 설정의 메모(label)로 채운다
      const roomVars = context
        ? vars
        : pin(
            { ...vars, room: content.rooms.rooms[roomId]?.label ?? '' },
            content
          );
      const text = this.renderFor(
        context ? context.room.getIdAsString() : roomId,
        step.template,
        roomVars
      );
      const key = `${this.id} ${roomId}`;
      const last = store.data.lastSent[key];
      const activity = store.data.activity[roomId] ?? 0;
      const hash = this.shared.env.sha256(text);
      if (scheduled && minActivity && last) {
        const since = activity - last.activity;
        if (since < minActivity.messages) {
          this.trace(
            'guard:minActivity',
            'block',
            `${roomId}: 대화 ${since}/${minActivity.messages}`
          );
          continue;
        }
      }
      if (scheduled && skipSame && last?.hash === hash) {
        this.trace(
          'guard:skipIfSameAsLast',
          'block',
          `${roomId}: 직전과 같은 내용`
        );
        continue;
      }
      await this.shared.sendText(context, roomId, text);
      this.trace(at, 'ran', roomId);
      if (scheduled) {
        store.data.lastSent[key] = { hash, activity };
        await store.save();
      }
    }
  }

  async card(
    context: ChatContextLike,
    pointer: string,
    vars: Vars
  ): Promise<'card' | 'fallback'> {
    const { content, feature } = this.require(vars);
    const step = this.step<KakaoLinkStep>(feature, pointer, 'kakaolink');
    const at = this.at(pointer, 'kakaolink');
    const roomId = context.room.getIdAsString();
    const args: Record<string, string> = {};
    for (const [name, value] of Object.entries(step.args)) {
      args[name] = this.render(value, vars);
    }
    const fallback = async (note: string) => {
      await this.shared.sendText(
        context,
        roomId,
        this.renderFor(roomId, step.fallback, vars)
      );
      this.trace(at, 'ran', `폴백 문구: ${note}`);
      return 'fallback' as const;
    };

    const run = sandboxRuns.getStore();
    if (run) {
      run.sends.push({
        kind: 'kakaolink',
        roomId,
        body: this.renderFor(roomId, step.fallback, vars),
        card: { templateId: step.templateId, args },
      });
      this.trace(at, 'ran', `카드 #${step.templateId} (보내지 않고 기록)`);
      return 'card';
    }

    // 카카오의 발송 한도 등으로 실패하는데 사유를 알 수 없다 (node-iris#39).
    // 그래서 그 방에서 하루에 연속 2번 실패하면 그 시간대의 자정까지 카드를 시도하지 않는다.
    const store = this.shared.store();
    const today = dayKey(this.shared.env.now(), content.project.bot.timezone);
    const saved = store.data.cards[roomId];
    const failures = saved?.day === today ? saved.failures : 0;
    if (failures >= 2) {
      return fallback(
        '오늘 이 방에서 카드가 연속으로 실패해 텍스트로 보냅니다'
      );
    }
    const sender = this.shared.cards();
    if (typeof sender === 'string') return fallback(sender);
    try {
      await sender.send(context.room.name, step.templateId, args);
    } catch (error) {
      store.data.cards[roomId] = { day: today, failures: failures + 1 };
      await store.save();
      this.shared.log(
        'warn',
        `카드를 보내지 못해 텍스트로 대신 보냈습니다 (${this.id}, ${roomId}): ${(error as Error).message}`
      );
      return fallback('카드를 보내지 못했습니다');
    }
    if (saved) {
      delete store.data.cards[roomId];
      await store.save();
    }
    this.trace(at, 'ran', `카드 #${step.templateId}`);
    return 'card';
  }

  async http(pointer: string, vars: Vars): Promise<unknown> {
    const { content, feature } = this.require(vars);
    const step = this.step<HttpStep>(feature, pointer, 'http');
    const at = this.at(pointer, 'http');
    let url: URL;
    try {
      url = new URL(this.render(step.url, vars));
    } catch {
      throw new Error('주소를 읽을 수 없습니다');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('http나 https 주소만 사용할 수 있습니다');
    }
    const irisHost = this.shared.irisHost();
    if (irisHost !== null && url.hostname === irisHost) {
      throw new Error('Iris 주소로는 요청할 수 없습니다');
    }
    for (const [name, value] of Object.entries(step.query ?? {})) {
      url.searchParams.append(name, this.render(value, vars));
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(step.headers ?? {})) {
      if (typeof value === 'string') headers[name] = this.render(value, vars);
      else {
        const secret = this.shared.secret(value.secret);
        if (secret === undefined) {
          throw new Error(`비밀값 ${value.secret}이 설정되어 있지 않습니다`);
        }
        headers[name] = secret;
      }
    }
    const body =
      step.method === 'POST' && step.body !== undefined
        ? this.render(step.body, vars)
        : undefined;
    if (
      body !== undefined &&
      !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')
    ) {
      headers['content-type'] = 'application/json';
    }

    const run = sandboxRuns.getStore();
    if (run) {
      if (step.method === 'POST') {
        throw new Error('샌드박스에서는 POST 요청을 보내지 않습니다');
      }
      if (run.http.mode === 'fake') {
        if (!(pointer in run.http.responses)) {
          throw new Error('모의 응답이 없습니다');
        }
        this.trace(at, 'ran', '모의 응답');
        return run.http.responses[pointer];
      }
    }

    // 허용 목록(STUDIO.md 2.6)과 Iris 의 이름·풀린 주소로 판정한다. 요청할 때마다 새로 푼다(Iris 주소가 바뀌어도 따라가도록).
    // 판정은 연결 직전에 이 URL 의 이름이 풀린 주소마다 불리고, 연결은 검사한 주소로만 한다(Environment.request)
    const policy = httpTargetPolicy(
      content.project.network,
      await resolveIrisHosts(irisHost, (name) =>
        this.shared.env.resolveAll(name)
      )
    );
    const started = this.shared.env.now();
    const response = await this.shared.env.request(
      {
        url,
        method: step.method,
        headers,
        ...(body === undefined ? {} : { body }),
        timeoutMs: step.timeoutMs,
        maxBytes: HTTP_MAX_BYTES,
      },
      addressCheck(url, policy)
    );
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`응답 코드가 ${response.status}입니다`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(response.body);
    } catch {
      throw new Error('응답이 JSON이 아닙니다');
    }
    this.trace(at, 'ran', undefined, this.shared.env.now() - started);
    return parsed;
  }

  /** code 단계: 사람이 쓴 함수를 부른다. 샌드박스에서도 실제로 실행된다(막을 수 없다 — 화면이 경고한다) */
  async code(
    context: ChatContextLike,
    pointer: string,
    vars: Vars,
    hook: CodeHook
  ): Promise<unknown> {
    const { feature } = this.require(vars);
    this.step<CodeStep>(feature, pointer, 'code');
    const started = this.shared.env.now();
    const result = await hook({
      context,
      vars,
      secret: (name) => this.shared.secret(name),
    });
    this.trace(
      this.at(pointer, 'code'),
      'ran',
      sandboxRuns.getStore() ? '직접 작성한 코드를 실행했습니다' : undefined,
      this.shared.env.now() - started
    );
    return result;
  }

  test(pointer: string, vars: Vars): boolean {
    const { feature } = this.require(vars);
    const condition = resolve(feature, pointer) as Condition | undefined;
    if (typeof condition?.op !== 'string') {
      throw new Error(
        `기능 ${this.id}의 ${pointer}는 조건이 아닙니다. 코드를 다시 만들고 봇을 다시 시작해 주세요`
      );
    }
    const result = compare(
      this.render(condition.left, vars),
      condition.op,
      condition.right
    );
    this.trace(
      `branch:${pointer.replace(/^steps\//, '')}`,
      result ? 'pass' : 'skipped'
    );
    return result;
  }

  async fail(
    context: ChatContextLike | null,
    pointer: string,
    vars: Vars,
    error: unknown
  ): Promise<void> {
    const message = this.shared.redact(
      error instanceof Error ? error.message : String(error)
    );
    const step = resolve(this.require(vars).feature, pointer) as
      { type?: string; onError?: string } | undefined;
    this.trace(this.at(pointer, step?.type ?? 'step'), 'error', message);
    this.shared.log(
      'warn',
      `기능 ${this.id}의 ${pointer}가 실패했습니다: ${message}`
    );
    if (context && step?.onError !== undefined) {
      const roomId = context.room.getIdAsString();
      await this.shared.sendText(
        context,
        roomId,
        this.renderFor(roomId, step.onError, vars)
      );
    }
  }

  async due(): Promise<boolean> {
    const run = sandboxRuns.getStore();
    if (run) {
      if (run.forceDue !== this.id) return false;
      this.trace('trigger', 'pass', '즉시 실행');
      return true;
    }
    const content = this.shared.content();
    const feature = content?.features.get(this.id);
    if (!content || feature?.trigger.type !== 'schedule') return false;
    const trigger = feature.trigger;
    const zone = this.timezone(content, trigger);
    const now = this.shared.env.now();
    const local = localTime(now, zone);
    const minute = `${dayKey(now, zone)} ${clockOf(local)}`;
    const store = this.shared.store();
    const last = store.data.schedule[this.id];
    if (last?.minute === minute) return false;
    let due: boolean;
    try {
      due = timeMatches(trigger.when, local, now, last?.at);
    } catch (error) {
      const message = `기능 ${this.id}: 실행 시각을 읽을 수 없습니다: ${(error as Error).message}`;
      if (!this.warned.has(message)) this.shared.log('warn', message);
      this.warned.add(message);
      return false;
    }
    if (!due || isExcluded(trigger.exclude, local)) return false;
    store.data.schedule[this.id] = { minute, at: now };
    await store.save();
    this.trace('trigger', 'pass', minute);
    return true;
  }
}
