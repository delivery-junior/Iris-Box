// 이 컴퓨터에 여는 포트(Iris-EX, Windows 의 VM 제어 채널)를 켜기 전에 확인하고, 앱이 고른 포트면 빈 것으로 바꾼다.
//
// 포트는 둘 중 하나다.
//   - 앱이 고른 포트: 설정에 값이 없거나, 앱이 골라 적은 것(IRIS_BOX_AUTO_PORTS 에 이름이 있음). 처음 켤 때 운영체제에
//     빈 포트를 받아(0 번에 열기) 설정 파일에 적고, 다음부터 그 번호를 쓴다. 켤 때 그 번호를 다른 프로그램이 쓰고 있으면
//     새 빈 포트를 받아 다시 적는다 — 접속 주소·Studio 봇·상태 확인은 모두 설정 파일에서 포트를 읽으므로 함께 따라간다.
//   - 사용자가 정한 포트: 그 밖의 값 (`iris-box init --port <번호>`, 설정 파일을 직접 고침). 바꾸지 않고, 쓰고 있으면 알려 주고 멈춘다.
// 예전 판(rc.2 까지)은 설정을 만들 때 IRIS_BOX_PORT=3000 을 스스로 적었다. 이 목록 키가 아직 없는 설정의 3000 은 앱이 고른 것으로 본다.
import net from 'node:net';
import { envFileOf, fail, setConfigValue, type EnvValues } from './config.ts';
import { freeLoopbackPort } from './loopback.ts';

/** 앱이 골라 설정 파일에 적은 포트 설정의 이름들 (쉼표로 구분) */
export const AUTO_PORTS_KEY = 'IRIS_BOX_AUTO_PORTS';

/** 예전 판이 설정을 만들 때 스스로 적던 Iris-EX 포트 */
const LEGACY_IRIS_PORT = '3000';

/** 빈 포트를 받다가 이만큼 연달아 쓸 수 없으면 멈춘다 (다른 프로그램이 바로 가져가는 경우) */
const PICK_TRIES = 20;

/** 열려다 이 까닭으로 실패하면 "쓸 수 없는 포트"로 본다: 다른 프로그램이 쓰고 있음 · 열 권한이 없음 */
const BUSY_CODES = new Set(['EADDRINUSE', 'EACCES']);

/** 확인할 포트 하나 */
export interface HostPort {
  /** 설정 파일의 키 (예: IRIS_BOX_PORT) */
  key: string;
  /** 사람이 읽을 이름 (예: Iris-EX) */
  label: string;
  /** 어느 주소에 여는가 */
  bind: string;
  /** 설정에 값이 없을 때 읽는 번호 — 예전 판의 고정 값. 이미 켜진 VM 을 찾을 때만 쓴다 */
  fallback: number;
}

/** 포트를 알아보는 방법 (테스트에서 가짜로 바꾼다) */
export interface PortProbe {
  /** host 의 그 포트에 지금 열 수 있는가 */
  isFree(host: string, port: number): Promise<boolean>;
  /** 운영체제가 고른 127.0.0.1 의 빈 포트 */
  freePort(): Promise<number>;
}

/**
 * host 의 그 포트에 지금 열 수 있는가. 잠깐 열었다 바로 닫는다 — QEMU 의 포트 전달·docker 의 포트 공개가 여는 방식과 같다.
 * 다른 프로그램이 쓰고 있거나(EADDRINUSE) 열 권한이 없으면(EACCES) false. 그 밖의 실패(이 컴퓨터에 없는 주소 등)는 reject
 */
export function canListen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (BUSY_CODES.has(String(error.code))) resolve(false);
      else reject(error);
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

export const realPortProbe: PortProbe = {
  isFree: canListen,
  freePort: freeLoopbackPort,
};

const autoKeys = (config: Readonly<EnvValues>): string[] =>
  (config[AUTO_PORTS_KEY] ?? '').split(',').filter(Boolean);

