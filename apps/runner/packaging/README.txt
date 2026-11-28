CHaser League 実行プログラム @VERSION@ (Linux 用)

要るもの: systemd のある Linux (Debian / Ubuntu など)・Docker・Node.js 22 以上・外へ https でつながること
(Bot のイメージを作るときも、ネットを使う)

入れる (更新も、同じ):
  tar xzf chaser-runner-@VERSION@-linux.tar.gz
  cd chaser-runner-@VERSION@
  sudo sh install.sh                            # Bot のイメージも作る (初回は数分)
  sudoedit /etc/chaser-runner/runner.env        # URL と合言葉を書く
  sudo systemctl restart chaser-runner
  journalctl -u chaser-runner -f                # 様子

場所:
  プログラム   /opt/chaser-runner/
  設定         /etc/chaser-runner/runner.env  (合言葉入り。root と chaser-runner だけが読める)
  一時置き場   /var/lib/chaser-runner/tmp/

注意: 専用の利用者 chaser-runner は、Docker を動かすため docker グループに入る。
docker グループは root とほぼ同じ権限なので、この利用者で、他のことはしない。
保守プログラム (chaser-watcher) とは、別の利用者・別の設定ファイルで、合言葉も別。

外す:
  sudo sh uninstall.sh            # 設定は残す
  sudo sh uninstall.sh --purge    # 設定と利用者も消す

詳しくは、リポジトリの docs/league/deploy.md。
