// 저장소 안의 패키지 이름(@iris-box/<이름>[/<하위 경로>])을 그 패키지의 TypeScript 원본 주소로 바꾼다.
// bin/iris-box.mjs 가 node_modules 없이(npm ci 전에도) 원본을 실행하려고 쓴다. 패키지는 packages/ 또는 apps/ 아래
// 같은 이름의 폴더에 있고, package.json 의 exports 가운데 @iris-box/source 조건이 원본을 가리킨다.
import { existsSync, readFileSync } from 'node:fs';

const OURS = /^@iris-box\/([a-z0-9-]+)(\/.+)?$/;

/** 원본 파일 주소(file:). 저장소에 없는 이름·내보내지 않은 하위 경로면 null */
export function sourceOf(specifier, root) {
  const match = OURS.exec(specifier);
  if (!match) return null;
  for (const dir of ['packages', 'apps']) {
    const pkg = new URL(`${dir}/${match[1]}/`, root);
    const manifest = new URL('package.json', pkg);
    if (!existsSync(manifest)) continue;
    const entry = JSON.parse(readFileSync(manifest, 'utf8')).exports?.[`.${match[2] ?? ''}`];
    const target = typeof entry === 'object' && entry !== null ? entry['@iris-box/source'] : undefined;
    return typeof target === 'string' ? new URL(target, pkg).href : null;
  }
  return null;
}
