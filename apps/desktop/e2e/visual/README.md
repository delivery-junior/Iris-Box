# 화면 비교 기준 그림

Electron 의 Chromium 으로 찍은 그림입니다. 비교 스크립트는 [`../visual.mjs`](../visual.mjs) 입니다. 밝은·어두운 테마로 한 장씩:

- `@iris-box/ui` 의 부품 모음(`packages/ui/test/gallery`): 모음 전체, 서랍을 연 것, 모달을 연 것
- 실행 화면(WP-12, [`test/renderer/runtime/visual`](../../test/renderer/runtime/visual)): 진짜 화면 틀에 고정된 가짜 백엔드 응답을 넣은 것 —
  홈(처음 설정을 마친 `home`·처음 실행이라 설정 진행 카드가 보이는 `home-empty`), 처음 설정 3단계(`setup-download`), 화면 보기(`screen`), 설정(`settings`)
- Studio 화면 모음(WP-13, `apps/desktop/test/renderer/studio/gallery`, 가짜 RpcClient 로 그림, `studio-*`): 기능 목록, 기능 편집의 동작 구획,
  샌드박스, "직접 수정됨" 카드, 로그, Iris-EX 0.3.0 에 연결된 방 화면(`studio-rooms`)과 Iris-EX 로그(`studio-iris-logs`), 봇 프로젝트가 없을 때(`studio-projects-empty`), 새 봇 만들기 창(`studio-project-create`)

모두 34장입니다.

- **CI**: `desktop (ubuntu-latest)` 작업이 찍어 이 그림들과 비교합니다. 글꼴 렌더링이 운영체제마다 달라 Windows·macOS 에서는 비교하지 않습니다.
- **고정한 것**: 창 1280×900, 배율 1, GPU 끔(소프트웨어로 그림), 가상 화면 24비트, 글꼴은 `packages/ui/src/fonts` 의 것만(CSP 가 다른 글꼴을 막습니다), 움직임 끔, 입력 커서 숨김.
- **허용하는 차이**: 화소의 채널 차이 32 까지는 같다고 보고, 다른 화소가 0.2% 를 넘을 때만 실패합니다.
- **실패하면**: 실제 그림과 차이 그림(다른 화소가 빨강)이 `e2e/visual/.actual/` 에 남고, CI 는 `visual-actual` 산출물로 올립니다. 기준 그림이 없던 화면은 새로 찍은 그림만 같은 곳에 남습니다(차이 그림 없음).

## 기준 그림을 고치는 법

화면이 **의도해서** 바뀐 경우에만 고칩니다. 그림이 PR 의 diff 에 보이므로 검토자가 함께 봅니다.

1. 보통의 길 — **`update-visual` 라벨**: 메인테이너(저장소 쓰기 권한)가 PR 에 `update-visual` 라벨을 붙이면
   [`visual-update.yml`](../../../../.github/workflows/visual-update.yml) 이 CI 와 같은 Ubuntu 실행기에서 PR 의 화면을 찍어,
   달라진 그림·새 그림만 이 폴더에 `github-actions[bot]` 이름(`Signed-off-by` 포함)으로 PR 브랜치에 커밋합니다.
   - 같은 저장소 브랜치의 PR 에서만 돕니다(포크 PR 은 아래 2번으로).
   - 라벨을 붙이기 전에 브랜치를 `main` 최신으로 맞춥니다. 충돌이 있으면 GitHub 이 PR 검사를 아예 돌리지 않고,
     뒤처진 브랜치에서 찍은 그림은 `main` 을 합친 화면과 다를 수 있습니다.
   - 화면을 찍는 job 은 읽기 권한만 가집니다. 커밋하는 job 은 PR 코드를 실행하지 않고,
     이름(`소문자-숫자-…-light|dark.png`)·PNG 형식·크기를 검사한 그림만 이 폴더에 넣습니다.
   - 라벨을 붙인 순간의 커밋 위에만 올립니다. 그 사이 새 커밋이 오면 아무것도 바꾸지 않습니다.
   - 끝나면 라벨을 뗍니다. 화면이 또 바뀌면 다시 붙입니다.
   - GitHub 은 워크플로가 push 한 커밋에 검사를 다시 돌리지 않습니다. 그래서 AI 검토 봇 계정이 PR 을 닫았다 바로 다시 열어
     필수 검사와 AI 검토가 새 커밋에서 돌게 합니다. 자동 병합이 켜져 있었으면 다시 켭니다.
   - 그림이 PR diff 에 보이므로 검토자는 여전히 그림을 확인합니다.
2. 직접 가져오기: 실패한 CI 실행의 `visual-actual` 산출물을 받아 `*.png`(`.diff.png` 가 아닌 것)를 이 폴더에 덮어씁니다.
   CI 와 같은 Ubuntu 실행기에서 찍은 그림이라 다음 실행에서 그대로 맞습니다.
3. Linux 에서 직접: 저장소 맨 위에서

   ```sh
   npm ci && node node_modules/electron/install.js
   xvfb-run -a -s '-screen 0 1920x1080x24' node apps/desktop/e2e/visual.mjs --update
   ```

   다른 배포판·글꼴 래스터라이저에서 찍으면 CI 와 조금 다를 수 있습니다. 그때는 1·2번으로 고칩니다.

찍는 화면을 더하거나 빼려면 `visual.mjs` 의 `SHOTS` 를 고치고 위처럼 새로 찍습니다. 라벨은 그림을 더하거나 바꾸기만 하므로,
뺀 화면의 그림은 직접 지웁니다.
