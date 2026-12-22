// ブロックの見た目 (Scratch風 / クラシック)。形 (レンダラー)・色 (テーマ)・ブロックの一覧 (ツールボックス) をまとめて切り替える。
//
// - クラシック: これまでの見た目 (geras・Classic の色・分類を押すと開く一覧)。色は 1 つも変えない
// - Scratch風: zelos の形、Scratch に寄せた色、ひと続きにスクロールするブロックの一覧 (@blockly/continuous-toolbox)
//
// ブロックの色は、ブロックの定義では色の名前 (setStyle) だけを決め、実際の色はテーマに持たせる。
// こうすると、同じブロックの定義のまま、見た目ごとに色を変えられる。

import * as Blockly from 'blockly/core';
import { ContinuousCategory, ContinuousFlyout, ContinuousMetrics, ContinuousToolbox, RecyclableBlockFlyoutInflater } from '@blockly/continuous-toolbox';
import { STYLE } from './styleNames';
import './looks.css';

export type BlockLook = 'scratch' | 'classic';

type Style = Partial<Blockly.Theme.BlockStyle>;

/** コメントのブロックは、どちらの見た目でも付箋の色 */
const COMMENT: Style = { colourPrimary: '#FFF9C4' };

// ---- クラシック: これまでと同じ色 ----
// setColour(色相) と、テーマの { colourPrimary: '色相' } は、Blockly の中で同じ計算 (validatedBlockStyle_) を通るので、色は変わらない
const hue = (h: number): Style => ({ colourPrimary: String(h) });
const CLASSIC_BLOCKS: Record<string, Style> = {
  [STYLE.game]: hue(195),
  [STYLE.action]: hue(90),
  [STYLE.value]: hue(260),
  [STYLE.cond]: hue(225),
  [STYLE.pos]: hue(150),
  [STYLE.list]: hue(290),
  [STYLE.loop]: hue(120),
  [STYLE.number]: hue(230),
  [STYLE.comment]: COMMENT,
  [STYLE.if]: { ...Blockly.Themes.Classic.blockStyles['logic_blocks'] },
};

// ---- Scratch風: Scratch 3 の色 (主の色・入れ物の色・ふちの色) ----
const c = (colourPrimary: string, colourSecondary: string, colourTertiary: string) => ({ colourPrimary, colourSecondary, colourTertiary });
const MOTION = c('#4C97FF', '#4280D7', '#3373CC'); // 動き (青)
const LOOKS = c('#9966FF', '#855CD6', '#774DCB'); // 見た目 (紫)
const EVENTS = c('#FFBF00', '#E6AC00', '#CC9900'); // イベント (黄)
const CONTROL = c('#FFAB19', '#EC9C13', '#CF8B17'); // 制御 (橙)
const SENSING = c('#5CB1D6', '#47A8D1', '#2E8EB8'); // 調べる (水色)
const OPERATORS = c('#59C059', '#46B946', '#389438'); // 演算 (緑)
const VARIABLES = c('#FF8C1A', '#FF8000', '#DB6E00'); // 変数 (橙)
const LISTS = c('#FF661A', '#FF5500', '#E64D00'); // リスト (朱)
const MY_BLOCKS = c('#FF6680', '#FF4D6A', '#FF3355'); // ブロック定義 (桃)

const SCRATCH_BLOCKS: Record<string, Style> = {
  // 自作のブロック: 参加・待つ = イベント、動く・置く・調べる = 動き、マスの値と条件 = 調べる
  [STYLE.game]: EVENTS,
  [STYLE.action]: MOTION,
  [STYLE.pos]: MOTION,
  [STYLE.value]: SENSING,
  [STYLE.cond]: SENSING,
  [STYLE.list]: LISTS,
  [STYLE.loop]: CONTROL,
  [STYLE.number]: OPERATORS,
  [STYLE.comment]: COMMENT,
  [STYLE.if]: CONTROL,
  // Blockly の標準のブロック
  logic_blocks: OPERATORS,
  loop_blocks: CONTROL,
  math_blocks: OPERATORS,
  text_blocks: LOOKS,
  list_blocks: LISTS,
  variable_blocks: VARIABLES,
  variable_dynamic_blocks: VARIABLES,
  procedure_blocks: MY_BLOCKS,
};

