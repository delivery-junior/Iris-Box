// KEY=VALUE 형식의 .env 읽기/쓰기. 따옴표·변수 치환은 지원하지 않는다 (값에 쓰지 않음).
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

export function serializeEnv(env) {
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`잘못된 설정 이름: ${key}`);
    if (/[\r\n]/.test(String(value))) throw new Error(`${key} 값에 줄바꿈을 넣을 수 없습니다`);
  }
  return Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
}
