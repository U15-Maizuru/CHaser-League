import { io, type Socket } from 'socket.io-client';

/** 画面ごとに1本の接続を作る。呼び出し側が不要になったら close() する */
export function connectGameSocket(): Socket {
  // 開発時は Vite のプロキシ経由、本番は同じオリジンのサーバーにつなぐ
  return io({ transports: ['websocket'] });
}