/** テンプレートの分類の名前 (ツールボックスの XML に、言葉を切り替えずにこのまま書いてある) */
const TEMPLATE_CATEGORY = 'テンプレート';
/** Scratch風のときの分類の色。ツールボックスの分類の名前 (name 属性) から決める (ない分類は XML の色のまま) */
const SCRATCH_CATEGORY_COLOUR: Record<string, string> = {
  '%{BKY_GAME_SERVER}': EVENTS.colourPrimary,
  '%{BKY_CATLOGIC}': OPERATORS.colourPrimary,
  '%{BKY_CATLOOPS}': CONTROL.colourPrimary,
  '%{BKY_CATMATH}': OPERATORS.colourPrimary,
  '%{BKY_CATTEXT}': LOOKS.colourPrimary,
  '%{BKY_CATLISTS}': LISTS.colourPrimary,
  '%{BKY_CATVARIABLES}': VARIABLES.colourPrimary,
  '%{BKY_CATFUNCTIONS}': MY_BLOCKS.colourPrimary,
  [TEMPLATE_CATEGORY]: EVENTS.colourPrimary,
};

/** テーマ (Blockly の ITheme。書き出されていないので、使う所だけ書く) のうち、見た目で変わる所 */
type LookStyles = {
  blockStyles: Record<string, Style>;
  startHats?: boolean;
};

/** 見た目ごとの、ブロックの色 (テーマの blockStyles に入れる) */
export const LOOK_STYLES: Record<BlockLook, LookStyles> = {
  classic: { blockStyles: CLASSIC_BLOCKS },
  // つながる前のない文のブロック (サーバーに参加する・関数の定義) を、Scratch の「旗が押されたとき」のような帽子の形にする
  scratch: { blockStyles: SCRATCH_BLOCKS, startHats: true },
};

// ---- Scratch風のブロックの一覧 ----
// プラグインの registerContinuousToolbox() は、分類の部品・ブロックの作り方・CSS を全部の画面で差し替えてしまう
// (クラシックの見た目まで変わる)。だから呼ばずに、要る部品だけを、別の名前で登録する。

/** Scratch風の分類の部品の名前 (ツールボックスの kind に書く。Blockly は小文字で探す) */
const SCRATCH_CATEGORY_KIND = 'scratchcategory';
const SCRATCH_FLYOUT = 'ScratchFlyout';
const SCRATCH_TOOLBOX = 'ScratchToolbox';
const SCRATCH_METRICS = 'ScratchMetrics';

/** ブロックの一覧のブロックの大きさ (作業面の大きさに対する割合)。作業面より少し小さくして、一覧が場所を取りすぎないようにする */
const FLYOUT_SCALE_RATIO = 0.85;
/** ブロックの一覧の幅の上限 (作業面の入れ物の幅に対する割合) */
const FLYOUT_MAX_WIDTH_RATIO = 0.45;
/**
 * 作業場 (作業面の入れ物) がこれより狭いときは、ブロックの一覧を開け閉めにする (分類を押すと開き、ブロックを置くか作業面を押すと閉じる)。
 * いつも開いていると、置ける場所がほとんど残らないため (iPad の横・Galaxy Tab の横・タブレットの縦・幅 1280 の PC が 564〜690px。
 * iPad Air の横からは 720px 以上で、いつも開いたままにする)
 */
const NARROW_WIDTH = 700;

class ScratchFlyout extends ContinuousFlyout {
  constructor(options: Blockly.Options) {
    super(options);
    // ブロックの使い回しはしない。プラグインの使い回しは、ブロックの種類だけで選び、下につながったブロック (next) を見ないので、
    // テンプレートの先頭のコメントブロックが、下のプログラムごと「コメント文」の場所で使われ、一覧が重なって崩れた。
    // 一覧を作り直すのは、変数・関数の中身が変わったときだけにしたので (ScratchToolbox)、使い回さなくても重くならない
    this.setRecyclingEnabled(false);
  }

