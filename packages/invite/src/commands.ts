// 招待コードのコマンド。入出力は引数で受け取る (テストしやすいように)。
// コードの発行・失効・確認は、サーバーが台帳を持って行う (remote コマンド)。ここにあるのは、秘密鍵を作るコマンドだけ。

import { randomBytes } from 'node:crypto';

export interface CliContext {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Record<string, string | undefined>;
  /** 現在時刻 (ms) */
  now: number;
}

export const USAGE = `招待コード (ユーザーごとに別のコードを発行する)

使い方: pnpm --filter @league/invite invite <コマンド> [オプション]

コマンド:
  secret                      秘密鍵を新しく作って表示する。表示された値を、サーバーの環境変数 LEAGUE_INVITE_SECRET に入れる。
                              失くす・変えると、発行済みのコードは全部使えなくなる (別に控えること)
  remote <コマンド>           コードの発行・一覧・失効と、確かめ待ちの OK (サーバーの管理 API を使う。詳しくは \`remote\` だけで表示)
`;

/** コマンドを実行して、終了コード (0 = 成功) を返す */
export function runCli(argv: string[], ctx: CliContext): number {
  const [command] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    ctx.out(USAGE);
    return command ? 0 : 1;
  }
  switch (command) {
    case 'secret':
      ctx.out(`${randomBytes(32).toString('base64')}\n`);
      ctx.err('↑ 新しい秘密鍵です。安全な場所に保存してください (リポジトリには入れない)。失くすと、発行済みのコードは全部使えなくなります。\n');
      return 0;
    default:
      ctx.err(`知らないコマンドです: ${command}\n\n${USAGE}`);
      return 1;
  }
}
