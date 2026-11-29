import { TimedSwitch } from '../../components/TimedSwitch';
import { ActionMessages } from '../../components/ActionMessages';
import { bridge, unwrap } from '../../bridge';
import { useAction } from '../../hooks';
import type { SectionProps } from './types';
import { useConfirm } from '../../components/ConfirmProvider';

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
          return confirm({ title: 'ランキングを公開しますか？', message: `ランキングが、招待コードなしで、だれでも見られるようになります。ニックネームを出してよいと言った人 (本人の許可があり、非表示にしていない人) だけが、ニックネームで出ます。それ以外の人は、公開用の呼び名 (色と動物) で出ます。\n\n${names}\n\n${h} 時間だけ公開して、そのあと自動で非公開に戻します。公開しますか？`, confirmLabel: '公開する', level: 'warn' });
        }}
        onChange={(h) =>
          run(async () => {
            onChange(await unwrap(bridge.setPublicRanking(h)));
            return h > 0 ? `${h} 時間の公開を始めました` : '公開をやめました';
          })
        }
      />
      <TimedSwitch
        title="公開申請の受付"
        description="見知らぬ人が、ニックネーム案を出して、招待コードを申し込めるようにします。承認するまで、コードにはなりません (「コード発行」→「申請の承認」)。時間が来ると、自動で閉じます (最長 30 日。前日に通知が出ます)。閉じても、届いた申請は承認・却下できます。"
        state={settings.apply}
        alwaysText="環境変数 LEAGUE_APPLY_MODE=manual で、常に受け付けています（ここでは閉じられません）。"
        labels={{ on: '受付中', off: '受け付けていません', start: '受け付ける', extend: '受付の期限を延ばす', stop: '受付を閉じる' }}
        confirm={(h) =>
          confirm({ title: '公開申請を受け付けますか？', message: `見知らぬ人が、ニックネーム案を出して、招待コードを申し込めるようになります。申請は、管理者が承認するまで、コードになりません。\n\n${h} 時間だけ受け付けて、そのあと自動で閉じます。受け付けますか？`, confirmLabel: '受け付ける', level: 'warn' })
        }
        onChange={(h) =>
          run(async () => {
            onChange(await unwrap(bridge.setApplyOpen(h)));
            return h > 0 ? `${h} 時間の受付を始めました` : '受付を閉じました';
          })
        }
      />
    </>
  );
}
