// Pyodide を動かす Web Worker。生徒の Python コードは、この Worker の中だけで動く。
// メインスレッド (src/python/host.ts) とは postMessage でやり取りする:
//   要求: { id, cmd, payload }   cmd = init | load | newTurn | step
//   応答: { id, ok, result } または { id, ok: false, error }
//   通知: { type: 'console', text }   (print() の出力)
//
// load / newTurn / step の中身は packages/pylib/py/host.py にある (CPython のテストと同じコード)。
// 注意: これは単独のファイルとして配信する (ビルドを通さない)。import は使えない。
/* global importScripts, loadPyodide */
importScripts(new URL('pyodide.js', self.location.href).href);

(function () {
  var pyodide = null;

  function post(message) {
    self.postMessage(message);
  }

  // Python の print() が呼ぶ出力関数
  self.writeToConsole = function (text) {
    post({ type: 'console', text: String(text) });
  };

  // Pyodide の初期化が済んだ後に、Worker 内で使わない機能を無効化する (生徒のコードに通信させない)
  function disableUnusedFeatures() {
    ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'indexedDB', 'caches'].forEach(function (name) {
      try {
        Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
      } catch (e) {
        try {
          self[name] = undefined;
        } catch (e2) {
          /* noop */
        }
      }
    });
  }

  var CONSOLE_BRIDGE =
    'import sys\n' +
    'class ConsoleOutput:\n' +
    '    def __init__(self):\n' +
    "        self.buffer = ''\n" +
    '    def write(self, s):\n' +
    "        if s != '\\n':\n" +
    '            self.buffer += s\n' +
    '        else:\n' +
    '            from js import writeToConsole\n' +
    '            writeToConsole(self.buffer)\n' +
    "            self.buffer = ''\n" +
    '    def flush(self):\n' +
    '        pass\n' +
    'sys.stdout = sys.stderr = ConsoleOutput()\n';

  // 周辺9マスの初期値。不正な形式なら null (Python 側で 0 が9個になる)
  function sanitizeMapInfo(value) {
    if (!Array.isArray(value) || value.length !== 9) return null;
    for (var i = 0; i < 9; i++) {
      if (typeof value[i] !== 'number' || !isFinite(value[i]) || value[i] < 0 || value[i] > 3) return null;
    }
    return value.slice();
  }

  var MAX_CODE_LENGTH = 100000;

  var handlers = {
    init: async function () {
      pyodide = await loadPyodide({ indexURL: new URL('./', self.location.href).href });
      pyodide.runPython(CONSOLE_BRIDGE);
      disableUnusedFeatures();
      return true;
    },

    load: async function (p) {
      if (typeof p.code !== 'string' || p.code.length > MAX_CODE_LENGTH) throw new Error('コードが長すぎます');
      if (typeof p.lib !== 'string' || typeof p.transformer !== 'string' || typeof p.hostCode !== 'string') throw new Error('invalid payload');

      if (p.mode === 'net') {
        // 生徒のコードは from lib.pyCHaser import * と書くので、lib/pyCHaser.py としてファイルに置く
        if (!pyodide.FS.analyzePath('lib').exists) pyodide.FS.mkdir('lib');
        pyodide.FS.writeFile('lib/pyCHaser.py', p.lib);
      }
      await pyodide.runPythonAsync(p.transformer);
      await pyodide.runPythonAsync(p.hostCode);

      var initial = sanitizeMapInfo(p.initialMapInfo);
      pyodide.globals.set('_load_mode', p.mode === 'tutorial' ? 'tutorial' : 'net');
      pyodide.globals.set('_load_code', p.code);
      pyodide.globals.set('_load_lib', p.lib);
      pyodide.globals.set('_load_init', initial ? JSON.stringify(initial) : null);
      var json = await pyodide.runPythonAsync('host_load(_load_mode, _load_code, _load_lib, _load_init)');
      return JSON.parse(json);
    },

    newTurn: async function () {
      pyodide.runPython('host_new_turn()');
      return true;
    },

    // ジェネレータを1歩進める。戻り値: [done, 命令コード または 結果]
    step: async function (p) {
      var stepFn = pyodide.globals.get('host_step');
      try {
        var arg = p.value === null || p.value === undefined ? null : JSON.stringify(p.value);
        return JSON.parse(stepFn(arg));
      } finally {
        stepFn.destroy();
      }
    },
  };

  self.onmessage = async function (event) {
    var data = event.data;
    if (!data || typeof data.id !== 'number') return;
    var handler = Object.prototype.hasOwnProperty.call(handlers, data.cmd) ? handlers[data.cmd] : null;
    if (!handler) {
      post({ id: data.id, ok: false, error: 'unknown command' });
      return;
    }
    try {
      var result = await handler(data.payload || {});
      post({ id: data.id, ok: true, result: result });
    } catch (err) {
      post({ id: data.id, ok: false, error: (err && err.message) || String(err) });
    }
  };
})();
