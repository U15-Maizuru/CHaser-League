import type { ReactNode } from 'react';

/** 見出しと説明つきの囲み。画面のあちこちで使う、いつもの形 */
export function Card({ title, description, children }: { title?: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <div className="card">
      {title ? <h3>{title}</h3> : null}
      {description ? <p className="muted card__desc">{description}</p> : null}
      {children}
    </div>
  );
}

/** 画面の上に出す、目立つ表示。tone: 注意 (warn)・お知らせ (info)・失敗 (error) */
export function Banner({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error'; children: ReactNode }) {
  return (
    <p className={tone === 'info' ? 'notice' : tone === 'warn' ? 'notice notice--warn' : 'notice notice--error'} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

/** 画面の見出し (右側に、操作のボタンなどを置ける) */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h2>{title}</h2>
      {children}
    </header>
  );
}
