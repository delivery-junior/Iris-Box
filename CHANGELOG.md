# 바뀐 것

판마다 사용자에게 보이는 변화를 적습니다. 릴리스 초안의 "바뀐 것"은 여기서 옮깁니다([docs/RELEASING.md](docs/RELEASING.md)).
아무 판도 실제 카카오톡으로는 확인하지 않았습니다. 실기에서 확인한 범위는 [docs/VERIFICATION.md](docs/VERIFICATION.md) 에 있습니다.

## 0.0.1-rc.3 — 준비 중 (아직 태그 없음)

### 주의 — 동작이 바뀐 것

- **rc.3 에서 설정 폴더 이름 변경** — 앱의 설정 폴더(받은 파일·VM 디스크·로그·비밀값)가 패키지 이름 `@iris-box/desktop` 대신
  제품 이름 `Iris-Box` 를 씁니다: macOS `~/Library/Application Support/Iris-Box`, Windows `%APPDATA%\Iris-Box`, Linux `~/.config/Iris-Box`.
  rc.3 이 처음 뜰 때 옛 폴더를 새 이름으로 옮깁니다(이름 바꾸기 한 번 — 복사·지우기 없음). 옛 앱(rc.2)이나 그 폴더의 VM(QEMU)이
  아직 돌고 있거나 옮기기가 실패하면 아무것도 지우지 않고 그번에는 옛 폴더를 쓰며, 다음 실행에 다시 옮겨 봅니다.
  한 일은 `<설정 폴더>/logs/user-data.log` 에 남습니다. macOS 키체인 항목 이름("@iris-box/desktop Safe Storage")은 그대로입니다 —
  바꾸면 rc.2 에 저장한 비밀값을 풀 수 없습니다. 새 위치는 코드에서 정한 것이고 Linux 개발 환경에서만 옮겨 보았습니다(macOS·Windows 실기 미확인).

### 바뀐 것

- **Iris-EX 0.2.0** — 받아서 얹는 Iris-EX APK 를 [ex-v0.2.0](https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.2.0) 으로 올렸습니다
  (고정한 SHA-256 으로 확인). 이 판에는 보낸 결과 확인(`/reply` 의 `ex_request_id`, `GET /ex/reply/{id}`), `/healthz?deep=1`, 데몬 자신의
  로그 파일(`/data/iris-ex/work/logs/iris.log`)이 들어 있습니다. Iris-Box 는 아직 새 HTTP 경로를 쓰지 않습니다(MCP 의 전송 확인은 그대로 `/ws` 메아리).
  로그에서는 메시지 본문이 빠집니다.
  이미 켜 둔 설치는 저절로 바뀌지 않습니다: direct 는 `iris-box build` 뒤 `down`·`up`(`restart` 는 옛 이미지의 컨테이너를 다시 켤 뿐), vm 은 `iris-box build`(받아 둔 APK 지우기) 뒤 `restart`.
  0.2.0 을 얹은 이미지는 아직 실기에서 켜 보지 않았습니다.
