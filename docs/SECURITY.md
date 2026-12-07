# 보안 설계 — 무엇을 지키고 무엇을 막는가

> 취약점 제보 방법은 저장소 최상위의 [SECURITY.md](../SECURITY.md) 에 있습니다. 이 문서는 설계 쪽 기록입니다.
> 여기 적은 동작 중 실기에서 본 것은 [VERIFICATION.md](VERIFICATION.md) 에 날짜와 함께 있습니다.

## 지키는 것

안드로이드 안에는 **로그인된 카카오톡 세션**(DB·인증 정보)과 **Iris-EX 접속 토큰**(`/data/iris-ex/env`)이 있습니다.
안드로이드의 root 셸을 얻으면 둘 다 가져갈 수 있고, 카카오톡으로 메시지를 보낼 수도 있습니다.

## adb

adb 는 안드로이드 root 셸로 가는 가장 쉬운 길입니다. redroid 는 `ro.debuggable=1` 이라 `adb root` 가 되고, 기본값이
`ro.adb.secure=0`(인증 없음)이며, adbd 는 부팅하자마자 컨테이너 네트워크의 `[::]:5555` 에서 듣습니다.
화면 보기(scrcpy)가 adb 를 써야 해서 아예 없앨 수는 없습니다.

### 막으려는 사람

| 누가 | 예전(이 변경 전) | 지금 |
|---|---|---|
| 인터넷·같은 LAN 의 다른 컴퓨터 | 못 닿음 (5555 를 호스트로 내보내지 않음) | 같음 |
| 이 호스트의 **다른 사용자**나 아무 프로세스 (root·docker 그룹이 아닌) | direct: 컨테이너 주소(예: `172.18.0.2:5555`)로 늘 닿아 인증 없이 root 셸. 두 드라이버 모두 화면 보기 중의 `127.0.0.1:<포트>` 로도 | 화면을 보지 않을 때는 아무 데서도 듣지 않음. 화면 보기 중에는 닿지만 이 설치의 키가 없으면 `unauthorized` |
| 같은 호스트의 **다른 컨테이너** | direct: 같은 Docker 네트워크(`iris-box_default`)에 붙였거나 `--network host` 인 컨테이너는 닿음 (다른 브리지 네트워크는 Docker 가 막음) | 위와 같음 — 화면 보기 밖에서는 닿을 곳이 없고, 중에는 키 없이 `unauthorized` |
| vm 게스트 안의 다른 프로세스 | 게스트에는 안드로이드 컨테이너와 게스트 에이전트만 있음. 게스트의 5555 는 늘 듣고 있었음 | 화면 보기 밖에서는 듣지 않음 |
| 안드로이드 안의 앱 | `127.0.0.1:5555` 로 adbd 에 닿음 | 화면 보기 밖에서는 듣지 않음. 중에는 키가 없어 `unauthorized` |

막지 **않는** 것: 이 호스트의 root, `docker` 그룹 사용자(= root 와 같음), vm 의 QEMU 제어 소켓에 쓸 수 있는 사용자.
이들은 `docker exec`·게스트 에이전트로 adb 없이도 안드로이드 root 셸을 얻습니다. 설정 폴더(`~/.iris-box`, 700)를 읽을 수 있는
사용자도 막지 않습니다 — adb 키와 접속 토큰이 거기 있습니다.

### 겹겹이 한 것

1. **adbd 는 화면 보기 동안만 켠다.** 이미지의 [`image/iris-ex.rc`](../image/iris-ex.rc) 가 부팅 맨 앞(`early-init`)에
   `iris.adb.session=0` 을 두고, 그 값이 `0` 인 동안 adbd 가 켜지면 바로 끕니다. `RuntimeDriver.openAdb()` 가 lease 마다 다른 표시로 바꾸고 켜며,
   lease 를 닫을 때 표시가 그대로면 `0` 으로 돌리고 끕니다. 부팅 중에도 5555 가 열리지 않는 것을 0.2초 간격(direct)·1초 간격(vm)으로 확인했습니다.
2. **이 설치의 키로만 붙는다.** 부팅 인자 `ro.adb.secure=1`(direct 의 `compose.yaml`, vm 게스트의 `android-up`)로 인증을 켜고,
   설치마다 만든 RSA 2048 키(`~/.iris-box/adb/adbkey`, 600)의 공개 키만 `/data/misc/adb/adb_keys` 에 둡니다
   ([`adb-key.ts`](../packages/core/src/driver/adb-key.ts)). 화면을 열 때마다 이 파일을 그 한 줄로 **덮어씁니다**.
