// MCP 서버가 연결한 Iris-EX 의 이름·버전·기능을 한 번 읽어 기억한다 (GET /ex/info).
// - 처음 필요할 때 읽는다. get_status 가 이미 읽었으면 그 응답을 그대로 쓴다(seed).
// - /ex/info 가 없으면(404, upstream Iris) 기능이 없는 것으로 기억한다.
// - 그 밖에 읽지 못하면(연결 실패 등) 이번에는 기능이 없는 것으로 보고 이유를 함께 돌려주며, 기억하지 않는다 — 다음 호출에서 다시 읽는다.
// - 서버를 다시 시작하기 전까지 기억한다. Iris-EX 를 올렸으면 MCP 서버도 다시 시작한다(docs/MCP.md "한계").
import type { IrisExFeature } from '../api/iris-ex.ts';
import type { IrisClient } from '../iris/client.ts';
import { IrisError } from '../iris/errors.ts';
import { irisExFeatures } from '../iris/features.ts';

export interface ServerFeatures {
  name: string | null;
  version: string | null;
  features: IrisExFeature[];
  /** /ex/info 를 읽지 못했으면 그 이유 (이때는 기억하지 않는다) */
  error?: string;
}

export interface FeatureProbe {
  get(signal: AbortSignal): Promise<ServerFeatures>;
  /** 이미 읽은 /ex/info 응답으로 기억해 둔다 */
  seed(info: unknown): ServerFeatures;
}

const textOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v !== '' ? v : null;

function fromInfo(info: unknown): ServerFeatures {
  const r = (typeof info === 'object' && info !== null ? info : {}) as {
    name?: unknown;
    version?: unknown;
  };
  const name = textOrNull(r.name);
  const version = textOrNull(r.version);
  return {
    name,
    version,
    features:
      name === null || version === null
        ? []
        : irisExFeatures({ name, version }),
  };
}

const NONE: ServerFeatures = { name: null, version: null, features: [] };
const UPSTREAM: ServerFeatures = {
  name: 'Iris (/ex/info 없음)',
  version: null,
  features: [],
};

export function createFeatureProbe(iris: IrisClient): FeatureProbe {
  let known: ServerFeatures | null = null;
  return {
    seed(info) {
      known = fromInfo(info);
      return known;
    },
    async get(signal) {
      if (known) return known;
      try {
        return this.seed(await iris.get('/ex/info', undefined, signal));
      } catch (e) {
        if (!(e instanceof IrisError)) throw e;
        // /ex/info 가 없다(404) = Iris-EX 가 아닌 upstream Iris. 확실한 답이므로 기억한다
        if (e.status === 404) {
          known = UPSTREAM;
          return known;
        }
        return { ...NONE, error: e.message };
      }
    },
  };
}

/** "Iris-EX 0.3.0 이상이 필요합니다 (연결된 버전: Iris-EX 0.2.0)" */
export function needsVersion(since: string, known: ServerFeatures): string {
  const connected =
    known.name === null
      ? '확인 불가'
      : `${known.name}${known.version === null ? '' : ` ${known.version}`}`;
  return `Iris-EX ${since} 이상이 필요합니다 (연결된 버전: ${connected})`;
}
