# Blockly が生成した JavaScript の Bot を動かすコンテナ。提出されたプログラムは、実行時に /bot/bot.js として読み取り専用で渡す。
# 実行時の制限 (ネットなし・読み取り専用・メモリ/プロセス数/CPU の上限など) は、docker run の引数で付ける (src/docker.ts)。
FROM node:22-bookworm-slim

# JS-Interpreter (バージョン固定)。ビルド時だけネットワークを使う
WORKDIR /opt/league
RUN npm install --omit=dev --no-audit --no-fund --no-update-notifier js-interpreter@6.0.2 \
 && npm cache clean --force

# 起動役。Bot からは書き換えられない
COPY js/launcher.mjs /opt/league/launcher.mjs

# 権限のないユーザーで動かす (--user 10001 は docker run 側でも指定する)
USER 10001:10001
# メモリは小さく抑える (コンテナの上限より先に、Node が自分で止まるようにする)
ENTRYPOINT ["node", "--max-old-space-size=48", "/opt/league/launcher.mjs", "/bot/bot.js"]
