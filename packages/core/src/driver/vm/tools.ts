// vm 드라이버가 쓸 QEMU 와 게스트 이미지를 찾고, 없으면 앱에 든 목록(artifacts/vm.ts)대로 받아 둔다.
//
// QEMU 를 고르는 순서 (사용자가 QEMU 를 손으로 설치하지 않게 하는 것이 원칙 — 소유자 결정, docs/DESIGN.md):
//   1. 설정 IRIS_BOX_VM_QEMU_DIR — 시험용. 그 폴더(또는 그 아래 bin/)의 QEMU 만 쓴다
//   2. Iris-Box 가 받은 QEMU (~/.iris-box/artifacts/qemu). 목록에 이 컴퓨터용이 있는데 아직 받지 않았으면 켜기 전에 받는다
//   3. 목록에 이 컴퓨터용이 없을 때(목록의 다섯 운영체제·구조 밖)만: 이미 설치된 QEMU (PATH, 알려진 폴더) — 최소 판 이상
// 게스트 이미지: 설정·환경변수 IRIS_BOX_VM_GUEST → 받은 것 → ~/.iris-box/vm/guest (직접 만든 것) → 목록에 있으면 받는다.
//
// macOS 에서는 받은 QEMU 에 하이퍼바이저 권한(com.apple.security.hypervisor)이 든 서명이 있는지 확인하고, 없으면
// 그 자리에서 임시 서명(ad-hoc)으로 다시 넣는다 — 이 권한이 없으면 -accel hvf 가 실패한다. `codesign` 은 macOS 기본 도구다.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ArtifactId } from '../../api/artifacts.ts';
import type { ProgressListener } from '../../api/driver.ts';
import type { HostSystem } from '../../api/system.ts';
import { syncCapture, type AsyncCapture } from '../../host/capture.ts';
import type { LocalArtifactStore } from '../../artifacts/store.ts';
import { type ArtifactEntry, isPending } from '../../artifacts/manifest.ts';
import { fail, type EnvValues } from '../config.ts';
import {
  GUEST_FILES,
  MIN_SYSTEM_QEMU,
  type ArchSpec,
  type HostSpec,
} from './platform.ts';

export interface Tool {
  path: string;
  version: string;
}

export interface QemuTools {
  qemu: Tool;
  img: Tool;
  /** dir: IRIS_BOX_VM_QEMU_DIR · bundle: Iris-Box 가 받은 것 · system: 이미 설치된 것 */
  source: 'dir' | 'bundle' | 'system';
}

/** 찾은 결과. tools 가 있으면 바로 쓸 수 있고, download 가 있으면 받으면 된다. 둘 다 없으면 problem */
export type Located<T> =
  | { tools: T; download?: undefined; problem?: undefined }
  | { tools?: undefined; download: ArtifactEntry; problem?: undefined }
  | { tools?: undefined; download?: undefined; problem: string };

export interface VmToolsDeps {
  sys: HostSystem;
  host: HostSpec;
  arch: ArchSpec;
  store: LocalArtifactStore;
  /** ~/.iris-box/vm */
  vmDir: string;
  /** QEMU 를 찾을 때 `--version` 을 기다리는 방법 (데스크톱은 이벤트 루프를 막지 않는 것). 기본: sys.capture */
  capture?: AsyncCapture;
}

export const HVF_ENTITLEMENT = 'com.apple.security.hypervisor';
/** codesign -d --entitlements - --xml 의 답에서 권한 값이 참인가 */
const ENTITLED = new RegExp(
  `<key>${HVF_ENTITLEMENT.replaceAll('.', '\\.')}</key>\\s*<true\\s*/>`
);
const ENTITLEMENTS_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>${HVF_ENTITLEMENT}</key>
    <true/>
