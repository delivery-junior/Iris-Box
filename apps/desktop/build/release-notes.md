## Iris-Box {{VERSION}}

> 이 릴리스는 릴리스 워크플로가 만든 **초안**입니다. 바뀐 점을 아래 "바뀐 것"에 채운 뒤 공개하세요.

### 바뀐 것

- (여기에 적기)

### 받을 파일

| 운영체제                        | 파일                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------ |
| macOS (Apple Silicon — M1 이후) | `Iris-Box-{{VERSION}}-arm64.dmg`                                               |
| macOS (Intel)                   | `Iris-Box-{{VERSION}}-x64.dmg` — 시험할 기계가 없어 **확인하지 않은 판**입니다 |
| Windows 10·11 (64비트)          | `Iris-Box-{{VERSION}}-x64-setup.exe`                                           |
| Ubuntu · Debian (권장)          | `iris-box_{{VERSION}}_amd64.deb`                                               |
| 그 밖의 Linux                   | `Iris-Box-{{VERSION}}-x86_64.AppImage`                                         |

**공식 내려받기 장소는 이 페이지(github.com/delivery-junior/Iris-Box 의 Releases)뿐입니다.** 다른 곳에서 받은 Iris-Box 는 실행하지 마세요.

### 설치 파일에 서명이 없습니다 — 처음 열 때 경고가 뜹니다

Iris-Box 는 아직 Apple·Microsoft 의 코드 서명을 받지 않았습니다. 그래서 운영체제가 "확인할 수 없는 앱"이라고 경고합니다.
아래 순서대로 허용하면 쓸 수 있습니다. 자세한 설명과 그림: [설치 안내](https://github.com/delivery-junior/Iris-Box/blob/main/docs/INSTALL.md)

**macOS**

1. 위 표에서 내 Mac 에 맞는 dmg 를 받습니다 (Apple Silicon 은 `arm64`, Intel Mac 은 `x64`).
2. dmg 를 열고 `Iris-Box` 를 "응용 프로그램" 폴더로 끌어 넣습니다.
3. `Iris-Box` 를 두 번 클릭합니다 → "열 수 없습니다" 같은 창이 뜹니다. **"완료"(또는 "확인")를 누릅니다** ("휴지통으로 이동"이 아닙니다).
4. **시스템 설정 → 개인정보 보호 및 보안**으로 가서 아래로 내립니다. "보안" 부분의 "Iris-Box 이(가) 차단되었습니다" 옆 **"그래도 열기"**를 누릅니다. 이 버튼은 열기를 시도한 뒤 약 1시간 동안만 보입니다. 한 번 누르면 그 앱의 허용은 계속됩니다 — "약 1시간"은 단추가 보이는 시간일 뿐입니다.
5. 로그인 암호를 넣고, 다시 나오는 창에서 "열기"를 누릅니다.
6. 그 뒤로는 경고 없이 그냥 두 번 클릭으로 열립니다. 새 판을 설치한 뒤에만 3~5단계를 다시 합니다.

macOS 15(Sequoia) 이후로는 우클릭 → "열기"로는 넘어가지지 않습니다. 위의 "그래도 열기"를 쓰세요.

**Windows**

1. 브라우저가 "일반적으로 다운로드되지 않는 파일" 같은 경고를 띄우면 "유지"를 고릅니다.
2. 설치 파일을 실행하면 **"Windows 의 PC 보호"** 파란 창이 뜹니다 → **"추가 정보"** → 게시자가 "알 수 없는 게시자"로 보임 → **"실행"**.
3. 설치는 관리자 권한 없이 내 계정에만 됩니다. 새 판을 설치할 때마다 2단계가 다시 나옵니다.

**스마트 앱 컨트롤이 켜진 Windows 11 에서는 실행할 수 없습니다.** 스마트 앱 컨트롤은 서명 없는 프로그램을 앱별 예외 없이 막습니다. 끄는 것 말고는 방법이 없으니, 끄고 싶지 않다면 서명한 판이 나올 때까지 기다려 주세요. 회사 PC 는 관리 정책 때문에 "실행" 버튼이 없을 수 있습니다.

**Ubuntu · Debian**

```bash
sudo apt install ./iris-box_{{VERSION}}_amd64.deb
```

deb 는 Ubuntu 24.04 이상에서 Chromium 샌드박스가 켜진 채로 뜨도록 AppArmor 프로필을 함께 설치합니다. AppImage 는 Ubuntu 24.04 이상에서 샌드박스 문제로 바로 꺼질 수 있어 Ubuntu 에서는 deb 를 권합니다.

### 받은 파일이 진짜인지 확인하기

- **지문(SHA-256)**: 이 페이지의 `SHA256SUMS` 와 비교합니다.
  - macOS: `shasum -a 256 <파일>` · Linux: `sha256sum <파일>` · Windows(PowerShell): `Get-FileHash <파일>`
- **빌드 출처 증명**: "이 파일은 delivery-junior/Iris-Box 저장소의 GitHub Actions 가 이 커밋으로 만들었다"는 GitHub 의 기록입니다.
  `gh attestation verify <파일> -R delivery-junior/Iris-Box`
  출처만 증명하고 "안전하다"를 증명하지는 않습니다.

### 알아 둘 것

- Iris-Box 는 카카오와 무관한 오픈소스입니다. 카카오톡 자동화는 계정 제한을 받을 수 있으니 **잃어도 되는 계정**으로 쓰세요.
- 앱은 자동으로 갱신하지 않습니다. 새 판이 나오면 앱이 알려 주고 이 Releases 페이지를 엽니다. 이 확인(GitHub 조회)은 끌 수 있습니다.

<sub>태그 `{{TAG}}` · 커밋 `{{SHA}}` · [워크플로 실행]({{RUN_URL}})</sub>