/** 앱이 고른 포트인가 (설정에 없음 · 앱이 적은 것 · 예전 판이 스스로 적은 3000) */
export function isAutoPort(config: Readonly<EnvValues>, key: string): boolean {
  const value = config[key];
  if (!value) return true;
  if (autoKeys(config).includes(key)) return true;
  return (
    key === 'IRIS_BOX_PORT' &&
    value === LEGACY_IRIS_PORT &&
    !(AUTO_PORTS_KEY in config)
  );
}

/** 설정의 포트 번호. 값이 없으면 fallback. 1~65535 가 아니면 IrisBoxError('config') */
export function portOf(config: Readonly<EnvValues>, spec: HostPort): number {
  const value = Number(config[spec.key] || spec.fallback);
  if (!Number.isInteger(value) || value < 1 || value > 65535)
    fail(`${spec.key}은(는) 1~65535 사이의 포트 번호여야 합니다.`, 'config');
  return value;
}

/** 사용자가 정한 포트를 다른 프로그램이 쓰고 있을 때의 안내 */
export function portBusyText(
  spec: Pick<HostPort, 'key' | 'label'>,
  port: number,
  envFile: string,
  surface: 'cli' | 'app'
): string {
  const how =
    surface === 'cli' && spec.key === 'IRIS_BOX_PORT'
      ? '`iris-box init --port auto`로 빈 포트를 자동으로 선택하게 하거나, `iris-box init --port <다른 번호>`로 변경하세요.'
      : `설정 파일 ${envFile}에서 ${spec.key} 줄을 삭제하면 빈 포트를 자동으로 선택합니다 (다른 번호를 입력해도 됩니다).`;
  return `포트 ${port}(${spec.label})를 이 컴퓨터의 다른 프로그램이 사용 중이어서 시작할 수 없습니다. 직접 지정한 번호라 변경하지 않았습니다. 그 프로그램을 종료하거나, ${how}`;
}

/** 점검(doctor)에 보일 포트 하나의 상태 */
export interface PortState {
  spec: HostPort;
  /** 설정에 적힌 번호. 아직 고르지 않았으면 undefined */
  port: number | undefined;
  auto: boolean;
  /** 지금 열 수 있는가 (번호가 없으면 true) */
  free: boolean;
}

export async function portStates(
  config: Readonly<EnvValues>,
  specs: readonly HostPort[],
  probe: PortProbe
): Promise<PortState[]> {
  const out: PortState[] = [];
  for (const spec of specs) {
    const port = config[spec.key] ? portOf(config, spec) : undefined;
    out.push({
      spec,
      port,
      auto: isAutoPort(config, spec.key),
      free: port === undefined || (await probe.isFree(spec.bind, port)),
    });
  }
  return out;
}

/** 점검 한 줄의 글. running: 우리 안드로이드가 켜져 있어 그 포트를 우리가 쓰고 있음 */
export function portDetail(
  state: PortState,
  running: boolean,
  envFile: string,
  surface: 'cli' | 'app'
): { level: 'ok' | 'warn'; detail: string } {
  const { spec, port, auto, free } = state;
  if (port === undefined)
    return {
      level: 'ok',
      detail: `처음 시작할 때 ${spec.bind}의 빈 포트를 선택해 설정에 저장합니다.`,
    };
  const at = `${spec.bind}:${port}`;
  if (free || running)
    return {
      level: 'ok',
      detail: `${at}${auto ? ' (자동 선택된 포트)' : ''}`,
    };
  if (auto)
    return {
      level: 'ok',
      detail: `${at}를 현재 다른 프로그램이 사용 중이어서 시작할 때 빈 포트로 변경합니다 (설정에 저장하며 접속 주소도 함께 바뀝니다).`,
    };
  return {
    level: 'warn',
    detail: portBusyText(spec, port, envFile, surface),
  };
}

/** 켜기 전 확인에서 바꾼 포트 */
export interface PortChange {
  key: string;
  label: string;
  bind: string;
  from: number | undefined;
  to: number;
}

