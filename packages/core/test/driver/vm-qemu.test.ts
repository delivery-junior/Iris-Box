import { it } from 'vitest';
// test/vm-qemu.test.mjs 를 옮겼다 (단언 그대로).
import assert from 'node:assert/strict';
import {
  ARCHES,
  HOSTS,
  qemuArgs,
  type QemuControl,
} from '../../src/driver/index.ts';

const files = {
  kernel: '/g/vmlinuz',
  initrd: '/g/initramfs',
  os: '/h/os.qcow2',
  data: '/h/data.qcow2',
  payload: '/h/payload.tar',
  console: '/h/console.log',
  pid: '/h/qemu.pid',
};
const unix: QemuControl = {
  kind: 'unix',
  qmp: '/h/qmp.sock',
  agent: '/h/agent.sock',
};
const base = {
  memory: '3G',
  cpus: '4',
  files,
  control: unix,
  forward: { bind: '127.0.0.1', port: '3000' },
};
const after = (args: string[], flag: string) =>
  args[args.indexOf(flag) + 1] as string;
const all = (args: string[], flag: string) =>
  args.flatMap((a: string, i: number) => (a === flag ? [args[i + 1]] : []));

it('qemuArgs: Linux x86_64 는 KVM·host CPU·q35·ttyS0, 화면 없이 커널 직접 부팅', () => {
  const args = qemuArgs({ ...base, arch: ARCHES.x64!, host: HOSTS.linux! });
  assert.equal(after(args, '-accel'), 'kvm');
  assert.equal(after(args, '-cpu'), 'host');
  assert.equal(after(args, '-machine'), 'q35');
  assert.equal(after(args, '-m'), '3G');
  assert.equal(after(args, '-smp'), '4');
  assert.equal(after(args, '-kernel'), '/g/vmlinuz');
  assert.equal(after(args, '-initrd'), '/g/initramfs');
  assert.match(
    after(args, '-append'),
    /root=LABEL=irisbox-root .*console=ttyS0 psi=1/
  );
  assert.equal(after(args, '-display'), 'none');
  assert.equal(after(args, '-pidfile'), '/h/qemu.pid');
  assert.equal(after(args, '-serial'), 'file:/h/console.log');
  assert.ok(args.includes('-nodefaults'));
});

it('qemuArgs: 디스크 세 개를 serial 로 구별하고, 넘기는 파일 디스크는 읽기 전용', () => {
  const args = qemuArgs({ ...base, arch: ARCHES.x64!, host: HOSTS.linux! });
  assert.deepEqual(all(args, '-drive'), [
    'file=/h/os.qcow2,if=none,id=os,format=qcow2,discard=unmap',
    'file=/h/data.qcow2,if=none,id=data,format=qcow2,discard=unmap',
    'file=/h/payload.tar,if=none,id=payload,format=raw,readonly=on',
  ]);
  const devices = all(args, '-device');
  for (const id of ['os', 'data', 'payload'])
    assert.ok(
      devices.includes(`virtio-blk-pci,drive=${id},serial=irisbox-${id}`)
    );
});

it('qemuArgs: 포트는 지정한 주소에만 열고, adb(5555)는 넘기지 않는다', () => {
  const args = qemuArgs({
    ...base,
    arch: ARCHES.x64!,
    host: HOSTS.linux!,
    forward: { bind: '127.0.0.1', port: '3100' },
  });
  assert.equal(
    after(args, '-netdev'),
    'user,id=net0,hostfwd=tcp:127.0.0.1:3100-:3000'
  );
  assert.ok(!args.join(' ').includes('5555'));
  assert.equal(all(args, '-netdev').length, 1);
});

it('qemuArgs: 유닉스 소켓 채널 (Linux·macOS)', () => {
  const args = qemuArgs({ ...base, arch: ARCHES.x64!, host: HOSTS.linux! });
  assert.deepEqual(all(args, '-chardev'), [
    'socket,id=qmp0,path=/h/qmp.sock,server=on,wait=off',
    'socket,id=agent0,path=/h/agent.sock,server=on,wait=off',
  ]);
  assert.equal(after(args, '-mon'), 'chardev=qmp0,mode=control');
  assert.ok(
    all(args, '-device').includes(
      'virtserialport,chardev=agent0,name=org.qemu.guest_agent.0'
    )
  );
});

it('qemuArgs: Windows 는 WHPX·이름 있는 CPU 모델·127.0.0.1 TCP 채널', () => {
  const args = qemuArgs({
    ...base,
    arch: ARCHES.x64!,
    host: HOSTS.win32!,
    control: { kind: 'tcp', qmp: 41001, agent: 41002 },
  });
  assert.equal(after(args, '-accel'), 'whpx');
  assert.notEqual(after(args, '-cpu'), 'host');
  assert.deepEqual(all(args, '-chardev'), [
    'socket,id=qmp0,host=127.0.0.1,port=41001,server=on,wait=off',
    'socket,id=agent0,host=127.0.0.1,port=41002,server=on,wait=off',
  ]);
});

it('qemuArgs: Apple Silicon 은 HVF·virt 머신·ttyAMA0', () => {
  const args = qemuArgs({ ...base, arch: ARCHES.arm64!, host: HOSTS.darwin! });
  assert.equal(after(args, '-accel'), 'hvf');
  assert.equal(after(args, '-cpu'), 'host');
  assert.match(after(args, '-machine'), /^virt/);
  assert.match(after(args, '-append'), /console=ttyAMA0/);
});

it('qemuArgs: 경로의 쉼표는 옵션 구분자로 읽히지 않게 두 번 쓴다', () => {
  const args = qemuArgs({
    ...base,
    arch: ARCHES.x64!,
    host: HOSTS.linux!,
    files: { ...files, os: '/h/a,b/os.qcow2', console: '/h/a,b/c.log' },
  });
  assert.equal(
    all(args, '-drive')[0],
    'file=/h/a,,b/os.qcow2,if=none,id=os,format=qcow2,discard=unmap'
  );
  assert.equal(after(args, '-serial'), 'file:/h/a,,b/c.log');
});
