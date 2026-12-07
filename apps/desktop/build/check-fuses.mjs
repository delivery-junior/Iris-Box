#!/usr/bin/env node
// 포장한 앱의 Electron fuse 를 읽어 docs/ARCHITECTURE.md "공급망" 의 표와 같은지 본다 (다르면 종료 코드 1).
//   node apps/desktop/build/check-fuses.mjs <Electron 실행 파일>
//   Linux: out/release/linux-unpacked/iris-box   Windows: out/release/win-unpacked/Iris-Box.exe
//   macOS: out/release/mac-arm64/Iris-Box.app (앱 묶음 경로 — @electron/fuses 가 안의 프레임워크를 찾음)
// 표에 없는 fuse 는 Electron 기본값 그대로 두므로 보지 않는다.
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const EXPECTED = {
  RunAsNode: true, // 봇을 앱에 든 Electron 으로 실행 — 알고 고른 절충 (소유자 결정 항목)
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
};

const target = process.argv[2];
if (!target) {
  console.error('쓰는 법: node check-fuses.mjs <Electron 실행 파일 또는 .app>');
  process.exit(2);
}

const wire = await getCurrentFuseWire(target);
let bad = 0;
for (const [name, want] of Object.entries(EXPECTED)) {
  const raw = wire[FuseV1Options[name]];
  // 49 = '1' 켬, 48 = '0' 끔, 114 = 'r' 지움(끈 것과 같음)
  const on = raw === 49;
  const ok = on === want;
  if (!ok) bad++;
  console.log(
    `${ok ? 'ok ' : 'BAD'} ${name} = ${on ? '켬' : '끔'} (기대: ${want ? '켬' : '끔'})`
  );
}
if (bad) {
  console.error(`fuse ${bad}개가 문서와 다릅니다.`);
  process.exit(1);
}
console.log('fuse 가 문서의 표와 같습니다.');
