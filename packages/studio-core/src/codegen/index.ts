// 코드 생성기 (api/codegen.ts 의 구현). 명세는 docs/STUDIO.md 3장·4장.
// 순수 함수다: 파일을 읽거나 쓰지 않고, 무엇을 써야 하는지만 돌려준다. 쓰기는 ../managed 의 writeManagedFile.
import type { CodeGenerator } from '../api/codegen.ts';
import { generateFeature, generateIndex, sourceHash } from './feature.ts';

export { CodegenError } from './errors.ts';
export {
  INDEX_ID,
  generateFeature,
  generateIndex,
  sourceHash,
} from './feature.ts';
export { hookStub, parseHookRef, type HookRef } from './hooks.ts';
export { commentText, stringLiteral, width } from './text.ts';

/** api/codegen.ts 의 CodeGenerator */
export function createCodeGenerator(): CodeGenerator {
  return { sourceHash, feature: generateFeature, index: generateIndex };
}
export {
  NODE_IRIS_VERSION,
  fillTemplate,
  scaffoldProject,
  type ScaffoldOptions,
} from './scaffold.ts';
