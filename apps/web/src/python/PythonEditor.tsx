import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { python } from '@codemirror/lang-python';
import { EditorState } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { t } from '../i18n';

// 文字の色分け。色は styles/tokens.css の --code-* (ライトとダークで、それぞれの地で読める色)
const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword], color: 'var(--code-keyword)', fontWeight: '700' },
  { tag: [tags.bool, tags.null, tags.self], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: [tags.number], color: 'var(--code-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.definition(tags.variableName)), tags.definition(tags.className)], color: 'var(--code-def)', fontWeight: '700' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-call)' },
]);

interface Props {
  value: string;
  onChange(value: string): void;
  /** 外から中身を差し替えたいとき (ファイルを開く等) に増やす。打ち込んだ文字は、この番号が変わらない限り差し替えない */
  revision?: number;
  readOnly?: boolean;
  label?: string;
}

/** Python のエディタ (CodeMirror 6)。指で操作しやすいよう、文字を大きめにしている */
export function PythonEditor({ value, onChange, revision = 0, readOnly = false, label = t("Python のコード") }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          syntaxHighlighting(highlight),
          python(),
          // Tab キーで字下げ (キーボードで画面の外に移動しない)
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorState.readOnly.of(readOnly),
          EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            onChangeRef.current(u.state.doc.toString());
          }),
          EditorView.theme({
            '&': { height: '100%', fontSize: '16px', backgroundColor: 'var(--c-surface)', color: 'var(--c-text)' },
            '.cm-scroller': { fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace", lineHeight: '1.6' },
            '.cm-gutters': { backgroundColor: 'var(--c-surface-2)', color: 'var(--c-text-sub)', border: 'none' },
            '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--c-primary) 10%, transparent)' },
            '.cm-cursor': { borderLeftColor: 'var(--c-text)' },
            '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--c-link) 30%, transparent)' },
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // エディタは作り直さず、外から値が変わったときだけ中身を差し替える (下の effect)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, label]);

  // 外からの差し替えは、版番号が変わったときだけ。React の値は打鍵より遅れて届くので、値の違いだけで差し替えると打った文字が消える
  const valueRef = useRef(value);
  valueRef.current = value;
  const seenRevision = useRef(revision);
  useEffect(() => {
    if (seenRevision.current === revision) return;
    seenRevision.current = revision;
    const v = view.current;
    if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: valueRef.current } });
  }, [revision]);

  return <div className="pyeditor" ref={host} />;
}
