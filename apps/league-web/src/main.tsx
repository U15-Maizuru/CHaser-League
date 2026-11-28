import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, useLocation } from 'react-router';
import { App } from './App';
// Blockly CHaser と同じ見た目 (デザイントークン・部品・画面の枠) を使う
import '@blockly-chaser-web/styles/tokens.css';
import '@blockly-chaser-web/styles/base.css';
import '@blockly-chaser-web/styles/layout.css';
import '@blockly-chaser-web/styles/tiles.css';
import './league.css';
import { applySavedTheme } from '@blockly-chaser-web/lib/theme';

// Blockly CHaser と同じ設定 (画面の明るさ) を使う
applySavedTheme();

// 発行の依頼 (/league/request) は、講習会の実施者だけが使う、リンクのないページ。
// サーバーにつながず (ログインの確認もしない)、メニューも出さない。ふだんの画面に読み込まないように、分けて読む
const RequestPage = lazy(() => import('./routes/Request').then((m) => ({ default: m.RequestPage })));

function Root() {
  const { pathname } = useLocation();
  if (pathname.replace(/\/+$/, '') === '/request') {
    return (
      <Suspense fallback={null}>
        <div className="league-standalone">
          <main className="main">
            <RequestPage />
          </main>
        </div>
      </Suspense>
    );
  }
  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename="/league">
      <Root />
    </BrowserRouter>
  </StrictMode>,
);
