import { TimedSwitch } from '../../components/TimedSwitch';
import { ActionMessages } from '../../components/ActionMessages';
import { bridge, unwrap } from '../../bridge';
import { useAction } from '../../hooks';
import type { SectionProps } from './types';
import { useConfirm } from '../../components/ConfirmProvider';
import { Banner } from '../../components/Card';
import { SELF_JOIN } from '@league/invite/client';
import { dateTime } from '../../format';

/** 公開で出る名前の一覧 (確認の画面に出す)。ニックネームを出してよいと言った人だけが、ニックネームで出る */
async function publicNamesText(): Promise<string> {
  const people = await unwrap(bridge.participants());
  const shown = people.slice(0, 30).map((p) => `  ${p.publicName}${p.publicName === p.nickname ? '' : `  (ニックネーム「${p.nickname}」は出ません)`}`);
  const more = people.length > shown.length ? `\n  ほか ${people.length - shown.length} 人` : '';
  return `公開で出る名前 (${people.length} 人):\n${shown.join('\n')}${more}`;
}

/** 公開と受付: ランキングを、招待コードなしで見せる・見知らぬ人の申請を受け付ける。どれも、時間を決めて始める */
export function AccessSection({ settings, onChange }: SectionProps) {
  const confirm = useConfirm();
  const { error, message, run } = useAction();

  return (
    <>
      <ActionMessages error={error} message={message} />
      <TimedSwitch
        title="ランキングの公開"
        description="招待コードなしで、だれでもランキングを見られるようにします (大会のときなど)。時間が来ると、自動で非公開に戻ります (最長 30 日。前日に通知が出ます)。対戦の記録・棋譜・プログラムは、公開しません。"
        state={settings.publicRanking}
        labels={{ on: '公開中', off: '非公開', start: '公開する', extend: '公開の期限を延ばす', stop: '公開をやめる' }}
        confirm={async (h) => {
          const names = await publicNamesText().catch(() => '');
          return confirm({
            title: 'ランキングを公開しますか？',
            message: `ランキングが、招待コードなしで、だれでも見られるようになります。ニックネームを出してよいと言った人 (本人の許可があり、非表示にしていない人) だけが、ニックネームで出ます。それ以外の人は、公開用の呼び名 (色と動物) で出ます。\n\n${names}\n\n${h} 時間だけ公開して、そのあと自動で非公開に戻します。公開しますか？`,
            confirmLabel: '公開する',
            level: 'warn',
          });
        }}
        onChange={(h) =>
          run(async () => {
            onChange(await unwrap(bridge.setPublicRanking(h)));
            return h > 0 ? `${h} 時間の公開を始めました` : '公開をやめました';
          })
        }
      />
      {settings.joinPausedUntil !== null ? (
        <Banner tone="warn">
          一般参加で入った人に強い警告が出たので、一般参加を {dateTime(settings.joinPausedUntil)} まで止めています (作り直して、続けて試せないように)。止めた人は「確認待ち」にいます。{' '}
          <button
            type="button"
            className="btn"
            onClick={() =>
              void run(async () => {
                onChange(await unwrap(bridge.resumeJoin()));
                return '一般参加を再開しました';
              })
            }
          >
            すぐに再開する
          </button>
        </Banner>
      ) : null}
      <TimedSwitch
        title="一般参加の受付"
        description={`「作る」で作ったプログラムを「リーグにエントリー」→「戦わせる」と押すだけで、だれでもその場で参加できるようにします (1 日の人数に上限があります)。入った人は呼び名だけで、組み込みの AI とだけ少なめに (1 日 ${SELF_JOIN.aiGamesPerDay} 試合まで) 対戦し、入って ${SELF_JOIN.autoOkAfterHours} 時間たち、AI と ${SELF_JOIN.autoOkGames} 試合して強い警告が出なければ、自動で OK になります。強い警告が出たら、その人の試合を止め、一般参加も ${SELF_JOIN.pauseHours} 時間止めます。時間が来ると、自動で閉じます (最長 30 日。前日に通知が出ます)。閉じても、もう入った人はそのまま遊べます。`}
        state={settings.join}
        alwaysText="環境変数 LEAGUE_APPLY_MODE=manual で、常に受け付けています（ここでは閉じられません）。"
        labels={{ on: '受付中', off: '受け付けていません', start: '受け付ける', extend: '受付の期限を延ばす', stop: '受付を閉じる' }}
        confirm={(h) =>
          confirm({
            title: '一般参加を受け付けますか？',
            message: `だれでも「作る」の「戦わせる」を押すだけで、参加できるようになります。入った人は、自動で OK になるまで、組み込みの AI とだけ対戦します。\n\n${h} 時間だけ受け付けて、そのあと自動で閉じます。受け付けますか？`,
            confirmLabel: '受け付ける',
            level: 'warn',
          })
        }
        onChange={(h) =>
          run(async () => {
            onChange(await unwrap(bridge.setJoinOpen(h)));
            return h > 0 ? `${h} 時間の受付を始めました` : '受付を閉じました';
          })
        }
      />
    </>
  );
}
