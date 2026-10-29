import { describe, expect, it } from 'vitest';
import type { NetworkInterfaceInfo } from 'node:os';
import { lanUrls } from './addresses.js';

const v4 = (address: string, internal = false): NetworkInterfaceInfo => ({ address, netmask: '255.255.255.0', family: 'IPv4', mac: '', internal, cidr: null });
const v6 = (): NetworkInterfaceInfo => ({ address: 'fe80::1', netmask: 'ffff::', family: 'IPv6', mac: '', internal: false, cidr: null, scopeid: 1 });

describe('接続アドレス', () => {
  it('自分以外から届く IPv4 だけを、URL にする', () => {
    expect(lanUrls({ lo: [v4('127.0.0.1', true)], Wi: [v6(), v4('192.168.1.20')] }, 3000)).toEqual(['http://192.168.1.20:3000']);
  });

  it('仮想ネットワークは後ろに回す', () => {
    const urls = lanUrls({ 'vEthernet (WSL)': [v4('172.20.0.1')], 'Wi-Fi': [v4('192.168.0.5')] }, 3001);
    expect(urls).toEqual(['http://192.168.0.5:3001', 'http://172.20.0.1:3001']);
  });

  it('届くアドレスがなければ空', () => {
    expect(lanUrls({}, 3000)).toEqual([]);
  });
});
