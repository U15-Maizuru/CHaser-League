import { CODE_STATUS_TEXT, serialOfUserId } from '@league/invite/client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeView, GroupView, IssuedView, ParticipantView } from '../../shared/ipc';
import { ActionMenu, MenuItem } from '../components/ActionMenu';
import { ActionMessages } from '../components/ActionMessages';
import { Banner } from '../components/Card';
import { useConfirm } from '../components/ConfirmProvider';
import { InviteCards } from '../components/InviteCards';
import { bridge, errorText, unwrap } from '../bridge';
import { CODE_SECRET_NOTE, candidatesOfValue, expiryText, loginKeepOfValue } from '../format';
import { useAction } from '../hooks';
import { ExcludeDialog, RevokeDialog } from './people/PeopleDialogs';
import { PersonPanel } from './people/PersonPanel';
import { SelectionBar } from './people/SelectionBar';
import { battleText, filterPeople, hasProgramOf, joinPeople, type CodeFilter, type PersonRow, type ProgramFilter } from './peopleLogic';


/**
 * 参加者の一覧: コードを発行した人と、プログラムを出した人を、1 人 1 行で見る (日ごろの対応は、ここで探して、その場で操作する)。
 * 目的で、置き場所を分ける。
 * - 表: 見て、探して、選ぶだけ (行にボタンを並べない)。
 * - 1 人の対応 (日ごろの問い合わせ): 行を押して開いた中で。名前・参加コード・プログラムと対戦の 3 つに分け、状態とできることを並べる。
 * - 何人かにまとめて (講習会の前後): 行にチェックを入れて、画面の下に固定した帯から。常に見えるのは印刷と 5 つのメニュー (期限・グループ・ログイン・控え・その他)。入力は、メニューの中。
 * 押せない操作は、出さない。
 * 選んだ人への操作は、行にチェックを入れて、下の帯から (参加カードの印刷・期限の延長・グループを移す・ログイン・控えの数・失効)。
 * 失効は、その人のプログラムも消す (対戦とランキングからも外れる。元に戻せない)。確認の画面で、起きることを見せてから行う
 */
