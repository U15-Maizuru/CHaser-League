// プログラムの出力欄 (作る画面・ステージ画面で共通)。書き足すたびに、いちばん下まで送る

import { useCallback, useEffect, useRef, useState } from 'react';

/** 実行を始めたときの、出力欄の見出し (旧版と同じ) */
const HEADER = 'Program output:\n=================';

export function useConsoleOutput() {
  const [output, setOutput] = useState('');
  const outputRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  /** 1 行書き足す (先頭の空行は詰める) */
  const print = useCallback((text: string) => setOutput((o) => o + (o ? '\n' : '') + text.replace(/^\n+/, '')), []);
  /** 実行を始める (見出しだけにする) */
  const begin = useCallback(() => setOutput(HEADER), []);
  /** 空にする */
  const clear = useCallback(() => setOutput(''), []);

  return { output, outputRef, print, begin, clear };
}
