import { useCallback, useEffect, useRef, useState } from 'react';
import { createEmptyMap, editorMapFromFile, editorMapToFile, type EditorMap } from '@blockly-chaser/engine';
import { loadDraft, saveDraft } from '../../lib/mapStore';

const HISTORY_LIMIT = 100;

/**
 * マップの編集の状態: いまのマップ、なぞっている途中の見た目 (draft)、元に戻す/やり直す、作りかけの自動保存。
 * なぞり始めてから離すまでは1回の操作として、元に戻すときもまとめて戻る。
 */
export function useMapEditor() {
  const restored = useRef(loadDraft());
  const [map, setMap] = useState<EditorMap>(() => (restored.current ? editorMapFromFile(restored.current.file) : createEmptyMap(15, 17, 100)));
  const [name, setName] = useState(restored.current?.name ?? 'マイマップ');
  const [draft, setDraft] = useState<EditorMap | null>(null);
  const undo = useRef<EditorMap[]>([]);
  const redo = useRef<EditorMap[]>([]);
  const [, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);
  /** マイマップに保存したときの id (同じ名前で上書きするため) */
  const [savedId, setSavedId] = useState<string | undefined>();

  /** 変更を確定する。変更前の状態を、元に戻せるように覚える */
  const commit = useCallback(
    (next: EditorMap) => {
      setDraft(null);
      if (next === map) return;
      undo.current.push(map);
      if (undo.current.length > HISTORY_LIMIT) undo.current.shift();
      redo.current = [];
      setMap(next);
      refresh();
    },
    [map],
  );

  /** 新しいマップに入れ替える (読み込み・新規)。元に戻せる */
  const replace = commit;

  const doUndo = useCallback(() => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(map);
    setDraft(null);
    setMap(prev);
    refresh();
  }, [map]);

  const doRedo = useCallback(() => {
    const next = redo.current.pop();
    if (!next) return;
    undo.current.push(map);
    setDraft(null);
    setMap(next);
    refresh();
  }, [map]);

  // 作りかけを、少し間をおいて自動で残す (うっかり閉じても消えない)
  useEffect(() => {
    const t = setTimeout(() => saveDraft(name, editorMapToFile(map, name)), 400);
    return () => clearTimeout(t);
  }, [map, name]);

  return {
    /** 画面に出すマップ (なぞっている途中なら、その途中の見た目) */
    shown: draft ?? map,
    map,
    name,
    setName,
    setDraft,
    commit,
    replace,
    setTurns: (turns: number) => setMap((m) => ({ ...m, turns })),
    undo: doUndo,
    redo: doRedo,
    canUndo: undo.current.length > 0,
    canRedo: redo.current.length > 0,
    savedId,
    setSavedId,
  };
}
