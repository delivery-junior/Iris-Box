# iris-box (가칭)

카카오톡 봇을 돌리는 데 필요한 것 — 안드로이드 컨테이너([redroid](https://github.com/remote-android/redroid-doc)),
[Iris-EX](https://github.com/delivery-junior/Iris-EX) 데몬, 봇 프로젝트 — 를 **Docker 만으로 한 번에** 묶습니다.
`adb connect`, `adb push`, 수동 실행이 필요 없습니다.

> **상태: 설계 + 뼈대 (0.0.1). 아직 실제로 띄워 검증하지 않았습니다.**
> 이미지 정의와 CLI 는 조사한 사실을 바탕으로 작성했지만, 핵심 가정 세 가지는 실기 확인 전입니다
> ([docs/DESIGN.md](docs/DESIGN.md#아직-확인하지-못한-것)). 운영에 쓰지 마세요.

## 쓰는 모습 (목표)

```bash
iris-box doctor                       # 이 컴퓨터에서 돌릴 수 있는지 확인
iris-box init                         # 설정과 접속 토큰 만들기
iris-box build                        # redroid + Iris-EX 이미지 만들기
iris-box up                           # 안드로이드 켜기 (Iris-EX 는 부팅 때 자동 실행)
iris-box install-kakao KakaoTalk.apk  # 내가 받은 카카오톡 APK 설치
iris-box open                         # 대시보드 주소 → 로그인은 화면에서 직접
iris-box bot my-bot                   # 이 환경에 연결된 봇 프로젝트 만들기
```

그 밖에 `status`, `token`, `logs`, `shell`, `iris-restart`, `backup`, `restore` 가 있습니다 (`iris-box help`).

## 어떻게 묶나

- **이미지 하나.** `redroid/redroid:14.0.0` 위에 Iris-EX APK 와 안드로이드 init 서비스 정의를 얹습니다.
  부팅이 끝나면 init 이 Iris-EX 를 root 로 띄우고, 죽으면 다시 띄웁니다.
- **adb 를 쓰지 않습니다.** 모든 조작은 `docker exec` 로 합니다. adb 포트(5555)는 인증 없는 root 셸이라 열지 않습니다.
- **포트는 `127.0.0.1:3000` 하나.** Iris-EX 의 토큰은 `init` 때 만들어 컨테이너에 넣습니다.
- **데이터는 docker 볼륨 하나**(`/data`). 카카오톡 로그인, Iris-EX 설정이 모두 여기 있고 `backup`/`restore` 가 통째로 다룹니다.

## 돌릴 수 있는 곳

| 환경 | 상태 |
|---|---|
| Ubuntu 22.04 / 24.04 (x86_64, ARM64, 클라우드 포함) | 1순위. `linux-modules-extra` 의 binder 모듈 필요 |
| macOS (Apple Silicon) | Lima 같은 Linux VM 안에서. Docker Desktop·OrbStack 의 기본 VM 은 안 됨 |
| Windows | binder 를 켠 WSL2 커널을 직접 지정해야 함. 기본 WSL2 커널·Docker Desktop 기본 설정은 안 됨 |

자세한 조건과 이유: [docs/HOSTS.md](docs/HOSTS.md). `iris-box doctor` 가 같은 내용을 점검합니다.

## 꼭 알아야 할 것

- **카카오톡 APK 는 들어 있지 않습니다.** 재배포할 수 없으므로 직접 받은 파일을 `install-kakao` 로 넣습니다.
- **로그인은 사람이 합니다.** 보조 기기 로그인은 휴대폰 카카오톡에 뜨는 인증번호가 필요합니다. 로그인 화면에서
  반드시 **"서브로 사용하기"** 를 고르세요. 이 선택지가 보이지 않으면 멈추세요 — 휴대폰이 로그아웃될 수 있습니다.
- **계정 제한 위험.** 카카오톡 데이터를 읽고 자동으로 메시지를 보내는 일은 카카오 운영정책에 어긋날 수 있습니다.
  잃어도 되는 계정으로 시작하세요. 이 프로젝트는 카카오와 관계가 없습니다.
- **전용 서버를 권합니다.** 안드로이드 컨테이너는 특권(`--privileged`) 컨테이너이고, redroid 14 이미지는
  2024-05 이후 보안 패치가 없습니다.

## 라이선스

[MIT](LICENSE). 만들어지는 이미지는 redroid(Apache-2.0, AOSP 서드파티 포함)를 바탕으로 하며,
지금은 이미지를 배포하지 않고 각자 컴퓨터에서 빌드합니다 ([docs/DESIGN.md](docs/DESIGN.md#이미지를-배포하지-않는-이유)).
