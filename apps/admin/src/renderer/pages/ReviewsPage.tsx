import { useState } from 'react';
import { SELF_JOIN } from '@league/invite/client';
import type { FlagView, ReviewView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { useConfirm } from '../components/ConfirmProvider';
import { bridge, errorText, unwrap } from '../bridge';
import { dateTime } from '../format';
import { useAction, useRemote } from '../hooks';

/** 確かめ待ちになったわけ */
const CAUSE_TEXT: Record<ReviewView['cause'], string> = {
  join: '一般参加',
  warning: '強い警告で、試合を止めた',
  manual: '運営の人が戻した',
};

const LEVEL_TEXT: Record<FlagView['level'], string> = { error: 'エラー', warning: '警告' };

const languageText = (l: string | null): string => (l === 'python' ? 'Python' : l === 'javascript' ? 'Blockly' : '—');

/** 一覧に出す印の数 (残りは「ほか n 件」) */
const FLAGS_SHOWN = 3;

function Flags({ flags }: { flags: FlagView[] }) {
  if (flags.length === 0) return <span className="muted small">なし</span>;
  return (
    <ul className="flags">
      {flags.slice(0, FLAGS_SHOWN).map((f, i) => (
        <li key={i} className={f.level === 'warning' ? 'flag flag--warning' : 'flag'}>
          <span className="flag__level">{LEVEL_TEXT[f.level]}</span> {f.detail}
          {f.held ? <span className="small"> (これで、試合を止めた)</span> : null}
          <div className="muted small">{dateTime(f.at)}</div>
        </li>
      ))}
      {flags.length > FLAGS_SHOWN ? <li className="muted small">ほか {flags.length - FLAGS_SHOWN} 件</li> : null}
    </ul>
  );
}

/**
 * 確かめ待ち: 強い警告で試合を止めた人・運営の人が戻した人 (運営の人が見る) と、一般参加で入って自動 OK を待っている人 (見なくてよい。たたんで出す)。
 * プログラムを読んで、よければ OK を出す (ほかの参加者とも対戦し、順位表にのる)。OK のあとで気になったら、「参加者」から戻せる。
 * 「エラー」「警告」は、この画面 (管理アプリ) の中だけの言葉。参加者の画面には出ない
 */
export function ReviewsPage({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { value: list, setValue: setList, error, reload } = useRemote<ReviewView[]>(() => bridge.reviews(), [refreshKey]);
  const { error: actionError, message, run } = useAction();
  const confirm = useConfirm();
  /** 中身を開いている人 (通し番号) と、そのプログラム */
  const [open, setOpen] = useState<{ serial: number; source: string | null; error: string | null } | null>(null);

  const showSource = async (r: ReviewView) => {
    if (open?.serial === r.serial) return setOpen(null);
    setOpen({ serial: r.serial, source: null, error: null });
    try {
      const p = await unwrap(bridge.reviewSource(r.serial));
      setOpen({ serial: r.serial, source: p?.source ?? '', error: p ? null : 'まだエントリーしていません' });
    } catch (e) {
      setOpen({ serial: r.serial, source: null, error: errorText(e) });
    }
  };

  const approve = async (r: ReviewView) => {
    const warnings = r.flags.filter((f) => f.level === 'warning').length;
    if (
      warnings > 0 &&
      !(await confirm({
        title: `「${r.nickname ?? r.codename}」に OK を出しますか？`,
        message: `このプログラムには、警告が ${warnings} 件あります。プログラムを読んで、問題がないことを確かめてから OK を出してください。\n\nOK を出すと、ほかの参加者とも対戦し、順位表にのります。`,
        confirmLabel: 'OK を出す',
        level: 'warn',
      }))
    )
      return;
    await run(async () => {
      setList(await unwrap(bridge.approveReview(r.serial)));
      if (open?.serial === r.serial) setOpen(null);
      onChanged();
      return `「${r.nickname ?? r.codename}」に OK を出しました。ほかの参加者とも対戦します`;
    });
  };

  /** 確かめ待ちの人の表 (運営の人の確認を待つ人と、自動 OK を待つ人で、同じ形) */
  const table = (rows: ReviewView[]) => (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>名前</th>
            <th>わけ</th>
            <th>プログラム</th>
            <th>AI との成績</th>
            <th>印</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const opened = open?.serial === r.serial;
            const warned = r.flags.some((f) => f.level === 'warning');
            return [
              <tr key={r.serial} className={warned ? 'row--warn' : undefined}>
                <td>
                  {r.nickname ?? r.codename}
                  {r.nickname === null ? <span className="muted small"> (仮ID)</span> : null}
                  <div className="muted small">{r.groupName}</div>
                </td>
                <td className="nowrap">
                  {CAUSE_TEXT[r.cause]}
                  <div className="muted small">{dateTime(r.since)}</div>
                </td>
                <td className="nowrap">
                  {r.entry ? (
                    <>
                      {languageText(r.entry.language)}
                      <div className="muted small">{dateTime(r.entry.createdAt)}</div>
                    </>
                  ) : (
                    <span className="muted">まだエントリーしていません</span>
                  )}
                </td>
                <td className="nowrap">{r.entry ? (r.entry.games > 0 ? `${r.entry.wins} 勝 ${r.entry.losses} 敗 ${r.entry.draws} 分` : 'まだ対戦していません') : '—'}</td>
                <td>
                  <Flags flags={r.flags} />
                </td>
                <td>
                  <div className="inline">
                    <button type="button" className="btn" disabled={r.entry === null} aria-expanded={opened} onClick={() => void showSource(r)}>
                      {opened ? 'プログラムを閉じる' : 'プログラムを見る'}
                    </button>
                    <button type="button" className="btn btn--primary" onClick={() => void approve(r)}>
                      OK
                    </button>
                  </div>
                </td>
              </tr>,
              opened ? (
                <tr key={`${r.serial}-source`} className="row--detail">
                  <td colSpan={6}>
                    {open.error ? (
                      <p className="muted">{open.error}</p>
                    ) : open.source === null ? (
                      <p className="muted">読んでいます…</p>
                    ) : (
                      <pre className="preview preview--tall" aria-label="プログラム">
                        {open.source}
                      </pre>
                    )}
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );

  // 運営の人が見る人 (強い警告で止めた人・運営の人が戻した人) と、一般参加で入って自動 OK を待っている人 (見なくてよい) に分ける
  const attention = list?.filter((r) => r.cause !== 'join') ?? [];
  const waiting = list?.filter((r) => r.cause === 'join') ?? [];

  return (
    <>
      <p className="lead">
        ここに来るのは、強い警告 (外とつながろうとした・別のプログラムを動かそうとした) が出て試合を止めた人と、運営の人が戻した人です。プログラムを読んで、よければ OK を出してください。 一般参加で入った人は、組み込みの AI
        とだけ少なめに対戦し、入って {SELF_JOIN.autoOkAfterHours} 時間たち、AI と {SELF_JOIN.autoOkGames} 試合して強い警告が出なければ、自動で OK になります (見なくてかまいません)。
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      <div className="toolbar">
        <span className="muted small">{list === null ? '' : `確認待ち ${attention.length} 人・自動 OK を待っている人 ${waiting.length} 人`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>

      {list === null ? null : attention.length === 0 ? <p className="muted">確認を待っている人は、いません。</p> : table(attention)}

      {waiting.length > 0 ? (
        <details className="fold">
          <summary>自動 OK を待っている人 ({waiting.length} 人)</summary>
          <p className="muted small">一般参加で入った人です。条件を満たすと、自動で OK になります。気になる人には、先に OK を出すこともできます。</p>
          {table(waiting)}
        </details>
      ) : null}
    </>
  );
}