3. **호스트에는 `127.0.0.1` 에만, 화면 보기 동안만.** direct 는 화면을 연 프로세스 안의 중계, vm 은 QEMU 의 포트 전달이며 lease 를 닫으면
   사라집니다 ([DESIGN.md 2](DESIGN.md#2-조작은-docker-exec-로-한다)).

### 남는 위험

- **화면 보기 중의 확인 창**: 키가 없는 adb 가 붙으면 안드로이드가 "USB 디버깅을 허용하시겠습니까?" 창을 띄울 수 있습니다(adbd 가 그 공개 키를
  안드로이드 프레임워크에 넘깁니다). 화면을 보던 사람이 "허용"을 누르면 그 키가 `adb_keys` 에 들어갑니다. Iris-Box 는 이 창을 띄우지 않으니
  **보이면 거부하세요.** 눌러 버렸어도 다음 화면 보기 때 `adb_keys` 를 덮어써 지워지지만, 그 화면 보기가 끝날 때까지는 붙을 수 있습니다.
- **화면 보기 프로세스가 비정상으로 끝나면** adbd 를 끄지 못하고 남습니다. 그동안에도 이 설치의 키가 있어야 붙습니다.
  - direct: 중계는 프로세스와 함께 사라지지만 컨테이너 주소(도커 네트워크 안)로는 닿습니다.
  - vm: QEMU 의 포트 전달(`127.0.0.1` 의 그 포트)도 QEMU 가 들고 있어 남습니다. 다음 화면 보기가 열 때 남은 전달을 먼저 뺍니다.
  - 둘 다 다음 화면 보기를 닫을 때나 안드로이드(vm 은 VM)를 다시 켤 때 꺼집니다.
- **옛 이미지**: 이 변경 전에 `iris-box build` 로 만든 이미지에는 1 의 규칙이 없습니다. `compose.yaml` 의 `ro.adb.secure=1` 은 다음 `up` 부터
  적용되지만, adbd 가 부팅부터 첫 화면 보기를 닫을 때까지 켜져 있습니다. `iris-box build` 를 다시 하세요.
- adbd 는 mDNS 로 `_adb._tcp` 를 알립니다(컨테이너 네트워크 안). 듣지 않는 동안에는 의미가 없습니다.

## 앱에 든 npm 의 tar (받아들인 위험)

봇 의존성을 설치하려고 앱에 넣은 npm 11.21.3([ARCHITECTURE.md 4장](ARCHITECTURE.md#4-프로세스-구성))은 자기 안에 tar 7.5.22 를 묶어 둡니다.
pacote, node-gyp, libnpmdiff 가 이것을 쓰고, 사용자의 컴퓨터에서 npm 저장소의 패키지 묶음(tarball)을 풉니다.
Dependabot alert #3–#23, #29(tar, 대부분 high)가 여기에 해당하고, **열어 둔 채로 둡니다**(해제하지 않습니다).

- **고칠 수 있는 판이 없습니다**: 대부분은 tar 8.0.0 에서만 고쳐졌습니다(#29 만 7.5.24). npm 12.2.3(latest)도 `tar@^7.5.22` 를
  쓰고 7.5.22 를 묶어 둡니다(2026-12-07 확인). npm 의 묶은 의존성(bundleDependencies)은 `package.json` 의 overrides 가 닿지 않습니다.
- **tar 8 을 바꿔 넣으면 npm 이 깨집니다**: tar 8 은 API 가 다릅니다(Node 스트림·콜백이 없고 `create` 가 웹 ReadableStream 을
  돌려줍니다). npm 11.21.3 의 `node_modules/tar` 를 8.1.4 로 바꾸면 `npm pack` 은 `tar.c(...).on is not a function` 으로 실패하고
  `npm install semver@7.6.3` 은 exit 1 에 빈 폴더를 남깁니다(같은 결과가 [npm/cli#10404](https://github.com/npm/cli/issues/10404)
  에도 있습니다). 그래서 바꿔 넣지 않습니다. 같은 7 판 안의 7.5.24 로 바꾸는 것도 하지 않습니다(#29 하나만 닫히고 잠금 파일
  밖의 교체입니다).
- **위험을 줄이는 것**
  - 패키지를 풀 때 pacote 는 링크 항목(`SymbolicLink`, `Link`)을 모두 버립니다(`pacote/lib/fetcher.js` 의 `filter`).
    심볼릭 링크로 푸는 폴더 밖에 쓰는 종류(#5–#11, #14 등)는 패키지 설치에서 이 길로 닿지 않습니다.
    남는 것은 메모리·CPU 고갈, 멈춤, PAX 머리글 해석 차이 같은 종류입니다.
  - 받는 묶음은 무결성 값(integrity)으로 확인합니다. 두 경우가 다릅니다.
    - 잠금 파일이 있을 때(`npm ci`, 잠긴 의존성): 잠금 파일에 적힌 값과 맞아야 합니다. 잠금 파일을 만든 뒤에 저장소나 중간에서
      묶음을 바꿔치면 설치가 실패합니다.
    - 잠금 파일에 없는 것을 처음 받을 때(`npm install`): 값을 npm 저장소가 함께 줍니다. 저장소 자체가 침해되었거나 그 패키지를
      내는 쪽이 악의적이면 묶음과 값이 함께 바뀌므로 막지 못합니다. 이때 막는 것은 TLS 와 저장소를 믿는 것뿐입니다.
  - 봇 설치는 의존성의 설치 스크립트(lifecycle scripts)를 실행합니다. 악성 패키지는 tar 와 상관없이 이미 사용자 권한으로
    코드를 실행할 수 있으므로, tar 의 결함이 더하는 위험은 작습니다. 봇 코드와 의존성은 사용자의 것입니다.
  - 설정 > 봇 실행에서 "이 컴퓨터의 Node.js" 를 고르면 앱에 든 npm 이 아니라 **그 node 옆의 npm**(`lib/node_modules/npm`,
    Windows 는 `node_modules\npm`)으로 설치합니다 — 옆에 npm 이 없으면 고를 수 없습니다. 그 npm 도 11·12 라면 같은 tar 7.5.22 를
    들고 있습니다. 앱에 든 npm 만의 문제가 아닙니다.
- **다시 볼 때**: npm 이 tar 8 을 쓰는 판을 내면([npm/cli#10404](https://github.com/npm/cli/issues/10404),
  [npm/pacote#549](https://github.com/npm/pacote/pull/549), [nodejs/node-gyp#3396](https://github.com/nodejs/node-gyp/pull/3396))
  바로 `apps/desktop/package.json` 의 `npm` 판을 올리고 "Bot without system Node" 확인을 통과시킨 뒤 이 절을 고칩니다.

## 그 밖의 경계

- **Iris-EX 포트**: 기본은 `127.0.0.1` 에만 엽니다. 토큰이 필요합니다. `IRIS_BOX_BIND` 를 바깥 주소로 바꾸면 `doctor`·`up` 이 경고합니다.
- **특권 컨테이너**: 안드로이드 컨테이너는 `--privileged` 입니다. 컨테이너 안의 root 는 사실상 호스트의 root 입니다 — 다른 서비스와 섞지 마세요.
  다음 판부터 이미지가 안드로이드 init 보다 먼저 `/proc/sysrq-trigger` 를 가리고 `/proc/sys/kernel`·`/proc/sys/vm` 을 읽기 전용으로 붙여,
  init 이 호스트 커널을 멈추거나 호스트 설정을 바꾸는 사고를 막습니다([DESIGN.md 의 8](DESIGN.md#8-특권-컨테이너에서-막는-것)). 컨테이너 안의 root 가
  일부러 하는 일까지 막는 경계는 아닙니다.
- **백업 파일**: 로그인 정보가 그대로 들어 있고 암호화하지 않습니다(600 으로 만듭니다). 암호화는 따로 정할 일입니다.
- **Windows 의 vm 제어 채널**: Node 는 Windows 에서 유닉스 소켓에 붙지 못해, vm 방식은 QEMU 의 QMP·게스트 에이전트를 인증 없는
  `127.0.0.1` TCP 포트(기본 47610·47611)로 엽니다. 같은 PC 의 다른 Windows 계정이나 그 계정의 프로그램도 그 포트로 VM 에 명령을 보낼 수
  있습니다(QMP 는 VM 을 끄고 디스크를 다루는 등 거의 모든 일을 합니다). 그래서 기본은 꺼짐이고, 사용자가 위험 설명을 읽고 직접 켜야 합니다 —
  앱: 초기 설정의 점검 단계나 설정 → 실행 방식의 "제어 채널" 칸에서 "이 PC는 나 혼자 사용합니다 — 제어 채널 켜기" 체크, CLI: `iris-box init --tcp-control`
  (끄기 `--no-tcp-control`). 둘 다 설정 파일의 `IRIS_BOX_VM_TCP_CONTROL=1` 로 남습니다(앱은 앱의 설정 폴더 `%APPDATA%\Iris-Box` — rc.2 까지는 `%APPDATA%\@iris-box\desktop`, 코드에서 정한 위치로 Windows 실기 미확인 — CLI 는 `~/.iris-box`).
  vm 이 켜져 있는 동안에는 끄기를 거절합니다(끈 채널로는 그 VM 을 다루지 못합니다). 허용 없이 쓰는 방법(QEMU 의 TLS-PSK 채널, 이름 있는 파이프)은
  아직 실제 Windows 에서 확인하지 못해 넣지 않았습니다.
