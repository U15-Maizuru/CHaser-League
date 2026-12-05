import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Contact } from '../api';

/**
 * 保護者・先生の方へ (大人向け)。どんなサイトか・参加のしかた・ほかの人に見えるもの・保存しているもの・プログラムの安全・連絡先。
 * ログインしていなくても読める。
 * 大人が読むページなので、文は t() で包まない (にほんご版を作らない。言語の設定によらず、この文のまま出す)。
 * 運営者の名前と連絡先は、リポジトリには書かず、管理アプリの「サーバー → 連絡先」で決める (/api/league/info の contact)。
 * 決めていなければ、連絡先の欄ごと出さない。
 */
export function About({ contact }: { contact: Contact | null }) {
  // データを消す頼みを受けられるのは、メールかフォームがあるときだけ (運営者の名前だけでは、連絡のしようがない)
  const reachable = contact !== null && (contact.email !== undefined || contact.formUrl !== undefined);
  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page-title">保護者・先生の方へ</h1>
      </header>
      <div className="page__scroll league-stack league-guide">
        <section className="card league-card">
          <h2 className="league-h2">どんなサイトか</h2>
          <p>
            子どもがビジュアルプログラミング (Blockly) や Python で、CHaser というゲームを戦うプログラムを作り、
            エントリーしたプログラムどうしを自動で対戦させて、順位を競うサイトです。
          </p>
          <p>子どもが画面の前にいないあいだも、プログラムどうしの対戦は続きます。</p>
          <p>
            ルールは、子ども向けの <Link to="/guide">あそびかた</Link> にまとめています。
          </p>
        </section>

        <section className="card league-card">
          <h2 className="league-h2">参加のしかた</h2>
          <ul>
            <li>「作る」で作ったプログラムを「リーグにエントリー」すると、そのまま参加できます。名前・住所・メールアドレスなどは聞きません。</li>
            <li>
              参加すると、本人だけの<strong>参加コード</strong>が出ます。ほかの端末で続けるときや、ログアウトしたあとに使います。
              参加コードは再発行できないので、なくしたときは、新しく参加し直すことになります。
            </li>
            <li>講習会などでは、運営の人が参加コードを配ることがあります。</li>
          </ul>
        </section>

        <section className="card league-card">
          <h2 className="league-h2">名前と、ほかの人に見えるもの</h2>
          <ul>
            <li>自分から参加した子は、リーグでは<strong>呼び名</strong> (色と動物の組み合わせ) で表示されます。自由な名前や文章を書きこむ場所はありません。</li>
            <li>講習会などで参加コードを受け取った子は、ニックネームを申し込めます。運営の人が確かめてから表示されます。</li>
            <li>順位表にのせるかどうか、ニックネームをだれに見せるかは、本人がマイページで選べます。</li>
            <li>
              ほかの参加者に見えるのは、名前 (呼び名やニックネーム)・成績と順位・試合の動きです。
              <strong>プログラムの中身や、プログラムの出力は、ほかの参加者には見えません。</strong>
            </li>
          </ul>
        </section>

        <section className="card league-card">
          <h2 className="league-h2">保存しているもの</h2>
          <ul>
            <li>呼び名・ニックネーム・順位表と名前の表示の設定</li>
            <li>エントリーしたプログラム</li>
            <li>対戦の成績と記録 (試合の動きと、本人のプログラムの出力。記録は一定期間で消します)</li>
            <li>ログインを保つための情報 (ブラウザのクッキー)</li>
          </ul>
          <p>運営の人は、安全のために、エントリーされたプログラムの中身を見ることがあります。</p>
        </section>

        <section className="card league-card">
          <h2 className="league-h2">プログラムの安全</h2>
          <p>
            エントリーされたプログラムは、サイトとは別の、外部とつながらない隔離した環境で動かしています。
            ほかの子のプログラムが、お子さまの端末やデータにふれることはありません。
          </p>
          <p>使えない機能を使おうとしたプログラムは、自動で対戦を止め、運営の人が確かめます。</p>
        </section>

        <section className="card league-card">
          <h2 className="league-h2">よくある質問</h2>
          <div className="league-faq">
            <Faq q="名前やメールアドレスの登録は要りますか？">要りません。ニックネームを使う場合も、本名は入れないようお子さまに伝えてください。</Faq>
            <Faq q="学校の教室で、みんなで参加できますか？">できます。教室のみんなが同じネットワークからでも、それぞれ参加できます。</Faq>
            <Faq q="共用のパソコンで使ってもだいじょうぶですか？">
              使い終わったら、マイページから<strong>ログアウト</strong>してください。ログインしたままだと、次に使う人が、そのまま続きを使えてしまいます。
              ログアウトしたあとは、参加コードでまたログインできます。
            </Faq>
            <Faq q="子どものプログラムが、ほかの人に使われることはありますか？">ほかの参加者は、プログラムの中身を見ることも、取り出すこともできません。</Faq>
            <Faq q="知らない人とやりとりすることはありますか？">
              ありません。メッセージやコメントを送り合う機能はなく、ほかの参加者とは、プログラムどうしが対戦するだけです。
            </Faq>
            {reachable ? (
              <Faq q="子どものデータを消してほしいときは？">
                下の連絡先に、お子さまの呼び名 (またはニックネーム) と参加コードを添えて、ご連絡ください。
                本人であることを参加コードで確かめるので、参加コードがわからないときは、消すことができません。
              </Faq>
            ) : null}
          </div>
        </section>

        {contact ? <ContactCard contact={contact} /> : null}
      </div>
    </div>
  );
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="league-faq__item">
      <summary>{q}</summary>
      <p>{children}</p>
    </details>
  );
}

/** 運営者の名前と連絡先。文字として出す。リンクにするのは、メール (mailto:) と、サーバーが https だけを通したフォームの URL */
function ContactCard({ contact }: { contact: Contact }) {
  const safeForm = contact.formUrl !== undefined && contact.formUrl.startsWith('https://') ? contact.formUrl : undefined;
  return (
    <section className="card league-card">
      <h2 className="league-h2">運営・連絡先</h2>
      <dl className="league-contact">
        {contact.operator ? (
          <>
            <dt>運営</dt>
            <dd>{contact.operator}</dd>
          </>
        ) : null}
        {contact.email ? (
          <>
            <dt>メール</dt>
            <dd>
              <a href={`mailto:${contact.email}`}>{contact.email}</a>
            </dd>
          </>
        ) : null}
        {safeForm ? (
          <>
            <dt>お問い合わせ</dt>
            <dd>
              <a href={safeForm} target="_blank" rel="noopener noreferrer">
                お問い合わせフォーム
              </a>
            </dd>
          </>
        ) : null}
      </dl>
    </section>
  );
}
