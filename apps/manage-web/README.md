# @league/manage-web

スマホの管理画面 (`/manage`。PWA)。申請の承認・状況・試合の一時停止・参加者・ランキングと、通知。
PC の管理アプリで登録 (QR) したスマホだけが使える。Web サービス (`apps/service`) が配る。

- 使い方・仕組み・守っていること・確かめていないこと: [docs/league/mobile.md](../../docs/league/mobile.md)
- API: [docs/league/service.md](../../docs/league/service.md) の「API (スマホの管理画面から)」

```bash
pnpm --filter @league/manage-web dev     # 開発 (http://localhost:5173/manage/。/api は localhost:3000 へ)
pnpm --filter @league/manage-web build   # → dist/ (ルートの pnpm build にも入っている)
```

- Service Worker (`public/sw.js`) は、通知を出すだけで、画面のファイルは保存しない (管理の情報を端末に残さないため)。
- 登録前に開くと、登録の手順が出る。QR のアドレスは `/manage/#pair=<コード>` (コードは # の後ろなので、サーバーに送られない)。