  // ズームのボタンで作業面の大きさが変わると、一覧のブロックも同じ割合で大きさが変わる (Blockly が一覧を並べ直すたびに呼ぶ)
  override getFlyoutScale(): number {
    return this.targetWorkspace.scale * FLYOUT_SCALE_RATIO;
  }

  // 幅を決める。Blockly は「いちばん幅の広いブロック」に合わせるが、ひと続きの一覧ではテンプレート (大きなプログラム) も並ぶので、
  // そのままだと一覧が作業面のほとんどを占める。だから、テンプレートより前のブロックで幅を決め、さらに作業面の幅の 45% までにする。
  // はみ出したブロックの右側は見えないが、そのままドラッグして使える (Blockly の VerticalFlyout.reflowInternal_ を元にした。左に置く場合だけ)
  protected override reflowInternal_(): void {
    const ws = this.getWorkspace();
    ws.scale = this.getFlyoutScale();
    let widest = 0;
    for (const item of this.getContents()) {
      const el = item.getElement();
      if (item.getType() === 'label' && el instanceof Blockly.FlyoutButton && el.getButtonText() === TEMPLATE_CATEGORY) break;
      widest = Math.max(widest, el.getBoundingRectangle().getWidth());
    }
    const fit = (widest + this.MARGIN * 1.5 + this.tabWidth_) * ws.scale + Blockly.Scrollbar.scrollbarThickness;
    const limit = this.targetWorkspace.getInjectionDiv().clientWidth * FLYOUT_MAX_WIDTH_RATIO;
    const width = Math.max(1, Math.min(fit, limit));
    if (this.getWidth() === width) return;
    this.width_ = width;
    this.position();
    this.targetWorkspace.resizeContents();
    this.targetWorkspace.recordDragTargets();
  }

  // プラグインの一覧は、ブロックを使い回す作り方 (RecyclableBlockFlyoutInflater) がないと動かない
  // (プラグインのコンストラクタと show() が、使い回しを切っていても、この作り方を求める)。
  // registry に 'block' で登録すると、クラシックの一覧やゴミ箱の一覧まで差し替わるので、この一覧の中だけで使う
  protected override getInflaterForType(type: string): Blockly.IFlyoutInflater | null {
    if (type !== 'block') return super.getInflaterForType(type);
    let inflater = this.inflaters.get('block');
    if (!(inflater instanceof RecyclableBlockFlyoutInflater)) {
      inflater = new RecyclableBlockFlyoutInflater();
      this.inflaters.set('block', inflater);
    }
    return inflater;
  }
}

/** 一覧の項目を、比べられる文字にする (ブロックの XML は Element のことがある) */
function itemKey(info: Blockly.utils.toolbox.FlyoutItemInfo): string {
  const xml = (info as { blockxml?: string | Element }).blockxml;
  if (xml) return typeof xml === 'string' ? xml : xml.outerHTML;
  return JSON.stringify(info);
}

class ScratchToolbox extends ContinuousToolbox {
  /** 変数・関数の分類の中身 (前に一覧を作ったときのもの)。変わったときだけ、一覧を作り直す */
  private dynamicKey = '';

  constructor(workspace: Blockly.WorkspaceSvg) {
    super(workspace);
    // プラグインは flatMap(this.convertToolboxItemToFlyoutItems) と、this なしで呼ぶので、結び付けておく
    this.convertToolboxItemToFlyoutItems = this.convertToolboxItemToFlyoutItems.bind(this);
  }

  override init(): void {
    super.init();
    this.dynamicKey = this.currentDynamicKey();
  }

  /** 中身をその場で作る分類 (変数・関数) の、いまの中身 */
  private expandDynamic(name: string): Blockly.utils.toolbox.FlyoutItemInfoArray {
    const ws = this.getWorkspace();
    const make = ws.getToolboxCategoryCallback(name);
    return make ? Blockly.utils.toolbox.convertFlyoutDefToJsonArray(make(ws)) : [];
  }

