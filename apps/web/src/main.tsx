import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/tiles.css';
import { applySavedTheme } from './lib/theme';

applySavedTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

// オフラインでも使えるようにする (本番のビルドだけ。開発サーバーでは、古いファイルが残って紛らわしいので使わない)。
// https か localhost でないと、ブラウザが Service Worker を許さない。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined); // 登録できなくても、普通に使える
  });
}
