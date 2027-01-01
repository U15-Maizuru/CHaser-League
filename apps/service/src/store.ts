// リーグのデータの保存先 (ファイル)。Render の永続ディスクや、VM のディスクに置く。
//
//   league.json            League の状態 (参加者・レーティング・対戦の集計)
//   submissions/<id>.json  提出されたプログラム
//   pairs/<id>.json        1ペア (2試合) の記録とログ。League の保存期間を過ぎたら消す
//   invite-ledger.json     参加コードの台帳 (コードは持たない。鍵と台帳から作り直せる)
//   applications/<id>.json 前の公開申請の記録 (もう使わない。前のバックアップと形をそろえるため、フォルダだけ残す)
//   profiles.json          参加者ごとの設定 (呼び名・順位表と名前を見せる範囲・管理者の非表示と除外)
//   flags.json             プログラムに付いた印 (エラー・警告。管理アプリで見る)
//   devices.json           管理に使うスマホの台帳 (登録した端末。秘密のハッシュだけ)・通知の宛先
//   vapid.json             通知 (Web Push) の鍵。なければ最初に作る
//   mobile-audit.jsonl     スマホからの管理操作の記録
//   settings.json          管理アプリで決めた、実行中に切り替える設定 (ランキングの公開・参加の受付の期限など)
//   anchors/<id>.json      管理アプリから登録した組み込みの AI (ソースはここにだけ置く)
//
// 書き込みは、一時ファイルに書いてから置き換える (途中で止まっても、壊れたファイルが残らない)。

import fs from 'node:fs';
import path from 'node:path';
import type { BotLanguage } from '@league/driver';
import { loadLedger, saveLedger, type FlagView, type LeagueContact, type Ledger, type NicknameScope, type RankingScope, type WatchSettings } from '@league/invite';
import type { LeagueSnapshot } from '@league/league';
import type { MatchRecord, MatchResult } from '@league/referee';
import { UserError } from './errors.js';
import type { StoredOrganizers } from './organizers.js';

export interface Submission {
  entryId: string;
  userId: string;
  name: string;
  language: BotLanguage;
  source: string;
  createdAt: number;
  /** 管理者が、本人の許可を得て、代わりに提出したもの */
  proxy?: true;
}

/**
 * 管理アプリから登録した組み込みの AI。リーグの参加者の ID は `anchor.<id>` (同梱の AI と同じ)。
 * ソースは、ここ (サーバーのデータ) にだけ置き、試合の実行プログラムにだけ渡す
 */
