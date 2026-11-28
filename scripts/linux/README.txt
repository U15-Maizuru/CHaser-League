CHaser League 常設マシン用パッケージ @VERSION@ (Linux 用)

保守プログラム (バックアップ・自動復元・状態の報告) と、実行プログラム (試合を Docker の中で動かす) が、両方入っている。

要るもの: systemd のある Linux (Debian / Ubuntu など)・外へ https でつながること
          (Docker と Node.js 22 以上は、なければ、確認してから入れる)

入れる (更新も、同じ):
  tar xzf chaser-league-@VERSION@-linux.tar.gz
  cd chaser-league-@VERSION@
  sudo sh install.sh

聞かれるのは、Web サービスの URL と、2 つの合言葉 (管理 API 用・実行プログラム用。別の値にする)。
どちらも、Render に設定した値と同じにする (LEAGUE_ADMIN_TOKEN / LEAGUE_RUNNER_TOKEN)。

一部だけ入れる:
  sudo sh install.sh --only=watcher     保守プログラムだけ (Docker は要らない)
  sudo sh install.sh --only=runner      実行プログラムだけ

聞かずに入れる (自動化):
  sudo env CHASER_URL=https://... CHASER_ADMIN_TOKEN=... CHASER_RUNNER_TOKEN=... sh install.sh --yes

外す:
  sudo sh uninstall.sh            # バックアップと設定は残す
  sudo sh uninstall.sh --purge    # 全部消す

2 つは、別の利用者 (chaser-watcher / chaser-runner)・別の設定ファイル・別の合言葉で動く。
実行プログラムの利用者は、Docker を動かすため docker グループに入る (root とほぼ同じ権限なので、この利用者で他のことはしない)。
個別に入れたいときは、watcher/ と runner/ の中の install.sh と README.txt を見る。
