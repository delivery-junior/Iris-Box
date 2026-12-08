// 카카오톡 설치 테스트용 가짜 APK·묶음. 진짜 APK(제3자 파일)는 저장소에 넣지 않으므로, AndroidManifest.xml(바이너리 XML)과
// zip 을 여기서 직접 만든다. 만드는 것은 core 의 driver/kakao 가 읽는 부분(맨 위 <manifest> 와 그 속성)뿐이다.
import { crc32, deflateRawSync } from 'node:zlib';

/** <manifest> 의 속성 하나. 값이 글자면 문자열, 숫자면 정수(TYPE_INT_DEC) */
export interface ManifestAttr {
  name: string;
  value: string | number;
  /** 리소스 ID (android:versionCode 는 0x0101021b). 주면 리소스 표에 넣는다 */
  id?: number;
  /** 글자 값을 rawValue 없이 TYPE_STRING 으로만 */
  typedOnly?: boolean;
}

export interface AxmlOptions {
  /** 문자열 표를 UTF-8 로 (기본 UTF-16) */
  utf8?: boolean;
  /** 맨 위 요소 이름 (기본 manifest) */
  element?: string;
}

const NO_INDEX = 0xffffffff;
const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}

const pad4 = (b: Buffer): Buffer =>
  Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);

function encodeString(text: string, utf8: boolean): Buffer {
  if (utf8) {
    const bytes = Buffer.from(text, 'utf8');
    // 길이가 0x7f 를 넘으면 두 바이트로 적는다
    const len = (n: number) =>
      n > 0x7f ? Buffer.from([0x80 | (n >> 8), n & 0xff]) : Buffer.from([n]);
    return Buffer.concat([
      len(text.length),
      len(bytes.length),
      bytes,
      Buffer.from([0]),
    ]);
  }
  const chars = Buffer.from(text, 'utf16le');
  const n = text.length;
  const len =
    n > 0x7fff
      ? Buffer.concat([u16(0x8000 | (n >> 16)), u16(n & 0xffff)])
      : u16(n);
  return Buffer.concat([len, chars, u16(0)]);
}

function stringPool(strings: readonly string[], utf8: boolean): Buffer {
  const data: Buffer[] = [];
  const offsets: Buffer[] = [];
  let at = 0;
  for (const s of strings) {
    const encoded = encodeString(s, utf8);
    offsets.push(u32(at));
    data.push(encoded);
    at += encoded.length;
  }
  const body = pad4(Buffer.concat(data));
  const headerSize = 28;
  const stringsStart = headerSize + 4 * strings.length;
  const size = stringsStart + body.length;
  return Buffer.concat([
    u16(0x0001),
    u16(headerSize),
    u32(size),
    u32(strings.length),
    u32(0),
    u32(utf8 ? 0x100 : 0),
    u32(stringsStart),
    u32(0),
    ...offsets,
    body,
  ]);
}

