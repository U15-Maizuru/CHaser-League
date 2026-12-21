import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { openedByOtherPage } from './logic';
import './styles.css';

const root = createRoot(document.getElementById('root')!);
if (openedByOtherPage(window)) {
  // ほかのページから開かれた: 開いた側に、この画面を読まれないよう、ログインさせない (計画 6.2)
  root.render(
    <div className="pair">
      <h1>直接開いてください</h1>
      <p>この画面は、ほかのページから開かれたので、使えません。ブラウザのアドレス欄に、主催者の画面のアドレスを入れて開いてください。</p>
    </div>,
  );
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
