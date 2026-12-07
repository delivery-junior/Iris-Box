// 아주 작은 tar(ustar) 만들기. vm 드라이버가 게스트에 넘길 파일(설정, 토큰, Iris-EX)을 묶는 데만 쓴다. lib/vm/tar.mjs 를 옮겼다.
// 묶은 것을 읽기 전용 디스크로 붙이면 게스트가 `tar -xf /dev/vdX` 로 푼다 — ISO·FAT 이미지를 만드는 도구가 필요 없다.
const BLOCK = 512;

function field(header: Buffer, offset: number, length: number, text: string) {
  header.write(text, offset, length, 'utf8');
}

const octal = (value: number, length: number) =>
  value.toString(8).padStart(length - 1, '0') + '\0';

export interface TarEntry {
  /** 일반 파일만. 이름은 100바이트 이하, 영문·숫자와 . _ - 만 */
  name: string;
  data: Buffer | string;
  mode?: number;
}

/** 512 바이트 단위로 맞춘 tar. 끝에 빈 블록 두 개가 있어 뒤에 0 이 더 붙어도 된다. */
export function tarArchive(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data, 'utf8');
    if (
      Buffer.byteLength(entry.name) > 100 ||
      !/^[A-Za-z0-9._-]+$/.test(entry.name)
    ) {
      throw new Error(`tar 에 넣을 수 없는 파일 이름: ${entry.name}`);
    }
    const header = Buffer.alloc(BLOCK);
    field(header, 0, 100, entry.name);
    field(header, 100, 8, octal(entry.mode ?? 0o644, 8));
    field(header, 108, 8, octal(0, 8)); // uid
    field(header, 116, 8, octal(0, 8)); // gid
    field(header, 124, 12, octal(data.length, 12));
    field(header, 136, 12, octal(0, 12)); // mtime: 내용이 같으면 결과도 같게 0 으로 둔다
    header.fill(' ', 148, 156); // 체크섬 자리는 공백으로 두고 계산한다
    field(header, 156, 1, '0'); // 일반 파일
    field(header, 257, 6, 'ustar\0');
    field(header, 263, 2, '00');
    let sum = 0;
    for (const byte of header) sum += byte;
    field(header, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');
    parts.push(
      header,
      data,
      Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK)
    );
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}
