/** 코드를 만들 수 없는 이유를 화면에 그대로 보여 줄 한국어 문장으로 담는다 */
export class CodegenError extends Error {
  override readonly name = 'CodegenError';
}
