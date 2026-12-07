// iris.* 의 일: 접속 프로필, 연결 상태, 방·멤버·최근 메시지, 실시간 메시지, 그리고 studio.testSend(WP-09)가 부를 시험 전송.
//
// 지키는 것 (docs/STUDIO.md 5장, docs/ARCHITECTURE.md 6장)
// - 토큰은 iris.saveConnection 으로만 들어와 SecretStore 로만 간다. 응답·이벤트·로그·프로필 파일에 없다.
// - https 는 언제나 인증서 지문을 고정한다. 지문이 없으면 저장하지 않고 확인받을 지문을 돌려준다.
// - Iris-EX 는 'studio' 경로 정책의 클라이언트로만 부른다 — /aot 등은 그 정책에 없어 요청을 만들기 전에 거절된다.
// - 대화 내용은 백엔드 로그에 적지 않는다. 글은 2,000자로 자르고 계약에 있는 필드만 옮긴다.
// - 시험 전송: confirm 이 true 이고 허용한 시험 방(최대 5개)일 때만. 보낸 기록(logs/sent.log)에는 시각·방 ID·글자 수만.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type {
  ConnectionSummary,
  EventPayload,
  MethodInput,
  MethodOutput,
} from '@iris-box/contract';
import {
  IRIS_EX_FEATURE_SINCE,
  IrisBoxError,
  isIrisBoxError,
  type ConnectionProfile,
  type IrisExClient,
  type IrisExClientFactory,
  type IrisExFeature,
  type IrisFrame,
  type IrisReplyState,
  type SecretStore,
} from '@iris-box/core';
import { irisExFeatures, normalizeFingerprint } from '@iris-box/core/iris';
import { isOwnEcho } from '@iris-box/core/mcp';
import { Observable } from 'rxjs';
import type { Static } from 'typebox';
import type { BackendFiles } from '../config/files.ts';
import { JsonStateStore } from '../config/state-store.ts';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import type { FingerprintProbe } from './fingerprint.ts';
import {
  CONNECTIONS_FILE,
  ConnectionsSchema,
  MAX_PROFILES,
  NO_CONNECTIONS,
  normalizeUrl,
  tokenSecretOf,
  urlText,
} from './profiles.ts';
import {
  clip,
  MAX_TEXT_CHARS,
  memberSummary,
  messageSummary,
  roomSummary,
} from './shape.ts';

type Summary = Static<typeof ConnectionSummary>;

export interface IrisDeps {
  /** core 의 createIrisExClientFactory() (WP-01) */
  clients: IrisExClientFactory;
  /** https 주소의 인증서 지문 읽기. 기본은 tlsFingerprintProbe() */
  fingerprint: FingerprintProbe;
  /** 시험 전송 전에 /ws 가 열리기를, 보낸 뒤 /ws 로 봇 자신의 메시지를 기다리는 시간 (각각). 기본 5초 */
  confirmMs?: number;
  /** 새 프로필 id. 기본 randomUUID 앞 12자 */
  newId?: () => string;
  /** 시험 전송을 Iris-EX 0.2.0 이상의 보낸 결과(GET /ex/reply/{id})로 확인할 때 결과를 기다리는 시간. 기본 15초 */
  replyWaitMs?: number;
  /** 그 결과를 다시 묻는 간격. 기본 0.5초 */
  replyPollMs?: number;
}

/** 시험 전송의 결과 (studio.testSend 의 delivered·result) */
export interface TestSendResult {
  delivered: boolean;
  /** Iris-EX 0.2.0 이상이 알려 준 결과. 그 전 판이거나 결과를 읽지 못했으면 없다 */
  result?: IrisReplyState;
}

export interface TestSendRequest {
  profileId: string;
  roomId: string;
  text: string;
  /** 사용자가 확인 창에서 "보내기"를 눌렀는지. true 가 아니면 보내지 않는다 */
  confirm: boolean;
  /** 프로젝트의 bot.testRoomIds */
  testRoomIds: readonly string[];
}