export interface StoredAnchor {
  id: string;
  name: string;
  style: string;
  summary: string;
  /** 最初のレーティング (はじめて登録したときだけ使う。以後は試合で動く) */
  rating: number;
  language: BotLanguage;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredGame {
  cool: string;
  hot: string;
  result: MatchResult;
  record: MatchRecord;
  durationMs: number;
}

export interface StoredPair {
  id: string;
  at: number;
  a: string;
  b: string;
  names: Record<string, string>;
  seed: number;
  games: [StoredGame, StoredGame];
  /** entryId → [1試合目のログ, 2試合目のログ]。本人にだけ見せる */
  logs: Record<string, [string, string]>;
}

/** 参加者ごとの設定 */
export interface Profile {
  /** 公開用の呼び名 (色 + 動物)。最初に使うときに割り当てる */
  codename?: string;
  /** 本人が選んだ、順位表にのせる範囲 (visibility.ts)。ないときは、グループの最初の値か既定 */
  rankingScope?: RankingScope;
  /** 本人が選んだ、ニックネームを見せる範囲。ないときは、グループの最初の値か既定 */
  nicknameScope?: NicknameScope;
  /**
   * 前の形: 本人が、ニックネームを公開ランキングに出してよいと言っているか。
   * true は、順位表もニックネームも「だれでも」を選んだのと同じに読む (本人が範囲を選び直すと、消える)
   */
  showNickname?: boolean;
  /** 管理者が、公開の順位表でニックネームを見せないようにしているか (本人の選択より優先) */
  hidden?: boolean;
  /** 管理者が、対戦とランキングから外している (外している間は、提出し直しもできない) */
  excluded?: true;
  /** 外したときの、管理者だけのメモ (本人には見せない) */
  excludedNote?: string;
  /** 外したときに、本人に見せる文 (ないときは、決まった文) */
  excludedMessage?: string;
}

/** 管理アプリから変えられる設定 (settings.json)。ないものは、既定 (環境変数) の値 */
export interface StoredSettings {
  /** ランキングを、ログインなしで見せる期限 (ms) */
  publicRankingUntil?: number;
  /** 一般参加を受け付ける期限 (ms。名前は、前の公開申請のまま) */
  applyOpenUntil?: number;
  /** 一般参加の人に強い警告が出たので、一般参加を止めている期限 (ms) */
  joinPausedUntil?: number;
  /** 試合を一時停止している */
  paused?: true;
  /** 試合をする PC を、動かせるときだけ動かす (なければ、いつも動かす) */
  matchPc?: 'whenever';
  /** リーグの画面の上に出すお知らせ */
  notice?: Notice;
  /** 「保護者・先生の方へ」に出す、運営者の名前と連絡先 (リポジトリには書かず、管理アプリで決める) */
  contact?: LeagueContact;
  /** 対戦から外すまでの日数 (環境変数 LEAGUE_ACTIVE_DAYS の代わりに使う) */
  activeWithinDays?: number;
  /** 組み込みの AI を使うか (環境変数 LEAGUE_ANCHORS の代わりに使う) */
  anchorsEnabled?: boolean;
  /** 保守プログラム (常設の PC) の設定。管理アプリで決めて、保守プログラムが読んで従う */
  watch?: WatchSettings;
}

/** 運営の覚え書き (どれも時刻 ms) */
export interface OpsState {
  /** 最後に、完全バックアップを取った (か、バックアップから戻した) 時刻 */
  lastBackupAt?: number;
  /** 試合を待っていることを、スマホに知らせた時刻 */
  waitingNotifiedAt?: number;
  /** バックアップが古いことを、スマホに知らせた時刻 */
  backupAgeNotifiedAt?: number;
}

export interface Notice {
  text: string;
  /** 表示の期限 (ms)。null は、消すまで */
  until: number | null;
}

/** スマホの端末の台帳。secretHash は、クッキーに入れる秘密の HMAC (秘密そのものは持たない) */
export interface DeviceRecord {
  id: string;
  name: string;
  secretHash: string;
  createdAt: number;
  lastSeenAt: number;
  /** 通知 (Web Push) の宛先 */
  push?: { endpoint: string; keys: { p256dh: string; auth: string } };
  /**
   * バックアップから戻したときの時刻。あれば、管理者が管理アプリで「再開」するまで使えない (通知も送らない)。
   * バックアップのあとで解除したスマホ (なくしたスマホ) が、戻したことで、また使えるようにならないように
   */
  heldAfterRestore?: number;
}

export interface StoredDevices {
  version: 1;
  devices: DeviceRecord[];
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const AUDIT_MAX_BYTES = 256 * 1024;
const AUDIT_KEEP_LINES = 500;

/** 主催者の操作の記録の大きさの上限と、超えたときに残す行の数 */
const ORGANIZER_AUDIT_MAX_BYTES = 2 * 1024 * 1024;
const ORGANIZER_AUDIT_KEEP_LINES = 10_000;

const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** 戻したデータを読み直しているあいだ (数秒) に、届いた要求への返事 */
export const RESTORING_MESSAGE = 'サーバーのデータを復元しています。少し待ってから、もう一度ためしてください';

type Kind = 'submissions' | 'pairs' | 'applications' | 'anchors';

export class FileStore {
  private closed = false;

  /**
   * バックアップでファイルを置き換えたので、ここからは書かせない。メモリにあるのは戻す前の状態なので、読み直し (index.ts) までのあいだに
   * 試合の結果などが届いて保存すると、戻したデータを上書きしてしまう。読み直しでは FileStore も作り直すので、元には戻さない
   */
  closeForRestore(): void {
    this.closed = true;
  }

  get closedForRestore(): boolean {
    return this.closed;
  }

  /** 書く・消す前に、必ず呼ぶ */
  assertWritable(): void {
    if (this.closed) throw new UserError(RESTORING_MESSAGE, 503);
  }

  constructor(readonly dir: string) {
    fs.mkdirSync(path.join(dir, 'submissions'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'pairs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'applications'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'anchors'), { recursive: true });
  }

  private file(kind: Kind, id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`使えない ID です: ${id}`);
    return path.join(this.dir, kind, `${id}.json`);
  }

  private write(file: string, value: unknown): void {
    this.assertWritable();
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, file);
  }

  private read<T>(file: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }

  loadLeague(): LeagueSnapshot | null {
    return this.read<LeagueSnapshot>(path.join(this.dir, 'league.json'));
  }

  saveLeague(snapshot: LeagueSnapshot): void {
    this.write(path.join(this.dir, 'league.json'), snapshot);
  }

  saveSubmission(s: Submission): void {
    this.write(this.file('submissions', s.entryId), s);
  }

  submission(entryId: string): Submission | null {
    if (!SAFE_ID.test(entryId)) return null;
    return this.read<Submission>(this.file('submissions', entryId));
  }

  hasSubmission(entryId: string): boolean {
    return SAFE_ID.test(entryId) && fs.existsSync(this.file('submissions', entryId));
  }

