CHaser League 保守プログラム @VERSION@ (Linux 用)

要るもの: systemd のある Linux (Debian / Ubuntu など)・Node.js 22 以上・外へ https でつながること

入れる (更新も、同じ):
  tar xzf chaser-watcher-@VERSION@-linux.tar.gz
  cd chaser-watcher-@VERSION@
  sudo sh install.sh
  sudoedit /etc/chaser-watcher/watcher.env      # URL と合言葉を書く
  sudo systemctl restart chaser-watcher
  journalctl -u chaser-watcher -f               # 様子

場所:
  プログラム   /opt/chaser-watcher/
  設定         /etc/chaser-watcher/watcher.env  (合言葉入り。root と chaser-watcher だけが読める)
  バックアップ /var/lib/chaser-watcher/<サーバー名>/backups/

外す:
  sudo sh uninstall.sh            # バックアップと設定は残す
  sudo sh uninstall.sh --purge    # 全部消す

systemd がないとき: 設定を環境変数で渡して、node watcher.mjs を直接動かせばよい。
詳しくは、リポジトリの docs/league/watcher.md。
