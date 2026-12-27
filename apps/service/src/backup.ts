// 完全バックアップ: データの置き場 (store.ts の説明にあるファイル) を、1 つの JSON にまとめる・そこから戻す。
//
//   { format: 'league-backup', version: 1, createdAt, includesPairs, files: { 'league.json': {...}, 'submissions/u1.1.json': {...}, ... } }
//
// ニックネームやプログラム・通知の鍵 (秘密鍵)・登録した組み込みの AI のソース (anchors/) も入るので、共有しない。前の公開申請の記録 (applications/) は、残っていれば含める。
// 棋譜 (pairs/) は大きいので、頼まれたときだけ含める。含めないバックアップから戻すと、棋譜は空になる (League の集計は戻る)。
//
// スマホの管理 (devices.json: 登録したスマホ・通知の宛先、vapid.json: 通知の鍵) も入れる。ディスクを失っても、スマホが
// 登録し直しなしで使えるようにするため。ほかのファイルと違い、戻すときは「このサーバーに、スマホの登録がまだないとき」だけ戻す:
// 古いバックアップで戻したときに、そのあとで解除したスマホ (なくしたスマホ) が、また使えるようになってしまわないように。
// 登録がないときに戻すスマホは、
//   - いちばん新しいバックアップから戻すとき (呼ぶ側が latest と伝える): そのまま使える。スマホを解除すると、保守プログラムと管理アプリが
//     すぐにバックアップを取り直すので、いちばん新しいものには、解除したスマホが入っていない (devices.ts の lastRemovedAt)
//   - それ以外 (古いバックアップを選んで戻すとき): バックアップのあとで解除したものが混ざりうるので、全部を「戻したので止めている」にして、
//     管理者が管理アプリで見直して再開する (heldAfterRestore)

import fs from 'node:fs';
import path from 'node:path';
import { checkLedgerShape } from '@league/invite';
import { UserError } from './errors.js';

export const BACKUP_FORMAT = 'league-backup';
export const BACKUP_VERSION = 1;

/** 置き場の直下にあるファイル。戻すときは、バックアップにないものを消す */
const STATE_FILES = ['league.json', 'settings.json', 'profiles.json', 'invite-ledger.json', 'flags.json'] as const;
/** スマホの管理のファイル。戻すときは、サーバーにスマホの登録 (devices.json) がまだないときだけ、2 つとも戻す。消すことはしない */
export const DEVICE_FILES = ['devices.json', 'vapid.json'] as const;
/**
 * 主催者の台帳 (主催者・パスキーの公開鍵・主催者コードの HMAC・通知の宛先)。戻すときは、バックアップにあれば戻し、なければいまのものを残す。
 * いちばん新しいバックアップの台帳を戻すとき (latest) は、主催者はそのまま使える (資格を取り上げると、すぐにバックアップを取り直すので、
 * いちばん新しいものには反映されている。organizers.ts の lastRevokedAt)。
 * それ以外 (古いバックアップ・台帳のないバックアップ) は、全部「見直し待ち」(heldAfterRestore) にする: グループの番号が巻き戻り、
 * バックアップのあとで止めた・消した主催者や、解除したパスキーも戻るため。管理者が管理アプリで見直して再開する
 */
export const ORGANIZER_FILE = 'organizers.json';
/** 置き場の直下にあるファイル (これだけを対象にする) */
const ROOT_FILES = [...STATE_FILES, ...DEVICE_FILES, ORGANIZER_FILE] as const;
/** 1 ファイル 1 件で持つフォルダ */
const DIRS = ['submissions', 'applications', 'pairs', 'anchors'] as const;
type Dir = (typeof DIRS)[number];

const SAFE_NAME = /^[A-Za-z0-9._-]{1,64}\.json$/;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: number;
  includesPairs: boolean;
  files: Record<string, unknown>;
}

export interface BackupSummary {
  createdAt: number;
  includesPairs: boolean;
  submissions: number;
  applications: number;
  pairs: number;
  hasLeague: boolean;
}

function readJson(file: string): unknown | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** 置き場の全ファイルを、1 つのバックアップにする */
export function createBackup(dir: string, now: number, options: { includePairs?: boolean } = {}): Backup {
  const includePairs = options.includePairs === true;
  const files: Record<string, unknown> = {};
  for (const name of ROOT_FILES) {
    const v = readJson(path.join(dir, name));
    if (v !== undefined) files[name] = v;
  }
  for (const d of DIRS) {
    if (d === 'pairs' && !includePairs) continue;
    const sub = path.join(dir, d);
    if (!fs.existsSync(sub)) continue;
    for (const name of fs.readdirSync(sub)) {
      if (!SAFE_NAME.test(name)) continue; // 書き込み途中の一時ファイルなどは入れない
      const v = readJson(path.join(sub, name));
      if (v !== undefined) files[`${d}/${name}`] = v;
    }
  }
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now, includesPairs: includePairs, files };
}

