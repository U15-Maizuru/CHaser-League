// 組み込みの AI (基準 Bot) の、リーグでの扱い。台帳 (AnchorRegistry: 同梱の AI と、登録した AI の定義とソース) と、
// リーグの成績 (League の Entry) をつなぐ。
//
//   使う・使わない   管理アプリで決めた値 (settings.json)。なければ、環境変数の既定
//   登録・差し替え・削除・定義ファイル   管理アプリ。変えたら、リーグの参加者をすぐ合わせる
//   段階 (Lv.)       強さ (レーティング − 2×RD) の低い順に、自動で付ける。管理アプリとランキングで同じ値

import { createHash } from 'node:crypto';
import type { AnchorBot } from '@league/anchors';
import type { AnchorInput, AnchorsState } from '@league/invite';
import type { League, RankingResult } from '@league/league';
import { AnchorRegistry, anchorLevels, type AnchorDef, type AnchorProgram } from './anchor-registry.js';
import type { ServiceConfig } from './config.js';
import { UserError } from './errors.js';
import type { FileStore } from './store.js';

type RankingRow = RankingResult['anchors'][number];

/** ランキングに並べる組み込みの AI の行 (userId は出さない。段階・戦い方・説明つき) */
export type AnchorRankingRow = Omit<RankingRow, 'userId'> & Pick<AnchorBot, 'style' | 'summary'> & { level: number };

export class Anchors {
  /** 同梱の AI と、管理アプリから登録した AI の定義 */
  private readonly registry: AnchorRegistry;
  /** 使うか (管理アプリで決めた値。なければ、環境変数の既定) */
  private enabled: boolean;

  constructor(
    private readonly store: FileStore,
    private readonly config: Pick<ServiceConfig, 'anchors' | 'anchorsEnabled'>,
    private readonly league: League,
    private readonly now: () => number,
    /** リーグの状態を保存する */
    private readonly save: () => void,
  ) {
    this.registry = new AnchorRegistry(store, config.anchors);
    this.enabled = store.loadSettings().anchorsEnabled ?? config.anchorsEnabled;
    this.sync();
  }

  /** 組み込みの AI の参加者の ID か (使っていないときも、定義があれば true) */
  has(entryId: string): boolean {
    return this.registry.has(entryId);
  }

  /** 試合に使うプログラム。組み込みの AI でなければ null */
  program(entryId: string): AnchorProgram | null {
    return this.registry.program(entryId);
  }

  /** 使うか・定義・成績 (管理アプリ) */
  state(): AnchorsState {
    return {
      enabled: this.enabled,
      defaultEnabled: this.config.anchorsEnabled,
      list: this.withLevels().map(([id, a, level]) => {
        const e = this.league.entry(id);
        return {
          id,
          key: a.id,
          builtIn: a.builtIn,
          language: a.language,
          name: a.name,
          level,
          style: a.style,
          summary: a.summary,
          rating: Math.round(e?.rating ?? a.rating),
          initialRating: a.rating,
          games: e?.games ?? 0,
          wins: e?.wins ?? 0,
          draws: e?.draws ?? 0,
          losses: e?.losses ?? 0,
        };
      }),
    };
  }

  /** ランキングの組み込みの AI の行に、段階・戦い方・説明を付ける (定義のなくなったものは出さない) */
  rankingRows(rows: readonly RankingRow[]): AnchorRankingRow[] {
    const known = rows.filter((row) => this.registry.has(row.id));
    const levels = anchorLevels(known);
    return known.map((row) => {
      const a = this.registry.get(row.id)!;
      const { userId: _userId, ...rest } = row;
      return { ...rest, level: levels.get(row.id)!, style: a.style, summary: a.summary };
    });
  }

  /** 使う・使わない (管理アプリ。環境変数より優先し、再起動しても残る)。使わないときは退役させる (成績は残る) */
  setEnabled(enabled: unknown): void {
    if (typeof enabled !== 'boolean') throw new UserError('組み込みの AI を使うかどうかの指定が正しくありません');
    this.enabled = enabled;
    this.store.saveSettings({ ...this.store.loadSettings(), anchorsEnabled: enabled });
    this.changed();
    console.log(`[league] 管理アプリで、組み込みの AI を${enabled ? '使う' : '使わない'}ようにしました`);
  }

  /** 登録する (管理アプリ)。使う設定なら、すぐ対戦に入る。前に同じ ID で使っていた AI の成績は、引き継ぐ */
  add(input: unknown): void {
    const a = this.registry.add(input, this.now());
    this.changed();
    console.log(`[league] 管理アプリで、組み込みの AI ${a.id} (${a.name}) を登録しました`);
  }

  /** 登録した AI の定義やソースを差し替える (管理アプリ)。プログラムの中身が変わったときだけ、測り直す (sync) */
  update(key: string, input: unknown): void {
    const a = this.registry.update(key, input, this.now());
    this.changed();
    console.log(`[league] 管理アプリで、組み込みの AI ${a.id} (${a.name}) を差し替えました`);
  }

  /** 定義ファイルの中身 (ソースを含む。管理アプリが手元に保存する) */
  definition(key: string): AnchorInput {
    return this.registry.definition(key);
  }

  /** 登録した AI を消す (管理アプリ)。対戦から外れ、成績は退役として残る */
  remove(key: string): void {
    this.registry.remove(key);
    this.changed();
    console.log(`[league] 管理アプリで、組み込みの AI ${key} を消しました`);
  }

  private changed(): void {
    this.sync();
    this.save();
  }

  /**
   * リーグの参加者を、いまの設定 (使うか) と定義に合わせる (起動のたび・登録した AI を変えたときに呼ぶ)。なければ定義のレーティングで作り、あれば名前だけ合わせる。
   * プログラムの中身が前と違えば、測り直す (差し替え・消して登録し直し・同梱の AI の更新の、どれでも)。
   * 使わないとき・定義から消えたもの (登録を消した AI など) は、退役させる (成績は残る)
   */
  private sync(): void {
    if (this.enabled) {
      const list = this.registry.list();
      for (const [id, a] of list) this.league.ensureAnchor({ id, name: a.name, rating: a.rating, program: this.programMark(id), now: this.now() });
      this.league.retireMissingAnchors(new Set(list.map(([id]) => id)));
    } else {
      this.league.retireMissingAnchors(new Set());
    }
  }

  /** プログラムの中身の印 (変わったかを見るため)。改行の違いは、変わったことにしない */
  private programMark(id: string): string {
    const p = this.registry.program(id)!;
    return createHash('sha256').update(`${p.language}\n${p.source.replace(/\r\n/g, '\n')}`).digest('hex').slice(0, 16);
  }

  /** 定義のある組み込みの AI と、その段階 (並べる値の低い順に 1, 2, 3…。ランキングと同じ値で並べる)。段階の順 */
  private withLevels(): [string, AnchorDef, number][] {
    const list = this.registry.list();
    const levels = anchorLevels(
      list.map(([id, a]) => {
        const e = this.league.entry(id);
        return { id, score: e ? e.rating - 2 * e.rd : a.rating };
      }),
    );
    return list.map(([id, a]): [string, AnchorDef, number] => [id, a, levels.get(id)!]).sort((x, y) => x[2] - y[2]);
  }
}