export const DEFAULT_CONFIRM_MS = 5000;
/** Iris-EX 는 전송을 시작하고 10초 안에 판정한다(큐에서 기다리면 더 늦다) — 그보다 조금 더 기다린다 */
export const DEFAULT_REPLY_WAIT_MS = 15_000;
export const DEFAULT_REPLY_POLL_MS = 500;
export const DAEMON_LOGS_LIMIT = 200;
/** 이 앱이 띄운 인스턴스의 접속 정보 (runtime.up 이 켠 뒤 등록한다) */
export const LOCAL_PROFILE_ID = 'local';
export const LOCAL_PROFILE_NAME = '이 컴퓨터';
export const ROOMS_LIMIT = 100;
export const DEFAULT_MESSAGES_LIMIT = 30;
export const MAX_TEST_ROOMS = 5;
export const MAX_TEST_SEND_CHARS = 2000;

export const IRIS_MESSAGES = {
  noProfile: '연결 정보를 찾을 수 없습니다.',
  tooMany: `연결 정보는 ${MAX_PROFILES}개까지 저장할 수 있습니다.`,
  fingerprintOnHttp: '인증서 지문은 https 주소에만 사용합니다.',
  wsClosed: 'Iris-EX 실시간 연결이 끊겼습니다.',
  notConfirmed: '확인하지 않은 전송은 보내지 않습니다.',
  notTestRoom: '테스트 방으로 정한 방에만 보낼 수 있습니다.',
  tooManyTestRooms: `테스트 방은 ${MAX_TEST_ROOMS}개까지입니다.`,
  tokenInField:
    '이름이나 주소에 토큰을 입력하지 마세요. 토큰은 토큰 입력란에만 입력합니다.',
  tokenForNewOrigin:
    '주소를 다른 곳으로 바꾸면 토큰을 다시 입력해야 합니다 (저장된 토큰을 새 주소로 보내지 않습니다).',
  badText: `보낼 메시지는 1자 이상 ${MAX_TEST_SEND_CHARS}자 이하여야 합니다.`,
  needsVersion: (since: string) =>
    `연결한 Iris-EX에서는 사용할 수 없는 기능입니다. Iris-EX ${since} 이상이 필요합니다.`,
} as const;

/** Iris-EX 오류를 연결 상태로. core 의 IrisError 는 종류를 따로 담지 않아 문구로 나눈다 */
function stateOf(error: unknown): Summary['state'] {
  const message = isIrisBoxError(error) ? error.message : '';
  if (message.includes('(401)')) return 'unauthorized';
  if (message.includes('인증서 지문')) return 'tls-mismatch';
  return 'unreachable';
}

export class IrisService {
  private readonly deps: IrisDeps;
  private readonly secrets: SecretStore;
  private readonly files: BackendFiles;
  private readonly homeDir: string;
  private readonly clock: () => number;
  private readonly log: SourceLogger;
  private readonly store: JsonStateStore<typeof ConnectionsSchema>;
  /** 프로필 id → 봇 ID (메시지의 mine 판단, 시험 전송의 메아리 확인) */
  private readonly botIds = new Map<string, string>();
  /** 프로필 id → 연결한 Iris-EX 의 버전으로 쓸 수 있는 기능 (/ex/info 를 읽을 때마다 새로) */
  private readonly servers = new Map<string, IrisExFeature[]>();
  private mutating: Promise<unknown> = Promise.resolve();

  constructor(options: {
    deps: IrisDeps;
    secrets: SecretStore;
    files: BackendFiles;
    homeDir: string;
    clock: () => number;
    redactor: Redactor;
    log: SourceLogger;
  }) {
    this.deps = options.deps;
    this.secrets = options.secrets;
    this.files = options.files;
    this.homeDir = options.homeDir;
    this.clock = options.clock;
    this.log = options.log;
    this.store = new JsonStateStore({
      files: options.files,
      dir: options.homeDir,
      name: CONNECTIONS_FILE,
      schema: ConnectionsSchema,
      defaults: NO_CONNECTIONS,
      redactor: options.redactor,
      log: options.log,
    });
  }

  private profiles(): ConnectionProfile[] {
    return this.store.read().profiles;
  }

  private profile(profileId: string): ConnectionProfile {
    const found = this.profiles().find((p) => p.id === profileId);
    if (!found) throw new IrisBoxError('input', IRIS_MESSAGES.noProfile);
    return found;
  }

