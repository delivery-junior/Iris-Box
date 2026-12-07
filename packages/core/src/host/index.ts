// 실제 실행 환경: HostSystem 구현, 설정 파일(.env), 설정 폴더·Iris-EX 주소, doctor 점검, 로그 가림.
// lib/{system,errors,envfile,doctor}.mjs 를 옮겼다 (errors 의 CliError 는 api/errors.ts 의 IrisBoxError 로).
export * from './doctor.ts';
export * from './envfile.ts';
export * from './paths.ts';
export * from './redact.ts';
export * from './system.ts';
