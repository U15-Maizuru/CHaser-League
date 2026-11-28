import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
// Blockly CHaser と同じ見た目 (デザイントークン・部品・画面の枠) を使う
import '@blockly-chaser-web/styles/tokens.css';
import '@blockly-chaser-web/styles/base.css';
import '@blockly-chaser-web/styles/layout.css';
import '@blockly-chaser-web/styles/tiles.css';
import './league.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename="/league">
      <App />
    </BrowserRouter>
  </StrictMode>,
);
