/**
 * exportImageModel — 育成プラン画像に描画する情報を固定する純データモデル。
 *
 * このモジュールは Vue ref/computed・DOM・Canvas・global i18n・現在時刻を一切読まない。
 * `buildExportImageModel(source, presentation)` は現行 props と同型の source DTO と、
 * 呼び出し側で用意した locale / now / 翻訳関数だけからモデルを構築する。
 * 数値は Intl.NumberFormat(locale)、年月は Intl.DateTimeFormat(locale) でここで文字列化し、
 * renderer 側は翻訳・数値整形を一切行わない。
 */

import { exportNatureTone, type ExportNatureTone } from "./exportNatureMark";

// ── source DTO（ExportOverlay.vue の props と共有する型）──────────────

export type ExportImageRow = {
  id: string;
  title: string;
  natureLabel?: string;
  srcLevel: number;
  dstLevel: number;
  /** 画面・画像に表示する、実際にアメを使い終えた時点の到達Lv。 */
  candyReachLevel?: number;
  /** 睡眠（・おひるね島）のあとの実際の着地点の Lv。目標Lvではない。睡眠・島のEXPが無ければ未指定。 */
  sleepTargetLevel?: number;
  restMinutes?: number;
  restOnIsland?: boolean;
  boostCandy: number;
  normalCandy: number;
  totalCandy: number;
  shards: number;
  /** アメ補填（画像の育成リストには専用列を作らない。CSV とランキングで維持する） */
  candySupply?: string;
};

export type ExportImageTotals = {
  boostCandy: number;
  normalCandy: number;
  totalCandy: number;
  shards: number;
};

export type ExportUniversalCandyUsed = { s: number; m: number; l: number };

/** 中央のアメ換算値と円グラフの割合に同じ合計を使う。 */
export function totalUniversalValue(items: ExportImageRankingItem[]): number {
  return items.reduce((sum, item) => sum + item.universalValue, 0);
}

export type ExportImageRankingItem = {
  id: string;
  pokemonName: string;
  universalValue: number;
  usagePct: number;
  uniSUsed: number;
  uniMUsed: number;
  uniLUsed: number;
  typeSUsed: number;
  typeMUsed: number;
};

export type ExportImageBoostKind = "full" | "mini" | "none";

/** buildExportImageModel が必要とする現行 props 相当の source。 */
export type ExportImageSource = {
  rows: ExportImageRow[];
  totals: ExportImageTotals;

  boostCap: number;
  boostUnused: number;
  shardsCap: number;

  universalCandyRanking: ExportImageRankingItem[];
  universalCandyUsedTotal: ExportUniversalCandyUsed;

  boostKind: ExportImageBoostKind;

  /**
   * アメ在庫が1つでも設定されているか。「在庫を設定してください」の表示条件。
   * 実使用アメが 0 かどうかで判定してはいけない（元Lv＝目標Lvの行や、
   * 睡眠だけで目標に届く行は在庫があっても 0 になる）。
   */
  hasCandyStock: boolean;
};

/** 翻訳関数（vue-i18n の t 相当）。params は数値・文字列の穴埋め。 */
export type ExportImageTranslate = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export type ExportImagePresentation = {
  locale: string;
  /** 操作開始時に 1 度だけ取得した時刻。月表示・filename とここで共有する。 */
  now: Date;
  t: ExportImageTranslate;
};

// ── ExportImageModel ─────────────────────────────────────────────────

export type ExportStatCard = {
  key: "boost" | "unused" | "normal" | "shards";
  label: string;
  value: string;
  sticker?: { text: string; sparkle: boolean; description: string };
};

export type ExportColumn = {
  key: "name" | "start" | "fed" | "sleep" | "final" | "boost" | "normal" | "total" | "shards";
  label: string;
  align: "left" | "center" | "right";
};

export type ExportModelRow = {
  id: string;
  name: string;
  natureLabel?: string;
  natureTone?: ExportNatureTone;
  srcLevel: string;
  dstLevel: string;
  candyReachLevel: string;
  sleepTargetLevel?: string;
  restTime: string;
  islandLabel?: string;
  boostCandy?: string;
  normalCandy?: string;
  totalCandy: string;
  shards: string;
};

export type ExportModelTotalRow = {
  boostCandy?: string;
  normalCandy?: string;
  totalCandy: string;
  shards: string;
};

export type ExportPieSlice = {
  id: string;
  name: string;
  /** 表示 %（Math.round。合計が必ず 100 になる補正はしない） */
  displayPct: number;
  startAngle: number;
  endAngle: number;
  colorIndex: number;
  /** 万能アメ内訳（例: "万能 S475 / M3"）。無ければ undefined */
  universalDetail?: string;
  /** タイプアメ内訳（例: "タイプ M3"）。無ければ undefined */
  typeDetail?: string;
};

export type ExportPie = {
  title: string;
  totalLabels: string[];
  centerValue: string;
  centerLabel: string;
  slices: ExportPieSlice[];
};

