// 招待コードの発行・失効・一覧と、公開申請の承認 (サーバーの管理 API /api/admin を使う)。管理者の PC から実行する。
//
//   invite remote issue --labels FILE [--group 名前] ...  招待コードを一括して発行する
//   invite remote list                                 発行したコードの一覧
//   invite remote revoke --serial N                    発行したコードを失効させる
//   invite remote pending                              確認待ちの申請
//   invite remote applications [--state S]             申請の一覧
//   invite remote approve --id ID [--nickname X]       承認する (ニックネームを直して承認もできる)
//   invite remote reject  --id ID [--reason X]         却下する (理由は申請した人に見える)
//   invite remote export  [--out FILE]                 台帳と申請の写し (バックアップ用)
//
// 接続先は --url か環境変数 LEAGUE_URL、合言葉は環境変数 LEAGUE_ADMIN_TOKEN か --token-file。

import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { AdminClient, AdminError, entriesToCsv, expiryText, jstDateTime, type ApplicationView, type IssuedStatus } from './client.ts';
import { WARNING_TEXT } from './label.ts';
import { table } from './table.ts';
import type { CliContext } from './commands.ts';

export interface RemoteContext extends CliContext {
  /** テスト用: fetch の差し替え */
  fetch?: typeof fetch;
}

export const REMOTE_USAGE = `招待コードの発行・失効・一覧と、公開申請の承認 (サーバーの管理 API を使う)

使い方: pnpm --filter @league/invite invite remote <コマンド> [オプション]

コマンド:
  issue --labels FILE [--group 名前] [--days N | --no-expiry] [--out FILE]
                                招待コードを一括して発行する (講習会で配る、など)。
                                FILE は 1行1人のニックネーム (本名は入れないこと)。ニックネームは、その場でサーバーに登録され、
                                ランキングに出る名前になる (参加者は名前を付けない)。
                                1つでも検査に通らなければ、1つも発行しない。--out に、コードの一覧を CSV で保存する (Excel 用の BOM つき)。
                                --group は、グループの名前 (講習会の名前など)。同じ名前のグループがあれば、それに入れ、なければ作る。
                                省略すると、公開申請のグループに入る。
                                --days を省略すると、グループの既定の有効日数 (新しいグループ・公開申請のグループは、サーバーの既定)
  list                          発行したコードの一覧 (コードそのものは出ない)
  revoke --serial N             発行したコードを失効させる (そのコードのセッションも、すぐに使えなくなる)。
                                その人のプログラムも消え、対戦とランキングから外れる (元に戻せない)
  pending                       確認待ちの公開申請の一覧
  applications [--state S]      公開申請の一覧 (S: pending / approved / rejected / all。既定 all)
  approve --id ID [--nickname X]  承認する。本人が受付キーで状態を確かめると、招待コードが出る。--nickname で、直してから承認する
  reject --id ID [--reason X]     却下する (理由は、申請した人に見える)
  export [--out FILE]           台帳と申請の写し (JSON)。ニックネームが入るので、リポジトリには入れない

共通オプション:
  --url URL                     サーバーの URL (環境変数 LEAGUE_URL でも可。例 https://example.onrender.com)
  --token-file FILE             管理 API の合言葉のファイル (省略時は環境変数 LEAGUE_ADMIN_TOKEN)
`;

const STATUS_TEXT: Record<IssuedStatus, string> = { active: '有効', revoked: '失効', expired: '期限切れ' };
const STATE_TEXT = { pending: '確認待ち', approved: '承認', rejected: '却下' } as const;

function applicationsTable(list: ApplicationView[]): string {
  if (list.length === 0) return '該当する申請はありません\n';
  return table([
    ['ID', 'ニックネーム', '状態', '申請 (日本時間)', '通し番号', '備考'],
    ...list.map((a) => [
      a.id,
      a.nickname,
      STATE_TEXT[a.state],
      jstDateTime(a.createdAt),
      a.serial === undefined ? '' : String(a.serial),
      [...a.warnings.map((w) => `警告: ${WARNING_TEXT[w]}`), ...(a.reason ? [`理由: ${a.reason}`] : [])].join(' / '),
    ]),
  ]);
}

