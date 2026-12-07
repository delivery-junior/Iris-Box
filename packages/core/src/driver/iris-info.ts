// 켜진 Iris-EX 에 /ex/info 를 물어 한 줄로 (두 드라이버의 status 가 함께 쓴다). lib/cli.mjs · lib/vm/commands.mjs 의 같은 코드를 모았다.
import type { System } from '../api/system.ts';
import { irisEndpoint } from '../host/paths.ts';
import type { EnvValues } from './config.ts';

export interface IrisInfo {
  reachable: boolean;
  /** 사람이 읽는 한 줄: "Iris-EX 1.2 · 감지 방식 …", "HTTP 401", "응답 없음" */
  text: string;
  version?: string;
  realtimeMode?: string;
}

interface InfoBody {
  name?: unknown;
  version?: unknown;
  realtime?: { mode?: unknown };
}

export async function irisInfo(
  sys: Pick<System, 'fetch'>,
  config: Readonly<EnvValues>
): Promise<IrisInfo> {
  const { host, port } = irisEndpoint(config);
  try {
    const res = await sys.fetch(`http://${host}:${port}/ex/info`, {
      headers: { Authorization: `Bearer ${config.IRIS_TOKEN}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { reachable: true, text: `HTTP ${res.status}` };
    const info = (await res.json()) as InfoBody;
    const mode = info.realtime?.mode;
    return {
      reachable: true,
      text: `${info.name} ${info.version} · 감지 방식 ${mode}`,
      version: typeof info.version === 'string' ? info.version : undefined,
      realtimeMode: typeof mode === 'string' ? mode : undefined,
    };
  } catch {
    // 카카오톡 로그인 전에는 Iris-EX 가 기다리는 중이라 응답이 없다.
    return { reachable: false, text: '응답 없음' };
  }
}
