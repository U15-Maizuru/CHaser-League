import { useState } from 'react';
import type { OrganizerCodeView } from '../../../shared/ipc';
import { Banner, Card } from '../../components/Card';
import { dateTime } from '../../format';

/** 出した主催者コード。この時しか見られないので、渡し方も添える */
export function CodePanel({ code, name, serverUrl, onClose }: { code: OrganizerCodeView; name: string; serverUrl: string; onClose: () => void }) {
  const url = `${serverUrl}/organize/`;
  const [copied, setCopied] = useState(false);
  return (
    <Card title={`「${name}」の主催者コード`}>
      <p className="code code--big">{code.code}</p>
      <p>
        {dateTime(code.expiresAt)} まで、1 回だけ使えます。主催者が <strong>{url}</strong> を開き、「主催者コードで登録する」にこのコードを入れて、パスキーを登録するよう伝えてください。
      </p>
      <Banner tone="warn">このコードは、この画面を閉じると、もう見られません (忘れたら「主催者コードを出し直す」)。メールやチャットで送るときは、ほかの人に見えないところで送ってください。</Banner>
      <div className="inline">
        <button
          type="button"
          className="btn"
          onClick={() => void navigator.clipboard.writeText(`主催者の画面: ${url}\n主催者コード: ${code.code}\n(${dateTime(code.expiresAt)} まで、1 回だけ使えます)`).then(() => setCopied(true))}
        >
          {copied ? 'コピーしました' : '案内文をコピー'}
        </button>
        <button type="button" className="btn btn--primary" onClick={onClose}>
          閉じる
        </button>
      </div>
    </Card>
  );
}
