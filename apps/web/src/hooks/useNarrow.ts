import { useEffect, useState } from 'react';

const QUERY = '(max-width: 900px)';

/** 画面が狭いか (タブレットの縦持ち・スマホ)。狭いときは、横に並べず、上下に並べたりシートで出したりする */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(QUERY);
    const on = (): void => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}
