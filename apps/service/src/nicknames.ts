// ニックネームの検査。一括発行 (codes.ts) と、本人のニックネームの申請 (name-requests.ts) で共通。HTTP には依存しない。
//
// ニックネームは、参加者が自由に決められる文字列を、ランキングに出さないための仕組み。
// 検査 (文字・連絡先らしいもの・NG ワード・重複) を通ったものだけが、台帳に入って表示名になる。参加者は変えられない。

import { FALLBACK_NAME, filterPlayerName } from '@blockly-chaser/server';
import { checkLabel, loadNgWords, type LabelWarning } from '@league/invite';
import type { ServerLedger } from './server-ledger.js';

export type FormatCheck = { ok: true; label: string; warnings: LabelWarning[] } | { ok: false; message: string };

export class NicknameRules {
  /** NG ワード (Blockly CHaser の表)。表記ゆれを正規化して比べる */
  private readonly ngWords = loadNgWords();

  constructor(private readonly ledger: ServerLedger) {}

  /**
   * ニックネームの形と、使ってよい言葉かを確かめる (重複は見ない)。
   * 使えるときは、整えたニックネームと、警告 (本名らしいなど) を返す。使えないときは、その理由
   */
  vetFormat(raw: unknown): FormatCheck {
    const r = checkLabel(raw, { ngWords: this.ngWords });
    if (!r.ok) return { ok: false, message: r.message };
    // Blockly CHaser の表示名の検査も、あわせて通す (同じ辞書だが、念のため二重に)
    const filtered = filterPlayerName(r.label);
    if (filtered === FALLBACK_NAME && r.label !== FALLBACK_NAME) return { ok: false, message: 'そのニックネームは使えません' };
    return { ok: true, label: r.label, warnings: r.warnings };
  }

  /**
   * このニックネーム (表記ゆれを同じとみなす) を、失効していない発行済みのコードか、確認待ちのニックネームの申請が、すでに使っているか。
   * except: この通し番号は、重複とみなさない (付け直しのときに、自分のニックネームを直すため)
   */
  taken(label: string, except: { serial?: number } = {}): boolean {
    return this.ledger.usesLabel(label, except.serial);
  }
}