export async function runRemote(argv: string[], ctx: RemoteContext): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help') {
    ctx.out(REMOTE_USAGE);
    return command ? 0 : 1;
  }
  try {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      options: {
        url: { type: 'string' },
        'token-file': { type: 'string' },
        serial: { type: 'string' },
        out: { type: 'string' },
        labels: { type: 'string' },
        days: { type: 'string' },
        group: { type: 'string' },
        'no-expiry': { type: 'boolean' },
        id: { type: 'string' },
        nickname: { type: 'string' },
        reason: { type: 'string' },
        state: { type: 'string' },
      },
    });
    const base = (values.url ?? ctx.env.LEAGUE_URL ?? '').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(base)) throw new Error('--url (または環境変数 LEAGUE_URL) に、サーバーの URL を指定してください');
    const token = (values['token-file'] ? fs.readFileSync(values['token-file'], 'utf8') : ctx.env.LEAGUE_ADMIN_TOKEN)?.trim();
    if (!token) throw new Error('管理 API の合言葉がありません (環境変数 LEAGUE_ADMIN_TOKEN か --token-file)');
    const client = new AdminClient({ baseUrl: base, token, ...(ctx.fetch ? { fetch: ctx.fetch } : {}) });
    const idOf = (): string => {
      if (!values.id) throw new Error('--id (申請の ID) を指定してください (`remote pending` で見られます)');
      return values.id;
    };

    switch (command) {
      case 'issue': {
        if (!values.labels) throw new Error('--labels FILE (1行1人のニックネーム) を指定してください');
        const labels = fs.readFileSync(values.labels, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (labels.length === 0) throw new Error(`${values.labels} に、ニックネームがありません`);
        let days: number | undefined;
        if (values.days !== undefined) {
          days = Number(values.days);
          if (!Number.isInteger(days)) throw new Error('--days は整数で指定してください');
        }
        const r = await client.issue(labels, {
          ...(values.group !== undefined ? { groupName: values.group } : {}),
          ...(days !== undefined ? { days } : {}),
          ...(values['no-expiry'] ? { noExpiry: true } : {}),
        });
        for (const w of r.warnings) ctx.err(`警告 ${w.index} 人目「${w.nickname}」: ${w.message}\n`);
        ctx.out(table([['ニックネーム', 'コード', '有効期限'], ...r.entries.map((e) => [e.nickname, e.code, expiryText(e.expiresAt)])]));
        if (values.out) {
          fs.writeFileSync(values.out, entriesToCsv(r.entries), 'utf8');
          ctx.err(`CSV を保存しました: ${values.out}\n`);
        }
        ctx.err(`${r.entries.length} 件を発行し、ニックネームをサーバーに登録しました。コードは本人にだけ渡してください (知っている人は、そのユーザーとして参加できます)。\n`);
        return 0;
      }
      case 'list': {
        const list = await client.issued();
        if (list.length === 0) {
          ctx.out('発行したコードはありません\n');
          return 0;
        }
        ctx.out(
          table([
            ['通し番号', 'ニックネーム', 'グループ', '発行 (日本時間)', '有効期限', '状態'],
            ...list.map((v) => [String(v.serial), v.nickname, v.groupName, jstDateTime(v.issuedAt), expiryText(v.expiresAt), STATUS_TEXT[v.status]]),
          ]),
        );
        return 0;
      }
      case 'revoke': {
        const serial = Number(values.serial);
        if (values.serial === undefined || !Number.isInteger(serial)) throw new Error('--serial N を指定してください (`remote list` で見られます)');
        const { erasedPrograms } = await client.revoke(serial);
        ctx.out(`通し番号 ${serial} を失効させました。${erasedPrograms > 0 ? `プログラム ${erasedPrograms} 件を消しました。` : ''}\n`);
        return 0;
      }
      case 'pending':
      case 'applications': {
        const state = command === 'pending' ? 'pending' : (values.state ?? 'all');
        if (state !== 'pending' && state !== 'approved' && state !== 'rejected' && state !== 'all') throw new Error('--state は pending / approved / rejected / all のどれかです');
        ctx.out(applicationsTable(await client.applications(state)));
        return 0;
      }
      case 'approve': {
        const a = await client.approve(idOf(), values.nickname);
        ctx.out(`承認しました: ${a.nickname} (通し番号 ${a.serial ?? '?'})。申請した人が受付キーで状態を確かめると、招待コードが出ます。\n`);
        return 0;
      }
      case 'reject': {
        const a = await client.reject(idOf(), values.reason);
        ctx.out(`却下しました: ${a.nickname}\n`);
        return 0;
      }
      case 'export': {
        const json = JSON.stringify(await client.exportAll(), null, 2) + '\n';
        if (values.out) {
          fs.writeFileSync(values.out, json, 'utf8');
          ctx.err(`写しを保存しました: ${values.out} (ニックネームが入っています。リポジトリには入れないでください)\n`);
        } else ctx.out(json);
        return 0;
      }
      default:
        ctx.err(`知らないコマンドです: ${command}\n\n${REMOTE_USAGE}`);
        return 1;
    }
  } catch (e) {
    ctx.err(`エラー: ${e instanceof AdminError || e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}
