import { describe, expect, it } from 'vitest';
import { ADDRESS_MESSAGES, blockedReason, ipv6Groups } from '../src/address.ts';

describe('blockedReason — 이 컴퓨터·사설망 주소는 막는다', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1', // URL 이 [::ffff:127.0.0.1] 을 이렇게 바꿔 적는다
    '::ffff:a9fe:a9fe',
    '::10.0.0.1',
    '::2',
    '192.0.2.1',
    '198.51.100.7',
    '203.0.113.9',
    '2002:a00:1::1', // 6to4 안의 10.0.0.1
    '2002:7f00:1::',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', // Teredo
    '64:ff9b::a00:1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1%eth0',
    'ff02::1',
  ])('%s 은 막는다', (address) => {
    expect(blockedReason(address)).toBe(ADDRESS_MESSAGES.private);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '100.128.0.1',
    '::ffff:8.8.8.8',
    '::8.8.8.8',
    '64:ff9b::808:808',
    '2001:4860:4860::8888',
    '2002:808:808::1', // 6to4 안의 8.8.8.8
    '2606:4700::1111',
  ])('%s 은 통과', (address) => {
    expect(blockedReason(address)).toBeNull();
  });

  it('주소가 아니면 읽을 수 없다고 한다', () => {
    expect(blockedReason('example.com')).toBe(ADDRESS_MESSAGES.unreadable);
  });
});

describe('ipv6Groups', () => {
  it('줄임(::)과 IPv4 꼬리를 여덟 칸으로 편다', () => {
    expect(ipv6Groups('::ffff:1.2.3.4')).toEqual([
      0, 0, 0, 0, 0, 0xffff, 0x102, 0x304,
    ]);
    expect(ipv6Groups('2001:db8::1')).toEqual([
      0x2001, 0xdb8, 0, 0, 0, 0, 0, 1,
    ]);
    expect(ipv6Groups('1:2:3:4:5:6:7:8')).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ipv6Groups('fe80::')).toEqual([0xfe80, 0, 0, 0, 0, 0, 0, 0]);
  });
});