/**
 * 켜기 직전에 부른다 (우리 안드로이드가 꺼져 있을 때만). 포트마다: 설정의 번호가 비어 있으면 그대로 두고, 앱이 고른 포트가
 * 비어 있지 않거나 아직 없으면 빈 포트를 받아 설정 파일에 적는다. 사용자가 정한 포트를 쓰고 있으면 IrisBoxError('config').
 * 바뀐 값을 넣은 설정(토큰 등 파일 밖의 값은 그대로)과 바꾼 것들을 돌려준다.
 */
export async function ensureHostPorts(
  home: string,
  config: Readonly<EnvValues>,
  specs: readonly HostPort[],
  probe: PortProbe,
  surface: 'cli' | 'app'
): Promise<{ config: EnvValues; changes: PortChange[] }> {
  const next: EnvValues = { ...config };
  const changes: PortChange[] = [];
  const taken = new Set<number>();
  const autos = new Set(autoKeys(next));
  for (const spec of specs) {
    const auto = isAutoPort(next, spec.key);
    // 앱이 고른 포트는 목록에 남긴다 — 예전 판의 3000 이 목록이 생긴 뒤에 "직접 정한 값"으로 바뀌지 않게
    if (auto) autos.add(spec.key);
    const current = next[spec.key] ? portOf(next, spec) : undefined;
    if (
      current !== undefined &&
      !taken.has(current) &&
      (await probe.isFree(spec.bind, current))
    ) {
      taken.add(current);
      continue;
    }
    if (!auto)
      fail(
        portBusyText(spec, current as number, envFileOf(home), surface),
        'config'
      );
    let picked: number | undefined;
    for (let i = 0; i < PICK_TRIES && picked === undefined; i++) {
      const candidate = await probe.freePort();
      if (!taken.has(candidate) && (await probe.isFree(spec.bind, candidate)))
        picked = candidate;
    }
    if (picked === undefined)
      fail(
        `${spec.label}에 사용할 빈 포트를 찾지 못했습니다. 잠시 후 다시 시작해 보세요.`
      );
    taken.add(picked);
    next[spec.key] = String(picked);
    setConfigValue(home, spec.key, next[spec.key]);
    changes.push({
      key: spec.key,
      label: spec.label,
      bind: spec.bind,
      from: current,
      to: picked,
    });
  }
  const list = [...autos].filter((key) => next[key]).join(',');
  if (list && list !== (config[AUTO_PORTS_KEY] ?? '')) {
    next[AUTO_PORTS_KEY] = list;
    setConfigValue(home, AUTO_PORTS_KEY, list);
  }
  return { config: next, changes };
}

/** 바꾼 포트를 사람이 읽을 한 줄로 */
export function portChangeText(change: PortChange): string {
  return change.from === undefined
    ? `${change.label} 포트로 ${change.bind}:${change.to}를 선택했습니다.`
    : `포트 ${change.from}(${change.label})를 다른 프로그램이 사용 중이어서 ${change.to}로 변경했습니다.`;
}

/**
 * 사용자가 포트를 정한다 (`iris-box init --port`). 번호를 주면 그 값을 "직접 정한 포트"로 적고, undefined 면 그 줄을 지워
 * 다음 켜기에서 빈 포트를 고르게 한다. 어느 쪽이든 앱이 고른 목록에서는 뺀다
 */
export function setUserPort(
  home: string,
  key: string,
  port: number | undefined
): EnvValues {
  const env = setConfigValue(
    home,
    key,
    port === undefined ? undefined : String(port)
  );
  // 목록이 비어도 키는 남긴다 — 키가 없는 설정의 3000 은 예전 판이 적은 것으로 보기 때문이다
  return setConfigValue(
    home,
    AUTO_PORTS_KEY,
    autoKeys(env)
      .filter((k) => k !== key)
      .join(',')
  );
}