export type ExportPieGeometrySlice = {
  item: ExportImageRankingItem;
  displayPct: number;
  startAngle: number;
  endAngle: number;
  colorIndex: number;
};

export type ExportImageModel = {
  appName: string;
  brandLabel: string;
  brandProduct: string;
  planLabel: string;
  yearPartLabel: string;
  monthPartLabel: string;
  sectionLabels: { resources: string; list: string; ranking: string; total: string };
  noStockWarning?: string;
  statCards: ExportStatCard[];
  columns: ExportColumn[];
  rows: ExportModelRow[];
  totalRow: ExportModelTotalRow;
  pie?: ExportPie;
};

const TAU = Math.PI * 2;

/** SVG と Canvas が共有する、万能アメランキングの割合・角度・色番号。 */
export function buildExportPieGeometry(
  items: ExportImageRankingItem[],
): ExportPieGeometrySlice[] {
  const total = totalUniversalValue(items);
  if (items.length === 0 || total <= 0) return [];
  if (items.length === 1) {
    return [{
      item: items[0],
      displayPct: 100,
      startAngle: 0,
      endAngle: TAU,
      colorIndex: 0,
    }];
  }

  let angle = 0;
  return items.map((item, index) => {
    const fraction = item.universalValue / total;
    const startAngle = angle;
    const endAngle = index === items.length - 1 ? TAU : angle + fraction * TAU;
    angle = endAngle;
    return {
      item,
      displayPct: Math.round(fraction * 100),
      startAngle,
      endAngle,
      colorIndex: index % 8,
    };
  });
}

export function buildStatCards(
  source: ExportImageSource,
  fmt: (n: number) => string,
  t: ExportImageTranslate,
): ExportStatCard[] {
  const cards: ExportStatCard[] = [];
  const { boostCandy, normalCandy, shards } = source.totals;

  function sticker(kind: "boost" | "shards", used: number, cap: number) {
    if (cap <= 0) return undefined;
    // 残りがあるうちは、四捨五入で 100% と表示しない。
    const full = used === cap;
    const pct = full ? 100 : Math.min(99, Math.round(used / cap * 100));
    const key = kind === "boost" ? "calc.boostCandyUsageAria" : "calc.shardsUsageAria";
    return { text: `${pct}%!`, sparkle: kind === "boost" && full, description: t(key, { pct, cap: fmt(cap) }) };
  }

  if (source.boostKind !== "none") {
    cards.push({
      key: "boost",
      label: t("calc.export.sumBoostTotal"),
      value: fmt(boostCandy),
      sticker: sticker("boost", boostCandy, source.boostCap),
    });
    if (source.boostUnused > 0) {
      cards.push({
        key: "unused",
        label: t("calc.export.sumBoostUnused"),
        value: fmt(source.boostUnused),
      });
    }
  }

  cards.push({
    key: "normal",
    label: t("calc.export.sumNormalTotal"),
    value: fmt(normalCandy),
  });

  cards.push({
    key: "shards",
    label: t("calc.export.sumShardsTotal"),
    value: fmt(shards),
    sticker: sticker("shards", shards, source.shardsCap),
  });

  return cards;
}

function buildColumns(isBoostMode: boolean, hasRest: boolean, t: ExportImageTranslate): ExportColumn[] {
  const cols: ExportColumn[] = [
    { key: "name", label: t("calc.export.colPokemon"), align: "left" },
    { key: "start", label: t("calc.export.imageStart"), align: "center" },
    { key: "fed", label: t("calc.export.imageFed"), align: "center" },
  ];
  if (hasRest) {
    cols.push({ key: "sleep", label: t("calc.export.imageSleep"), align: "center" });
    cols.push({ key: "final", label: t("calc.export.imageFinal"), align: "center" });
  }
  if (isBoostMode) {
    cols.push({ key: "boost", label: t("calc.export.colBoost"), align: "right" });
    cols.push({ key: "normal", label: t("calc.export.colNormal"), align: "right" });
  }
  cols.push({ key: "total", label: t("calc.export.colTotal"), align: "right" });
  cols.push({ key: "shards", label: t("calc.export.colShards"), align: "right" });
  return cols;
}

