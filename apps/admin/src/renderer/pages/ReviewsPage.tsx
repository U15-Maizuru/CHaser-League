import { useState } from 'react';
import { FLAG_LEVEL_TEXT, REVIEW_CAUSE_TEXT, SELF_JOIN, entryLanguageText as languageText, splitReviews } from '@league/invite/client';
import type { FlagView, ReviewView } from '../../shared/ipc';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { useConfirm } from '../components/ConfirmProvider';
import { bridge, errorText, unwrap } from '../bridge';
import { dateTime } from '../format';
import { useAction, useRemote } from '../hooks';

/** 一覧に出す印の数 (残りは「ほか n 件」) */
const FLAGS_SHOWN = 3;

/** 警告 (エラーではない印) が付いているか。付いていれば、行の左端に橙の線を引く (名前の申請と同じ) */
const hasWarning = (r: ReviewView) => r.flags.some((f) => f.level === 'warning');

function Flags({ flags }: { flags: FlagView[] }) {
  if (flags.length === 0) return <span className="muted small">なし</span>;
  return (
    <ul className="flags">
      {flags.slice(0, FLAGS_SHOWN).map((f, i) => (
        <li key={i} className={f.level === 'warning' ? 'flag flag--warning' : 'flag'}>
          <span className="flag__level">{FLAG_LEVEL_TEXT[f.level]}</span> {f.detail}
          {f.held ? <span className="small"> (これで、試合を止めた)</span> : null}
          <div className="muted small">{dateTime(f.at)}</div>
        </li>
      ))}
      {flags.length > FLAGS_SHOWN ? <li className="muted small">ほか {flags.length - FLAGS_SHOWN} 件</li> : null}
    </ul>
  );
}

/**
 * 許可待ち: 強い警告で試合を止めた人・運営の人が許可を取り消した人 (運営の人が見る) と、一般参加で入って自動の許可を待っている人 (見なくてよい。たたんで出す)。
 * プログラムを読んで、よければ対戦を許可する (ほかの参加者とも対戦し、順位表にのる)。許可のあとで気になったら、「参加者」から取り消せる。
 * 「エラー」「警告」は、この画面 (管理アプリ) の中だけの言葉。参加者の画面には出ない
 */
