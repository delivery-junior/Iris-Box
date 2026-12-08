// APK 안의 AndroidManifest.xml(안드로이드 바이너리 XML)에서 맨 위 <manifest> 의 값만 읽는다 — aapt 없이.
// 형식: frameworks/base/libs/androidfw/include/androidfw/ResourceTypes.h 의 ResChunk_header · ResStringPool · ResXMLTree.
// 읽는 것: package, versionCode, versionName, split (분할 APK 이름). 다른 요소와 속성은 보지 않는다.

/** <manifest> 에서 읽은 값 */
export interface ApkManifest {
  package: string;
  /** 없으면 0 */
  versionCode: number;
  /** 없거나 리소스 참조(@string/…)면 빈 글자 */
  versionName: string;
  /** 분할 APK 이름 (예: config.arm64_v8a). 기본 APK 는 빈 글자 */
  split: string;
}

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const UTF8_FLAG = 0x100;
const NO_INDEX = 0xffffffff;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
/** android:versionCode · android:versionName 의 리소스 ID (이름이 지워진 APK 도 이것으로 찾는다) */
const VERSION_CODE_ID = 0x0101021b;
const VERSION_NAME_ID = 0x0101021c;

export class ManifestError extends Error {
  constructor(why: string) {
    super(`AndroidManifest.xml을 읽을 수 없습니다: ${why}`);
    this.name = 'ManifestError';
  }
}

const bad = (why: string): never => {
  throw new ManifestError(why);
};

function u16(b: Buffer, at: number): number {
  if (at + 2 > b.length) bad('잘린 파일');
  return b.readUInt16LE(at);
}

function u32(b: Buffer, at: number): number {
  if (at + 4 > b.length) bad('잘린 파일');
  return b.readUInt32LE(at);
}

/** UTF-8 풀의 길이 (1~2바이트) */
function len8(b: Buffer, at: number): [number, number] {
  const first = b[at] as number;
  return first & 0x80
    ? [((first & 0x7f) << 8) | (b[at + 1] as number), 2]
    : [first, 1];
}

/** UTF-16 풀의 길이 (2~4바이트) */
function len16(b: Buffer, at: number): [number, number] {
  const first = u16(b, at);
  return first & 0x8000
    ? [((first & 0x7fff) << 16) | u16(b, at + 2), 4]
    : [first, 2];
}

function stringPool(b: Buffer, start: number): string[] {
  const count = u32(b, start + 8);
  const flags = u32(b, start + 16);
  const stringsStart = start + u32(b, start + 20);
  const headerSize = u16(b, start + 2);
  const end = start + u32(b, start + 4);
  if (end > b.length) bad('문자열 표가 파일 밖으로 나갑니다');
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    let at = stringsStart + u32(b, start + headerSize + i * 4);
    if (at >= end) bad('문자열이 표 밖으로 나갑니다');
    if (flags & UTF8_FLAG) {
      at += len8(b, at)[1]; // UTF-16 길이 (쓰지 않는다)
      const [bytes, skip] = len8(b, at);
      at += skip;
      if (at + bytes > end) bad('문자열이 표 밖으로 나갑니다');
      out.push(b.toString('utf8', at, at + bytes));
    } else {
      const [chars, skip] = len16(b, at);
      at += skip;
      if (at + chars * 2 > end) bad('문자열이 표 밖으로 나갑니다');
      out.push(b.toString('utf16le', at, at + chars * 2));
    }
  }
  return out;
}

/** 바이너리 AndroidManifest.xml 에서 <manifest> 의 값을 읽는다. 읽을 수 없으면 ManifestError */
export function parseManifest(b: Buffer): ApkManifest {
  if (u16(b, 0) !== RES_XML_TYPE) bad('바이너리 XML이 아닙니다');
  let strings: string[] = [];
  let ids: number[] = [];
  let at = u16(b, 2);
  while (at < b.length) {
    const type = u16(b, at);
    const size = u32(b, at + 4);
    if (size < 8) bad('조각 크기가 올바르지 않습니다');
    if (type === RES_STRING_POOL_TYPE) strings = stringPool(b, at);
    else if (type === RES_XML_RESOURCE_MAP_TYPE) {
      ids = [];
      for (let p = at + 8; p < at + size; p += 4) ids.push(u32(b, p));
    } else if (type === RES_XML_START_ELEMENT_TYPE) {
      return manifestElement(b, at, strings, ids);
    }
    at += size;
  }
  return bad('<manifest> 요소가 없습니다');
}

function manifestElement(
  b: Buffer,
  at: number,
  strings: readonly string[],
  ids: readonly number[]
): ApkManifest {
  const ext = at + u16(b, at + 2);
  const str = (index: number): string =>
    index === NO_INDEX ? '' : (strings[index] ?? bad('없는 문자열 번호'));
  if (str(u32(b, ext + 4)) !== 'manifest')
    bad('맨 위 요소가 <manifest>가 아닙니다');
  const attrStart = u16(b, ext + 8);
  const attrSize = u16(b, ext + 10);
  const attrCount = u16(b, ext + 12);
  const found: ApkManifest = {
    package: '',
    versionCode: 0,
    versionName: '',
    split: '',
  };
  for (let i = 0; i < attrCount; i += 1) {
    const a = ext + attrStart + i * attrSize;
    const nameIndex = u32(b, a + 4);
    const raw = u32(b, a + 8);
    const dataType = b[a + 15] as number;
    const data = u32(b, a + 16);
    const id = ids[nameIndex];
    const name = str(nameIndex);
    const text =
      raw !== NO_INDEX
        ? str(raw)
        : dataType === TYPE_STRING
          ? str(data)
          : undefined;
    if (name === 'package' && text !== undefined) found.package = text;
    else if (name === 'split' && text !== undefined) found.split = text;
    else if (id === VERSION_CODE_ID || name === 'versionCode') {
      if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX)
        found.versionCode = data;
      else if (text !== undefined && /^\d+$/.test(text))
        found.versionCode = Number(text);
    } else if (
      (id === VERSION_NAME_ID || name === 'versionName') &&
      text !== undefined
    )
      found.versionName = text;
  }
  if (found.package === '') bad('패키지 이름이 없습니다');
  return found;
}