  /** 変数・関数の分類の、いまの中身を、比べられる文字にしたもの */
  private currentDynamicKey(): string {
    return this.getToolboxItems()
      .map((item) => (item instanceof Blockly.ToolboxCategory ? item.getContents() : null))
      .flatMap((contents) => (typeof contents === 'string' ? this.expandDynamic(contents).map(itemKey) : []))
      .join('\n');
  }

  // 一覧のスクロールの位置から分類を選ぶ (プラグイン)。閉じた一覧でも動いて、閉じているのに分類が選ばれたままになるので、閉じているときは選ばない
  override selectCategoryByName(name: string): void {
    if (!this.getFlyout().isVisible()) return;
    super.selectCategoryByName(name);
  }

  /** 一覧を開け閉めにするか (狭い作業場)、いつも開いておくか */
  setOverlay(on: boolean): void {
    const flyout = this.getFlyout();
    if (flyout.autoClose === on) return;
    flyout.autoClose = on;
    // 開け閉めにするときは閉じる (選んだ分類を外すと、プラグインが閉じる)。いつも開くときは、最初の分類を選んで開く
    if (on) this.clearSelection();
    else this.selectItemByPosition(0);
    Blockly.svgResize(this.getWorkspace());
  }

  // 閉じていた一覧を開いたときは、開いたあとで、選んだ分類の場所まで移す (プラグインは開く前に移すので、開くと先頭に戻ってしまう)。
  // ちょうど分類の境目に止めると、プラグインがスクロールの位置から分類を選び直すときの四捨五入で、1 つ前の分類になることがあるので、1 だけ先に止める
  override updateFlyout_(oldItem: Blockly.ISelectableToolboxItem | null, newItem: Blockly.ISelectableToolboxItem | null): void {
    const flyout = this.getFlyout();
    const wasHidden = !flyout.isVisible();
    super.updateFlyout_(oldItem, newItem);
    if (!newItem || !wasHidden) return;
    const position = flyout.getCategoryScrollPosition(newItem.getName());
    if (position !== null) flyout.scrollTo(position + 1);
  }

  // プラグインは、作業面でブロックが増減・変化するたびに一覧を全部作り直す。ひと続きの一覧はテンプレートを含めて数百のブロックがあり、
  // タブレットでは重い。作り直す意味があるのは、変数・関数の分類の中身が変わったとき (変数を作った・関数を置いた) だけなので、そのときだけにする
  override refreshSelection(): void {
    const key = this.currentDynamicKey();
    if (key === this.dynamicKey) return;
    this.dynamicKey = key;
    super.refreshSelection();
  }

  // 変数・関数の分類 (中身をその場で作る分類) は、プラグインが { custom, kind: 'CATEGORY' } のまま一覧に渡すので、
  // Blockly が中身を作ったあとに「category を並べる部品がない」と警告を出す。だから、ここで中身を作って渡す

  protected override convertToolboxItemToFlyoutItems(item: Blockly.IToolboxItem): Blockly.utils.toolbox.FlyoutItemInfoArray {
    return super.convertToolboxItemToFlyoutItems(item).flatMap((info) => {
      // テンプレートの中の <variables> (変数の名前の前置き) は、並べる部品がなく警告になるだけなので飛ばす。
      // 変数は、ブロックが使うときに作られる (クラシックでも、テンプレートの分類を開くと同じ警告が出るが、動きは同じ)
      if (String(info.kind).toLowerCase() === 'variables') return [];
      if (!('custom' in info) || typeof info.custom !== 'string') return [info];
      return this.expandDynamic(info.custom);
    });
  }
}

class ScratchMetrics extends ContinuousMetrics {
  // プラグインの計算は、一覧がいつも開いている前提で、作業面の幅から一覧の幅を引く。
  // 開け閉めにしたとき (狭い作業場) は、一覧は作業面の上に重なって開くので、Blockly 本来の計算 (分類の列の幅だけ引く) に戻す
  private overlay(): boolean {
    return !!this.workspace_.getToolbox()?.getFlyout()?.autoClose;
  }