/** 受け取ったものが、戻せるバックアップか確かめる。だめなら UserError */
export function parseBackup(input: unknown): Backup {
  const b = input as Partial<Backup> | null;
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) throw new UserError('完全バックアップのファイルではありません (古い「台帳と申請の写し」では戻せません)');
  if (b.version !== BACKUP_VERSION) throw new UserError(`このバックアップの版 (${String(b.version)}) には対応していません`);
  if (typeof b.createdAt !== 'number' || !Number.isFinite(b.createdAt)) throw new UserError('バックアップの作成時刻が正しくありません');
  if (typeof b.includesPairs !== 'boolean') throw new UserError('バックアップの内容が正しくありません');
  if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files)) throw new UserError('バックアップの内容が正しくありません');
  for (const [key, value] of Object.entries(b.files)) {
    const slash = key.indexOf('/');
    const ok = slash < 0 ? (ROOT_FILES as readonly string[]).includes(key) : (DIRS as readonly string[]).includes(key.slice(0, slash)) && SAFE_NAME.test(key.slice(slash + 1));
    if (!ok) throw new UserError(`バックアップに、知らないファイルが入っています: ${key.slice(0, 80)}`);
    if (value === null || typeof value !== 'object') throw new UserError(`バックアップのファイルの中身が正しくありません: ${key}`);
  }
  const devices = b.files['devices.json'];
  const vapid = b.files['vapid.json'];
  const deviceProblem = devices === undefined ? null : checkDevicesShape(devices);
  if (deviceProblem) throw new UserError(`バックアップの、スマホの登録の形が正しくありません (${deviceProblem})`);
  if (vapid !== undefined && !isVapid(vapid)) throw new UserError('バックアップの、通知の鍵の形が正しくありません');
  const organizers = b.files[ORGANIZER_FILE];
  if (organizers !== undefined && !isOrganizers(organizers)) throw new UserError('バックアップの、主催者の台帳の形が正しくありません');
  // 古い形式の台帳 (グループの記録がない) は、自動では変換しない。戻すと、サーバーが台帳を読めなくなるので、戻す前に断る
  const ledger = b.files['invite-ledger.json'];
  const ledgerProblem = ledger === undefined ? null : checkLedgerShape(ledger);
  if (ledgerProblem) throw new UserError(`このバックアップは、台帳の形式が古いため、戻せません (${ledgerProblem})`);
  if (Object.keys(b.files).length === 0) throw new UserError('バックアップに、ファイルが 1 つも入っていません (戻すと、データが全部消えるので、断ります)');
  return b as Backup;
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 2000;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isVapid(v: unknown): boolean {
  const k = v as { publicKey?: unknown; privateKey?: unknown } | null;
  return !!k && typeof k === 'object' && isStr(k.publicKey) && isStr(k.privateKey);
}

function isOrganizers(v: unknown): boolean {
  const d = v as { version?: unknown; organizers?: unknown } | null;
  if (!d || typeof d !== 'object' || d.version !== 1 || !Array.isArray(d.organizers)) return false;
  return (d.organizers as Record<string, unknown>[]).every(
    (o) => o && typeof o === 'object' && isStr(o.id) && isStr(o.name) && Array.isArray(o.groups) && Array.isArray(o.pendingGroups) && Array.isArray(o.passkeys) && Array.isArray(o.push) && isNum(o.expiresAt),
  );
}

/** スマホの台帳の形を確かめる (戻したあと、そのまま読むので)。問題がなければ null */
function checkDevicesShape(v: unknown): string | null {
  const d = v as { version?: unknown; devices?: unknown } | null;
  if (!d || typeof d !== 'object' || d.version !== 1 || !Array.isArray(d.devices)) return '台帳の形が違います';
  for (const x of d.devices as Record<string, unknown>[]) {
    if (!x || typeof x !== 'object' || !isStr(x.id) || !isStr(x.name) || !isStr(x.secretHash) || !isNum(x.createdAt) || !isNum(x.lastSeenAt)) return 'スマホの記録の形が違います';
    if (x.push !== undefined) {
      const p = x.push as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
      if (!p || typeof p !== 'object' || !isStr(p.endpoint) || !p.endpoint.startsWith('https://') || !isStr(p.keys?.p256dh) || !isStr(p.keys?.auth)) return '通知の宛先の形が違います';
    }
  }
  return null;
}