  /** この参加者の提出 (全部の版) の entryId。Entry が先になくなっても、残っているファイルを拾えるように、フォルダを見る */
  submissionIdsOf(userId: string): string[] {
    if (!SAFE_ID.test(userId)) return [];
    const prefix = `${userId}.`;
    return fs
      .readdirSync(path.join(this.dir, 'submissions'))
      .filter((n) => n.endsWith('.json') && n.startsWith(prefix))
      .map((n) => n.slice(0, -'.json'.length))
      .filter((id) => /^\d+$/.test(id.slice(prefix.length)));
  }

  deleteSubmission(entryId: string): void {
    this.assertWritable();
    if (SAFE_ID.test(entryId)) fs.rmSync(this.file('submissions', entryId), { force: true });
  }

  /**
   * 棋譜を 1 つずつ読んで、change が true を返したものだけ書き直す。書き直した数を返す。
   * 棋譜は、書かれた時刻 (mtime) で古いものを消すので、書き直しても、時刻は元のままにする (消える日が延びないように)
   */
  private rewritePairs(change: (p: StoredPair) => boolean): number {
    const dir = path.join(this.dir, 'pairs');
    let changed = 0;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(dir, name);
      const p = this.read<StoredPair>(file);
      if (!p || !change(p)) continue;
      const { atime, mtime } = fs.statSync(file);
      this.write(file, p);
      fs.utimesSync(file, atime, mtime);
      changed += 1;
    }
    return changed;
  }

  /** 提出したプログラムの、表示名を付け直す (ニックネームの付け直し) */
  renameSubmission(entryId: string, name: string): void {
    const s = this.submission(entryId);
    if (s) this.saveSubmission({ ...s, name });
  }

  /** 棋譜の中の、参加者の表示名を付け直す (entryId → 新しい名前)。書き直した数を返す */
  renamePairNames(names: ReadonlyMap<string, string>): number {
    return this.rewritePairs((p) => {
      let touched = false;
      for (const [id, name] of names) {
        if (id in p.names && p.names[id] !== name) {
          p.names[id] = name;
          touched = true;
        }
      }
      return touched;
    });
  }

  /** 棋譜から、この参加者たちの Bot のログを消す (プログラムを消すとき。試合の動きと結果は、相手の記録でもあるので残す) */
  removePairLogs(entryIds: ReadonlySet<string>): number {
    return this.rewritePairs((p) => {
      const ids = Object.keys(p.logs).filter((id) => entryIds.has(id));
      for (const id of ids) delete p.logs[id];
      return ids.length > 0;
    });
  }

  /** 登録した組み込みの AI (全部。ID の順) */
  loadAnchors(): StoredAnchor[] {
    const dir = path.join(this.dir, 'anchors');
    if (!fs.existsSync(dir)) return []; // 復元でフォルダごとなくなったとき
    return fs
      .readdirSync(dir)
      .filter((n) => n.endsWith('.json') && SAFE_ID.test(n.slice(0, -'.json'.length)))
      .sort()
      .flatMap((n) => {
        const a = this.read<StoredAnchor>(path.join(dir, n));
        return a ? [a] : [];
      });
  }

  saveAnchor(a: StoredAnchor): void {
    fs.mkdirSync(path.join(this.dir, 'anchors'), { recursive: true });
    this.write(this.file('anchors', a.id), a);
  }

  deleteAnchor(id: string): void {
    this.assertWritable();
    if (SAFE_ID.test(id)) fs.rmSync(this.file('anchors', id), { force: true });
  }

  savePair(p: StoredPair): void {
    this.write(this.file('pairs', p.id), p);
  }

  pair(id: string): StoredPair | null {
    if (!SAFE_ID.test(id)) return null;
    return this.read<StoredPair>(this.file('pairs', id));
  }

  /** before より前に書かれた棋譜を消す。消した数を返す */
  prunePairs(before: number): number {
    this.assertWritable();
    const dir = path.join(this.dir, 'pairs');
    let removed = 0;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (fs.statSync(file).mtimeMs < before) {
        fs.rmSync(file, { force: true });
        removed += 1;
      }
    }
    return removed;
  }

