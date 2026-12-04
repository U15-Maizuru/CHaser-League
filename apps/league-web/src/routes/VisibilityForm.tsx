// マイページの「順位表にのせる範囲」と「ニックネームを見せる人」。選べるのは、先生が決めた上限まで (サーバーが profile.*Choices で返す)
import type { NicknameScope, Profile, RankingScope } from '../api';
import { t } from '../i18n';

/** groupRanking: 自分のグループの順位表を見られるか (見られないグループでは、「グループの順位表だけ」は選ばせない) */
export function VisibilityForm({ profile, groupRanking, onPick }: { profile: Profile; groupRanking: boolean; onPick: (input: { ranking?: RankingScope; nickname?: NicknameScope }) => void }) {
  const rankingText: Record<RankingScope, string> = {
    none: t('のせない (順位は、自分にだけ見えます)'),
    group: t('自分のグループの順位表だけ'),
    all: t('みんなの順位表にも'),
    public: t('公開の順位表にも (ログインしていない人も見られます)'),
  };
  const nicknameText: Record<NicknameScope, string> = {
    // 公開申請で入った人には、ニックネームを見せ合うグループがない
    group: profile.inGroup ? t('自分のグループの人だけ') : t('だれにも見せない'),
    all: t('リーグの参加者みんな'),
    public: t('だれでも (公開の順位表でも)'),
  };
  // いま効いているものは、選べる中になくても見せる (先生の設定が変わったときなど)
  const rankings = profile.rankingChoices.filter((s) => s !== 'group' || groupRanking || profile.ranking === 'group');
  const limited = profile.rankingChoices.length < 4 || profile.nicknameChoices.length < 3;
  return (
    <>
      <fieldset className="league-choices">
        <legend className="league-h3">{t('順位表にのせる')}</legend>
        {rankings.map((s) => (
          <label key={s} className="league-check">
            <input type="radio" name="ranking" checked={profile.ranking === s} onChange={() => onPick({ ranking: s })} />
            <span>{rankingText[s]}</span>
          </label>
        ))}
        <p className="league-sub">{t('のせなくても、試合はいつもどおり続きます。')}</p>
      </fieldset>
      <fieldset className="league-choices">
        <legend className="league-h3">{t('ニックネームを見せる人')}</legend>
        {profile.nicknameChoices.map((s) => (
          <label key={s} className="league-check">
            <input type="radio" name="nickname" checked={profile.nickname === s} onChange={() => onPick({ nickname: s })} />
            <span>{nicknameText[s]}</span>
          </label>
        ))}
        {profile.hidden ? <p className="league-sub">{t('管理者の設定で、いまは、公開の順位表では呼び名になります。')}</p> : null}
      </fieldset>
      {limited ? <p className="league-sub">{t('先生の設定で、選べるのはここまでです。')}</p> : null}
    </>
  );
}
