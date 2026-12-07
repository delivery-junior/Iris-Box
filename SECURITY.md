# 보안 정책

> Iris-Box 는 **시제품 단계**입니다. 데스크톱 앱의 시험판(`app-v0.0.1-rc.N`)은 아직 공개하지 않았고, 카카오톡으로는 동작을 확인하지 않았으므로 운영에 쓰지 마세요.

## 지원 버전

공개한 앱 릴리스가 아직 없습니다(시험판은 초안). 보안 수정은 `main` 브랜치에만 합니다. 첫 공개 릴리스 뒤에는 최신 버전에만 제공합니다.

## 취약점 제보

공개 이슈에 올리지 마세요. GitHub 저장소의
[Security → Report a vulnerability](https://github.com/delivery-junior/Iris-Box/security/advisories/new)
(비공개 보안 권고)로 알려 주세요. 제보 내용은 메인테이너에게만 보이며, 공개 전까지 비공개로 유지됩니다.
영향을 받는 커밋(또는 버전), 재현 방법, 예상 영향을 적어 주시면 됩니다. 한국어·영어 모두 괜찮습니다.
제보에 실제 토큰, 방 ID, 대화 내용을 넣지 마세요.

## 범위

Iris-Box 는 사용자의 컴퓨터에서 **특권 컨테이너와 가상 머신(vm 드라이버)을 만들고 조작**하며, 그 안에는 **로그인된 카카오톡
세션**과 Iris-EX 접속 토큰이 있습니다. 그래서 아래를 이 저장소의 취약점으로 봅니다.

- CLI(`bin/`, `packages/cli`, `packages/core`)와 데스크톱 앱(`apps/desktop`, `packages/backend`)이 파일 이름·설정 값·명령 인자를 통해 의도하지 않은 명령을 실행하게 되는 것(명령·셸 주입), 경로 조작.
- 데스크톱 앱의 화면(renderer)이 접속 토큰·비밀값에 닿거나, 화면에서 main·백엔드의 권한을 넘어서는 것. 앱이 의도하지 않은 네트워크 포트를 여는 것(화면 보기 동안의 `127.0.0.1` adb 중계 말고).
- 접속 토큰(`IRIS_TOKEN`)이나 카카오톡 데이터가 로그·오류 메시지·파일 권한을 통해 새는 것
  (설정 파일은 `0600`, 설정 폴더는 `0700` 으로 만듭니다).
- 기본 설정에서 Iris-EX 포트나 adb 포트가 `127.0.0.1` 밖으로 열리는 것, adb 가 화면 보기 밖에서 듣거나 이 설치의 키 없이 붙는 것.
- 이미지 정의(`image/`, `compose.yaml`)가 필요 이상의 권한·포트·마운트를 주는 것.
- 백업 파일(`backup`/`restore`)을 통한 컨테이너 밖 파일 쓰기·읽기.
- CLI·앱이 내려받는 파일(Iris-EX APK, QEMU, 게스트 이미지, scrcpy — 모두 고정한 SHA-256 으로 확인)의 검증 누락이나 우회, 압축을 풀 때 폴더 밖에 쓰는 것.
- MCP 서버(`iris-box mcp`)에서 허용 목록 없이 메시지를 보내거나, 읽기 전용 설정을 우회하는 것.
- 이 저장소의 GitHub Actions 워크플로 문제(권한 과다, 입력 주입).

범위가 아닌 것(해당 프로젝트에 알려 주세요):

- Iris-EX 데몬의 문제 → [Iris-EX](https://github.com/delivery-junior/Iris-EX/security/advisories/new)
- 봇 라이브러리의 문제 → [node-iris](https://github.com/delivery-junior/node-iris/security/advisories/new)
- redroid, AOSP, Docker, QEMU, 카카오톡 자체의 취약점 → 각 프로젝트. 다만 Iris-Box 의 기본 설정 때문에 그 영향이
  커지는 경우는 여기에 알려 주세요.

## 알려진 한계 (취약점 제보 대상이 아닌 설계상 사실)

무엇을 지키고 어떤 사람을 막는지(특히 adb)는 [docs/SECURITY.md](docs/SECURITY.md) 에 있습니다.

- 안드로이드 컨테이너는 `--privileged` 로 실행됩니다. 컨테이너 안의 root 는 호스트에 큰 권한을 가집니다.
  다른 서비스와 섞지 말고 전용 서버나 VM 에서 돌리세요.
- rc.4 까지의 이미지는 안드로이드가 부팅하면서 호스트의 커널 설정을 바꿨습니다. 그중에는 보호를 푸는 것도 있었습니다
  (`kernel.perf_event_paranoid=-1`, `kernel.unprivileged_bpf_disabled=0`, `kernel.modprobe` 비움, `kernel.panic_on_oops=1`).
  또 재부팅이 늦어진 안드로이드 init 이 `/proc/sysrq-trigger` 로 호스트 커널을 멈출 수 있었습니다.
  다음 판부터 이미지가 이 경로를 안드로이드보다 먼저 읽기 전용으로 막습니다. 이것은 안드로이드 init 의 사고를 막는 것이고,
  컨테이너 안의 root 가 일부러 마운트를 풀면 막지 못합니다 ([docs/HOSTS.md](docs/HOSTS.md#안드로이드가-호스트에-남기는-것),
  [docs/DESIGN.md](docs/DESIGN.md#8-특권-컨테이너에서-막는-것)).
- 베이스 이미지 redroid 14 는 2024-05 빌드 이후 갱신이 없어 그 뒤의 안드로이드 보안 패치가 들어 있지 않습니다.
- redroid 는 SELinux 를 무력화한 이미지입니다.
- 백업 파일은 암호화되지 않으며 카카오톡 로그인 정보가 그대로 들어 있습니다 (만든 사용자만 읽는 권한 600 으로 만듭니다).
- 내려받는 파일은 SHA-256 으로 확인하지만 서명은 확인하지 않습니다. 앱 설치 파일에도 아직 코드 서명이 없습니다(빌드 출처 증명만 — [docs/INSTALL.md](docs/INSTALL.md)).
- Windows 에서 vm 드라이버를 쓰려면 QEMU 제어 채널을 인증 없는 `127.0.0.1` TCP 포트로 열어야 합니다. 기본은 꺼짐이고 사용자가 직접 허용합니다
  (앱의 "제어 채널" 체크, `iris-box init --tcp-control`). 허용하면 같은 PC 의 다른 계정·프로그램도 VM 에 명령을 보낼 수 있습니다
  ([docs/SECURITY.md](docs/SECURITY.md#그-밖의-경계)).
- 앱에 든 npm 이 묶어 둔 tar 7.5.22 에 대한 Dependabot 경고는 고칠 판이 없어 받아들인 위험으로 열어 둡니다
  ([docs/SECURITY.md](docs/SECURITY.md#앱에-든-npm-의-tar-받아들인-위험)).

## 처리 절차

- **첫 답변**: 제보를 받은 날부터 **14일 이내**(목표 7일 이내)에 확인 여부를 답변합니다.
- **수정**: 확인된 취약점 중 중간(medium) 이상 심각도는 **60일 이내**, 치명적(critical)인 것은 가능한 한 빨리 `main` 에 수정합니다.
- **공개**: 수정 뒤 GitHub 보안 권고(GHSA)를 공개하고, 필요하면 CVE 를 요청합니다.
- 제보자가 원하면 보안 권고에 이름을 적어 감사를 표합니다.

---

**English**: Iris-Box is a prototype; the desktop release candidates are unpublished drafts, and fixes go to `main`. Please report vulnerabilities
privately via [GitHub private vulnerability reporting](https://github.com/delivery-junior/Iris-Box/security/advisories/new),
not in public issues, and do not include real tokens or chat contents. In scope: command/shell injection or path
traversal in the CLI or desktop app, the renderer reaching secrets, leaks of the access token or KakaoTalk data, ports exposed
beyond 127.0.0.1 by default, excessive privileges in the image definition, backup/restore escaping the container, unverified
downloads, the MCP server sending without an allow-list, and this repository's workflows. Out of scope: Iris-EX, node-iris, redroid,
AOSP, Docker, QEMU and KakaoTalk themselves. Known design limits: the Android container is privileged, the redroid 14
base image has had no security patches since 2024-05, backups are unencrypted, downloads are SHA-256-pinned but not
signature-checked, the app installers are unsigned, the Windows vm control channel is an unauthenticated localhost TCP port
that the user must opt in to, and the tar bundled inside the app's npm carries accepted Dependabot alerts. We acknowledge reports within 14 days and fix confirmed medium-or-higher issues within 60 days, then
publish a GitHub Security Advisory.
