"""게스트 루트 파일시스템의 apk 설치 기록(lib/apk/db/installed)에서 소스를 내야 할 패키지 목록을 만든다.

    python3 -I vm/qemu/guest-srclist.py <apk-installed 파일> > guest-srclist-<구조>.txt

출력 한 줄: <origin> <판> <aports 커밋> <설치된 패키지들(쉼표)>
- origin: 그 패키지를 만든 aports 의 APKBUILD 이름 (하위 패키지는 origin 하나로 모인다)
- aports 커밋: 그 패키지를 빌드한 aports 커밋 (apk 가 c: 로 기록한다) — 소스는 이 커밋의 APKBUILD 대로 모은다
- 파일이 하나도 없는 패키지(예: linux-firmware-none, alpine-base 같은 메타 패키지)는 배포하는 바이너리가 없으므로 뺀다
"""

import sys


def records(text):
    rec = {}
    for line in text.splitlines():
        if not line.strip():
            if rec:
                yield rec
            rec = {}
            continue
        key, _, value = line.partition(":")
        if key == "R":
            rec["files"] = rec.get("files", 0) + 1
        elif key in ("P", "V", "o", "c"):
            rec[key] = value
    if rec:
        yield rec


def main(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    origins = {}
    for rec in records(text):
        if not rec.get("files"):
            continue
        for key in ("P", "V", "o", "c"):
            if not rec.get(key):
                sys.exit(f"설치 기록에 {key}: 가 없는 패키지: {rec.get('P', '?')}")
        key = (rec["o"], rec["V"], rec["c"])
        origins.setdefault(key, []).append(rec["P"])
    if not origins:
        sys.exit("소스를 낼 패키지가 없습니다 — 설치 기록이 비었나요?")
    for (origin, version, commit), pkgs in sorted(origins.items()):
        print(origin, version, commit, ",".join(sorted(pkgs)))


if __name__ == "__main__":
    main(sys.argv[1])
