// Python の準備 (読み込みに数秒かかる) を、画面を開いたときから始めておき、使えるようになったかを返す

import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { getPythonHost, warmUpPython } from './host';

/** onFail: 読み込めなかったときに、画面に出す文を受け取る */
export function usePythonReady(onFail: (message: string) => void): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    warmUpPython();
    let alive = true;
    getPythonHost().ready.then(
      () => alive && setReady(true),
      () => alive && onFail(t("Python を読み込めませんでした。ページを開き直してください。")),
    );
    return () => {
      alive = false;
    };
    // 開いたときに 1 回だけ (onFail は、そのときのものでよい)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ready;
}
