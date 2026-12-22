import { useEffect, useRef, useState } from 'react';
import * as Blockly from 'blockly/core';
import { createWorkspace, followColorScheme, initBlockly, resizeWorkspace, type Lang, type Mode } from './setup';
import { t } from '../i18n';
import { loadSettings } from '../lib/settings';

/**
 * Blockly のワークスペースを div に作って、画面サイズの変化に追従させる。
 * mode や lang が変わると作り直すが、置いてあるブロックは引き継ぐ。
 */
export function useWorkspace(
  mode: Mode,
  lang: Lang,
  onReady?: (ws: Blockly.WorkspaceSvg, fresh: boolean) => void,
  toolboxXml?: string,
  /** false の間は、ワークスペースを作らない (参加ブロックの選択肢の取得を待つ画面が使う) */
  enabled = true,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [workspace, setWorkspace] = useState<Blockly.WorkspaceSvg | null>(null);
  // 作り直すとき(モード・言語の切替)に、ブロックを引き継ぐための退避
  const carry = useRef<object | null>(null);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) return;
    initBlockly(lang);
    // ブロックの見た目は設定の画面で変える (この画面を開いている間は変わらない) ので、作るときに読めばよい
    const look = loadSettings().blockLook;
    const ws = createWorkspace(el, mode, look, toolboxXml);
    const fresh = carry.current === null;
    if (carry.current) {
      try {
        Blockly.serialization.workspaces.load(carry.current, ws);
      } catch (e) {
        console.warn(t("ブロックを引き継げませんでした"), e);
      }
      carry.current = null;
    }
    setWorkspace(ws);
    readyRef.current?.(ws, fresh);

    const observer = new ResizeObserver(() => resizeWorkspace(ws));
    observer.observe(el);
    const stopFollow = followColorScheme(ws, look);

    return () => {
      observer.disconnect();
      stopFollow();
      carry.current = Blockly.serialization.workspaces.save(ws);
      ws.dispose();
      setWorkspace(null);
    };
  }, [mode, lang, toolboxXml, enabled]);

  return { containerRef, workspace };
}