- **오래 켜 두어도 Iris-EX 로그가 멈추지 않습니다** — `iris-box logs`(`-f` 포함)와 앱의 로그 화면이 Iris-EX 가 스스로 1 MiB 마다
  돌리는 작업 폴더의 로그(`/data/iris-ex/work/logs/iris.log`)를 읽습니다. 처음 보여 주는 200줄은 돌린 파일까지 거슬러 모으고,
  `-f` 는 파일이 돌아가도 이어 읽습니다. 예전에는 데몬의 표준 출력을 받은 `/data/iris-ex/iris.log` 를 읽어서,
  Iris-EX 0.2.0 이 한 번 실행에 8 MiB 를 넘게 찍으면 그 뒤 줄이 보이지 않았습니다. 줄 앞에 시각과 수준(INFO·ERROR)이 붙습니다.
  작업 폴더의 로그가 없거나 멈췄으면(0.2.0 보다 오래된 Iris-EX, `IRIS_EX_LOG=off`) 예전 파일을 읽습니다.
  CLI·앱만 바뀌었으므로 이미지를 다시 만들 필요는 없습니다. 실기에서는 아직 확인하지 않았습니다(셸 스크립트는 Linux 의 dash·bash 로만 시험)
  ([DESIGN.md](docs/DESIGN.md#부팅-흐름-direct-드라이버-시제품)).

### 고친 것

- **화면 문구를 표준 UI 용어로 다듬었습니다** — "쓸 수 있음 / 쓸 수 없음" → "사용 가능 / 사용 불가", "켜짐 / 꺼짐"(안드로이드·봇) → "실행 중 / 중지됨",
  "받을 것 · 받기" → "다운로드", "고르기 · 넣기 · 지우기" → "선택 · 입력 · 삭제", "처음 설정" → "초기 설정", 단계 표시 "끝남 · 지금" → "완료 · 진행 중".
  조사는 앞말에 붙여 씁니다("QEMU 가" → "QEMU가"). 안전·동의 문구(계정 위험, "서브로 사용하기", 제어 채널, 허용 주소, 라이선스)는 뜻을 그대로 두고 표현만 고쳤습니다.
  용어표와 규칙은 [docs/COPY.md](docs/COPY.md) 에 있습니다. 동작은 바뀌지 않았습니다.

## 0.0.1-rc.2 — 시험판 (태그 `app-v0.0.1-rc.2`, rc.1 이후 #55–#118)

### 주의 — 동작이 바뀐 것

- **`iris-box init` 이 모르는 인자를 거절합니다.** `--driver`, `--tcp-control`, `--no-tcp-control` 말고 다른 인자가 있으면 설정 파일을
  건드리지 않고 오류(종료 코드 1)로 끝납니다. rc.1 까지는 남는 인자를 조용히 무시했습니다. 스크립트에서 `init` 에 다른 인자를 넘겼다면 빼세요. (#116)

### 새로 생긴 것

- **vm 드라이버가 QEMU·게스트 이미지를 스스로 받습니다** — 릴리스 `qemu-v11.1.4-irisbox.1` 에서, 고정한 SHA-256 으로 확인한 뒤. 받을 것마다
  라이선스·소스 고지(notice)를 보여 줍니다. (#74, #91, #105, #107)
- **가상화 가속** — 상태와 까닭, 할 일을 알려 주고 Windows 에서는 관리자 권한 창으로 "Windows 하이퍼바이저 플랫폼"을 켭니다.
  CLI `iris-box accel [enable]`, 앱 설정의 "가상화 가속" 칸. (#106, #108, #109, #110)
- **Windows 의 vm 제어 채널 허용** — 앱의 "제어 채널" 체크 하나, 또는 `iris-box init --tcp-control`(거두기 `--no-tcp-control`).
  인증 없는 `127.0.0.1` TCP 포트라 혼자 쓰는 PC 에서만 켜세요. (#113, #116)
- **화면 보기** `iris-box screen` — scrcpy 창. adbd 는 보는 동안만 켜고, 호스트에는 `127.0.0.1` 로만 넘기며, 이 설치의 키로만 붙습니다([docs/SECURITY.md](docs/SECURITY.md#adb) — direct 의 같은 Docker 네트워크 안에서는 닿지만 키 없이는 거절). (#75, #77)
- **데스크톱 앱 실행 화면** — 처음 설정, 홈, 화면 보기, 설정(허용 주소 포함). (#57, #62, #63, #89)
- **Studio** — 봇 프로젝트 만들기(새 폴더)·열기, 기능 편집, 샌드박스, 로그. 새 프로젝트에 앱에 든 Studio 런타임 묶음을 `vendor/` 로 넣어
  npm 에서 받지 못해 설치가 실패하던 것을 고쳤습니다. 틀의 node-iris 는 1.9.0. (#55, #69, #70, #82, #87, #90, #114, #115, #117, #118)
- **앱에 든 Node·npm 으로 봇 실행** — Node.js 를 따로 설치하지 않아도 됩니다. 설정 > 봇 실행에서 이 컴퓨터의 Node.js 를 고를 수도 있습니다.
  앱에 든 npm 의 tar 경고는 받아들인 위험으로 적어 두고 지켜봅니다([docs/SECURITY.md](docs/SECURITY.md#앱에-든-npm-의-tar-받아들인-위험)). (#94, #98, #99, #101, #102)
- 상태를 바꾸는 작업은 CLI·앱을 통틀어 한 번에 하나만 돕니다(작업 잠금). direct 백업에 메타데이터가 붙고, 맞지 않거나 깨진 백업은 지우기 전에 거절합니다. (#72, #76, #81)

### 고친 것

- 백엔드가 다시 뜰 때 화면이 옛 연결을 붙잡고 있던 것. (#103, #104)
- 점검·상태가 백엔드를 멈추게 하던 것, `iris-box status | head` 가 스택을 찍던 것(EPIPE). (#78, #93)

### 확인하지 않은 것 (미검증)

- macOS·Windows 에서 앱으로 vm 을 켜는 것, Windows 의 제어 채널로 VM 을 켜는 것, Studio 로 만든 봇을 실제 Iris-EX 에 붙이는 것.
  소유자가 따라 할 절차: [docs/MACOS-TEST.md](docs/MACOS-TEST.md), [docs/WINDOWS-TEST.md](docs/WINDOWS-TEST.md). (#112)
- 카카오톡 로그인·메시지 수신·전송은 어디서도 확인하지 않았습니다.

## 0.0.1-rc.1 — 첫 시험판 (태그 `app-v0.0.1-rc.1`, 공개 전)

설치 파일 포장, 릴리스 워크플로, 아이콘(#60)까지. 바뀐 것을 따로 적지 않았습니다.
