// 管理者による、招待コードの一括発行・失効・一覧。HTTP には依存しない (routes-admin.ts が HTTP とつなぐ)。
//
// ニックネームは、参加者が自由に決められる文字列を、ランキングに出さないための仕組み。管理者が一覧で渡し、
// 検査 (文字・連絡先らしいもの・NG ワード・重複) を通ったものだけが、台帳に入って表示名になる。参加者は変えられない。

import { FALLBACK_NAME, filterPlayerName } from '@blockly-chaser/server';
import { WARNING_TEXT, checkLabel, expiryDayOf, loadNgWords, normalizeForMatch, type IssueResult, type IssuedView, type LabelWarning } from '@league/invite';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import type { ServerLedger } from './server-ledger.js';

/** 一度に発行できる人数 */
export const MAX_BATCH = 500;
/** グループの名前の長さの上限 */
export const GROUP_NAME_MAX = 20;
/** 有効日数の上限 */
export const CODE_DAYS_MAX = 3000;

export class CodeAdmin {
  /** NG ワード (Blockly CHaser の表)。表記ゆれを正規化して比べる */
  private readonly ngWords = loadNgWords();

  constructor(
    private readonly ledger: ServerLedger,
    private readonly config: ServiceConfig,
    private readonly now: () => number,
  ) {}

  /**
   * ニックネームの形と、使ってよい言葉かを確かめる (重複は見ない)。
   * 使えるときは、整えたニックネームと、警告 (本名らしいなど) を返す。使えないときは、その理由
   */
  private vetFormat(raw: unknown): { ok: true; label: string; warnings: LabelWarning[] } | { ok: false; message: string } {
    const r = checkLabel(raw, { ngWords: this.ngWords });
    if (!r.ok) return { ok: false, message: r.message };
    // Blockly CHaser の表示名の検査も、あわせて通す (同じ辞書だが、念のため二重に)
    const filtered = filterPlayerName(r.label);
    if (filtered === FALLBACK_NAME && r.label !== FALLBACK_NAME) return { ok: false, message: 'そのニックネームは使えません' };
    return { ok: true, label: r.label, warnings: r.warnings };
  }

  /** グループの名前を整える。使えなければ UserError */
  private vetGroupName(raw: unknown): string {
    if (typeof raw !== 'string') throw new UserError('グループの名前を入れてください');
    const name = raw.normalize('NFC').replace(/[\x00-\x1F\x7F]/g, '').replace(/\s+/g, ' ').trim();
    if (name === '') throw new UserError('グループの名前を入れてください');
    if ([...name].length > GROUP_NAME_MAX) throw new UserError(`グループの名前は ${GROUP_NAME_MAX} 文字までにしてください`);
    return name;
  }

  /**
   * 一括発行 (講習会で配る、など)。1 人でも検査に通らなければ、1 人も発行しない (問題は行ごとに返す)。
   * groupName: 同じ名前 (表記ゆれを同じとみなす) のグループがあれば、それに入れ、なければ作る。
   * days: 有効日数。省略すると、入れるグループの既定 (新しいグループは、サーバーの既定 LEAGUE_CODE_DAYS)。noExpiry: 期限なし
   */
  issueBatch(rawLabels: unknown, options: { groupName?: unknown; days?: unknown; noExpiry?: unknown } = {}): IssueResult {
    if (!Array.isArray(rawLabels) || rawLabels.length === 0) throw new UserError('ニックネームの一覧を指定してください');
    if (rawLabels.length > MAX_BATCH) throw new UserError(`一度に発行できるのは ${MAX_BATCH} 人までです`);

    const groupName = this.vetGroupName(options.groupName);
    const group = this.ledger.groupIdByName(groupName);

    // 有効日数: 指定があればそれ。なければ、入れるグループの既定 (新しいグループは、サーバーの既定)
    let days: number | null;
    if (options.noExpiry === true) days = null;
    else if (options.days !== undefined) {
      const d = options.days;
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > CODE_DAYS_MAX) throw new UserError(`有効日数は 1〜${CODE_DAYS_MAX} の整数にしてください`);
      days = d;
    } else days = group === undefined ? this.config.codeDays : (this.ledger.groupById(group)?.validityDays ?? null);

    // 検査: 1人ずつ。この一覧の中での重複も止める
    const problems: string[] = [];
    const warnings: IssueResult['warnings'] = [];
    const labels: string[] = [];
    const seen = new Set<string>();
    rawLabels.forEach((raw, i) => {
      const where = `${i + 1} 人目「${typeof raw === 'string' ? raw : ''}」`;
      const r = this.vetFormat(raw);
      if (!r.ok) return void problems.push(`${where}: ${r.message}`);
      const key = normalizeForMatch(r.label);
      if (seen.has(key)) return void problems.push(`${where}: この一覧の中に、同じニックネームがあります`);
      seen.add(key);
      if (this.ledger.usesLabel(r.label)) return void problems.push(`${where}: もう使われているニックネームです`);
      for (const w of r.warnings) warnings.push({ index: i + 1, nickname: r.label, message: WARNING_TEXT[w] });
      labels.push(r.label);
    });
    if (problems.length > 0) throw new UserError(`ニックネームに問題があります。直して、もう一度発行してください\n  ${problems.join('\n  ')}`);

    const now = this.now();
    const expiryDay = days === null ? null : expiryDayOf(now) + days - 1;
    // 新しいグループは、この発行の有効日数を、グループの既定にして、発行と同じ保存で作る
    const created = this.ledger.allocate(labels, group === undefined ? { newGroup: { name: groupName, validityDays: days }, expiryDay, now } : { group, expiryDay, now });
    console.log(`[league] 管理 API で、招待コードを ${created.length} 件発行しました (グループ「${groupName}」)`);
    return {
      entries: created.map((e) => ({ serial: e.serial, nickname: e.label, code: this.ledger.code(e), expiresAt: this.ledger.expiresAt(e) })),
      warnings,
    };
  }

  /** 発行したコードを失効させる。そのコードのセッションも、すぐに使えなくなる (ログインの確認で、台帳を見るため) */
  revoke(serial: unknown): void {
    if (typeof serial !== 'number' || !Number.isInteger(serial)) throw new UserError('通し番号を指定してください');
    const r = this.ledger.revoke(serial);
    if (r === 'not-found') throw new UserError('発行したコードではありません', 404);
    if (r === 'already-revoked') throw new UserError('すでに失効しています', 409);
    console.log(`[league] 管理 API で、通し番号 ${serial} のコードを失効させました`);
  }

  issuedList(): IssuedView[] {
    return this.ledger.issuedList();
  }
}