  private async client(profile: ConnectionProfile): Promise<IrisExClient> {
    const token = (await this.secrets.get(profile.tokenSecret)) ?? '';
    return this.deps.clients.create(
      {
        url: profile.url,
        token,
        ...(profile.tlsFingerprint === undefined
          ? {}
          : { tlsFingerprint: profile.tlsFingerprint }),
      },
      'studio'
    );
  }

  /** 연결해 보고 상태를 만든다. 실패도 상태로 돌려준다 (던지지 않는다) */
  private async summarize(profile: ConnectionProfile): Promise<Summary> {
    const base: Summary = {
      profileId: profile.id,
      name: profile.name,
      kind: profile.kind,
      origin: new URL(profile.url).host,
      state: 'unreachable',
    };
    try {
      const client = await this.client(profile);
      const info = await client.info();
      this.botIds.set(profile.id, info.bot_id);
      const features = this.remember(profile.id, info);
      const summary: Summary = {
        ...base,
        state: 'connected',
        serverName: info.name,
        serverVersion: info.version,
        realtimeMode: info.realtime.mode,
        features,
      };
      const textReply = info.send?.text.status;
      if (textReply === 'ok' || textReply === 'degraded')
        summary.textReply = textReply;
      if (info.member_events) summary.memberEvents = info.member_events.enabled;
      if (/^-?[0-9]{1,20}$/.test(info.bot_id)) summary.botId = info.bot_id;
      try {
        summary.systemEvents = (await client.config()).includeSystemEvents;
      } catch (error) {
        this.log.warn('Iris-EX 설정을 읽지 못했습니다', { error });
      }
      return summary;
    } catch (error) {
      this.log.warn('Iris-EX에 연결하지 못했습니다', {
        profileId: profile.id,
        error,
      });
      return { ...base, state: stateOf(error) };
    }
  }

  async connections(): Promise<MethodOutput<'iris.connections'>> {
    return {
      connections: await Promise.all(
        this.profiles().map((p) => this.summarize(p))
      ),
    };
  }

  /** 접속 정보 파일과 토큰을 바꾸는 일은 한 번에 하나씩 (겹친 저장이 주소와 토큰을 어긋나게 두지 않게) */
  private mutate<T>(work: () => Promise<T>): Promise<T> {
    const run = this.mutating.then(work);
    this.mutating = run.catch(() => {});
    return run;
  }

  saveConnection(
    input: MethodInput<'iris.saveConnection'>
  ): Promise<MethodOutput<'iris.saveConnection'>> {
    return this.mutate(() => this.save(input));
  }

  private async save(
    input: MethodInput<'iris.saveConnection'>
  ): Promise<MethodOutput<'iris.saveConnection'>> {
    const url = normalizeUrl(input.url);
    const existing =
      input.profileId === undefined ? undefined : this.profile(input.profileId);
    const href = urlText(url);
    // 새 토큰이 이름·주소에 들어 있으면 파일에 쓰지 않는다 (상태 파일의 가림 검사는 아직 모르는 토큰을 잡지 못한다)
    if (
      input.token !== undefined &&
      (input.name.includes(input.token) || href.includes(input.token))
    ) {
      throw new IrisBoxError('input', IRIS_MESSAGES.tokenInField);
    }
    // 주소의 호스트·포트·방식이 바뀌면 저장된 토큰을 새 곳으로 보내지 않는다 — 토큰을 다시 받는다
    if (
      existing &&
      input.token === undefined &&
      new URL(existing.url).origin !== url.origin
    ) {
      throw new IrisBoxError('input', IRIS_MESSAGES.tokenForNewOrigin);
    }

    let tlsFingerprint: string | undefined;
    if (input.tlsFingerprint !== undefined) {
      if (url.protocol !== 'https:') {
        throw new IrisBoxError('input', IRIS_MESSAGES.fingerprintOnHttp);
      }
      tlsFingerprint = normalizeFingerprint(input.tlsFingerprint);
    } else if (url.protocol === 'https:') {
      // 같은 주소로 고칠 때는 이미 확인받은 지문을 그대로 쓴다
      tlsFingerprint =
        existing?.url === href ? existing.tlsFingerprint : undefined;
      if (tlsFingerprint === undefined) {
        return {
          saved: false,
          confirmFingerprint: await this.deps.fingerprint(url),
        };
      }
    }

    const all = this.profiles();
    if (!existing && all.length >= MAX_PROFILES) {
      throw new IrisBoxError('input', IRIS_MESSAGES.tooMany);
    }
    const id = existing?.id ?? this.newId();
    const profile: ConnectionProfile = {
      id,
      name: input.name,
      kind: existing?.kind ?? 'remote',
      url: href,
      tokenSecret: tokenSecretOf(id),
      ...(tlsFingerprint === undefined ? {} : { tlsFingerprint }),
    };
    // 프로필을 먼저 쓴다: 상태 파일은 알고 있는 비밀값이 든 값을 거절하므로(짧은 토큰이 주소·이름에 우연히 들어 있는 경우),
    // 토큰을 먼저 두면 그 거절 때 토큰만 남는다. 토큰을 두지 못하면 프로필만 남고, 다시 저장하면 된다.
    this.store.write({
      profiles: existing
        ? all.map((p) => (p.id === id ? profile : p))
        : [...all, profile],
    });
    if (input.token !== undefined) {
      await this.secrets.set(profile.tokenSecret, input.token);
    }
    this.forget(id);
    this.log.info('연결 정보를 저장했습니다', {
      profileId: id,
      origin: url.host,
    });
    return { saved: true, connection: await this.summarize(profile) };
  }