function formatRestTime(row: ExportImageRow): string {
  if (!row.restMinutes) return "–";
  const minutes = Math.round(row.restMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return (hours ? `${hours}h` : "") + (rest ? `${rest}m` : "");
}

function buildRows(
  source: ExportImageSource,
  isBoostMode: boolean,
  fmt: (n: number) => string,
  t: ExportImageTranslate,
): ExportModelRow[] {
  return source.rows.map((r) => ({
    id: r.id,
    name: r.title,
    natureLabel: r.natureLabel,
    natureTone: exportNatureTone(r.natureLabel),
    restTime: formatRestTime(r),
    islandLabel: r.restOnIsland ? t("calc.export.imageIsland") : undefined,
    srcLevel: String(r.srcLevel),
    dstLevel: String(r.dstLevel),
    candyReachLevel: String(r.candyReachLevel ?? r.dstLevel),
    sleepTargetLevel: r.sleepTargetLevel === undefined ? undefined : String(r.sleepTargetLevel),
    boostCandy: isBoostMode ? fmt(r.boostCandy) : undefined,
    normalCandy: isBoostMode ? fmt(r.normalCandy) : undefined,
    totalCandy: fmt(r.totalCandy),
    shards: fmt(r.shards),
  }));
}

function buildTotalRow(
  source: ExportImageSource,
  isBoostMode: boolean,
  fmt: (n: number) => string,
): ExportModelTotalRow {
  return {
    boostCandy: isBoostMode ? fmt(source.totals.boostCandy) : undefined,
    normalCandy: isBoostMode ? fmt(source.totals.normalCandy) : undefined,
    totalCandy: fmt(source.totals.totalCandy),
    shards: fmt(source.totals.shards),
  };
}

/** 万能/タイプ内訳の生数値文字列（現行 legend と同じく locale 整形しない） */
function joinDetail(
  prefix: string,
  entries: Array<[letter: string, value: number]>,
): string | undefined {
  const parts: string[] = [];
  for (const [letter, value] of entries) {
    if (value > 0) parts.push(`${letter}${value}`);
  }
  if (parts.length === 0) return undefined;
  return `${prefix} ${parts.join(" / ")}`;
}

function buildPie(
  source: ExportImageSource,
  fmt: (n: number) => string,
  t: ExportImageTranslate,
): ExportPie | undefined {
  const geometry = buildExportPieGeometry(source.universalCandyRanking);
  if (geometry.length === 0) return undefined;

  const uniLabel = t("calc.export.labelUni");
  const typeLabel = t("calc.export.labelType");

  const slices: ExportPieSlice[] = geometry.map((slice) => ({
    id: slice.item.id,
    name: slice.item.pokemonName,
    displayPct: slice.displayPct,
    startAngle: slice.startAngle,
    endAngle: slice.endAngle,
    colorIndex: slice.colorIndex,
    universalDetail: joinDetail(uniLabel, [
      ["S", slice.item.uniSUsed],
      ["M", slice.item.uniMUsed],
      ["L", slice.item.uniLUsed],
    ]),
    typeDetail: joinDetail(typeLabel, [
      ["S", slice.item.typeSUsed],
      ["M", slice.item.typeMUsed],
    ]),
  }));

  const totalLabels: string[] = [];
  const used = source.universalCandyUsedTotal;
  if (used.s > 0) totalLabels.push(`${t("calc.export.totalUniversalS")} ${fmt(used.s)}`);
  if (used.m > 0) totalLabels.push(`${t("calc.export.totalUniversalM")} ${fmt(used.m)}`);
  if (used.l > 0) totalLabels.push(`${t("calc.export.totalUniversalL")} ${fmt(used.l)}`);

  return {
    title: t("calc.export.rankingTotal"),
    totalLabels,
    centerValue: fmt(totalUniversalValue(source.universalCandyRanking)),
    centerLabel: t("calc.export.candyEquivalent"),
    slices,
  };
}

function buildBrandLabel(kind: ExportImageBoostKind, t: ExportImageTranslate): string {
  if (kind === "full") return t("calc.export.brandBoost");
  if (kind === "mini") return t("calc.export.brandMini");
  return t("calc.export.brand");
}

function buildPlanLabel(kind: ExportImageBoostKind, t: ExportImageTranslate): string {
  if (kind === "full") return t("calc.export.planBoost");
  if (kind === "mini") return t("calc.export.planMini");
  return t("calc.export.plan");
}

export function buildExportImageModel(
  source: ExportImageSource,
  presentation: ExportImagePresentation,
): ExportImageModel {
  const { locale, now, t } = presentation;
  const numberFormat = new Intl.NumberFormat(locale);
  const fmt = (n: number): string => numberFormat.format(n);
  const isBoostMode = source.boostKind !== "none";

  const yearPartLabel = new Intl.DateTimeFormat(locale, { year: "numeric" }).format(now);
  const monthPartLabel = new Intl.DateTimeFormat(locale, { month: "short" }).format(now);

  return {
    appName: t("calc.export.appName"),
    brandLabel: buildBrandLabel(source.boostKind, t),
    brandProduct: t("calc.export.brandProduct"),
    planLabel: buildPlanLabel(source.boostKind, t),
    yearPartLabel,
    monthPartLabel,
    sectionLabels: {
      resources: t("calc.export.sectionResources"),
      list: t("calc.export.sectionList"),
      ranking: t("calc.export.universalRankingTitle"),
      total: t("calc.export.rankingTotal"),
    },
    noStockWarning: source.hasCandyStock ? undefined : t("calc.export.noStockWarning"),
    statCards: buildStatCards(source, fmt, t),
    columns: buildColumns(isBoostMode, source.rows.some(row => row.sleepTargetLevel !== undefined), t),
    rows: buildRows(source, isBoostMode, fmt, t),
    totalRow: buildTotalRow(source, isBoostMode, fmt),
    pie: buildPie(source, fmt, t),
  };
}