</dict>
</plist>
`;

const PROGRESS_STEP = 0.1;

/** `QEMU emulator version 8.2.2 (…)` → [8, 2]. 읽지 못하면 null */
export function qemuVersion(line: string): [number, number] | null {
  const m = /version (\d+)\.(\d+)/.exec(line);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const tooOld = (v: [number, number] | null) =>
  v !== null &&
  (v[0] < MIN_SYSTEM_QEMU[0] ||
    (v[0] === MIN_SYSTEM_QEMU[0] && v[1] < MIN_SYSTEM_QEMU[1]));

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

export function createVmTools({
  sys,
  host,
  arch,
  store,
  vmDir,
  capture = syncCapture(sys),
}: VmToolsDeps) {
  const exe = host.exe;

  /** 그 파일이 실행되면 판 한 줄과 함께 */
  async function run(path: string): Promise<Tool | null> {
    const r = await capture(path, ['--version']);
    return r.ok ? { path, version: r.out.split('\n')[0] as string } : null;
  }

  /** 앞에서부터 실행해 보고 처음 되는 것 */
  async function first(paths: readonly string[]): Promise<Tool | null> {
    for (const path of paths) {
      const found = await run(path);
      if (found) return found;
    }
    return null;
  }

  async function fromFolder(
    folder: string
  ): Promise<{ qemu: Tool | null; img: Tool | null }> {
    const pick = (name: string) =>
      first([
        join(folder, 'bin', `${name}${exe}`),
        join(folder, `${name}${exe}`),
      ]);
    const [qemu, img] = await Promise.all([pick(arch.qemu), pick('qemu-img')]);
    return { qemu, img };
  }

  /** PATH, 그다음 운영체제별로 알려진 설치 폴더 */
  function fromSystem(name: string): Promise<Tool | null> {
    return first(
      [name, ...host.searchDirs.map((d) => join(d, name))].map(
        (candidate) => `${candidate}${exe}`
      )
    );
  }

  /** 받을 수 있는 목록 항목 (이 컴퓨터용이 있고 "미정"이 아닌 것) */
  function available(id: ArtifactId): ArtifactEntry | undefined {
    const entry = store.entry(id);
    return entry && !isPending(entry) ? entry : undefined;
  }

  async function locateQemu(
    config: Readonly<EnvValues>
  ): Promise<Located<QemuTools>> {
    const missingName = (t: { qemu: Tool | null }) =>
      t.qemu ? 'qemu-img' : arch.qemu;
    const custom = config.IRIS_BOX_VM_QEMU_DIR;
    if (custom) {
      const t = await fromFolder(custom);
      return t.qemu && t.img
        ? { tools: { qemu: t.qemu, img: t.img, source: 'dir' } }
        : {
            problem: `IRIS_BOX_VM_QEMU_DIR(${custom})에서 ${missingName(t)}을(를) 실행하지 못했습니다.`,
          };
    }
    const entry = available('qemu');
    if (entry) {
      const state = store.stateSync('qemu');
      if (!state.installed) return { download: entry };
      const t = await fromFolder(state.path as string);
      return t.qemu && t.img
        ? { tools: { qemu: t.qemu, img: t.img, source: 'bundle' } }
        : {
            problem: `다운로드한 QEMU(${state.path})의 ${missingName(t)}이(가) 실행되지 않습니다. 설정 화면에서 QEMU를 삭제하고 다시 다운로드하세요.`,
          };
    }
    const [qemu, img] = await Promise.all([
      fromSystem(arch.qemu),
      fromSystem('qemu-img'),
    ]);
    if (!qemu || !img)
      return {
        problem: `${missingName({ qemu })} 명령이 없습니다. ${host.install}`,
      };
    if (tooOld(qemuVersion(qemu.version)))
      return {
        problem: `설치된 QEMU가 너무 오래되었습니다 (${qemu.version}, ${MIN_SYSTEM_QEMU.join('.')} 이상 필요). ${host.install}`,
      };
    return { tools: { qemu, img, source: 'system' } };
  }

  /** 게스트 이미지 폴더 */
  function locateGuest(config: Readonly<EnvValues>): Located<string> {
    const missingIn = (dir: string) =>
      GUEST_FILES.filter((f) => !existsSync(join(dir, f)));
    const setting = config.IRIS_BOX_VM_GUEST || sys.env.IRIS_BOX_VM_GUEST;
    const explicit = setting && resolve(setting);
    const fallback = resolve(vmDir, 'guest');
    const entry = available('guest-image');
    const problem = (dir: string) =>
      `${dir}에 ${missingIn(dir).join(', ')}이(가) 없습니다. ` +
      (entry
        ? 'IRIS_BOX_VM_GUEST 설정을 삭제하면 Iris-Box가 다운로드한 게스트 이미지를 사용합니다.'
        : '아직 배포하는 이미지가 없으므로 Linux에서 `vm/guest/build.sh`로 만든 폴더를 IRIS_BOX_VM_GUEST로 지정하세요 (docs/DESIGN.md).');
    if (explicit)
      return missingIn(explicit).length === 0
        ? { tools: explicit }
        : { problem: problem(explicit) };
    const got = entry ? store.stateSync('guest-image') : undefined;
    if (got?.installed) {
      const dir = got.path as string;
      // 받은 폴더에서 파일이 지워졌으면 쓰지 않는다 — 다시 받게 안내한다
      return missingIn(dir).length === 0
        ? { tools: dir }
        : {
            problem: `다운로드한 게스트 이미지 폴더(${dir})에 ${missingIn(dir).join(', ')}이(가) 없습니다. 그 폴더를 삭제하고 다시 시작하면 Iris-Box가 새로 다운로드합니다.`,
          };
    }
    if (missingIn(fallback).length === 0) return { tools: fallback };
    if (entry) return { download: entry };
    return { problem: problem(fallback) };
  }

  /** 점검 화면에 보일 "처음 켤 때 받습니다" 한 줄 */
  function willDownload(entry: ArtifactEntry, what: string): string {
    return `처음 시작할 때 Iris-Box가 다운로드합니다: ${what} ${entry.version} (${megabytes(entry.bytes)}, ${entry.license}, 소스: ${entry.sourceUrl})`;
  }

  async function install(
    entry: ArtifactEntry,
    step: string,
    what: string,
    onProgress?: ProgressListener
  ): Promise<void> {
    const message = `${what} ${entry.version}을(를) 다운로드하는 중 (${megabytes(entry.bytes)})`;
    sys.out(`${message}: ${entry.url}`);
    let shown = 0;
    await store.install(entry, (received, total) => {
      const fraction = total > 0 ? received / total : 0;
      onProgress?.({ step, message, fraction });
      // CLI 에는 10% 마다 한 줄
      if (fraction - shown >= PROGRESS_STEP) {
        shown = fraction;
        sys.out(`  ${Math.floor(fraction * 100)}%`);
      }
    });
  }

  /**
   * 받은 QEMU(macOS)에 하이퍼바이저 권한이 든 맞는 서명이 있는가 — 읽기만 한다 (가속 상태가 "켤 때 다시 서명합니다"를
   * 알리는 데 쓴다). 판정은 아래 ensureEntitlement 와 같고, 이벤트 루프를 막지 않는 capture 로 묻는다.
   */
  async function hasEntitlement(qemu: string): Promise<boolean> {
    const r = await capture('codesign', [
      '-d',
      '--entitlements',
      '-',
      '--xml',
      qemu,
    ]);
    if (!r.ok || !ENTITLED.test(`${r.out}${r.err}`)) return false;
    return (await capture('codesign', ['--verify', qemu])).ok;
  }

  /**
   * 받은 QEMU(macOS)에 하이퍼바이저 권한이 든 서명이 있는지 보고, 없으면 임시 서명으로 넣는다.
   * install_name_tool 같은 것이 서명을 깨뜨렸거나, 압축을 푸는 도중 서명이 떨어진 경우를 위한 것이다.
   */
  function ensureEntitlement(qemu: string): void {
    // 권한 값이 참(<true/>)이고, 서명이 파일과 맞아야(codesign --verify) 있는 것으로 본다
    const has = () => {
      const r = sys.capture('codesign', [
        '-d',
        '--entitlements',
        '-',
        '--xml',
        qemu,
      ]);
      return (
        r.ok &&
        ENTITLED.test(`${r.out}${r.err}`) &&
        sys.capture('codesign', ['--verify', qemu]).ok
      );
    };
    if (has()) return;
    // 권한 파일은 나만 들어가는(700) 새 폴더에 두고, 서명이 끝나면 폴더째 지운다
    const work = mkdtempSync(join(vmDir, '.codesign-'));
    let signed;
    try {
      const plist = join(work, 'hvf.entitlements');
      writeFileSync(plist, ENTITLEMENTS_PLIST, { mode: 0o600 });
      signed = sys.capture('codesign', [
        '--force',
        '--sign',
        '-',
        '--entitlements',
        plist,
        qemu,
      ]);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    if (!signed.ok || !has())
      fail(
        `다운로드한 QEMU에 하이퍼바이저 권한(${HVF_ENTITLEMENT})을 추가하지 못했습니다: ${(signed.err || signed.out).trim()}`,
        'host'
      );
  }

  /** 켜기 전에: 쓸 QEMU 를 정하고, 필요하면 받는다 */
  async function ensureQemu(
    config: Readonly<EnvValues>,
    onProgress?: ProgressListener
  ): Promise<QemuTools> {
    let found = await locateQemu(config);
    if (found.download) {
      await install(found.download, 'download-qemu', 'QEMU', onProgress);
      found = await locateQemu(config);
    }
    if (!found.tools)
      return fail(
        found.problem ?? 'QEMU를 다운로드했지만 찾지 못했습니다.',
        'host'
      );
    if (sys.platform === 'darwin' && found.tools.source === 'bundle')
      ensureEntitlement(found.tools.qemu.path);
    return found.tools;
  }

  async function ensureGuest(
    config: Readonly<EnvValues>,
    onProgress?: ProgressListener
  ): Promise<string> {
    let found = locateGuest(config);
    if (found.download) {
      await install(
        found.download,
        'download-guest',
        '게스트 이미지',
        onProgress
      );
      found = locateGuest(config);
    }
    if (!found.tools)
      return fail(
        found.problem ?? '게스트 이미지를 다운로드했지만 찾지 못했습니다.',
        'host'
      );
    return found.tools;
  }

  return {
    locateQemu,
    locateGuest,
    willDownload,
    ensureQemu,
    ensureGuest,
    ensureEntitlement,
    hasEntitlement,
  };
}

export type VmTools = ReturnType<typeof createVmTools>;
