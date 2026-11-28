import { NICKNAME_SCOPE_TEXT, RANKING_SCOPE_TEXT, serialOfUserId } from '@league/invite/client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeView, GroupView, IssuedStatus, IssuedView, ParticipantView } from '../../shared/ipc';
import { ActionMenu, MenuItem, MenuSeparator } from '../components/ActionMenu';
import { ActionMessages } from '../components/ActionMessages';
import { Banner, Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useConfirm } from '../components/ConfirmProvider';
import { InviteCards } from '../components/InviteCards';
import { bridge, errorText, unwrap } from '../bridge';
import { LOGIN_KEEP_OPTIONS, dateTime, expiryText, loginKeepOfValue } from '../format';
import { useAction } from '../hooks';
import { battleText, filterPeople, hasProgramOf, joinPeople, type CodeFilter, type PersonRow } from './peopleLogic';

const STATUS_TEXT: Record<IssuedStatus, string> = { active: '有効', revoked: '失効済み', expired: '期限切れ' };

/** 失効の確認に、名前を並べる人数 (それより多いときは、「ほか N 人」) */
const NAMES_SHOWN = 12;

/**
 * 参加者の一覧: コードを発行した人と、プログラムを出した人を、1 人 1 行で見る (日ごろの対応は、ここで探して、その場で操作する)。
 * 目的で、置き場所を分ける。
 * - 表: 見て、探して、選ぶだけ (行にボタンを並べない)。
 * - 1 人の対応 (日ごろの問い合わせ): 行を押して開いた中で。名前・招待コード・プログラムと対戦の 3 つに分け、状態とできることを並べる。
 * - 何人かにまとめて (講習会の前後): 行にチェックを入れて、画面の下に固定した帯から。常に見えるのは印刷と 4 つのメニュー (期限・グループ・ログイン・その他)。入力は、メニューの中。
 * 押せない操作は、出さない。
 * 選んだ人への操作は、行にチェックを入れて、下の帯から (招待カードの印刷・期限の延長・グループを移す・ログイン・失効)。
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
  /** 「代理で提出」を押したとき (その人を選んだ状態で、代理提出を開く) */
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
  const [program, setProgram] = useState<'all' | 'yes' | 'no'>('all');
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
  /** ニックネームを直している行 */
  const [editing, setEditing] = useState<{ userId: string; value: string } | null>(null);
  // 期限の延長の入力。日数が空なら、それぞれの人のグループの既定のコードの期限 (日数)で延ばす
  const [extendDays, setExtendDays] = useState('');
  const [extendNoExpiry, setExtendNoExpiry] = useState(false);
  // 選んだ人のログインを残す長さ ('' は「決めない」= グループに従う)
  const [keepTo, setKeepTo] = useState('');
  // 選んだ人を移す先のグループ (ID。'' は、まだ選んでいない)
  const [moveTo, setMoveTo] = useState('');
  // 印刷用の招待カード (出しているあいだは、ほかの画面を隠す)
  const [cards, setCards] = useState<CodeView[] | null>(null);
  // 失効の確認の画面 (対象の通し番号)。null なら出さない
  const [revokeDialog, setRevokeDialog] = useState<number[] | null>(null);
  const [revoking, setRevoking] = useState(false);
  /** 対戦から外そうとしている人と、運営の人だけのメモ・本人に見せる文 */
  const [excluding, setExcluding] = useState<{ r: PersonRow; note: string; message: string } | null>(null);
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
  /** 招待カードに出せるのは、いま使えるコード (期限切れ・失効済みは、渡しても使えない) */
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
        const parts = [`${r.revoked} 件を失効させました`, `プログラム ${r.erasedPrograms} 件を消しました`];
        if (leftovers > 0) parts.push(`(すでに失効していた ${leftovers} 件は、残っていたプログラムだけを消しました)`);
        return parts.join('。');
      });
    } finally {
      setRevoking(false);
      setRevokeDialog(null);
    }
  };

  const extend = () =>
    run(async () => {
      const days = extendDays.trim() === '' ? null : Number(extendDays);
      const how = extendNoExpiry ? '期限なし' : days === null ? 'それぞれの人のグループの既定のコードの期限 (日数)' : `今日から ${days} 日`;
      if (
        !(await confirm({
          title: '期限を延ばしますか？',
          message: `選んだ ${extendable.length} 件の期限を、${how}まで延ばします (いまより短くなるものは、変えません)。\n\n期限は台帳にあり、コードには入っていないので、コードは変わりません。配り直しは要りません。延ばしますか？`,
          confirmLabel: '延ばす',
        }))
      ) {
        return;
      }
      const entries = await unwrap(bridge.extendCodes({ serials: extendable.map((c) => c.serial), ...(extendNoExpiry ? { noExpiry: true } : days !== null ? { days } : {}) }));
      setShown(null);
      await load();
      return entries.length === 0 ? '期限を延ばすものはありませんでした (すでに、それより長い期限です)' : `${entries.length} 件の期限を延ばしました。コードは変わりません (配り直しは要りません)`;
    });

  /** 選んだ人だけのログインを残す長さを決める (グループの設定より優先。次にログインしたときから効く) */
  const setKeep = () =>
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

  /** 選んだ人をログアウトさせる (コードもプログラムも、そのまま) */
  const cutSelected = () =>
    run(async () => {
      const targets = selectedCodes.filter((c) => c.status !== 'revoked');
      if (
        !(await confirm({
          title: 'ログアウトさせますか？',
          message: `選んだ ${targets.length} 人をログアウトさせます。その人たちは、いまのログインが使えなくなります (どの端末でも)。

コードとプログラムは、そのままです。コードを入れ直せば、またログインできます。`,
          confirmLabel: 'ログアウトさせる',
        }))
      ) {
        return;
      }
      const cut = await unwrap(bridge.cutSessions(targets.map((c) => c.serial)));
      setSelected(new Set());
      return `${cut} 人をログアウトさせました`;
    });

  /** 選んだ人を、既存のグループへ移す */
  const moveSelected = () =>
    run(async () => {
      const target = groups.find((g) => String(g.id) === moveTo);
      if (!target) return;
      if (selectedCodes.length === 0) return 'コードのある人を選んでください';
      const moved = await unwrap(
        bridge.moveCodes(
          selectedCodes.map((c) => c.serial),
          target.id,
        ),
      );
      setSelected(new Set());
      setMoveTo('');
      await load();
      return moved === 0 ? `選んだ人は、すでにグループ「${target.name}」にいます` : `${moved} 件を、グループ「${target.name}」へ移しました`;
    });

  /** 選んだ人の招待カードを、印刷用に出す (コードは、サーバーから 1 件ずつ取る) */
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
    if (!p.excluded) return setExcluding({ r, note: '', message: '' });
    await act(r, () => unwrap(bridge.setParticipantExcluded(r.userId, false)), '対戦に戻しました');
  };

  const doExclude = async () => {
    if (!excluding) return;
    const { r, note, message } = excluding;
    setExcluding(null);
    await act(r, () => unwrap(bridge.setParticipantExcluded(r.userId, true, { note: note.trim(), message: message.trim() })), '対戦とランキングから外しました');
  };

  /** 確かめ待ち: OK を出す / 戻す (戻すときだけ、確かめる) */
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
        'OK を出しました。ほかの参加者とも対戦します',
      );
      return;
    }
    if (
      !(await confirm({
        title: `「${r.nickname}」を、確かめ待ちに戻しますか？`,
        message: `「${r.nickname}」は、組み込みの AI とだけ対戦するようになり、順位表から外れます。本人には、理由は出ません (「組み込みの AI と対戦しています」とだけ出ます)。\n\nプログラムを確かめて、OK を出すと、元に戻ります。`,
        confirmLabel: '戻す',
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
      '確かめ待ちに戻しました',
    );
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* コピーできなくても、画面のコードを写せばよい */
    }
  };

  /**
   * 1 人の対応 (行を開いた中)。目的ごとに 3 つに分け、それぞれ「いまの状態 → できること」の順に並べる。
   * 名前: ニックネームの付け直しと、公開ランキングでの名前。招待コード: 状態・期限と、コードの再表示。プログラムと対戦: 対戦の状態と、代理の提出・対戦から外す
   */
  const personPanel = (r: PersonRow) => {
    const p = r.participant;
    const c = r.code;
    const has = hasProgramOf(r);
    const edit = editing?.userId === r.userId ? editing : null;
    const canExclude = p !== null && (p.excluded || p.status !== 'retired');
    const canProxy = c !== null && c.status !== 'revoked' && !(p?.excluded ?? false);
    const shownHere = shown?.userId === r.userId ? shown.view : null;
    return (
      <div className="person">
        <section className="person__part" aria-label="名前">
          <h4>名前</h4>
          {edit ? (
            <div className="inline">
              <input className="input" value={edit.value} maxLength={16} autoFocus onChange={(e) => setEditing({ userId: r.userId, value: e.target.value })} aria-label="新しいニックネーム" />
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy === r.userId || edit.value.trim() === '' || edit.value.trim() === r.nickname}
                onClick={() => void act(r, () => unwrap(bridge.renameParticipant(r.userId, edit.value)), `「${r.nickname}」を「${edit.value.trim()}」に付け直しました`).then(() => setEditing(null))}
              >
                保存
              </button>
              <button type="button" className="btn" onClick={() => setEditing(null)}>
                やめる
              </button>
            </div>
          ) : (
            <dl className="facts">
              <dt>ニックネーム</dt>
              <dd>{r.nickname}</dd>
              <dt>順位表</dt>
              <dd>{p ? RANKING_SCOPE_TEXT[p.rankingScope] : '—'}</dd>
              <dt>ニックネームを見せる人</dt>
              <dd>{p ? NICKNAME_SCOPE_TEXT[p.nicknameScope] : '—'}</dd>
              <dt>公開での名前</dt>
              <dd>{p ? `${p.publicName}${p.hidden ? ' (管理者がニックネームを止めている)' : ''}` : '—'}</dd>
            </dl>
          )}
          {edit ? null : (
            <div className="inline">
              {c ? (
                <button type="button" className="btn" disabled={busy === r.userId} onClick={() => setEditing({ userId: r.userId, value: r.nickname })}>
                  名前を直す
                </button>
              ) : null}
              {p ? (
                <button type="button" className={p.hidden ? 'btn' : 'btn btn--warn'} disabled={busy === r.userId} onClick={() => void toggleHidden(r, p)}>
                  {p.hidden ? '公開ランキングに名前を出す' : '公開ランキングに名前を出さない'}
                </button>
              ) : null}
            </div>
          )}
        </section>

        <section className="person__part" aria-label="招待コード">
          <h4>招待コード</h4>
          {c ? (
            <>
              <dl className="facts">
                <dt>状態</dt>
                <dd>
                  <span className={`status status--${c.status}`}>{STATUS_TEXT[c.status]}</span>
                </dd>
                {c.provisionalExpiresAt !== undefined ? (
                  <>
                    <dt>仮IDの期限</dt>
                    <dd>{expiryText(c.provisionalExpiresAt)} (名前が決まると、なくなります)</dd>
                    <dt>コードの期限</dt>
                    <dd>{expiryText(c.expiresAt)}</dd>
                  </>
                ) : (
                  <>
                    <dt>有効期限</dt>
                    <dd>{expiryText(c.expiresAt)}</dd>
                  </>
                )}
                <dt>通し番号</dt>
                <dd>
                  {c.serial} (発行: {dateTime(c.issuedAt)})
                </dd>
              </dl>
              {shownHere ? (
                <div className="inline">
                  <span className="code code--big">{shownHere.code}</span>
                  <button type="button" className="btn" onClick={() => void copy(shownHere.code)}>
                    コピー
                  </button>
                  <button type="button" className="btn" onClick={() => setShown(null)}>
                    隠す
                  </button>
                </div>
              ) : (
                <button type="button" className="btn" disabled={busy === r.userId} onClick={() => void show(r)}>
                  コードを見る
                </button>
              )}
            </>
          ) : (
            <p className="muted">このサーバーの台帳に、コードの記録がありません。</p>
          )}
        </section>

        <section className="person__part" aria-label="プログラムと対戦">
          <h4>プログラムと対戦</h4>
          <dl className="facts">
            <dt>対戦</dt>
            <dd>{battleText(p)}</dd>
            {p?.excluded && (p.excludedNote || p.excludedMessage) ? (
              <>
                <dt>外したわけ</dt>
                <dd>
                  {p.excludedNote ? <div>メモ: {p.excludedNote}</div> : null}
                  <div className="muted small">本人に見せる文: {p.excludedMessage ?? '運営の人が、対戦をお休みにしています (決まった文)'}</div>
                </dd>
              </>
            ) : null}
            <dt>プログラム</dt>
            <dd>{has === undefined ? '—' : has ? 'あり' : 'なし'}</dd>
            {p ? (
              <>
                <dt>レーティング</dt>
                <dd>
                  {p.rating} ({p.games} 試合)
                </dd>
              </>
            ) : null}
          </dl>
          <div className="inline">
            {canProxy ? (
              <button type="button" className="btn" disabled={busy === r.userId} title="本人の許可を得て預かったプログラムを、代わりに提出する" onClick={() => onProxy(r.userId)}>
                代理で提出
              </button>
            ) : null}
            {p !== null && !p.excluded && p.status !== 'retired' ? (
              <button
                type="button"
                className={p.underReview ? 'btn btn--primary' : 'btn'}
                disabled={busy === r.userId}
                title={p.underReview ? 'ほかの参加者とも対戦し、順位表にのる' : '組み込みの AI とだけ対戦し、順位表から外れる'}
                onClick={() => void toggleReview(r, p)}
              >
                {p.underReview ? '確かめて OK を出す' : '確かめ待ちに戻す'}
              </button>
            ) : null}
            {canExclude ? (
              <button type="button" className={p!.excluded ? 'btn' : 'btn btn--warn'} disabled={busy === r.userId} onClick={() => void toggleExcluded(r, p!)}>
                {p!.excluded ? '対戦に戻す' : '対戦から外す'}
              </button>
            ) : null}
          </div>
        </section>
      </div>
    );
  };

  // ---- 招待カードを出しているあいだは、カードだけ (印刷では、カードしか出ない)
  if (cards) {
    return (
      <>
        <div className="card no-print">
          <p>
            <strong>{cards.length} 枚</strong>の招待カードです。コードは本人にだけ渡してください (知っている人は、そのユーザーとして参加できます)。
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

  // ---- 失効の確認に出す内容
  const dialogRows = revokeDialog ? revokeDialog.map((s) => (issued ?? []).find((c) => c.serial === s)).filter((c): c is IssuedView => c !== undefined) : [];
  const dialogLeftovers = dialogRows.filter((c) => c.status === 'revoked').length;
  const dialogOnlyLeftovers = dialogRows.length > 0 && dialogLeftovers === dialogRows.length;
  /** プログラムが残っている人の数 */
  const dialogPrograms = dialogRows.filter((c) => c.hasProgram).length;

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
            <option value="active">{STATUS_TEXT.active}</option>
            <option value="expired">{STATUS_TEXT.expired}</option>
            <option value="revoked">{STATUS_TEXT.revoked}</option>
            <option value="none">記録なし</option>
          </select>
        </label>
        <label>
          プログラム{' '}
          <select className="input" value={program} onChange={(e) => setProgram(e.target.value as 'all' | 'yes' | 'no')} aria-label="プログラムの有無で絞る">
            <option value="all">すべて</option>
            <option value="yes">あり</option>
            <option value="no">なし</option>
          </select>
        </label>
        <button type="button" className="btn toolbar__end" onClick={() => void load()}>
          読み直す
        </button>
      </div>

      {error ? <Banner tone="error">{error}</Banner> : null}
      <ActionMessages error={actionError} message={message} />

      {people === null ? null : people.length === 0 ? (
        <p className="muted">まだ、コードを発行した人も、プログラムを出した人もいません。「グループ」の「コードを発行」から、コードを発行してください。</p>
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
          {/* 表は、見て選ぶだけ (行にボタンを並べない)。1 人の対応は、行を開いた中で、名前・招待コード・プログラムと対戦に分けて行う */}
          <div className="table-wrap no-print">
            <table className="table">
              <thead>
                <tr>
                  <th className="col-check">
                    <input type="checkbox" ref={headCheck} checked={allVisibleSelected} onChange={toggleAllVisible} aria-label="表示中をすべて選ぶ・選びなおす" />
                  </th>
                  <th>ニックネーム</th>
                  <th>グループ</th>
                  <th>招待コード</th>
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
                              <span className={`status status--${c.status}`}>{STATUS_TEXT[c.status]}</span>
                              <div className="muted small">{c.provisionalExpiresAt !== undefined ? `仮ID ${expiryText(c.provisionalExpiresAt)}` : expiryText(c.expiresAt)}</div>
                            </>
                          ) : (
                            <span className="muted">記録なし</span>
                          )}
                        </td>
                        <td className="nowrap">
                          {battleText(p)}
                          {p ? (
                            <div className="muted small">
                              {p.rating} ({p.games} 試合){has === false ? '・プログラムなし' : ''}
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
                          <td colSpan={5}>{personPanel(r)}</td>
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
            <div className="action-bar no-print" role="region" aria-label="選んだ人への操作">
              <div className="inline">
                <strong>選んだ {selected.size} 人</strong>
                <button type="button" className="btn" onClick={() => setSelected(new Set())}>
                  解除
                </button>
                <span className="toolbar__end" />
                <button type="button" className="btn" disabled={printable.length === 0} onClick={() => void openCards()} title="いま使えるコード (有効) だけが、カードになります">
                  招待カードを印刷 ({printable.length} 人)
                </button>
                <ActionMenu label="期限" placement="up" align="end" disabled={extendable.length === 0}>
                  {(close) => (
                    <div className="menu__form">
                      <label>
                        <input
                          className="input input--short"
                          type="number"
                          min={1}
                          max={3000}
                          value={extendDays}
                          disabled={extendNoExpiry}
                          placeholder="既定"
                          title="空にすると、それぞれのグループの既定の日数"
                          onChange={(e) => setExtendDays(e.target.value)}
                        />{' '}
                        日後まで
                      </label>
                      <label className="check">
                        <input type="checkbox" checked={extendNoExpiry} onChange={(e) => setExtendNoExpiry(e.target.checked)} /> 期限なし
                      </label>
                      <p className="menu__note">いまより短くはしません。コードは変わりません。期限が切れた人も、延ばすと、また使えます (失効した人は戻りません)。仮IDの人は、仮IDの期限も延びます。</p>
                      <button
                        type="button"
                        className="btn btn--primary"
                        onClick={() => {
                          close();
                          void extend();
                        }}
                      >
                        期限を延ばす ({extendable.length} 人)
                      </button>
                    </div>
                  )}
                </ActionMenu>
                <ActionMenu label="グループ" placement="up" align="end" disabled={selectedCodes.length === 0}>
                  {(close) => (
                    <div className="menu__form">
                      <select className="input" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="移す先のグループ">
                        <option value="">移す先を選ぶ</option>
                        {groups
                          .filter((g) => !g.fixed)
                          .map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({g.active} 人)
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={moveTo === ''}
                        onClick={() => {
                          close();
                          void moveSelected();
                        }}
                      >
                        選んだ {selectedCodes.length} 人を移す
                      </button>
                    </div>
                  )}
                </ActionMenu>
                <ActionMenu label="ログイン" placement="up" align="end" disabled={extendable.length === 0}>
                  {(close) => (
                    <>
                      <div className="menu__form">
                        <label>
                          残す長さ{' '}
                          <select className="input" value={keepTo} onChange={(e) => setKeepTo(e.target.value)} aria-label="選んだ人のログインを残す長さ">
                            {LOGIN_KEEP_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.value === '' ? 'グループに従う' : o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <p className="menu__note">グループの設定より、この人だけの設定が優先されます。次にログインしたときから効きます。</p>
                        <button
                          type="button"
                          className="btn btn--primary"
                          onClick={() => {
                            close();
                            void setKeep();
                          }}
                        >
                          この設定にする ({extendable.length} 人)
                        </button>
                      </div>
                      <MenuSeparator />
                      <MenuItem
                        onClick={() => {
                          close();
                          void cutSelected();
                        }}
                      >
                        ログアウトさせる… ({extendable.length} 人)
                      </MenuItem>
                    </>
                  )}
                </ActionMenu>
                <ActionMenu label="その他" placement="up" align="end" disabled={revokeTargets.length === 0}>
                  {(close) => (
                    <MenuItem
                      tone="danger"
                      onClick={() => {
                        close();
                        setRevokeDialog(revokeTargets.map((c) => c.serial));
                      }}
                    >
                      {revokeTargets.every((c) => c.status === 'revoked') ? 'プログラムを消す…' : '失効させる…'} ({revokeTargets.length} 人)
                    </MenuItem>
                  )}
                </ActionMenu>
              </div>
            </div>
          ) : null}
        </>
      )}

      {excluding ? (
        <ConfirmDialog title={`「${excluding.r.nickname}」を、対戦から外しますか？`} confirmLabel="外す" level="warn" onConfirm={() => void doExclude()} onCancel={() => setExcluding(null)}>
          <p>対戦とランキングから外します。外している間は、エントリーし直しもできません。「対戦に戻す」で戻せます。</p>
          <label className="field">
            <span>運営の人だけのメモ (本人には見えません)</span>
            <textarea className="input textarea" rows={2} maxLength={200} value={excluding.note} onChange={(e) => setExcluding({ ...excluding, note: e.target.value })} />
          </label>
          <label className="field">
            <span>本人に見せる文 (書かなければ「運営の人が、対戦をお休みにしています」)</span>
            <textarea className="input textarea" rows={2} maxLength={200} value={excluding.message} placeholder="運営の人が、対戦をお休みにしています" onChange={(e) => setExcluding({ ...excluding, message: e.target.value })} />
          </label>
        </ConfirmDialog>
      ) : null}

      {revokeDialog && dialogRows.length > 0 ? (
        <ConfirmDialog
          title={dialogOnlyLeftovers ? `${dialogRows.length} 人のプログラムを消しますか？` : `${dialogRows.length} 件のコードを失効させますか？`}
          confirmLabel={dialogOnlyLeftovers ? 'プログラムを消す' : '失効させて、プログラムを消す'}
          level="danger"
          busy={revoking}
          onConfirm={() => void doRevoke()}
          onCancel={() => setRevokeDialog(null)}
        >
          <p className="dialog__names">
            {dialogRows
              .slice(0, NAMES_SHOWN)
              .map((c) => c.nickname)
              .join('、')}
            {dialogRows.length > NAMES_SHOWN ? ` ほか ${dialogRows.length - NAMES_SHOWN} 人` : ''}
          </p>
          <ul>
            {dialogOnlyLeftovers ? null : <li>招待コードが使えなくなります。ログインしている人も、すぐに使えなくなります。</li>}
            <li>提出したプログラム ({dialogPrograms} 件) を、サーバーから消します。対戦とランキングからも外れます。</li>
            <li>
              <strong>元に戻せません。</strong>消したプログラムは、戻せません。
            </li>
            <li>レーティング・勝敗の数・ニックネームは、試合の記録が期限で消えるまで (既定は 14 日 + 1 日) 残り、そのあと、この人の分が、自動で完全に消えます。</li>
            <li>この PC に取ったバックアップに入っている分は、消えません。</li>
          </ul>
          {dialogLeftovers > 0 && !dialogOnlyLeftovers ? <p className="muted">このうち {dialogLeftovers} 件は、すでに失効済みで、残っているプログラムだけを消します。</p> : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
