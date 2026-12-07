// 봇 프로세스가 IPC 로 보낸 값(FromBot)을 믿지 않고 모양을 확인한다. 사용자 코드가 process.send 로 무엇이든 보낼 수 있다.
import type {
  CodeCommand,
  RecordedSend,
  SandboxResult,
  TraceStep,
} from '@iris-box/studio-core';

/** 받은 목록·글의 길이 제한 (화면으로 가는 값) */
export const LIMITS = {
  items: 500,
  text: 2000,
  names: 50,
} as const;

const OUTCOMES = ['pass', 'block', 'ran', 'error', 'skipped'] as const;
const SEND_KINDS = ['text', 'image', 'kakaolink'] as const;

type Shape = Record<string, unknown>;

function isObject(value: unknown): value is Shape {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function clipText(text: string, max: number = LIMITS.text): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? clipText(value) : undefined;
}

function strings(value: unknown, max: number = LIMITS.items): string[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.filter((item) => typeof item === 'string');
  return items.slice(0, max).map((item) => clipText(item));
}

function optional<K extends string>(key: K, value: string | undefined) {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

export function codeCommandOf(value: unknown): CodeCommand | null {
  if (!isObject(value)) return null;
  const names = strings(value.names, LIMITS.names);
  const controller = str(value.controller);
  if (names === null || controller === undefined) return null;
  return {
    names,
    controller,
    ...optional('description', str(value.description)),
    ...optional('category', str(value.category)),
  };
}

export function traceStepOf(value: unknown): TraceStep | null {
  if (!isObject(value)) return null;
  const featureId = str(value.featureId);
  const at = str(value.at);
  const outcome = OUTCOMES.find((item) => item === value.outcome);
  if (featureId === undefined || at === undefined || outcome === undefined) {
    return null;
  }
  const ms = value.ms;
  return {
    featureId,
    at,
    outcome,
    ...optional('note', str(value.note)),
    ...(typeof ms === 'number' && Number.isFinite(ms) ? { ms } : {}),
  };
}

function sendOf(value: unknown): RecordedSend | null {
  if (!isObject(value)) return null;
  const kind = SEND_KINDS.find((item) => item === value.kind);
  const roomId = str(value.roomId);
  const body = str(value.body);
  if (kind === undefined || roomId === undefined || body === undefined) {
    return null;
  }
  const card = value.card;
  if (
    isObject(card) &&
    typeof card.templateId === 'number' &&
    Number.isInteger(card.templateId) &&
    isObject(card.args)
  ) {
    const args: Record<string, string> = {};
    for (const [key, item] of Object.entries(card.args).slice(
      0,
      LIMITS.items
    )) {
      if (typeof item === 'string') args[clipText(key, 100)] = clipText(item);
    }
    return { kind, roomId, body, card: { templateId: card.templateId, args } };
  }
  return { kind, roomId, body };
}

function list<T>(value: unknown, of: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, LIMITS.items)
    .map(of)
    .filter((item): item is T => item !== null);
}

/** 샌드박스 결과. 모양이 아니면 null */
export function sandboxResultOf(value: unknown): SandboxResult | null {
  if (!isObject(value)) return null;
  const matched = strings(value.matched);
  if (
    matched === null ||
    !Array.isArray(value.trace) ||
    !Array.isArray(value.sends)
  ) {
    return null;
  }
  return {
    matched,
    trace: list(value.trace, traceStepOf),
    sends: list(value.sends, sendOf),
    codeHandlersRan: value.codeHandlersRan === true,
  };
}

/** FromBot 중에서 백엔드가 쓰는 것 */
export type BotMessage =
  | {
      type: 'ready';
      runtimeVersion: string;
      features: string[];
      codeCommands: CodeCommand[];
    }
  | { type: 'reloaded'; ok: boolean; message?: string }
  | { type: 'sandbox-result'; id: number; result: SandboxResult | null }
  | { type: 'trace'; steps: TraceStep[] }
  | {
      type: 'log';
      level: 'debug' | 'info' | 'warn' | 'error';
      message: string;
    };

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;

/** IPC 로 받은 값 하나. 모르는 것·모양이 틀린 것은 null */
export function botMessageOf(value: unknown): BotMessage | null {
  if (!isObject(value)) return null;
  switch (value.type) {
    case 'ready':
      return {
        type: 'ready',
        runtimeVersion: clipText(str(value.runtimeVersion) ?? '', 40),
        features: strings(value.features) ?? [],
        codeCommands: list(value.codeCommands, codeCommandOf),
      };
    case 'reloaded':
      return {
        type: 'reloaded',
        ok: value.ok === true,
        ...optional('message', str(value.message)),
      };
    case 'sandbox-result':
      return typeof value.id === 'number'
        ? {
            type: 'sandbox-result',
            id: value.id,
            result: sandboxResultOf(value.result),
          }
        : null;
    case 'trace':
      return { type: 'trace', steps: list(value.steps, traceStepOf) };
    case 'log': {
      const level = LEVELS.find((item) => item === value.level);
      const message = str(value.message);
      return level === undefined || message === undefined
        ? null
        : { type: 'log', level, message };
    }
    default:
      return null;
  }
}
