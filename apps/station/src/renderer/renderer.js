// 画面。メインとは、window.stationBridge (preload.ts) だけでやり取りする。合言葉は、メインから受け取らない (入っているかだけ)。
const bridge = window.stationBridge;
const $ = (id) => document.getElementById(id);
const BADGE = { stopped: '停止', starting: '起動中', running: '動作中', waiting: '待機中', error: '要確認' };

function badge(id, s) {
  const el = $(id);
  el.textContent = BADGE[s.state] ?? s.state;
  el.className = `badge ${s.state}`;
}

let filled = false;
function render(state) {
  const s = state.settings;
  // 入力中の欄を、メインからの更新で上書きしない。最初の 1 回だけ、保存してある値を入れる
  if (!filled) {
    filled = true;
    $('url').value = s.serverUrl;
    $('watcher-on').checked = s.watcherEnabled;
    $('runner-on').checked = s.runnerEnabled;
    $('auto-start').checked = s.autoStart;
  }
  $('summary').className = `summary ${state.summary.tone}`;
  $('summary-title').textContent = state.summary.title;
  $('summary-detail').textContent = state.summary.detail;
  $('admin-token').placeholder = s.hasAdminToken ? '設定済み (変えるときだけ入力)' : '';
  $('runner-token').placeholder = s.hasRunnerToken ? '設定済み (変えるときだけ入力)' : '';
  badge('watcher-badge', state.watcher);
  badge('runner-badge', state.runner);
  $('watcher-msg').textContent = state.watcher.message;
  $('watcher-msg').className = `status ${state.watcher.state === 'error' ? 'error' : ''}`;
  $('runner-msg').textContent = state.runner.message;
  $('runner-msg').className = `status ${state.runner.state === 'error' ? 'error' : ''}`;
  $('images-msg').textContent = state.images.message ? `Bot のイメージ: ${state.images.message}` : '';
  $('images-msg').className = `status ${state.images.state === 'error' ? 'error' : ''}`;
  $('rebuild').disabled = state.images.state === 'starting';
  $('version').textContent = `版 ${state.version}${s.canStoreTokens ? '' : ' / この PC では合言葉を保存できません'}`;
}

const logEl = $('log');
function addLog(line) {
  const t = new Date(line.at).toLocaleTimeString('ja-JP');
  logEl.textContent += `${t} [${line.source}] ${line.text}\n`;
  // 長くなりすぎないよう、古い行を落とす
  const lines = logEl.textContent.split('\n');
  if (lines.length > 600) logEl.textContent = lines.slice(-500).join('\n');
  logEl.scrollTop = logEl.scrollHeight;
}

$('save').addEventListener('click', async () => {
  const msg = $('save-msg');
  msg.className = 'status';
  msg.textContent = '保存しています…';
  const result = await bridge.save({
    serverUrl: $('url').value,
    watcherEnabled: $('watcher-on').checked,
    runnerEnabled: $('runner-on').checked,
    autoStart: $('auto-start').checked,
    adminToken: $('admin-token').value,
    runnerToken: $('runner-token').value,
  });
  if (result.error) {
    msg.className = 'status error';
    msg.textContent = result.error;
    return;
  }
  // 合言葉の欄は、保存したら空に戻す (画面に残さない)
  $('admin-token').value = '';
  $('runner-token').value = '';
  msg.textContent = '保存しました。動かします';
});
$('rebuild').addEventListener('click', () => void bridge.rebuildImages());
$('folder').addEventListener('click', () => void bridge.openDataFolder());

bridge.onState(render);
bridge.onLog(addLog);
void bridge.state().then(render);
void bridge.logs().then((lines) => lines.forEach(addLog));