/** 戻すスマホの登録を、全部「戻したので止めている」にする (管理者が再開するまで使えない) */
function holdDevices(value: unknown, now: number): unknown {
  const d = value as { version: 1; devices: Record<string, unknown>[] };
  return { ...d, devices: d.devices.map((x) => ({ ...x, heldAfterRestore: now })) };
}

export function summarize(b: Backup): BackupSummary {
  const count = (d: Dir): number => Object.keys(b.files).filter((k) => k.startsWith(`${d}/`)).length;
  return {
    createdAt: b.createdAt,
    includesPairs: b.includesPairs,
    submissions: count('submissions'),
    applications: count('applications'),
    pairs: count('pairs'),
    hasLeague: 'league.json' in b.files,
  };
}

/**
 * バックアップの内容で、置き場を置き換える。バックアップにないファイルは消す (棋譜は、バックアップに含まれているときだけ置き換える)。
 * 呼ぶ前に、いまの状態のバックアップを取っておくこと (routes-admin.ts)。動いているプロセスのメモリは更新しないので、呼んだあとに再起動する。
 * latest: いちばん新しいバックアップか。そうなら、戻したスマホと主催者を止めない (このファイルの先頭と、ORGANIZER_FILE の説明)
 */
export function restoreBackup(dir: string, b: Backup, now: number = Date.now(), options: { latest?: boolean } = {}): BackupSummary {
  // スマホの管理のファイルは、このサーバーにスマホの登録がまだないときだけ戻す (ディスクを失ったあと)。
  // 登録がすでにあれば、いまの登録を守る (古いバックアップで、解除したスマホが復活しないように)。
  // vapid.json は、起動のときに作られているので、「ない」ではなく、devices.json で見分ける
  const restoreDevices = !fs.existsSync(path.join(dir, 'devices.json'));
  // まず、新しい中身を一時のファイルに全部書く。途中で失敗しても、置き場は元のまま
  const staged: { target: string; tmp: string }[] = [];
  try {
    for (const [key, value] of Object.entries(b.files)) {
      if (!restoreDevices && (DEVICE_FILES as readonly string[]).includes(key)) continue;
      if (key === ORGANIZER_FILE) continue; // 下で書く (見直し待ちにするかを決める)
      const target = path.join(dir, ...key.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.restore.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(key === 'devices.json' && options.latest !== true ? holdDevices(value, now) : value), 'utf8');
      staged.push({ target, tmp });
    }
    // 主催者の台帳: バックアップのもの (なければ、いまのもの) を書く。いちばん新しいバックアップのもの以外は、全部「見直し待ち」にする
    const keepOrganizers = options.latest === true && b.files[ORGANIZER_FILE] !== undefined;
    const organizers = (b.files[ORGANIZER_FILE] ?? readJson(path.join(dir, ORGANIZER_FILE))) as { version: 1; organizers: Record<string, unknown>[] } | undefined;
    const target = path.join(dir, ORGANIZER_FILE);
    if (organizers !== undefined) {
      fs.writeFileSync(`${target}.restore.tmp`, JSON.stringify({ ...organizers, organizers: organizers.organizers.map((o) => (keepOrganizers ? o : { ...o, heldAfterRestore: now })) }), 'utf8');
      staged.push({ target, tmp: `${target}.restore.tmp` });
    }
  } catch (e) {
    for (const s of staged) fs.rmSync(s.tmp, { force: true });
    throw e;
  }
  // バックアップにないファイルを消す
  const keep = new Set(Object.keys(b.files));
  for (const name of STATE_FILES) if (!keep.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  for (const d of DIRS) {
    if (d === 'pairs' && !b.includesPairs) continue;
    const sub = path.join(dir, d);
    if (!fs.existsSync(sub)) continue;
    for (const name of fs.readdirSync(sub)) if (SAFE_NAME.test(name) && !keep.has(`${d}/${name}`)) fs.rmSync(path.join(sub, name), { force: true }); // 書いたばかりの一時ファイル (.restore.tmp) は消さない
  }
  for (const s of staged) fs.renameSync(s.tmp, s.target);
  return summarize(b);
}
