// Bot のコンテナイメージを作る (初回と、packages/driver の Dockerfile や py/ を変えたときに実行する)。
//   pnpm --filter @league/runner build-images
// Docker の使える場所なら、どこでも同じに動く (ローカルの PC でも、クラウドの VM でも)。

import { BOT_LANGUAGES, buildBotImage, isDockerReady } from '@league/driver';

if (!(await isDockerReady())) {
  console.error('[イメージ] Docker が動いていません。Docker Desktop (Windows / Mac) や docker サービス (Linux) を起動してから、もう一度実行してください');
  process.exit(1);
}
// 提出を受け付ける言語に関わらず、すべて作る (Web サービスの設定を変えたとき、作り直さなくてよいように)
for (const language of BOT_LANGUAGES) {
  console.log(`[イメージ] ${language} を作っています…`);
  await buildBotImage(language);
}
console.log('[イメージ] できました');
