// 他の端末 (タブレットなど) から接続するためのアドレスを調べる。
// デスクトップ版はサーバーを同梱していて、同じネットワークの端末から http://<このPCのアドレス>:<ポート> で遊べる。

import type { NetworkInterfaceInfo } from 'node:os';

/** 自分以外の端末から届く IPv4 アドレスを、URL にして返す (仮想ネットワークは後ろに回す) */
export function lanUrls(interfaces: Record<string, NetworkInterfaceInfo[] | undefined>, port: number): string[] {
  const virtual = /vethernet|virtualbox|vmware|docker|wsl|loopback|bluetooth|tailscale|zerotier/i;
  const found: { url: string; virtual: boolean }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const info of list ?? []) {
      // family は Node の版によって 'IPv4' か 4 で返る
      const v4 = info.family === 'IPv4' || (info.family as unknown) === 4;
      if (v4 && !info.internal) found.push({ url: `http://${info.address}:${port}`, virtual: virtual.test(name) });
    }
  }
  return found.sort((a, b) => Number(a.virtual) - Number(b.virtual)).map((f) => f.url);
}
