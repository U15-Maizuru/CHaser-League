// リーグのデータの保存先 (ファイル)。Render の永続ディスクや、VM のディスクに置く。
//
//   league.json            League の状態 (参加者・レーティング・対戦の集計)
//   submissions/<id>.json  提出されたプログラム
//   invite-ledger.json     招待コードの台帳 (コードは持たない。鍵と台帳から作り直せる)
//
// 書き込みは、一時ファイルに書いてから置き換える (途中で止まっても、壊れたファイルが残らない)。

import fs from 'node:fs';
import path from 'node:path';
import type { BotLanguage } from '@league/driver';
import { loadLedger, saveLedger, type Ledger } from '@league/invite';
import type { LeagueSnapshot } from '@league/league';

export interface Submission {
  entryId: string;
  userId: string;
  name: string;
  language: BotLanguage;
  source: string;
  createdAt: number;
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

type Kind = 'submissions';

export class FileStore {
  constructor(readonly dir: string) {
    fs.mkdirSync(path.join(dir, 'submissions'), { recursive: true });
  }

  private file(kind: Kind, id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`使えない ID です: ${id}`);
    return path.join(this.dir, kind, `${id}.json`);
  }

  private write(file: string, value: unknown): void {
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

  /** 招待コードの台帳 (なければ、通し番号がランダムな位置から始まる空の台帳) */
  loadInviteLedger(): Ledger {
    return loadLedger(path.join(this.dir, 'invite-ledger.json'));
  }

  saveInviteLedger(ledger: Ledger): void {
    saveLedger(path.join(this.dir, 'invite-ledger.json'), ledger);
  }
}
