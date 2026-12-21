// 管理に使う画面 (スマホの管理画面 /manage・主催者の画面 /organize) の、応答の守り。
//
// 同じドメインには、リーグの画面 (/league)・Blockly CHaser もある。そこに穴があっても、管理の画面に届かないようにする:
//   - CSP: 自分のサイトのスクリプトだけ。ページに直接書いたスクリプト・外のスクリプトは動かさない。
//     Service Worker は自分のサイトのものだけ (通知だけをするもの。各画面の public/sw.js)
//   - frame-ancestors 'none': ほかのページの枠の中に表示させない (中身を読まれない・押させられない)
//   - Referrer-Policy: no-referrer: 管理の画面の URL を、ほかへ渡さない
//   - X-Content-Type-Options: nosniff
// 画面のファイル (index.html・JS・CSS) にだけ付ける。API には、別に helmet を付けている (app.ts)。

import type { RequestHandler } from 'express';
import helmet from 'helmet';

/** 管理の画面の CSP の中身 (テストからも見る) */
export const ADMIN_PAGE_CSP: Readonly<Record<string, readonly string[]>> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'worker-src': ["'self'"],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'frame-src': ["'none'"],
};

/** 管理の画面に付ける守り */
export function adminPageSecurity(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: Object.fromEntries(Object.entries(ADMIN_PAGE_CSP).map(([k, v]) => [k, [...v]])),
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    // HSTS は、http で動かす手元の環境 (学校の中など) を壊さないよう、ここでは付けない (Render は https で配る)
    strictTransportSecurity: false,
  });
}