/** 바이너리 AndroidManifest.xml. 맨 위 요소 하나와 그 속성만 */
export function axml(
  attrs: readonly ManifestAttr[],
  options: AxmlOptions = {}
): Buffer {
  // 리소스 ID 가 있는 속성 이름을 앞에 둔다 (리소스 표는 문자열 번호 순서와 짝을 이룬다)
  const withId = attrs.filter((a) => a.id !== undefined);
  const strings: string[] = withId.map((a) => a.name);
  const index = (s: string): number => {
    const found = strings.indexOf(s);
    if (found !== -1) return found;
    strings.push(s);
    return strings.length - 1;
  };
  const resourceMap = Buffer.concat([
    u16(0x0180),
    u16(8),
    u32(8 + 4 * withId.length),
    ...withId.map((a) => u32(a.id as number)),
  ]);
  const ns = index(ANDROID_NS);
  const encoded = attrs.map((a) => {
    const name = index(a.name);
    const nsIndex = a.id !== undefined ? ns : NO_INDEX;
    if (typeof a.value === 'number')
      return Buffer.concat([
        u32(nsIndex),
        u32(name),
        u32(NO_INDEX),
        u16(8),
        Buffer.from([0, 0x10]),
        u32(a.value),
      ]);
    const value = index(a.value);
    return Buffer.concat([
      u32(nsIndex),
      u32(name),
      u32(a.typedOnly ? NO_INDEX : value),
      u16(8),
      Buffer.from([0, 0x03]),
      u32(value),
    ]);
  });
  const elementName = index(options.element ?? 'manifest');
  const element = Buffer.concat([
    u16(0x0102),
    u16(16),
    u32(16 + 20 + 20 * attrs.length),
    u32(1),
    u32(NO_INDEX),
    u32(NO_INDEX),
    u32(elementName),
    u16(20),
    u16(20),
    u16(attrs.length),
    u16(0),
    u16(0),
    u16(0),
    ...encoded,
  ]);
  // 안드로이드 aapt 처럼 요소 앞에 이름공간 시작 조각을 둔다 (읽는 쪽은 건너뛴다)
  const namespace = Buffer.concat([
    u16(0x0100),
    u16(16),
    u32(24),
    u32(1),
    u32(NO_INDEX),
    u32(index('android')),
    u32(ns),
  ]);
  const body = Buffer.concat([
    stringPool(strings, options.utf8 === true),
    resourceMap,
    namespace,
    element,
  ]);
  return Buffer.concat([u16(0x0003), u16(8), u32(8 + body.length), body]);
}

export interface FakeManifest {
  package: string;
  versionCode?: number;
  versionName?: string;
  /** 분할 APK 이름 (예: config.arm64_v8a) */
  split?: string;
}

/** 보통의 APK 처럼: package · split 은 이름으로, versionCode · versionName 은 android: 리소스 ID 와 함께 */
export function manifestAttrs(m: FakeManifest): ManifestAttr[] {
  const attrs: ManifestAttr[] = [{ name: 'package', value: m.package }];
  if (m.versionCode !== undefined)
    attrs.push({ name: 'versionCode', id: 0x0101021b, value: m.versionCode });
  if (m.versionName !== undefined)
    attrs.push({ name: 'versionName', id: 0x0101021c, value: m.versionName });
  if (m.split !== undefined) attrs.push({ name: 'split', value: m.split });
  return attrs;
}

export interface ZipItem {
  name: string;
  data: Buffer | string;
  /** 0 저장, 8 deflate (기본) */
  method?: 0 | 8;
  /** 일반 목적 비트 (1 = 암호화) */
  flags?: number;
}

/** zip 파일 내용 (zip64·주석 없음) */
export function zipOf(items: readonly ZipItem[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const data = Buffer.from(item.data);
    const method = item.method ?? 8;
    const body = method === 8 ? deflateRawSync(data) : data;
    const name = Buffer.from(item.name, 'utf8');
    const flags = (item.flags ?? 0) | 0x800;
    const common = Buffer.concat([
      u16(20),
      u16(flags),
      u16(method),
      u32(0),
      u32(crc32(data)),
      u32(body.length),
      u32(data.length),
      u16(name.length),
      u16(0),
    ]);
    const local = Buffer.concat([u32(0x04034b50), common, name, body]);
    centrals.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(0x0314),
        common,
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ])
    );
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(items.length),
    u16(items.length),
    u32(cd.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, cd, eocd]);
}

/** AndroidManifest.xml 하나와 dex 자리 하나가 든 가짜 APK */
export function fakeApk(m: FakeManifest): Buffer {
  return zipOf([
    { name: 'AndroidManifest.xml', data: axml(manifestAttrs(m)) },
    { name: 'classes.dex', data: `dex ${m.package} ${m.split ?? ''}` },
  ]);
}

/** 카카오톡 가짜 APK (기본 APK 또는 분할) */
export function fakeKakaoApk(
  versionCode = 11_040_200,
  versionName = '11.4.2',
  split?: string
): Buffer {
  return fakeApk({
    package: 'com.kakao.talk',
    versionCode,
    versionName,
    split,
  });
}