export function ReviewsPage({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { value: list, setValue: setList, error, reload } = useRemote<ReviewView[]>(() => bridge.reviews(), [refreshKey]);
  const { error: actionError, message, run } = useAction();
  const confirm = useConfirm();
  /** 中身を開いている人 (通し番号) と、そのプログラム。entryId は、候補を開いているとき (代表なら undefined) */
  const [open, setOpen] = useState<{ serial: number; entryId?: string; source: string | null; error: string | null } | null>(null);

  /** プログラムを開く・閉じる。entryId を渡すと、その候補 (候補も組み込みの AI と戦うので、読めるようにする) */
  const showSource = async (r: ReviewView, entryId?: string, toggle = true) => {
    if (toggle && open?.serial === r.serial) return setOpen(null);
    const which = entryId ? { entryId } : {};
    setOpen({ serial: r.serial, ...which, source: null, error: null });
    try {
      const p = await unwrap(bridge.reviewSource(r.serial, entryId));
      setOpen({ serial: r.serial, ...which, source: p?.source ?? '', error: p ? null : entryId ? 'この候補のプログラムは、もうありません' : 'まだエントリーしていません' });
    } catch (e) {
      setOpen({ serial: r.serial, ...which, source: null, error: errorText(e) });
    }
  };

  const approve = async (r: ReviewView) => {
    const warnings = r.flags.filter((f) => f.level === 'warning').length;
    if (
      warnings > 0 &&
      !(await confirm({
        title: `「${r.nickname ?? r.codename}」の対戦を許可しますか？`,
        message: `このプログラムには、警告が ${warnings} 件あります。プログラムを読んで、問題がないことを確かめてから許可してください。\n\n許可すると、ほかの参加者とも対戦し、順位表にのります。`,
        confirmLabel: '対戦を許可する',
        level: 'warn',
      }))
    )
      return;
    await run(async () => {
      setList(await unwrap(bridge.approveReview(r.serial)));
      if (open?.serial === r.serial) setOpen(null);
      onChanged();
      return `「${r.nickname ?? r.codename}」の対戦を許可しました。ほかの参加者とも対戦します`;
    });
  };

  /** 許可待ちの人の表 (運営の人の許可を待つ人と、自動の許可を待つ人で、同じ形) */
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
            const warned = hasWarning(r);
            return [
              <tr key={r.serial} className={warned ? 'row--warn' : undefined}>
                <td>
                  {r.nickname ?? r.codename}
                  {r.nickname === null ? <span className="muted small"> (仮ID)</span> : null}
                  <div className="muted small">{r.groupName}</div>
                </td>
                <td className="nowrap">
                  {REVIEW_CAUSE_TEXT[r.cause]}
                  <div className="muted small">{dateTime(r.since)}</div>
                </td>
                <td className="nowrap">
                  {r.entry ? (
                    <>
                      {languageText(r.entry.language)}
                      <div className="muted small">{dateTime(r.entry.createdAt)}</div>
                      {r.candidates && r.candidates.length > 0 ? <div className="muted small">ほかに、代表の候補 {r.candidates.length} つ</div> : null}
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
                      許可
                    </button>
                  </div>
                </td>
              </tr>,
              opened ? (
                <tr key={`${r.serial}-source`} className="row--detail">
                  <td colSpan={6}>
                    {r.candidates && r.candidates.length > 0 ? (
                      <div className="inline" role="group" aria-label="読むプログラム">
                        <button type="button" className={open.entryId === undefined ? 'btn btn--primary' : 'btn'} onClick={() => void showSource(r, undefined, false)}>
                          代表
                        </button>
                        {r.candidates.map((c, i) => (
                          <button key={c.id} type="button" className={open.entryId === c.id ? 'btn btn--primary' : 'btn'} title={`${languageText(c.language)} ・ ${dateTime(c.createdAt)} ・ ${c.wins} 勝 ${c.losses} 敗 ${c.draws} 分`} onClick={() => void showSource(r, c.id, false)}>
                            候補 {r.candidates!.length - i}
                          </button>
                        ))}
                      </div>
                    ) : null}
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

  // 運営の人が見る人 (強い警告で止めた人・運営の人が許可を取り消した人) と、一般参加で入って自動の許可を待っている人 (見なくてよい) に分ける
  const { attention, waiting } = splitReviews(list ?? []);

  return (
    <>
      <p className="lead">
        ここに来るのは、強い警告 (外とつながろうとした・別のプログラムを動かそうとした) が出て試合を止めた人と、運営の人が許可を取り消した人です。プログラムを読んで、よければ対戦を許可してください。 一般参加で入った人は、組み込みの AI
        とだけ少なめに対戦し、入って {SELF_JOIN.autoOkAfterHours} 時間たち、AI と {SELF_JOIN.autoOkGames} 試合して強い警告が出なければ、自動で許可されます (見なくてかまいません)。
      </p>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      <div className="toolbar">
        <span className="muted small">{list === null ? '' : `許可待ち ${attention.length} 人 (警告あり ${attention.filter(hasWarning).length} 人)・自動の許可を待っている人 ${waiting.length} 人`}</span>
        <button type="button" className="btn toolbar__end" onClick={() => void reload()}>
          読み直す
        </button>
      </div>

      {list === null ? null : attention.length === 0 ? <p className="muted">許可を待っている人は、いません。</p> : table(attention)}

      {waiting.length > 0 ? (
        <details className="fold">
          <summary>自動の許可を待っている人 ({waiting.length} 人)</summary>
          <p className="muted small">一般参加で入った人です。条件を満たすと、自動で許可されます。先に許可することもできます。</p>
          {table(waiting)}
        </details>
      ) : null}
    </>
  );
}
