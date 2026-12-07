// 안드로이드 바탕 이미지(redroid)를 CPU 구조에 맞게 고른다. direct · vm 드라이버가 같은 규칙을 쓴다.
//
// image/Dockerfile 에는 두 값이 있다:
//   ARG REDROID_IMAGE=…        기본값(FROM 에 쓰이는 값). x86_64 에서 부팅을 확인한 이미지
//   ARG REDROID_IMAGE_ARM64=…  ARM64 에서 쓸 64비트 전용(_64only) 이미지
// ARM64 에 기본 이미지를 쓰면 안 된다: 기본 이미지에는 32비트 ARM 프로그램이 들어 있고(32비트 zygote, 부팅 초반의
// boringssl_self_test32 등), Apple Silicon 처럼 32비트(AArch32)를 실행하지 못하는 CPU 에서는 그 자체 시험이 실패해
// 안드로이드 init 이 binder 를 준비하기도 전에 재부팅한다 (서비스들이 /dev/binder 를 열지 못해 끝나고, 컨테이너는 129 로 끝난다).
// 64비트 전용 이미지는 32비트 프로그램이 없어 32비트를 실행할 수 있는 ARM64 CPU 에서도 그대로 돈다.
// 고른 값은 `--build-arg REDROID_IMAGE=…` 로 넘긴다 (게스트의 android-up 은 이미 그렇게 만든다).

/** Node 의 process.arch(arm64) 와 게스트·커널 이름(aarch64) 모두 */
const ARM64 = new Set(['arm64', 'aarch64']);

/** Dockerfile 의 `ARG <name>=<값>` 줄의 값(공백 앞까지). 없으면 undefined. 이름은 이 파일의 두 상수뿐이다 */
function argOf(
  dockerfile: string,
  name: 'REDROID_IMAGE' | 'REDROID_IMAGE_ARM64'
): string | undefined {
  const prefix = `ARG ${name}=`;
  const line = dockerfile.split('\n').find((l) => l.startsWith(prefix));
  return line?.slice(prefix.length).split(/\s/)[0] || undefined;
}

/** 이 CPU 구조에서 쓸 redroid 이미지. ARM64 는 REDROID_IMAGE_ARM64(없으면 기본값). 읽지 못하면 빈 문자열 */
export function redroidImage(dockerfile: string, arch: string): string {
  return (
    (ARM64.has(arch) ? argOf(dockerfile, 'REDROID_IMAGE_ARM64') : undefined) ??
    argOf(dockerfile, 'REDROID_IMAGE') ??
    ''
  );
}

/** Dockerfile 의 기본값(FROM)과 다른 이미지를 써야 하면 그 build-arg 를, 아니면 빈 배열 (x86_64 의 build 명령은 그대로 둔다) */
export function redroidBuildArgs(dockerfile: string, arch: string): string[] {
  const image = redroidImage(dockerfile, arch);
  return image !== '' && image !== argOf(dockerfile, 'REDROID_IMAGE')
    ? ['--build-arg', `REDROID_IMAGE=${image}`]
    : [];
}