  override getViewMetrics(getWorkspaceCoordinates = false): Blockly.MetricsManager.ContainerRegion {
    if (this.overlay()) return Blockly.MetricsManager.prototype.getViewMetrics.call(this, getWorkspaceCoordinates);
    return super.getViewMetrics(getWorkspaceCoordinates);
  }

  override getAbsoluteMetrics(): Blockly.MetricsManager.AbsoluteMetrics {
    if (this.overlay()) return Blockly.MetricsManager.prototype.getAbsoluteMetrics.call(this);
    return super.getAbsoluteMetrics();
  }
}

/** 作業場の幅に合わせて、ブロックの一覧をいつも開いておくか、開け閉めにするかを決める (作ったときと、大きさが変わったときに呼ぶ) */
export function fitFlyoutToWidth(ws: Blockly.WorkspaceSvg): void {
  const toolbox = ws.getToolbox();
  if (toolbox instanceof ScratchToolbox) toolbox.setOverlay(ws.getInjectionDiv().clientWidth < NARROW_WIDTH);
}

// Scratch風の部品は別の名前で登録するので、クラシックの見た目には効かない
{
  const { register, Type } = Blockly.registry;
  register(Type.TOOLBOX_ITEM, SCRATCH_CATEGORY_KIND, ContinuousCategory);
  register(Type.FLYOUTS_VERTICAL_TOOLBOX, SCRATCH_FLYOUT, ScratchFlyout);
  register(Type.TOOLBOX, SCRATCH_TOOLBOX, ScratchToolbox);
  register(Type.METRICS_MANAGER, SCRATCH_METRICS, ScratchMetrics);
}

type ToolboxItem = Blockly.utils.toolbox.ToolboxItemInfo & Record<string, unknown>;

/** 分類を Scratch風の部品にして、色を Scratch風の分類の色にする (中の分類も) */
function toScratchCategory(item: ToolboxItem): ToolboxItem {
  if (String(item['kind']).toLowerCase() !== 'category') return item;
  const contents = item['contents'] as ToolboxItem[] | undefined;
  return {
    ...item,
    kind: SCRATCH_CATEGORY_KIND,
    colour: SCRATCH_CATEGORY_COLOUR[String(item['name'])] ?? item['colour'],
    ...(contents && { contents: contents.map(toScratchCategory) }),
  } as ToolboxItem;
}

/** inject に渡す、見た目ごとの設定 (形・ブロックの一覧・ブロックの一覧の部品) */
export function lookInjectOptions(look: BlockLook, toolboxXml: string): Pick<Blockly.BlocklyOptions, 'renderer' | 'toolbox' | 'plugins'> {
  const dom = Blockly.utils.xml.textToDom(toolboxXml);
  // ブロックの形。Blockly 13 で既定が thrasos に変わったので、クラシックは 11 までの既定 (geras) を明示する
  if (look === 'classic') return { renderer: 'geras', toolbox: dom };
  const json = Blockly.utils.toolbox.convertToolboxDefToJson(dom);
  // 分類のない一覧 (まなぶのステージ) は、形と色だけ変える (ひと続きの一覧は、分類があるときだけ意味がある)
  if (!json || !Blockly.utils.toolbox.hasCategories(json)) return { renderer: 'zelos', toolbox: dom };
  const contents = (json.contents as ToolboxItem[]).map(toScratchCategory);
  return {
    renderer: 'zelos',
    toolbox: { kind: 'categoryToolbox', contents } as Blockly.utils.toolbox.ToolboxDefinition,
    plugins: { toolbox: SCRATCH_TOOLBOX, flyoutsVerticalToolbox: SCRATCH_FLYOUT, metricsManager: SCRATCH_METRICS },
  };
}

/**
 * 最初の大きさ。Scratch風はブロックが大きいので、作業面の幅に合わせて小さくする。クラシックはこれまでどおり 1.0。
 * (幅の区切りと大きさは、PC・タブレットの横と縦で、1 画面に入るブロックの量を見て決めた)
 */
export function startScaleFor(look: BlockLook, width: number): number {
  if (look === 'classic') return 1.0;
  if (width < 600) return 0.7;
  if (width < 900) return 0.8;
  return 0.9;
}
