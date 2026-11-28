import { expiryText } from '../format';

/** 招待カード 1 枚ぶんの内容 */
export interface InviteCardData {
  serial: number;
  nickname: string;
  code: string;
  expiresAt: number | null;
  /** 仮のニックネーム (仮ID)。カードに「仮ID」と出す */
  provisional?: boolean;
}

/**
 * 印刷用の招待カード (切り取りやすいよう、点線で囲む)。window.print() で、このカードだけが紙に出る
 * (ページのほかの部分は、`no-print` を付けておく)。一括発行の画面と、発行済みの一覧で使う
 */
export function InviteCards({ cards, serverUrl }: { cards: readonly InviteCardData[]; serverUrl: string }) {
  return (
    <div className="print-area cards">
      {cards.map((e) => (
        <article key={e.serial} className="ticket">
          {e.provisional ? <p className="ticket__label">仮ID</p> : null}
          <h3>{e.nickname}</h3>
          <p className="ticket__label">参加コード</p>
          <p className="code">{e.code}</p>
          <p className="small">有効期限: {expiryText(e.expiresAt)}</p>
          <p className="small">{serverUrl}/league/ を開いて、このコードを入れてください。自分だけのコードなので、ほかの人には教えないでね。</p>
        </article>
      ))}
    </div>
  );
}
