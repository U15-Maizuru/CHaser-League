import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { alertMemory } from './alertMemory.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'league-alerts-'));
const file = path.join(dir, 'alerts.json');
afterEach(() => fs.rmSync(file, { force: true, recursive: true }));

it('起動し直しても覚えている。サーバーが変われば別に覚える。壊れたファイルは、なかったことにする', () => {
  let url = 'a';
  const m = alertMemory(file, () => `waiting:${url}`);
  expect(m.load()).toBeNull();
  m.save(5);
  url = 'b';
  expect(m.load()).toBeNull();
  expect(alertMemory(file, () => 'waiting:a').load()).toBe(5);
  url = 'a';
  m.save(null);
  expect(alertMemory(file, () => 'waiting:a').load()).toBeNull();
  fs.writeFileSync(file, '{壊れた');
  expect(alertMemory(file, () => 'waiting:a').load()).toBeNull();
});

it('書けないときも、動いているあいだは覚えている', () => {
  fs.mkdirSync(file); // ファイルとして書けない
  const m = alertMemory(file, () => 'x');
  m.save(7);
  expect(m.load()).toBe(7);
});
