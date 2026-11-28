// リーグ (CHaser League) への入口の場所。Web サービスとして CHaser League に組み込んだときだけ、
// ビルドのときに VITE_LEAGUE_URL (例: /league) を渡して出す。Blockly CHaser 単体やデスクトップ版では、未設定で、入口を出さない。
export const LEAGUE_URL: string | undefined = import.meta.env.VITE_LEAGUE_URL || undefined;