  /**
   * 봇 프로세스에 넘길 접속 정보 (bot 영역의 ConnectionResolver — BotAreaModule 의 connections: { useExisting: IrisService }).
   * 모르는 프로필이면 undefined. 토큰은 봇의 환경 변수로만 가고, 부른 쪽(BotManager)이 가림에 등록한다.
   */
  async connection(
    profileId: string
  ): Promise<
    { url: string; token?: string; tlsFingerprint?: string } | undefined
  > {
    const profile = this.profiles().find((p) => p.id === profileId);
    if (!profile) return undefined;
    const token = await this.secrets.get(profile.tokenSecret);
    return {
      url: profile.url,
      ...(token ? { token } : {}),
      ...(profile.tlsFingerprint === undefined
        ? {}
        : { tlsFingerprint: profile.tlsFingerprint }),
    };
  }

  /**
   * 이 앱이 띄운 인스턴스를 'local' 접속 정보로 둔다 (runtime 영역이 켠 뒤 부른다). 토큰은 SecretStore 로만 간다.
   * 바뀐 것이 없으면 아무것도 쓰지 않는다. 사용자가 바꾼 이름은 그대로 둔다.
   */
  registerLocal(url: string, token: string): Promise<void> {
    return this.mutate(() => this.putLocal(url, token));
  }

  private async putLocal(url: string, token: string): Promise<void> {
    const href = urlText(normalizeUrl(url));
    const all = this.profiles();
    const existing = all.find((p) => p.id === LOCAL_PROFILE_ID);
    const profile: ConnectionProfile = {
      id: LOCAL_PROFILE_ID,
      name: existing?.name ?? LOCAL_PROFILE_NAME,
      kind: 'local',
      url: href,
      tokenSecret: tokenSecretOf(LOCAL_PROFILE_ID),
    };
    if (JSON.stringify(existing) !== JSON.stringify(profile)) {
      if (!existing && all.length >= MAX_PROFILES) {
        throw new IrisBoxError('input', IRIS_MESSAGES.tooMany);
      }
      // saveConnection 과 같은 순서: 프로필 먼저, 토큰은 그 뒤
      this.store.write({
        profiles: existing
          ? all.map((p) => (p.id === LOCAL_PROFILE_ID ? profile : p))
          : [...all, profile],
      });
      this.forget(LOCAL_PROFILE_ID);
    }
    if ((await this.secrets.get(profile.tokenSecret)) !== token) {
      await this.secrets.set(profile.tokenSecret, token);
      this.forget(LOCAL_PROFILE_ID);
    }
    this.log.info('이 컴퓨터의 Iris-EX를 연결 정보로 두었습니다', {
      profileId: LOCAL_PROFILE_ID,
      origin: new URL(href).host,
    });
  }

