// KEY=VALUE 형식의 .env 읽기/쓰기. 따옴표·변수 치환은 지원하지 않는다 (값에 쓰지 않음). lib/envfile.mjs 를 옮겼다.

/** ~/.iris-box/.env 를 읽은 것. 키는 ENV_KEYS 와 드라이버 설정(IRIS_BOX_DRIVER, IRIS_BOX_VM_*) */
export type EnvValues = Record<string, string>;

export function parseEnv(text: string): EnvValues {
  const out: EnvValues = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

export function serializeEnv(env: Readonly<Record<string, string>>): string {
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key))
      throw new Error(`잘못된 설정 이름: ${key}`);
    if (/[\r\n]/.test(String(value)))
      throw new Error(`${key} 값에는 줄바꿈을 포함할 수 없습니다`);
  }
  return (
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n'
  );
}
