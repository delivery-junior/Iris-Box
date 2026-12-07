#!/usr/bin/env python3
"""폴더 하나를 재현 가능한 tar.gz 로 묶는다 (vm/qemu/build.sh, vm/guest 묶음).

    python3 -I vm/qemu/pack.py <폴더> <출력.tar.gz>

묶음 안의 맨 위 폴더 이름은 <폴더> 의 이름이다. 순서는 이름순, 주인은 0:0, 시각은 SOURCE_DATE_EPOCH(없으면 0),
권한은 실행 파일 0755 · 나머지 0644 · 폴더 0755 로 고정한다. 앱의 압축 풀기(packages/core/src/artifacts/extract.ts)가
받지 않는 심볼릭·하드 링크와 장치 파일이 있으면 실패한다.
"""
import gzip
import os
import stat
import sys
import tarfile


def main(src: str, out: str) -> None:
    src = os.path.abspath(src)
    top = os.path.basename(src)
    mtime = int(os.environ.get("SOURCE_DATE_EPOCH", "0"))
    entries = []
    for root, dirs, files in os.walk(src):
        dirs.sort()
        for name in sorted(dirs) + sorted(files):
            entries.append(os.path.join(root, name))
    entries.sort(key=lambda p: os.path.relpath(p, src).split(os.sep))

    def info(path: str, arcname: str) -> tarfile.TarInfo:
        st = os.lstat(path)
        ti = tarfile.TarInfo(arcname)
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = ""
        ti.mtime = mtime
        if stat.S_ISDIR(st.st_mode):
            ti.type = tarfile.DIRTYPE
            ti.mode = 0o755
        elif stat.S_ISREG(st.st_mode) and st.st_nlink == 1:
            ti.type = tarfile.REGTYPE
            ti.size = st.st_size
            ti.mode = 0o755 if st.st_mode & 0o111 else 0o644
        else:
            raise SystemExit(f"묶을 수 없는 항목(링크·장치 파일): {path}")
        return ti

    with open(out, "wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=9) as gz:
            with tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as tar:
                tar.addfile(info(src, top))
                for path in entries:
                    arc = "/".join([top] + os.path.relpath(path, src).split(os.sep))
                    ti = info(path, arc)
                    if ti.type == tarfile.REGTYPE:
                        with open(path, "rb") as f:
                            tar.addfile(ti, f)
                    else:
                        tar.addfile(ti)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("사용법: pack.py <폴더> <출력.tar.gz>")
    main(sys.argv[1], sys.argv[2])