  private newId(): string {
    const make = this.deps.newId ?? (() => randomUUID().slice(0, 12));
    return make();
  }

  async rooms(profileId: string): Promise<MethodOutput<'iris.rooms'>> {
    const client = await this.client(this.profile(profileId));
    const rooms = await client.rooms(ROOMS_LIMIT);
    return {
      rooms: rooms.flatMap((room) => roomSummary(room) ?? []),
    };
  }

  /**
   * 전체 방 목록의 한 페이지 (Iris-EX 0.3.0 이상). 화면은 hasMore 가 false 가 될 때까지 nextCursor 로 다시 부른다.
   */
  async allRooms(
    input: MethodInput<'iris.allRooms'>
  ): Promise<MethodOutput<'iris.allRooms'>> {
    const client = await this.client(this.profile(input.profileId));
    const allRooms = await this.method(
      input.profileId,
      client,
      'allRooms',
      client.allRooms
    );
    const page = await allRooms({
      limit: input.limit ?? ROOMS_LIMIT,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    return {
      rooms: page.rooms.flatMap((room) => roomSummary(room) ?? []),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
      hasMore: page.hasMore,
    };
  }

  async members(
    profileId: string,
    roomId: string,
    roles = false
  ): Promise<MethodOutput<'iris.members'>> {
    const client = await this.client(this.profile(profileId));
    // 역할을 물었는데 그 기능이 없으면 역할 없는 답을 주지 않고 거절한다 (역할이 없는 방과 구별되지 않게)
    if (roles) await this.require(profileId, client, 'memberRoles');
    const members = await client.members(
      roomId,
      undefined,
      roles ? { roles: true } : undefined
    );
    return {
      members: members.flatMap((member) => memberSummary(member) ?? []),
    };
  }

  /**
   * 닉네임 변경 이벤트 켜기·끄기 (Iris-EX 0.3.0 이상). 그 Iris-EX 에 붙은 모든 봇·클라이언트에 적용된다.
   * 대화 내용이 아닌 설정만 바꾸므로 확인 창은 화면이 띄운다.
   */
  async setMemberEvents(
    profileId: string,
    enable: boolean
  ): Promise<MethodOutput<'iris.setMemberEvents'>> {
    const client = await this.client(this.profile(profileId));
    const setMemberEvents = await this.method(
      profileId,
      client,
      'memberEvents',
      client.setMemberEvents
    );
    const { saved } = await setMemberEvents(enable);
    this.log.info('Iris-EX 닉네임 변경 이벤트 설정을 바꿨습니다', {
      profileId,
      enable,
      saved,
    });
    return { enabled: enable, saved };
  }

  /** Iris-EX 데몬 로그 (0.2.0 이상). 한 줄은 2,000자로 자른다 */
  async daemonLogs(
    input: MethodInput<'iris.daemonLogs'>
  ): Promise<MethodOutput<'iris.daemonLogs'>> {
    const client = await this.client(this.profile(input.profileId));
    const exLogs = await this.method(
      input.profileId,
      client,
      'daemonLogs',
      client.exLogs
    );
    const page = await exLogs({
      limit: input.limit ?? DAEMON_LOGS_LIMIT,
      ...(input.since === undefined ? {} : { since: input.since }),
    });
    const whole = (n: number) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);
    return {
      entries: page.entries.map((entry) => ({
        seq: whole(entry.seq),
        atMs: whole(entry.timeMs),
        level: clip(entry.level, 20),
        message: clip(entry.message, MAX_TEXT_CHARS),
      })),
      next: whole(page.next),
      more: page.more,
      gap: page.gap,
    };
  }

  /** 주소·토큰이 바뀌었거나 지운 프로필: 봇 ID 와 기능을 다시 읽게 한다 (다른 서버의 기능을 쓰지 않게) */
  private forget(profileId: string): void {
    this.botIds.delete(profileId);
    this.servers.delete(profileId);
  }

  /** /ex/info 의 버전으로 판단한 기능을 기억하고 돌려준다 */
  private remember(
    profileId: string,
    info: { name: string; version: string }
  ): IrisExFeature[] {
    const features = irisExFeatures(info);
    this.servers.set(profileId, features);
    return features;
  }

  /** 이 프로필의 Iris-EX 가 쓸 수 있는 기능. 모르면 /ex/info 로 한 번 묻는다 */
  private async features(
    profileId: string,
    client: IrisExClient
  ): Promise<IrisExFeature[]> {
    const known = this.servers.get(profileId);
    if (known) return known;
    const info = await client.info();
    this.botIds.set(profileId, info.bot_id);
    return this.remember(profileId, info);
  }

  /** 그 기능이 없으면 몇 판이 필요한지 알리는 'input' 오류 */
  private async require(
    profileId: string,
    client: IrisExClient,
    feature: IrisExFeature
  ): Promise<void> {
    const features = await this.features(profileId, client);
    if (!features.includes(feature)) throw this.needsVersion(feature);
  }

  /**
   * 그 기능을 쓰는 클라이언트 메서드. 판이 모자라거나 클라이언트에 메서드가 없으면(선택 메서드) 같은 'input' 오류.
   * 메서드는 클라이언트에 묶어 돌려준다.
   */
  private async method<F extends (...args: never[]) => unknown>(
    profileId: string,
    client: IrisExClient,
    feature: IrisExFeature,
    fn: F | undefined
  ): Promise<F> {
    await this.require(profileId, client, feature);
    if (fn === undefined) throw this.needsVersion(feature);
    return fn.bind(client) as F;
  }

  private needsVersion(feature: IrisExFeature): IrisBoxError {
    return new IrisBoxError(
      'input',
      IRIS_MESSAGES.needsVersion(IRIS_EX_FEATURE_SINCE[feature])
    );
  }

  /** 봇 ID. 모르면 /ex/info 로 한 번 묻는다. 실패하면 undefined (mine 은 extension.is_mine 으로만) */
  private async botId(
    profileId: string,
    client: IrisExClient
  ): Promise<string | undefined> {
    const known = this.botIds.get(profileId);
    if (known !== undefined) return known;
    try {
      const info = await client.info();
      this.botIds.set(profileId, info.bot_id);
      this.remember(profileId, info);
      return info.bot_id;
    } catch {
      return undefined;
    }
  }

  async recentMessages(
    input: MethodInput<'iris.recentMessages'>
  ): Promise<MethodOutput<'iris.recentMessages'>> {
    const client = await this.client(this.profile(input.profileId));
    const botId = await this.botId(input.profileId, client);
    const page = await client.messages(input.roomId, {
      limit: input.limit ?? DEFAULT_MESSAGES_LIMIT,
    });
    return {
      messages: page.items.flatMap(
        (frame) => messageSummary(frame, botId) ?? []
      ),
    };
  }

  /** /ws 를 구독한다. 구독이 끊기면(화면이 해지·포트 닫힘) /ws 연결도 닫는다 */
  messages(profileId: string): Observable<EventPayload<'iris.message'>> {
    return new Observable((subscriber) => {
      const abort = new AbortController();
      let close = () => {};
      void (async () => {
        const client = await this.client(this.profile(profileId));
        const botId = await this.botId(profileId, client);
        if (abort.signal.aborted) return;
        const subscription = client.subscribe((frame) => {
          const summary = messageSummary(frame, botId);
          if (summary) subscriber.next(summary);
        }, abort.signal);
        close = () => subscription.close();
        subscription.closed.then(
          () => subscriber.complete(),
          (error: unknown) => {
            this.log.warn(IRIS_MESSAGES.wsClosed, { profileId, error });
            subscriber.error(new IrisBoxError('iris', IRIS_MESSAGES.wsClosed));
          }
        );
      })().catch((error: unknown) => subscriber.error(error));
      return () => {
        abort.abort();
        close();
      };
    });
  }

  /**
   * 시험 전송 (studio.testSend 가 부른다 — WP-09). 허용한 시험 방에, 확인을 받았을 때만 글 하나를 보낸다.
   * "Enqueued" 는 전송 완료가 아니다: /ws 로 봇 자신의 메시지가 돌아오는 것을 confirmMs 동안 기다리고,
   * 못 봤으면 최근 메시지에서 한 번 더 찾는다. delivered 는 그 결과다.
   */
  async sendTest(request: TestSendRequest): Promise<TestSendResult> {
    if (request.confirm !== true) {
      throw new IrisBoxError('denied', IRIS_MESSAGES.notConfirmed);
    }
    if (request.testRoomIds.length > MAX_TEST_ROOMS) {
      throw new IrisBoxError('denied', IRIS_MESSAGES.tooManyTestRooms);
    }
    if (!request.testRoomIds.includes(request.roomId)) {
      throw new IrisBoxError('denied', IRIS_MESSAGES.notTestRoom);
    }
    const length = Array.from(request.text).length;
    if (request.text.trim() === '' || length > MAX_TEST_SEND_CHARS) {
      throw new IrisBoxError('input', IRIS_MESSAGES.badText);
    }
    const client = await this.client(this.profile(request.profileId));
    const botId = (await this.botId(request.profileId, client)) ?? null;
    const echo = { room: request.roomId, text: request.text, botId };
    // Iris-EX 0.2.0 이상: /ws 메아리 대신 Iris-EX 가 DB 에서 확인한 결과(GET /ex/reply/{id})를 묻는다
    const known = this.servers.get(request.profileId);
    const replyStatus = client.replyStatus;
    if (known?.includes('replyStatus') && replyStatus !== undefined) {
      return this.sendWithReceipt(
        client,
        replyStatus.bind(client),
        echo,
        length
      );
    }

    const abort = new AbortController();
    let seen!: () => void;
    const echoed = new Promise<void>((resolve) => (seen = resolve));
    const confirmMs = this.confirmMs;
    // 먼저 /ws 가 열린 뒤에 보낸다 — 열리기 전에 보내면 메아리를 놓친다(시험이 흔들린 원인).
    // 열리지 못하거나 confirmMs 안에 열리지 않으면 그냥 보내고, 아래에서 최근 메시지로 확인한다
    const subscription = client.subscribe((frame) => {
      if (isOwnEcho(frame, echo)) seen();
    }, abort.signal);
    subscription.closed.catch(() => {});
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        (subscription.opened ?? Promise.resolve()).catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, confirmMs);
        }),
      ]);
      clearTimeout(timer);
      // 보내기 바로 전의 마지막 메시지. 최근 메시지에서 다시 찾을 때 이보다 새 것만 본다
      // (같은 글을 전에 보낸 것이나 /ws 를 기다리는 사이 온 것과 헷갈리지 않게)
      const cursor = await this.latestId(client, request.roomId);
      await client.replyText(request.roomId, request.text);
      let delivered = await Promise.race([
        echoed.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), confirmMs);
        }),
      ]);
      if (!delivered) delivered = await this.foundLater(client, echo, cursor);
      this.audit(request.roomId, length, delivered);
      return { delivered };
    } catch (error) {
      this.audit(request.roomId, length, false, 'error');
      throw error;
    } finally {
      clearTimeout(timer);
      abort.abort();
      subscription.close();
    }
  }

  private get confirmMs(): number {
    return this.deps.confirmMs ?? DEFAULT_CONFIRM_MS;
  }

  /**
   * Iris-EX 0.2.0 이상의 시험 전송: 보내고, 받은 ex_request_id 로 결과가 날 때까지(replyWaitMs) 묻는다.
   * ID 를 받지 못했거나 Iris-EX 가 그 ID 를 모르면(다시 시작함) 예전처럼 최근 메시지에서 봇 자신의 메시지를 찾는다.
   */
  private async sendWithReceipt(
    client: IrisExClient,
    replyStatus: NonNullable<IrisExClient['replyStatus']>,
    echo: { room: string; text: string; botId: string | null },
    length: number
  ): Promise<TestSendResult> {
    try {
      const cursor = await this.latestId(client, echo.room);
      const receipt = await client.replyText(echo.room, echo.text);
      const result =
        receipt.exRequestId === undefined
          ? undefined
          : await this.waitReply(replyStatus, receipt.exRequestId);
      if (result === undefined) {
        await sleep(this.confirmMs);
        const delivered = await this.foundLater(client, echo, cursor);
        this.audit(echo.room, length, delivered);
        return { delivered };
      }
      const delivered = result === 'delivered';
      this.audit(echo.room, length, delivered, 'sent', result);
      return { delivered, result };
    } catch (error) {
      this.audit(echo.room, length, false, 'error');
      throw error;
    }
  }

  /**
   * 결과가 pending 이 아니게 될 때까지 묻는다. 끝내 pending 이면 pending, 모르는 ID·읽지 못함은 undefined.
   * 기다리는 시간(replyWaitMs)은 요청에 걸린 시간까지 넣어 실제로 흐른 시간으로 센다
   * (this.clock 은 기록용이라 멈춰 있을 수 있어 performance.now 로). 그 시간에 걸려 끊긴 요청은 pending.
   */
  private async waitReply(
    replyStatus: NonNullable<IrisExClient['replyStatus']>,
    exRequestId: string
  ): Promise<IrisReplyState | undefined> {
    const pollMs = this.deps.replyPollMs ?? DEFAULT_REPLY_POLL_MS;
    const deadline =
      performance.now() + (this.deps.replyWaitMs ?? DEFAULT_REPLY_WAIT_MS);
    for (;;) {
      let status;
      const signal = AbortSignal.timeout(
        Math.max(1, Math.ceil(deadline - performance.now()))
      );
      try {
        status = await replyStatus(exRequestId, signal);
      } catch (error) {
        // 기다리는 시간이 끝나 끊은 것은 결과가 아직 나지 않은 것이다
        if (signal.aborted) return 'pending';
        this.log.warn('Iris-EX의 보낸 결과를 읽지 못했습니다', { error });
        return undefined;
      }
      if (status === null) return undefined;
      if (status.state !== 'pending') return status.state;
      if (performance.now() + pollMs >= deadline) return 'pending';
      await sleep(pollMs);
    }
  }

  /**
   * 방의 가장 새 메시지 ID. 메시지가 없으면 null, 읽지 못하면 undefined (그때는 최근 메시지로 확인하지 않는다).
   */
  private async latestId(
    client: IrisExClient,
    roomId: string
  ): Promise<bigint | null | undefined> {
    try {
      const page = await client.messages(roomId, { limit: 1 });
      const ids = page.items.flatMap((frame) => idOf(frame) ?? []);
      return ids.length === 0 ? null : ids.reduce((a, b) => (b > a ? b : a));
    } catch {
      return undefined;
    }
  }

  /** /ws 로 못 본 메아리를 최근 메시지에서 찾는다. 보내기 전 마지막 메시지보다 새 것만 */
  private async foundLater(
    client: IrisExClient,
    echo: { room: string; text: string; botId: string | null },
    cursor: bigint | null | undefined
  ): Promise<boolean> {
    if (cursor === undefined) return false;
    try {
      const page = await client.messages(echo.room, { limit: 10 });
      return page.items.some((frame: IrisFrame) => {
        const id = idOf(frame);
        return (
          id !== undefined &&
          (cursor === null || id > cursor) &&
          isOwnEcho(frame, echo)
        );
      });
    } catch {
      return false;
    }
  }

  /** logs/sent.log 에 한 줄. 글 내용은 적지 않는다 */
  private audit(
    roomId: string,
    chars: number,
    delivered: boolean,
    result: 'sent' | 'error' = 'sent',
    state?: IrisReplyState
  ): void {
    const line = {
      ts: new Date(this.clock()).toISOString(),
      roomId,
      chars,
      result,
      delivered,
      ...(state === undefined ? {} : { state }),
    };
    try {
      this.files.append(
        join(this.homeDir, 'logs', 'sent.log'),
        `${JSON.stringify(line)}\n`
      );
    } catch (error) {
      // 보낸 결과를 기록하지 못한 것이 보내기 실패로 보이지 않게 — 로그에만 남긴다
      this.log.warn('테스트 전송 기록(sent.log)을 남기지 못했습니다', {
        error,
      });
    }
  }
}

/** 메시지 ID (숫자 글자일 때만) */
function idOf(frame: IrisFrame): bigint | undefined {
  const id = frame.json.id;
  return typeof id === 'string' && /^[0-9]{1,20}$/.test(id)
    ? BigInt(id)
    : undefined;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