export function PeopleList({
  serverUrl,
  jumpGroup = null,
  onJumpHandled,
  onProxy,
}: {
  serverUrl: string;
  /** 「グループ」の画面から来たときの、最初の絞り込み先 */
  jumpGroup?: number | null;
  /** jumpGroup を使ったことを知らせる (次に、ふつうに開いたとき、絞り込んだままにならないように) */
  onJumpHandled?: () => void;
  /** 「代理でエントリー」を押したとき (その人を選んだ状態で、代理エントリーを開く) */
  onProxy: (userId: string) => void;
}) {
  const confirm = useConfirm();
  const [issued, setIssued] = useState<IssuedView[] | null>(null);
  const [participants, setParticipants] = useState<ParticipantView[]>([]);
  /** グループの一覧 (名前・人数。絞り込みと、移す先に使う) */
  const [groups, setGroups] = useState<GroupView[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 絞り込み
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [codeFilter, setCodeFilter] = useState<CodeFilter>('all');
  const [program, setProgram] = useState<ProgramFilter>('all');
  /** チェックを入れた行 (ユーザー ID) */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // 見せているコード (配ったコードをなくした人向け)
  // 「コードを見る」で出したコード。押した行のすぐ下に出す (表の上に出すと、下の行では画面の外になる)
  const [shown, setShown] = useState<{ userId: PersonRow['userId']; view: CodeView } | null>(null);
  /** 開いている行 (ユーザー ID)。1 人ずつの対応は、開いた中で行う。開けるのは 1 行だけ */
  const [openId, setOpenId] = useState<string | null>(null);
  const toggleOpen = (userId: string) => setOpenId((id) => (id === userId ? null : userId));
  /** 操作中の行 (ユーザー ID) */
  const [busy, setBusy] = useState<string | null>(null);
  // 印刷用の参加カード (出しているあいだは、ほかの画面を隠す)
  const [cards, setCards] = useState<CodeView[] | null>(null);
  // 失効の確認の画面 (対象の通し番号)。null なら出さない
  const [revokeDialog, setRevokeDialog] = useState<number[] | null>(null);
  const [revoking, setRevoking] = useState(false);
  /** 対戦から外そうとしている人 (メモと本人に見せる文を書く画面を出す) */
  const [excluding, setExcluding] = useState<PersonRow | null>(null);
  const { error: actionError, message, run } = useAction();

  const load = useCallback(async () => {
    try {
      const [codes, nextGroups, people] = await Promise.all([unwrap(bridge.issued()), unwrap(bridge.groups()).catch(() => [] as GroupView[]), unwrap(bridge.participants()).catch(() => [] as ParticipantView[])]);
      setIssued(codes);
      setGroups(nextGroups);
      setParticipants(people);
      // 一覧から消えたものは、選択からも外す
      const ids = new Set(joinPeople(codes, people).map((r) => r.userId));
      setSelected((s) => new Set([...s].filter((id) => ids.has(id))));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  // 「グループ」の画面から、そのグループの人の一覧へ来たとき
  useEffect(() => {
    if (jumpGroup === null) return;
    setGroup(String(jumpGroup));
    setCodeFilter('all');
    setProgram('all');
    setQuery('');
    onJumpHandled?.();
  }, [jumpGroup, onJumpHandled]);

  const people = useMemo(() => (issued === null ? null : joinPeople(issued, participants)), [issued, participants]);
  const visible = useMemo(() => filterPeople(people ?? [], { query, group, code: codeFilter, program }), [people, query, group, codeFilter, program]);

  const groupNameOf = (id: number): string => groups.find((g) => g.id === id)?.name ?? `グループ ${id}`;
  const groupOf = group === '' ? undefined : groups.find((g) => g.id === Number(group));

  // 選んだ人のうち、コードのある人だけが、コードの操作の対象
  const selectedRows = useMemo(() => (people ?? []).filter((r) => selected.has(r.userId)), [people, selected]);
  const selectedCodes = selectedRows.flatMap((r) => (r.code ? [r.code] : []));
  /** 失効の対象: まだ失効していない人と、失効済みでも、プログラムが残っている人 (残りを消す) */
  const revokeTargets = selectedCodes.filter((c) => c.status !== 'revoked' || c.hasProgram);
  /** 期限を延ばせるのは、失効していないもの */
  const extendable = selectedCodes.filter((c) => c.status !== 'revoked');
  /** 参加カードに出せるのは、いま使えるコード (期限切れ・失効済みは、渡しても使えない) */
  const printable = selectedCodes.filter((c) => c.status === 'active');

  // 見出しのチェック: 表示中がすべて選ばれているか・一部か
  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(r.userId));
  const someVisibleSelected = visible.some((r) => selected.has(r.userId));
  const headCheck = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headCheck.current) headCheck.current.indeterminate = someVisibleSelected && !allVisibleSelected;
  }, [someVisibleSelected, allVisibleSelected]);

  const toggle = (userId: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  const selectMany = (rows: readonly PersonRow[]) => setSelected((s) => new Set([...s, ...rows.map((r) => r.userId)]));
  const toggleAllVisible = () =>
    setSelected((s) => {
      const next = new Set(s);
      for (const r of visible) {
        if (allVisibleSelected) next.delete(r.userId);
        else next.add(r.userId);
      }
      return next;
    });

  const show = async (r: PersonRow) => {
    if (!r.code) return;
    setBusy(r.userId);
    try {
      setShown({ userId: r.userId, view: await unwrap(bridge.code(r.code.serial)) });
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  /** 参加者への操作を 1 行ぶん実行して、一覧を差し替える */
  const act = (r: PersonRow, fn: () => Promise<ParticipantView[]>, done: string) =>
    run(async () => {
      setBusy(r.userId);
      try {
        setParticipants(await fn());
        await load();
        return done;
      } finally {
        setBusy(null);
      }
    });

  const doRevoke = async () => {
    if (!revokeDialog) return;
    const serials = revokeDialog;
    const bySerial = new Map((issued ?? []).map((c) => [c.serial, c]));
    const leftovers = serials.filter((s) => bySerial.get(s)?.status === 'revoked').length;
    setRevoking(true);
    try {
      await run(async () => {
        const r = await unwrap(bridge.revokeMany(serials));
        setShown(null);
        setSelected(new Set());
        await load();
        const parts = [`${r.revoked} 件を失効にしました`, `プログラム ${r.erasedPrograms} 件を消しました`];
        if (leftovers > 0) parts.push(`(すでに失効していた ${leftovers} 件は、残っていたプログラムだけを消しました)`);
        return parts.join('。');
      });
    } finally {
      setRevoking(false);
      setRevokeDialog(null);
    }
  };

  const extend = ({ days, noExpiry }: { days: number | null; noExpiry: boolean }) =>
    run(async () => {
      const how = noExpiry ? '期限なし' : days === null ? 'それぞれの人のグループの既定のコードの期限 (日数)' : `今日から ${days} 日`;
      if (
        !(await confirm({
          title: '期限を延ばしますか？',
          message: `選んだ ${extendable.length} 件の期限を、${how}まで延ばします (いまより短くなるものは、変えません)。\n\n期限は台帳にあり、コードには入っていないので、コードは変わりません。配り直しは要りません。延ばしますか？`,
          confirmLabel: '延ばす',
        }))
      ) {
        return;
      }
      const entries = await unwrap(bridge.extendCodes({ serials: extendable.map((c) => c.serial), ...(noExpiry ? { noExpiry: true } : days !== null ? { days } : {}) }));
      setShown(null);
      await load();
      return entries.length === 0 ? '期限を延ばすものはありませんでした (すでに、それより長い期限です)' : `${entries.length} 件の期限を延ばしました。コードは変わりません (配り直しは要りません)`;
    });

  /** 選んだ人だけのログインを残す長さを決める (グループの設定より優先。次にログインしたときから効く) */
  const setKeep = (keepTo: string) =>
    run(async () => {
      const targets = selectedCodes.filter((c) => c.status !== 'revoked');
      if (targets.length === 0) return '失効していないコードのある人を選んでください';
      const changed = await unwrap(
        bridge.setLoginKeep(
          targets.map((c) => c.serial),
          loginKeepOfValue(keepTo) ?? null,
        ),
      );
      setSelected(new Set());
      await load();
      return changed === 0 ? '選んだ人は、すでにその設定です' : `${changed} 人のログインを残す長さを変えました (次にログインしたときから)`;
    });

  /** 選んだ人だけの、控えの数を決める (グループの設定より優先。すぐに効く) */
  const setCandidates = (value: string) =>
    run(async () => {
      const targets = selectedCodes.filter((c) => c.status !== 'revoked');
      if (targets.length === 0) return '失効していないコードのある人を選んでください';
      const changed = await unwrap(
        bridge.setCandidates(
          targets.map((c) => c.serial),
          candidatesOfValue(value),
        ),
      );
      setSelected(new Set());
      await load();
      return changed === 0 ? '選んだ人は、すでにその設定です' : `${changed} 人の、控えの数を変えました`;
    });

  /** 選んだ人のうち、試合を待っていて、まだ優先にしていない人・優先にしている人 */
  const waitingCodes = selectedRows.flatMap((r) => (r.code && r.participant?.waiting && !r.participant.priority ? [r.code] : []));
  const priorityCodes = selectedRows.flatMap((r) => (r.code && r.participant?.priority ? [r.code] : []));

  /** 選んだ人の試合の順番を優先にする・やめる (変わるのは順番だけ。元に戻せるので、確かめない) */
  const prioritize = (priority: boolean) =>
    run(async () => {
      const changed = await unwrap(
        bridge.setPriority(
          (priority ? waitingCodes : priorityCodes).map((c) => c.serial),
          priority,
        ),
      );
      setSelected(new Set());
      await load();
      return priority ? `${changed} 人の試合を優先します。順位が落ち着くと、自動で終わります` : `${changed} 人の優先をやめました`;
    });

  /** 選んだ人のログインを解除する (コードもプログラムも、そのまま) */
  const cutSelected = () =>
    run(async () => {
      const targets = selectedCodes.filter((c) => c.status !== 'revoked');
      if (
        !(await confirm({
          title: 'ログインを解除しますか？',
          message: `選んだ ${targets.length} 人のログインを解除します。その人たちは、いまのログインが使えなくなります (どの端末でも)。

コードとプログラムは、そのままです。コードを入れ直せば、またログインできます。`,
          confirmLabel: 'ログインを解除',
        }))
      ) {
        return;
      }
      const cut = await unwrap(bridge.cutSessions(targets.map((c) => c.serial)));
      setSelected(new Set());
      return `${cut} 人のログインを解除しました`;
    });

  /** 選んだ人を、既存のグループへ移す */
  const moveSelected = (groupId: number) =>
    run(async () => {
      const target = groups.find((g) => g.id === groupId);
      if (!target) return;
      if (selectedCodes.length === 0) return 'コードのある人を選んでください';
      const moved = await unwrap(
        bridge.moveCodes(
          selectedCodes.map((c) => c.serial),
          target.id,
        ),
      );
      setSelected(new Set());
      await load();
      return moved === 0 ? `選んだ人は、すでにグループ「${target.name}」にいます` : `${moved} 件を、グループ「${target.name}」へ移しました`;
    });

  /** 選んだ人の参加カードを、印刷用に出す (コードは、サーバーから 1 件ずつ取る) */
  const openCards = () =>
    run(async () => {
      const got = await unwrap(bridge.codes(printable.map((c) => c.serial)));
      setCards(got);
      setShown(null);
    });

  /** 公開ランキングに出す・出さない (出さなくするときだけ、確かめる) */
  const toggleHidden = async (r: PersonRow, p: ParticipantView) => {
    if (
      !p.hidden &&
      !(await confirm({
        title: `「${r.nickname}」を、公開ランキングに出さなくしますか？`,
        message: `「${r.nickname}」を、公開ランキングで出さないようにします (公開では「${p.codename}」になります)。参加者どうしのランキングには、これまでどおりニックネームが出ます。`,
        confirmLabel: '出さない',
        level: 'warn',
      }))
    )
      return;
    await act(r, () => unwrap(bridge.setParticipantHidden(r.userId, !p.hidden)), p.hidden ? '公開ランキングに出せるようにしました' : '公開ランキングでは呼び名にしました');
  };

  /** 対戦から外す (メモと本人に見せる文を書く画面を出す)・戻す */
  const toggleExcluded = async (r: PersonRow, p: ParticipantView) => {
    if (!p.excluded) return setExcluding(r);
    await act(r, () => unwrap(bridge.setParticipantExcluded(r.userId, false)), '対戦に戻しました');
  };

  const doExclude = async (r: PersonRow, reason: { note: string; message: string }) => {
    setExcluding(null);
    await act(r, () => unwrap(bridge.setParticipantExcluded(r.userId, true, reason)), '対戦とランキングから外しました');
  };

  /** 対戦の許可: 許可する / 取り消す (取り消すときだけ、確かめる) */
  const toggleReview = async (r: PersonRow, p: ParticipantView) => {
    const serial = r.code?.serial ?? serialOfUserId(r.userId);
    if (serial === null) return;
    if (p.underReview) {
      await act(
        r,
        async () => {
          await unwrap(bridge.approveReview(serial));
          return await unwrap(bridge.participants());
        },
        '対戦を許可しました。ほかの参加者とも対戦します',
      );
      return;
    }
    if (
      !(await confirm({
        title: `「${r.nickname}」の対戦の許可を取り消しますか？`,
        message: `「${r.nickname}」は、組み込みの AI とだけ対戦するようになり、順位表から外れます。本人には、理由は出ません (「組み込みの AI と対戦しています」とだけ出ます)。\n\nプログラムを確かめて、もう一度許可すると、元に戻ります。`,
        confirmLabel: '取り消す',
        level: 'warn',
      }))
    )
      return;
    await act(
      r,
      async () => {
        await unwrap(bridge.holdReview(serial));
        return await unwrap(bridge.participants());
      },
      '対戦の許可を取り消しました',
    );
  };

  // ---- 参加カードを出しているあいだは、カードだけ (印刷では、カードしか出ない)
  if (cards) {
    return (
      <>
        <div className="card no-print">
          <p>
            <strong>{cards.length} 枚</strong>の参加カードです。{CODE_SECRET_NOTE}
          </p>
          <div className="inline">
            <button type="button" className="btn btn--primary" onClick={() => window.print()}>
              印刷
            </button>
            <button type="button" className="btn" onClick={() => setCards(null)}>
              一覧にもどる
            </button>
          </div>
        </div>
        <InviteCards cards={cards} serverUrl={serverUrl} />
      </>
    );
  }

  // ---- 失効の確認に出す人
  const dialogRows = revokeDialog ? revokeDialog.map((s) => (issued ?? []).find((c) => c.serial === s)).filter((c): c is IssuedView => c !== undefined) : [];

  return (
    <>
      <div className="toolbar no-print">
        <input className="input input--search" placeholder="名前・グループ・通し番号で探す" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="名前・グループ・通し番号で探す" />
        <label>
          グループ{' '}
          <select className="input" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">すべて</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.active})
              </option>
            ))}
          </select>
        </label>
        <label>
          コード{' '}
          <select className="input" value={codeFilter} onChange={(e) => setCodeFilter(e.target.value as CodeFilter)} aria-label="コードの状態で絞る">
            <option value="all">すべて</option>
            <option value="active">{CODE_STATUS_TEXT.active}</option>
            <option value="expired">{CODE_STATUS_TEXT.expired}</option>
            <option value="revoked">{CODE_STATUS_TEXT.revoked}</option>
            <option value="none">記録なし</option>
          </select>
        </label>
        <label>
          プログラム{' '}
          <select className="input" value={program} onChange={(e) => setProgram(e.target.value as ProgramFilter)} aria-label="プログラムの状態で絞る">
            <option value="all">すべて</option>
            <option value="yes">あり</option>
            <option value="no">なし</option>
            <option value="waiting">試合を待っている</option>
            <option value="priority">試合を優先中</option>
          </select>
        </label>
        <button type="button" className="btn toolbar__end" onClick={() => void load()}>
          読み直す
        </button>
      </div>

      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      {people === null ? null : people.length === 0 ? (
        <p className="muted">コードを発行した人も、プログラムを出した人もいません。「グループ」の「コードを発行」から、コードを発行してください。</p>
      ) : (
        <>
          <div className="inline no-print">
            <ActionMenu label="選ぶ">
              {(close) => (
                <>
                  <MenuItem
                    disabled={visible.length === 0}
                    onClick={() => {
                      close();
                      selectMany(visible);
                    }}
                  >
                    表示中の {visible.length} 人を選ぶ
                  </MenuItem>
                  {group !== '' ? (
                    <MenuItem
                      onClick={() => {
                        close();
                        selectMany((people ?? []).filter((r) => r.code?.group === Number(group)));
                      }}
                    >
                      グループ「{groupOf?.name ?? groupNameOf(Number(group))}」の全員を選ぶ
                    </MenuItem>
                  ) : null}
                  <MenuItem
                    disabled={selected.size === 0}
                    onClick={() => {
                      close();
                      setSelected(new Set());
                    }}
                  >
                    選択を解除
                  </MenuItem>
                </>
              )}
            </ActionMenu>
            <span className="muted small">
              {visible.length} / {people.length} 人。まとめての操作は、行にチェックを入れます。1 人ずつの対応は、行を押して開きます。
            </span>
          </div>
          {/* 表は、見て選ぶだけ (行にボタンを並べない)。1 人の対応は、行を開いた中で、名前・参加コード・プログラムと対戦に分けて行う */}
          <div className="table-wrap no-print">
            <table className="table">
              <thead>
                <tr>
                  <th className="col-check">
                    <input type="checkbox" ref={headCheck} checked={allVisibleSelected} onChange={toggleAllVisible} aria-label="表示中をすべて選ぶ・選びなおす" />
                  </th>
                  <th>ニックネーム</th>
                  <th>グループ</th>
                  <th>参加コード</th>
                  <th>プログラムと対戦</th>
                  <th className="col-open" aria-label="開く" />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const p = r.participant;
                  const c = r.code;
                  const has = hasProgramOf(r);
                  const open = openId === r.userId;
                  const cls = ['row--openable', open ? 'row--open' : '', (c !== null && c.status !== 'active') || p?.excluded ? 'row--dim' : ''].filter(Boolean).join(' ');
                  return (
                    <Fragment key={r.userId}>
                      <tr
                        className={cls}
                        onClick={(e) => {
                          // チェックやボタンを押したときは、開かない
                          if ((e.target as HTMLElement).closest('input, button, label, select')) return;
                          toggleOpen(r.userId);
                        }}
                      >
                        <td className="col-check">
                          <input type="checkbox" checked={selected.has(r.userId)} onChange={() => toggle(r.userId)} aria-label={`「${r.nickname}」を選ぶ`} />
                        </td>
                        <td>
                          {r.nickname}
                          {c?.provisional ? <span className="muted small"> (仮ID)</span> : null}
                          {p ? (
                            <div className="muted small">
                              公開: {p.publicName}
                              {p.hidden ? ' (非表示中)' : ''}
                            </div>
                          ) : null}
                        </td>
                        <td className="nowrap">{c ? c.groupName || groupNameOf(c.group) : '—'}</td>
                        <td className="nowrap">
                          {c ? (
                            <>
                              <span className={`status status--${c.status}`}>{CODE_STATUS_TEXT[c.status]}</span>
                              {c.stopped ? <span className="warn small"> 止めている</span> : null}
                              {c.expiryLocked ? <span className="muted small"> 固定</span> : null}
                              <div className="muted small">{c.provisionalExpiresAt !== undefined ? `仮ID ${expiryText(c.provisionalExpiresAt)}` : expiryText(c.expiresAt)}</div>
                            </>
                          ) : (
                            <span className="muted">記録なし</span>
                          )}
                        </td>
                        <td className="nowrap">
                          {battleText(p)}
                          {p?.priority ? <> <span className="status status--active">優先中</span></> : null}
                          {p ? (
                            <div className="muted small">
                              {p.rating} ({p.games} 試合){has === false ? '・プログラムなし' : ''}
                              {p.candidates && p.candidates.length > 0 ? ` ・ 控え ${p.candidates.length}` : ''}
                            </div>
                          ) : has ? (
                            <div className="muted small">プログラムあり</div>
                          ) : null}
                        </td>
                        <td className="col-open">
                          <button type="button" className="btn btn--mini row__open" aria-expanded={open} onClick={() => toggleOpen(r.userId)}>
                            {open ? '閉じる' : '開く'}
                          </button>
                        </td>
                      </tr>
                      {open ? (
                        <tr className="row--detail">
                          <td />
                          <td colSpan={5}>
                            <PersonPanel
                              row={r}
                              busy={busy === r.userId}
                              shownCode={shown?.userId === r.userId ? shown.view.code : null}
                              onRename={(nickname) => act(r, () => unwrap(bridge.renameParticipant(r.userId, nickname)), `「${r.nickname}」を「${nickname.trim()}」に直しました`)}
                              onShowCode={() => void show(r)}
                              onHideCode={() => setShown(null)}
                              onToggleHidden={() => p && void toggleHidden(r, p)}
                              onToggleReview={() => p && void toggleReview(r, p)}
                              onToggleExcluded={() => p && void toggleExcluded(r, p)}
                              onTogglePriority={() => {
                                if (!c || !p) return;
                                void act(
                                  r,
                                  async () => {
                                    await unwrap(bridge.setPriority([c.serial], !p.priority));
                                    return await unwrap(bridge.participants());
                                  },
                                  p.priority ? `「${r.nickname}」の優先をやめました` : `「${r.nickname}」の試合を優先します。順位が落ち着くと、自動で終わります`,
                                );
                              }}
                              onProxy={() => onProxy(r.userId)}
                              onToggleExpiryLock={() => {
                                if (!c) return;
                                const locked = c.expiryLocked !== true;
                                void run(async () => {
                                  setBusy(r.userId);
                                  try {
                                    await unwrap(bridge.setExpiryLock([c.serial], locked));
                                    await load();
                                    return locked ? `「${r.nickname}」の期限を固定しました` : `「${r.nickname}」の期限の固定を外しました`;
                                  } finally {
                                    setBusy(null);
                                  }
                                });
                              }}
                            />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 選んだ人への操作 (画面の下に固定)。常に見えるのは印刷と 4 つのメニューだけ。入力のある操作は、メニューの中 */}
          {selected.size > 0 ? (
            <SelectionBar
              count={selected.size}
              printable={printable.length}
              extendable={extendable.length}
              movable={selectedCodes.length}
              revokable={revokeTargets.length}
              revokeOnlyLeftovers={revokeTargets.every((c) => c.status === 'revoked')}
              waiting={waitingCodes.length}
              prioritized={priorityCodes.length}
              groups={groups}
              onClear={() => setSelected(new Set())}
              onPrint={() => void openCards()}
              onExtend={(how) => void extend(how)}
              onMove={(groupId) => void moveSelected(groupId)}
              onKeep={(value) => void setKeep(value)}
              onCandidates={(value) => void setCandidates(value)}
              onCut={() => void cutSelected()}
              onPriority={(on) => void prioritize(on)}
              onRevoke={() => setRevokeDialog(revokeTargets.map((c) => c.serial))}
            />
          ) : null}
        </>
      )}

      {excluding ? <ExcludeDialog nickname={excluding.nickname} onConfirm={(reason) => void doExclude(excluding, reason)} onCancel={() => setExcluding(null)} /> : null}

      {revokeDialog && dialogRows.length > 0 ? <RevokeDialog rows={dialogRows} busy={revoking} onConfirm={() => void doRevoke()} onCancel={() => setRevokeDialog(null)} /> : null}
    </>
  );
}
