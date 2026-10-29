// ドット絵のアイコン (12×12 のマス)。メニューやボタンで使う。色は文字の色 (currentColor) になる。
// リーグの画面 (apps/league-web) からも使う。

const PATHS = {
  home: 'M5 1h2v1h1v1h1v1h1v1h1v1h-1v5H7V8H5v3H2V6H1V5h1V4h1V3h1V2h1z',
  learn: 'M1 2h4v1h2V2h4v8H7v1H5v-1H1z M2 4h2v1H2z M2 6h2v1H2z M8 4h2v1H8z M8 6h2v1H8z',
  // 3 つのブロックが、出っぱりとへこみでつながっている (ホームのカードの絵と同じ形)
  create: 'M0 1h2v1H0z M4 1h8v1H4z M0 2h12v2H0z M2 4h2v2H2z M0 5h1v1H0z M5 5h7v1H5z M0 6h12v2H0z M2 8h2v2H2z M0 9h1v1H0z M5 9h7v1H5z M0 10h12v2H0z M6 2h4v1H6z M6 6h3v1H6z M6 10h5v1H6z',
  battle:
    'M1 1h2v1h1v1h1v1h1v1h1v1h1v1h-2v-1h-1v-1h-1v-1h-1v-1h-1v-1H1z M9 1h2v1H9z M8 2h2v1H8z M7 3h2v1H7z M6 4h2v1H6z M4 6h2v1H4z M8 7h2v2H8z M10 9h1v2h-1z M2 7h2v2H2z M1 9h1v2H1z',
  league: 'M3 1h6v4H8v1H7v1H5V6H4V5H3z M1 2h2v1H2v2h1v1H1z M9 2h2v4H9V5h1V3H9z M5 7h2v2H5z M3 9h6v2H3z',
  // 盤面: 枠の中にブロック 2 つと、アイテム (中抜きの四角)
  maps: 'M0 0h12v12H0z M1 1h10v10H1z M4 1h4v3H4z M1 8h3v3H1z M7 6h4v4H7z M8 7h2v2H8z',
  settings: 'M4 1h4v1h2v2h1v4h-1v2H8v1H4v-1H2V8H1V4h1V2h2z M4 4h4v4H4z',
  rules: 'M2 1h8v10H2z M3 3h6v1H3z M3 5h6v1H3z M3 7h4v1H3z',
  play: 'M3 1h2v1h2v1h2v1h1v2H9v1H7v1H5v1H3z',
  undo: 'M4 2h1v1h1v1h3v1h1v1h1v4h-2V7H9V6H6v1H5v1H4V7H3V6H2V5h1V4h1z',
  redo: 'M8 2h-1v1h-1v1H3v1H2v1H1v4h2V7h1V6h3v1h1v1h1V7h1V6h1V5h-1V4h-1z',
  minus: 'M2 5h8v2H2z',
  plus: 'M5 2h2v3h3v2H7v3H5V7H2V5h3z',
  pen: 'M8 1h2v1h1v2h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H1V8h1V7h1V6h1V5h1V4h1V3h1V2h1z',
  line: 'M9 1h2v2h-1v1H9v1H8v1H7v1H6v1H5v1H4v1H3v1H1V9h1V8h1V7h1V6h1V5h1V4h1V3h1V2h1z',
  rect: 'M1 2h10v8H1z M3 4v4h6V4z',
  fill: 'M4 1h1v1h1v1h1v1h1v1h1v1h1v1H9v1H8v1H7v1H6v1H5v-1H4V9H3V8H2V7H1V6h1V5h1V4h1V3h1V2H4z M10 8h1v2h1v1h-1v1h-1v-1H9v-1h1z',
  hand: 'M3 3h1v-1h1v4h1V1h1v5h1V2h1v5h1V4h1v5h-1v2H4v-1H3V9H2V7H1V5h1v1h1z',
  none: 'M2 2h8v8H2z M4 4v4h4V4z',
  mirror: 'M5 1h2v10H5z M1 5h1V4h1V3h1v6H3V8H2V7H1z M11 5h-1V4H9V3H8v6h1V8h1V7h1z',
  rotate: 'M3 1h6v1h1v1h1v3H9V4H8V3H4v1H3v1h2v1H1V2h2z M9 11H3v-1H2V9H1V6h2v2h1v1h4V8h1V7H7V6h4v4H9z',
  chevron: 'M4 2h2v1h1v1h1v1h1v2H8v1H7v1H6v1H4V8h1V7h1V5H5V4H4z',
} as const;

export type PixelIconName = keyof typeof PATHS;

export function PixelIcon({ name, size = 24, className }: { name: PixelIconName; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
