// 로그 가림. 로그 줄이 어디로든(파일, 화면의 로그 탭) 나가기 전에 거친다.
// 가리는 것: 알고 있는 비밀값의 글자 그대로, 그리고 `Bearer …` 모양 (docs/ARCHITECTURE.md "로그").
// 비밀값은 SecretStore 에서 읽거나 쓸 때 자동으로 여기 기억된다 (secrets/remembering.ts).
// 대화 내용은 가리지 않는다 — 비밀값이 아니다. 대화 내용을 백엔드 로그에 적지 않는 것은 각 영역의 몫이다.

export const REDACTED = '***';

const BEARER = /\b(Bearer)\s+[^\s"',;]+/gi;
/** 값 안으로 들어가는 깊이 제한 (순환 참조·아주 깊은 값 때문에 로그가 멈추지 않게) */
const MAX_DEPTH = 6;

export class Redactor {
  private readonly secrets = new Set<string>();
  /** 긴 것부터 바꾼다 (한 비밀값이 다른 비밀값을 품고 있을 때 앞부분만 가려지지 않게) */
  private ordered: string[] = [];

  /** 비밀값 하나를 기억한다. 빈 문자열은 무시한다 */
  remember(value: string): void {
    if (value === '' || this.secrets.has(value)) return;
    this.secrets.add(value);
    // JSON 안에 적히면 따옴표·역슬래시가 이스케이프된 모양이 된다. 그 모양도 함께 가린다
    const escaped = JSON.stringify(value).slice(1, -1);
    if (escaped !== value) this.secrets.add(escaped);
    this.ordered = [...this.secrets].sort((a, b) => b.length - a.length);
  }

  /** 기억한 비밀값의 수 (이스케이프된 모양 포함) */
  get size(): number {
    return this.secrets.size;
  }

  /** 글에 기억한 비밀값이 글자 그대로 들어 있는지 */
  contains(text: string): boolean {
    return this.ordered.some((secret) => text.includes(secret));
  }

  redact(text: string): string {
    let out = text;
    for (const secret of this.ordered) out = out.split(secret).join(REDACTED);
    return out.replace(BEARER, `$1 ${REDACTED}`);
  }

  /**
   * 구조가 있는 값(로그의 fields)을 가린다. 문자열은 redact, 배열·객체는 안으로 들어가고,
   * Error 는 이름·메시지·스택만 남긴다. 함수·심볼은 버린다.
   */
  redactValue(value: unknown, depth = 0): unknown {
    if (typeof value === 'string') return this.redact(value);
    if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null ||
      value === undefined
    ) {
      return value;
    }
    if (typeof value === 'bigint') return value.toString();
    if (typeof value !== 'object') return undefined;
    if (depth >= MAX_DEPTH) return '[…]';
    if (value instanceof Error) {
      return {
        name: this.redact(value.name),
        message: this.redact(value.message),
        stack: value.stack === undefined ? undefined : this.redact(value.stack),
      };
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.redactValue(item, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[this.redact(key)] = this.redactValue(item, depth + 1);
    }
    return out;
  }
}
