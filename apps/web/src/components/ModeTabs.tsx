import { useNavigate } from 'react-router';
import { t } from '../i18n';

export type CreateMode = 'basic' | 'expert' | 'python';

const LABELS: Record<CreateMode, string> = { basic: t("初級"), expert: t("上級"), python: 'Python' };

interface Props {
  mode: CreateMode;
  /** 指定すると、その画面の中で切り替える。なければ「つくる」の該当する画面へ移る */
  onChange?(mode: CreateMode): void;
  disabled?: boolean;
}

/** 「つくる」の、ブロック (初級・上級) と Python の切り替え */
export function ModeTabs({ mode, onChange, disabled }: Props) {
  const navigate = useNavigate();
  const go = (m: CreateMode): void => {
    if (m === mode) return;
    // Python は別の画面。ブロックの 初級/上級 どうしは、その画面の中で切り替える
    if (m === 'python') {
      void navigate('/create/python');
    } else if (mode === 'python' || !onChange) {
      void navigate(`/create?mode=${m}`);
    } else {
      onChange(m);
    }
  };
  return (
    <div className="seg" role="tablist" aria-label={t("作り方")}>
      {(Object.keys(LABELS) as CreateMode[]).map((m) => (
        <button key={m} role="tab" aria-selected={mode === m} className="seg__btn" onClick={() => go(m)} disabled={disabled}>
          {LABELS[m]}
        </button>
      ))}
    </div>
  );
}