  usageBytes(): number {
    const walk = (dir: string): number => {
      let total = 0;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) total += walk(p);
        else if (ent.isFile()) total += fs.statSync(p).size;
      }
      return total;
    };
    return walk(this.dir);
  }

  loadSettings(): StoredSettings {
    return this.read<StoredSettings>(path.join(this.dir, 'settings.json')) ?? {};
  }

  saveSettings(settings: StoredSettings): void {
    this.write(path.join(this.dir, 'settings.json'), settings);
  }

  /**
   * 運営の覚え書き (最後のバックアップの時刻・知らせた時刻)。完全バックアップには入れない:
   * バックアップを取るたびに変わるので、入れると「前と同じ中身なら増やさない」が効かなくなるため
   */
  loadOpsState(): OpsState {
    return this.read<OpsState>(path.join(this.dir, 'ops-state.json')) ?? {};
  }

  saveOpsState(changes: { [K in keyof OpsState]: OpsState[K] | null }): void {
    const next = Object.fromEntries(Object.entries({ ...this.loadOpsState(), ...changes }).filter(([, v]) => v !== null));
    this.write(path.join(this.dir, 'ops-state.json'), next);
  }

  /** 参加者ごとの設定 (userId → 設定) */
  loadProfiles(): Record<string, Profile> {
    return this.read<Record<string, Profile>>(path.join(this.dir, 'profiles.json')) ?? {};
  }

  saveProfiles(profiles: Record<string, Profile>): void {
    this.write(path.join(this.dir, 'profiles.json'), profiles);
  }

  /** プログラムに付いた印 (エラー・警告)。参加者 (userId) ごとに、新しい順 (flags.ts) */
  loadFlags(): Record<string, FlagView[]> {
    return this.read<Record<string, FlagView[]>>(path.join(this.dir, 'flags.json')) ?? {};
  }

  saveFlags(flags: Record<string, FlagView[]>): void {
    this.write(path.join(this.dir, 'flags.json'), flags);
  }

  /** スマホ (管理) の端末の台帳 */
  loadDevices(): StoredDevices {
    return this.read<StoredDevices>(path.join(this.dir, 'devices.json')) ?? { version: 1, devices: [] };
  }

  saveDevices(d: StoredDevices): void {
    this.write(path.join(this.dir, 'devices.json'), d);
  }

  /** 通知 (Web Push) の VAPID 鍵。なければ null (最初に必要になったときに作る) */
  loadVapid(): VapidKeys | null {
    return this.read<VapidKeys>(path.join(this.dir, 'vapid.json'));
  }

  saveVapid(k: VapidKeys): void {
    this.write(path.join(this.dir, 'vapid.json'), k);
  }

  /** スマホからの操作の記録 (1 行 1 件の JSON)。大きくなりすぎたら、新しい側だけ残す */
  appendAudit(line: string): void {
    this.assertWritable();
    const file = path.join(this.dir, 'mobile-audit.jsonl');
    fs.appendFileSync(file, `${line}\n`, 'utf8');
    if (fs.statSync(file).size > AUDIT_MAX_BYTES) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(file, `${lines.slice(-AUDIT_KEEP_LINES).join('\n')}\n`, 'utf8');
    }
  }

  /** 新しい順の最近の記録 (JSON の文字列) */
  recentAudit(limit: number): string[] {
    try {
      const lines = fs.readFileSync(path.join(this.dir, 'mobile-audit.jsonl'), 'utf8').split('\n').filter(Boolean);
      return lines.slice(-limit).reverse();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** 主催者の台帳 (organizers.ts)。主催者・パスキーの公開鍵・主催者コードの HMAC・通知の宛先 */
  loadOrganizers(): StoredOrganizers {
    return this.read<StoredOrganizers>(path.join(this.dir, 'organizers.json')) ?? { version: 1, organizers: [] };
  }

  saveOrganizers(o: StoredOrganizers): void {
    this.write(path.join(this.dir, 'organizers.json'), o);
  }

  /** organizers.json があるか (バックアップから戻したかを見分けるのには使わない。起動のときの確かめ用) */
  hasOrganizers(): boolean {
    return fs.existsSync(path.join(this.dir, 'organizers.json'));
  }

  /** 主催者の操作の記録 (1 行 1 件の JSON)。主催者ごとに見るので、スマホの記録より多く残す */
  appendOrganizerAudit(line: string): void {
    this.assertWritable();
    const file = path.join(this.dir, 'organizer-audit.jsonl');
    fs.appendFileSync(file, `${line}\n`, 'utf8');
    if (fs.statSync(file).size > ORGANIZER_AUDIT_MAX_BYTES) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(file, `${lines.slice(-ORGANIZER_AUDIT_KEEP_LINES).join('\n')}\n`, 'utf8');
    }
  }

  /** 主催者の操作の記録 (古い順の、JSON の文字列。全部) */
  organizerAudit(): string[] {
    try {
      return fs.readFileSync(path.join(this.dir, 'organizer-audit.jsonl'), 'utf8').split('\n').filter(Boolean);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** 参加コードの台帳 (なければ、通し番号がランダムな位置から始まる空の台帳) */
  loadInviteLedger(): Ledger {
    return loadLedger(path.join(this.dir, 'invite-ledger.json'));
  }

  saveInviteLedger(ledger: Ledger): void {
    this.assertWritable();
    saveLedger(path.join(this.dir, 'invite-ledger.json'), ledger);
  }
}
