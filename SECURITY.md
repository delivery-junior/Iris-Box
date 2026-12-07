# 보안 정책

> Iris-Box 는 **설계 단계**이고 아직 릴리스가 없습니다. 실제 환경에서 동작을 확인하지 않았으므로 운영에 쓰지 마세요.

## 지원 버전

릴리스가 아직 없습니다. 보안 수정은 `main` 브랜치에만 합니다. 첫 릴리스 뒤에는 최신 버전에만 제공합니다.

## 취약점 제보

공개 이슈에 올리지 마세요. GitHub 저장소의
[Security → Report a vulnerability](https://github.com/delivery-junior/Iris-Box/security/advisories/new)
(비공개 보안 권고)로 알려 주세요. 제보 내용은 메인테이너에게만 보이며, 공개 전까지 비공개로 유지됩니다.
영향을 받는 커밋(또는 버전), 재현 방법, 예상 영향을 적어 주시면 됩니다. 한국어·영어 모두 괜찮습니다.
제보에 실제 토큰, 방 ID, 대화 내용을 넣지 마세요.

## 범위

Iris-Box 는 사용자의 컴퓨터에서 **특권 컨테이너(계획: 가상 머신도)를 만들고 조작**하며, 그 안에는 **로그인된 카카오톡
세션**과 Iris-EX 접속 토큰이 있습니다. 그래서 아래를 이 저장소의 취약점으로 봅니다.

- CLI(`bin/`, `packages/cli`, `packages/core`)가 파일 이름·설정 값·명령 인자를 통해 의도하지 않은 명령을 실행하게 되는 것(명령·셸 주입), 경로 조작.
- 접속 토큰(`IRIS_TOKEN`)이나 카카오톡 데이터가 로그·오류 메시지·파일 권한을 통해 새는 것
  (설정 파일은 `0600`, 설정 폴더는 `0700` 으로 만듭니다).
- 기본 설정에서 Iris-EX 포트나 adb 포트가 `127.0.0.1` 밖으로 열리는 것.
- 이미지 정의(`image/`, `compose.yaml`)가 필요 이상의 권한·포트·마운트를 주는 것.
- 백업 파일(`backup`/`restore`)을 통한 컨테이너 밖 파일 쓰기·읽기.
- CLI 가 내려받는 파일(Iris-EX APK, 계획 중인 VM 이미지·도구)의 검증 누락.
- 계획 중인 MCP 서버(`iris-box mcp`)에서 허용 목록 없이 메시지를 보내거나, 읽기 전용 설정을 우회하는 것.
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
- 안드로이드가 부팅하면서 호스트의 커널 설정을 바꿉니다. 그중에는 보호를 푸는 것도 있습니다
  (`kernel.perf_event_paranoid=-1`, `kernel.unprivileged_bpf_disabled=0`, `kernel.modprobe` 비움, `kernel.panic_on_oops=1`).
  컨테이너를 꺼도 재부팅 전까지 그대로입니다 ([docs/HOSTS.md](docs/HOSTS.md#안드로이드가-호스트에-남기는-것)).
- 베이스 이미지 redroid 14 는 2024-05 빌드 이후 갱신이 없어 그 뒤의 안드로이드 보안 패치가 들어 있지 않습니다.
- redroid 는 SELinux 를 무력화한 이미지입니다.
- 백업 파일은 암호화되지 않으며 카카오톡 로그인 정보가 그대로 들어 있습니다 (만든 사용자만 읽는 권한 600 으로 만듭니다).
- `iris-box build` 는 Iris-EX APK 를 GitHub 릴리스에서 HTTPS 로 받지만 아직 해시·서명을 확인하지 않습니다
  ([ROADMAP](docs/ROADMAP.md)).

## 처리 절차

- **첫 답변**: 제보를 받은 날부터 **14일 이내**(목표 7일 이내)에 확인 여부를 답변합니다.
- **수정**: 확인된 취약점 중 중간(medium) 이상 심각도는 **60일 이내**, 치명적(critical)인 것은 가능한 한 빨리 `main` 에 수정합니다.
- **공개**: 수정 뒤 GitHub 보안 권고(GHSA)를 공개하고, 필요하면 CVE 를 요청합니다.
- 제보자가 원하면 보안 권고에 이름을 적어 감사를 표합니다.

---

**English**: Iris-Box is at the design stage and has no release yet; fixes go to `main`. Please report vulnerabilities
privately via [GitHub private vulnerability reporting](https://github.com/delivery-junior/Iris-Box/security/advisories/new),
not in public issues, and do not include real tokens or chat contents. In scope: command/shell injection or path
traversal in the CLI, leaks of the access token or KakaoTalk data, ports exposed beyond 127.0.0.1 by default,
excessive privileges in the image definition, backup/restore escaping the container, unverified downloads, the planned
MCP server sending without an allow-list, and this repository's workflows. Out of scope: Iris-EX, node-iris, redroid,
AOSP, Docker, QEMU and KakaoTalk themselves. Known design limits: the Android container is privileged, the redroid 14
base image has had no security patches since 2024-05, backups are unencrypted, and the Iris-EX APK download is not yet
hash-verified. We acknowledge reports within 14 days and fix confirmed medium-or-higher issues within 60 days, then
publish a GitHub Security Advisory.
