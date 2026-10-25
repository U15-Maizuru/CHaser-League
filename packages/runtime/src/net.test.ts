import { describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io-client';
import { EVENTS } from '@blockly-chaser/protocol';
import { NetGameApi, ProgramRunner, NOT_READY_MESSAGE } from './index.js';

/**
 * サーバーの代わりに、送られた要求へすぐ答える偽の socket。
 * get_ready と行動 (walk) には周辺情報を返し、送られたイベントを記録する。
 */
function fakeSocket() {
  const handlers = new Map<string, Set<(...a: any[]) => void>>();
  const sent: string[] = [];
  const fire = (ev: string, payload: unknown): void => {
    for (const fn of [...(handlers.get(ev) ?? [])]) fn(payload);
  };
  const reply: Record<string, string> = {
    [EVENTS.GET_READY]: EVENTS.GET_READY_REC,
    [EVENTS.MOVE_PLAYER]: EVENTS.MOVE_REC,
  };
  const socket = {
    on(ev: string, fn: (...a: any[]) => void) {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
      return socket;
    },
    off(ev: string, fn: (...a: any[]) => void) {
      handlers.get(ev)?.delete(fn);
      return socket;
    },
    emit(ev: string) {
      sent.push(ev);
      const rec = reply[ev];
      if (rec) queueMicrotask(() => fire(rec, { rec_data: [0, 0, 0, 0, 1, 0, 0, 0, 0] }));
      return socket;
    },
  };
  return { socket: socket as unknown as Socket, sent };
}

function run(code: string, api: NetGameApi) {
  const out: string[] = [];
  const runner = new ProgramRunner(code, api, { print: (t) => out.push(t) }, { tickMs: 0 });
  runner.start();
  return { runner, text: () => out.join('') };
}

describe('NetGameApi: ターンの外の行動', () => {
  it('get_ready → 行動 は、ふつうに送られる', async () => {
    const { socket, sent } = fakeSocket();
    const api = new NetGameApi(socket);
    const { runner } = run('get_ready(); move_player("right");', api);
    expect(await runner.finished).toBe('complete');
    expect(sent).toEqual([EVENTS.GET_READY, EVENTS.MOVE_PLAYER]);
  });

  it('get_ready の前に行動すると、送らずに案内を出して止まる (固まらない)', async () => {
    const { socket, sent } = fakeSocket();
    const api = new NetGameApi(socket);
    const { runner, text } = run('move_player("right");', api);
    expect(await runner.finished).toBe('error');
    expect(text()).toContain(NOT_READY_MESSAGE);
    expect(sent).not.toContain(EVENTS.MOVE_PLAYER);
  });

  it('1ターンに2回行動すると、2回目は送らずに案内を出して止まる', async () => {
    const { socket, sent } = fakeSocket();
    const api = new NetGameApi(socket);
    const { runner, text } = run('get_ready(); move_player("right"); look("left");', api);
    expect(await runner.finished).toBe('error');
    expect(text()).toContain(NOT_READY_MESSAGE);
    expect(sent).toEqual([EVENTS.GET_READY, EVENTS.MOVE_PLAYER]);
  });
});
