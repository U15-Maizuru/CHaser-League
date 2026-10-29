// ブロックから作った Python のコードを見せる。コピー・保存・「Python で編集」(つくる (Python) に渡す) ができる。

import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Modal } from '../components/Modal';
import { downloadBlob } from '../blockly/files';
import { t } from '../i18n';
import { PYTHON_CODE_KEY, readPythonCode, writePythonCode } from '../lib/pythonCode';
import { PythonEditor } from '../python/PythonEditor';

export function PythonPreview({ code, onClose }: { code: string; onClose(): void }) {
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      /* コピーできない環境では、何もしない (選んでコピーはできる) */
    }
  };

  const edit = () => {
    const current = readPythonCode();
    // 書きかけの Python があるときは、消えることを知らせる
    if (current !== null && current.trim() !== '' && !window.confirm(t('いまの Python のコードは消えて、このコードに入れ替わります。よいですか？'))) return;
    writePythonCode(code);
    navigate('/create/python');
  };

  return (
    <Modal
      title={t('Python のコード')}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={() => void copy()}>
            {copied ? t('コピーしました') : t('コピー')}
          </button>
          <button className="btn" onClick={() => downloadBlob(code, 'player.py', 'text/x-python')}>
            {t('保存')}
          </button>
          <button className="btn btn--primary" onClick={edit}>
            {t('Python で編集')}
          </button>
        </>
      }
    >
      <PythonEditor value={code} onChange={() => undefined} readOnly label={t('ブロックから作った Python のコード')} />
    </Modal>
  );
}
