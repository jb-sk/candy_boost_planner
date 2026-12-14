<template>
  <div ref="overlayRef" class="exportOverlay" tabindex="-1" data-testid="export-overlay" @click.self="emit('close')" role="dialog" :aria-label="t('calc.export.open')">
    <div class="exportSheetWrap" @click.self="emit('close')">
      <div
        ref="exportSheetEl"
        class="exportSheet"
        :style="desktopFontStyle"
        data-testid="export-sheet"
        @click="exportCsvMenuOpen = false"
      >
        <div class="exportHead">
          <div class="exportHead__top">
            <div class="exportBrand" data-testid="brandLabel">
              <span class="exportBrand__product">{{ t("calc.export.brandProduct") }}</span>
              <span class="exportBrand__plan">{{ boostKind === 'full' ? t("calc.export.planBoost") : boostKind === 'mini' ? t("calc.export.planMini") : t("calc.export.plan") }}</span>
            </div>
          </div>

          <div class="exportMeta">
            <div class="exportMonth" :aria-label="exportMonthLabel" data-testid="monthLabel">
              <span class="exportMonth__text">
                <span class="exportMonth__year">{{ exportYearPartLabel }}</span>
                <span class="exportMonth__month">{{ exportMonthPartLabel }}</span>
              </span>
            </div>

            <div class="exportActions" @click.stop>
              <button class="linkBtn" type="button" @click="downloadCalcExportPng" :disabled="exportBusy" data-testid="saveImageButton">
                {{ t("calc.export.saveImage") }}
              </button>
              <div class="exportCsvMenuTrigger">
                <button
                  class="linkBtn"
                  type="button"
                  @click.stop="exportCsvMenuOpen = !exportCsvMenuOpen"
                  :disabled="exportBusy"
                  :aria-expanded="exportCsvMenuOpen"
                  aria-haspopup="menu"
                  data-testid="csvMenuButton"
                >
                  {{ t("calc.export.csv") }} ▾
                </button>
                <div v-if="exportCsvMenuOpen" class="exportCsvMenu" data-testid="export-csv-menu" role="menu" :aria-label="t('calc.export.csv')">
                  <button class="exportCsvMenu__item" type="button" @click="downloadCalcExportCsv" :disabled="exportBusy" data-testid="csvDownloadButton">
                    {{ t("calc.export.csvDownload") }}
                  </button>
                  <button class="exportCsvMenu__item" type="button" @click="copyCalcExportCsv" :disabled="exportBusy" data-testid="csvCopyButton">
                    {{ t("calc.export.csvCopy") }}
                  </button>
                  <button class="exportCsvMenu__item" type="button" @click="copyCalcExportTsv" :disabled="exportBusy" data-testid="tsvCopyButton">
                    {{ t("calc.export.tsvCopy") }}
                  </button>
                </div>
              </div>
              <button class="linkBtn linkBtn--basic" type="button" @click="emit('close')" :disabled="exportBusy" data-testid="closeButton">{{ t("calc.export.close") }}</button>
            </div>
          </div>
        </div>

        <div v-if="exportStatus" class="exportStatus" data-testid="export-status" role="status">{{ exportStatus }}</div>

        <div class="exportCalc">
          <div class="exportSectionTitle"><span>{{ t("calc.export.sectionResources") }}</span></div>
          <button v-if="showNoStockWarning" type="button" class="exportNoStock" @click="emit('open-settings')">{{ t("calc.export.noStockWarning") }}</button>
          <ExportStatCards :cards="statCards" />

          <div class="exportSectionTitle"><span>{{ t("calc.export.sectionList") }}</span></div>
          <div
            class="exportList"
            :style="{ '--export-lv-width': levelColumnWidth(rows) + 'px' }"
            :class="{ 'exportList--normal': !isBoostMode }"
          >
            <div class="exportList__head" data-testid="listHead">
              <div class="exportList__col"><span>{{ t("calc.export.colPokemon") }}</span></div>
              <div class="exportList__col exportList__lvHead"><span>{{ t("calc.export.colLv") }}</span></div>
              <div v-if="isBoostMode" class="exportList__col u-align-right"><span>{{ t("calc.export.colBoost") }}</span></div>
              <div
                v-if="isBoostMode"
                class="exportList__col u-align-right"
                :class="{ 'exportList__col--multiline': locale === 'en' }"
              ><span>{{ t("calc.export.colNormal") }}</span></div>
              <div class="exportList__col u-align-right"><span>{{ t("calc.export.colTotal") }}</span></div>
              <div
                class="exportList__col u-align-right"
                :class="{ 'exportList__col--multiline': locale === 'en' }"
              ><span>{{ t("calc.export.colShards") }}</span></div>
            </div>

            <div v-for="row in rows" :key="row.id" class="exportList__row" data-testid="listRow">
              <div class="exportList__col exportList__nameCol">
                <span class="exportList__lvInline">
                  Lv{{ row.srcLevel }}→{{ row.candyReachLevel ?? row.dstLevel }}
                  <template v-if="row.sleepTargetLevel !== undefined">
                    <span class="exportList__sleepMark">{{ SLEEP_MARK }}</span> {{ row.sleepTargetLevel }}
                  </template>
                </span>
                <span class="exportList__name">{{ row.title }}</span>
                <ExportNatureBadge v-if="row.natureLabel" :label="row.natureLabel" />
                <span v-if="row.candySupply" class="exportList__supplyInline">{{ row.candySupply }}</span>
              </div>
              <div class="exportList__col exportList__lvCol">
                <div class="exportList__lvWrap">
                  <span class="exportList__lvVal">{{ row.srcLevel }}</span>
                  <span class="exportList__arrow">→</span>
                  <span class="exportList__lvVal">{{ row.candyReachLevel ?? row.dstLevel }}</span>
                  <template v-if="row.sleepTargetLevel !== undefined">
                    <span class="exportList__sleepMark">{{ SLEEP_MARK }}</span>
                    <span class="exportList__lvVal">{{ row.sleepTargetLevel }}</span>
                  </template>
                </div>
              </div>
              <div v-if="isBoostMode" class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colBoost") }}</span>
                <span class="exportList__num">{{ fmtNum(row.boostCandy) }}</span>
              </div>
              <div v-if="isBoostMode" class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colNormal") }}</span>
                <span class="exportList__num">{{ fmtNum(row.normalCandy) }}</span>
              </div>
              <div class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colTotal") }}</span>
                <span class="exportList__num">{{ fmtNum(row.totalCandy) }}</span>
              </div>
              <div class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colShards") }}</span>
                <span class="exportList__num">{{ fmtNum(row.shards) }}</span>
              </div>
            </div>

            <div class="exportList__row exportList__row--total" aria-label="total" data-testid="totalRow">
              <div class="exportList__col exportList__nameCol">
                <span class="exportList__name exportList__totalLabel">{{ t("calc.export.rankingTotal") }}</span>
              </div>
              <div class="exportList__col exportList__lvCol"></div>
              <div v-if="isBoostMode" class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colBoost") }}</span>
                <span class="exportList__num">{{ fmtNum(totals.boostCandy) }}</span>
              </div>
              <div v-if="isBoostMode" class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colNormal") }}</span>
                <span class="exportList__num">{{ fmtNum(totals.normalCandy) }}</span>
              </div>
              <div class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colTotal") }}</span>
                <span class="exportList__num" data-testid="export-total-row-total-candy">{{ fmtNum(totals.totalCandy) }}</span>
              </div>
              <div class="exportList__col u-align-right exportList__numCol">
                <span class="u-mobile-label">{{ t("calc.export.colShards") }}</span>
                <span class="exportList__num" data-testid="export-total-row-shards">{{ fmtNum(totals.shards) }}</span>
              </div>
            </div>
          </div>

          <!-- 万能アメ使用割合（円グラフ） -->
          <div v-if="pieSlices.length > 0" class="exportSectionTitle" data-testid="export-ranking-title"><span>{{ t("calc.export.universalRankingTitle") }}</span></div>
          <div v-if="pieSlices.length > 0" class="exportRanking" data-testid="rankingSection">
            <div class="exportRanking__total" data-testid="export-ranking-total">
              <span class="exportRanking__totalLabel">{{ t("calc.export.rankingTotal") }}</span>
              <span v-if="universalCandyUsedTotal.s > 0" class="exportRanking__totalItem">{{ t("calc.export.totalUniversalS") }} {{ fmtNum(universalCandyUsedTotal.s) }}</span>
              <span v-if="universalCandyUsedTotal.m > 0" class="exportRanking__totalItem">{{ t("calc.export.totalUniversalM") }} {{ fmtNum(universalCandyUsedTotal.m) }}</span>
              <span v-if="universalCandyUsedTotal.l > 0" class="exportRanking__totalItem">{{ t("calc.export.totalUniversalL") }} {{ fmtNum(universalCandyUsedTotal.l) }}</span>
            </div>

            <div class="exportPie">
              <!-- SVG Pie Chart -->
              <svg class="exportPie__svg" viewBox="0 0 180 180" xmlns="http://www.w3.org/2000/svg">
                <path
                  v-for="slice in pieSlices"
                  :key="slice.id"
                  :d="slice.path"
                  :class="`exportPie__slice exportPie__slice--${slice.colorIdx}`"
                />
                <circle
                  class="exportPie__hole"
                  :cx="PIE_CX"
                  :cy="PIE_CY"
                  :r="PIE_R * PIE_HOLE_RATIO"
                />
                <text
                  class="exportPie__centerValue"
                  :x="PIE_CX"
                  :y="PIE_CY - 4"
                  :font-size="pieValueSize(pieValue)"
                >{{ pieValue }}</text>
                <text
                  class="exportPie__centerLabel"
                  :x="PIE_CX"
                  :y="PIE_CY + 20"
                >{{ t("calc.export.candyEquivalent") }}</text>
              </svg>

              <!-- Legend -->
              <div :class="['exportPie__legend', pieSlices.length >= 3 && 'exportPie__legend--compact']">
                <div v-for="slice in pieSlices" :key="slice.id" class="exportPie__legendItem" data-testid="rankingItem">
                  <span :class="`exportPie__swatch exportPie__swatch--${slice.colorIdx}`"></span>
                  <span class="exportPie__legendName">{{ slice.pokemonName }}</span>
                  <span class="exportPie__legendPct">{{ slice.pct }}%</span>
                  <span class="exportPie__legendDetail">
                    <span v-if="slice.uniSUsed > 0 || slice.uniMUsed > 0 || slice.uniLUsed > 0" class="exportRanking__itemGroup">
                      <span class="exportRanking__itemLabel">{{ t("calc.export.labelUni") }}</span>
                      <span v-if="slice.uniSUsed > 0">S{{ slice.uniSUsed }}</span>
                      <span v-if="slice.uniSUsed > 0 && (slice.uniMUsed > 0 || slice.uniLUsed > 0)"> / </span>
                      <span v-if="slice.uniMUsed > 0">M{{ slice.uniMUsed }}</span>
                      <span v-if="slice.uniMUsed > 0 && slice.uniLUsed > 0"> / </span>
                      <span v-if="slice.uniLUsed > 0">L{{ slice.uniLUsed }}</span>
                    </span>
                    <span v-if="slice.typeSUsed > 0 || slice.typeMUsed > 0" class="exportRanking__itemGroup">
                      <span class="exportRanking__itemLabel">{{ t("calc.export.labelType") }}</span>
                      <span v-if="slice.typeSUsed > 0">S{{ slice.typeSUsed }}</span>
                      <span v-if="slice.typeSUsed > 0 && slice.typeMUsed > 0"> / </span>
                      <span v-if="slice.typeMUsed > 0">M{{ slice.typeMUsed }}</span>
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <!-- 共有が使えない端末向け: 画像を長押しして写真に保存させるフォールバック -->
    <div
      v-if="fallbackImageUrl"
      class="exportSaveViewer"
      data-testid="export-save-viewer"
      role="dialog"
      :aria-label="t('calc.export.longPressToSave')"
      @click.self="closeFallback"
    >
      <div class="exportSaveViewer__inner">
        <p class="exportSaveViewer__hint">{{ t("calc.export.longPressToSave") }}</p>
        <img class="exportSaveViewer__img" :src="fallbackImageUrl" alt="" />
        <p class="exportSaveViewer__sub">{{ t("calc.export.saveViewerReloadHint") }}</p>
        <button class="btn btn--primary exportSaveViewer__close" type="button" @click="closeFallback">
          {{ t("common.close") }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
  buildExportPieGeometry,
  buildExportImageModel,
  buildStatCards,
  totalUniversalValue,
  type ExportImageSource,
  type ExportImageTranslate,
} from "../export/exportImageModel";
import ExportNatureBadge from "./ExportNatureBadge.vue";
import { copyText } from "../utils/copyText";
import {
  buildExportTable,
  formatExportCsv,
  formatExportedAt,
  formatExportTsv,
  type ExportTableRow,
} from "../export/exportTable";
import {
  EXPORT_FONT_WEIGHT_VALUES,
  pieValueSize,
  PIE_HOLE_RATIO,
  levelColumnWidth,
  SLEEP_MARK,
} from "../export/exportImageLayout";
import ExportStatCards from "./ExportStatCards.vue";
import { EXPORT_IMAGE_FONT_FAMILY } from "../export/exportImageStyle";
import { createExportImageCanvas, ExportImageError } from "../export/renderExportImage";
import { saveExportImage, type SaveImageAdapter } from "../export/saveExportImage";
import { isSharePending, setSharePending } from "../export/sharePendingState";
import { showToast } from "../composables/useToast";
import { useFocusTrap } from "../composables/useFocusTrap";

const props = defineProps<ExportImageSource & {
  /** CSV / TSV は計算画面の結果と同じ行を出す。 */
  tableRows: ExportTableRow[];
}>();

const emit = defineEmits<{ close: []; "open-settings": [] }>();
const { t, locale } = useI18n();

const isLikelyIOS = detectLikelyIOS();
const desktopFontStyle = isLikelyIOS ? undefined : { "--export-desktop-font": EXPORT_IMAGE_FONT_FAMILY };
const exportSheetEl = ref<HTMLElement | null>(null);
const exportBusy = ref(false);
const exportStatus = ref("");
const exportCsvMenuOpen = ref(false);

// 共有が使えない時のフォールバック: 画像を表示し「長押しで写真に保存」させる（url は object URL）
const fallbackImageUrl = ref("");
function closeFallback() {
  if (!fallbackImageUrl.value) return;
  try {
    URL.revokeObjectURL(fallbackImageUrl.value);
  } catch {
    /* ignore */
  }
  fallbackImageUrl.value = "";
}

const overlayRef = ref<HTMLElement | null>(null);
useFocusTrap(overlayRef);

onUnmounted(closeFallback);

const numberFormat = computed(() => new Intl.NumberFormat(locale.value));
function fmtNum(n: number): string {
  return numberFormat.value.format(n);
}

const isBoostMode = computed(() => props.boostKind !== "none");

/** 在庫未設定警告: アメ在庫が空のときだけ出す（実使用アメ 0 で判定しない） */
const showNoStockWarning = computed(() => !props.hasCandyStock);

const translate: ExportImageTranslate = (key, params) => (params ? t(key, params) : t(key));
const statCards = computed(() => buildStatCards(props, fmtNum, translate));

const exportDisplayDate = new Date();
const exportMonthFormatter = computed(() => new Intl.DateTimeFormat(locale.value, { year: "numeric", month: "short" }));
const exportMonthLabel = computed(() => exportMonthFormatter.value.format(exportDisplayDate));
const exportYearPartLabel = computed(() => new Intl.DateTimeFormat(locale.value, { year: "numeric" }).format(exportDisplayDate));
const exportMonthPartLabel = computed(() => new Intl.DateTimeFormat(locale.value, { month: "short" }).format(exportDisplayDate));

/** CSV / TSV の表（見出し・行・合計・表全体の情報）。中身は `buildExportTable` が決める */
function buildCalcExportTable() {
  const boostKindLabel = props.boostKind === "full" ? t("calc.boostKindFullShort")
    : props.boostKind === "mini" ? t("calc.boostKindMiniShort")
    : t("calc.boostKindNoneShort");
  const uni = t("calc.export.labelUni");
  const type = t("calc.export.labelType");
  return buildExportTable({
    rows: props.tableRows,
    boostMode: isBoostMode.value,
    meta: {
      exportedAt: formatExportedAt(new Date()),
      boostKindLabel,
      boostUsed: props.totals.boostCandy,
      boostCap: props.boostCap,
      boostUnused: props.boostUnused,
      shardsUsed: props.totals.shards,
      shardsCap: props.shardsCap,
    },
    labels: {
      pokemon: t("calc.export.colPokemon"),
      expAdj: t("calc.export.colExpAdj"),
      srcLevel: t("calc.row.srcLevel"),
      expRemaining: t("calc.row.expRemaining"),
      candyReachLevel: t("calc.row.candyReachedLv"),
      candyReachExpToNext: t("calc.export.colCandyReachExpToNext"),
      targetLevel: t("calc.row.dstLevel"),
      sleepTarget: t("calc.row.sleepTarget"),
      remainingExp: t("calc.row.remainingExp"),
      remainingSleepTime: t("calc.export.colRemainingSleepTime"),
      restTime: t("calc.export.colRestTime"),
      restReachLevel: t("calc.export.colRestReachLv"),
      boostReachLevel: t("calc.row.boostReachLevel"),
      boostCandy: t("calc.export.colBoost"),
      normalCandy: t("calc.export.colNormal"),
      totalCandy: t("calc.export.colTotal"),
      shards: t("calc.export.colShards"),
      species: t("calc.export.colSpecies"),
      typeS: `${type}S`,
      typeM: `${type}M`,
      universalS: `${uni}S`,
      universalM: `${uni}M`,
      universalL: `${uni}L`,
      growthIncense: t("calc.row.growthIncense"),
      napTickets: t("calc.export.colNapTicket"),
      surplus: t("calc.candy.surplus"),
      carryover: t("calc.candy.carryover"),
      candyShortage: t("calc.row.candyShortage"),
      shardsShortage: t("calc.row.shardsShortage"),
      boostShortage: t("calc.row.boostCandyShortage"),
      total: t("calc.export.rankingTotal"),
      exportedAt: t("calc.export.metaExportedAt"),
      boostKind: t("calc.export.metaBoostKind"),
      boostUsed: t("calc.export.metaBoostUsed"),
      boostCap: t("calc.export.metaBoostCap"),
      boostUnused: t("calc.export.sumBoostUnused"),
      shardsUsed: t("calc.export.metaShardsUsed"),
      shardsCap: t("calc.export.metaShardsCap"),
    },
  });
}

function buildCalcExportCsv(): string {
  return formatExportCsv(buildCalcExportTable());
}

function downloadCalcExportCsv() {
  exportCsvMenuOpen.value = false;
  exportStatus.value = "";
  try {
    const csv = buildCalcExportCsv();
    const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const filename = `CandyBoost-Planner_${ts}.csv`;
    // Excel on Windows often expects BOM for UTF-8 CSV.
    const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.download = filename;
    a.href = url;
    a.click();
    URL.revokeObjectURL(url);
    exportStatus.value = t("status.csvDownloaded");
  } catch {
    exportStatus.value = t("status.csvDownloadFailed");
  }
}

function copyCalcExportCsv() {
  return copyCalcExportText(buildCalcExportCsv(), "status.csvCopied", "status.csvCopyFailed");
}

function copyCalcExportTsv() {
  return copyCalcExportText(formatExportTsv(buildCalcExportTable()), "status.tsvCopied", "status.tsvCopyFailed");
}

async function copyCalcExportText(text: string, okKey: string, failKey: string) {
  exportCsvMenuOpen.value = false;
  exportStatus.value = "";
  exportStatus.value = (await copyText(text)) ? t(okKey) : t(failKey);
}

// ── Pie chart for universal candy ranking ──
const PIE_R = 80;
const PIE_CX = 90;
const PIE_CY = 90;
// SVG の全円は単一 arc では描けないため、2つの半円で構成する。
const PIE_FULL_CIRCLE_PATH = [
  `M${PIE_CX},${PIE_CY - PIE_R}`,
  `A${PIE_R},${PIE_R} 0 1 1 ${PIE_CX},${PIE_CY + PIE_R}`,
  `A${PIE_R},${PIE_R} 0 1 1 ${PIE_CX},${PIE_CY - PIE_R}`,
  "Z",
].join(" ");

const pieValue = computed(() => fmtNum(totalUniversalValue(props.universalCandyRanking)));

type PieSlice = {
  id: string;
  pokemonName: string;
  pct: number;
  path: string;
  colorIdx: number;
  uniSUsed: number;
  uniMUsed: number;
  uniLUsed: number;
  typeSUsed: number;
  typeMUsed: number;
};

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  // Angles in radians, 0 = 12 o'clock, clockwise
  const s = startAngle - Math.PI / 2;
  const e = endAngle - Math.PI / 2;
  const x1 = cx + r * Math.cos(s);
  const y1 = cy + r * Math.sin(s);
  const x2 = cx + r * Math.cos(e);
  const y2 = cy + r * Math.sin(e);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${largeArc} 1 ${x2},${y2} Z`;
}

const pieSlices = computed<PieSlice[]>(() => {
  const geometry = buildExportPieGeometry(props.universalCandyRanking);
  return geometry.map((slice) => ({
    id: slice.item.id,
    pokemonName: slice.item.pokemonName,
    pct: slice.displayPct,
    path: geometry.length === 1
      ? PIE_FULL_CIRCLE_PATH
      : describeArc(PIE_CX, PIE_CY, PIE_R, slice.startAngle, slice.endAngle),
    colorIdx: slice.colorIndex,
    uniSUsed: slice.item.uniSUsed,
    uniMUsed: slice.item.uniMUsed,
    uniLUsed: slice.item.uniLUsed,
    typeSUsed: slice.item.typeSUsed,
    typeMUsed: slice.item.typeMUsed,
  }));
});

// ── 画像保存（Canvas 2D 直接描画）──────────────────────────────────

/** filename 用時刻。model の now と同じ操作開始時刻から生成する。 */
function formatFileTimestamp(now: Date): string {
  return now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

/**
 * webfont 読込前の初回保存で崩れないよう document.fonts.ready を短い上限付きで待つ。
 * 待機失敗は保存全体の失敗にはせず、解決済み system fallback で描画する。
 */
async function waitFontsReady(timeoutMs: number, sampleText: string): Promise<void> {
  try {
    const fontSet = document.fonts;
    if (fontSet) {
      const exportFontLoads = EXPORT_FONT_WEIGHT_VALUES.map((weight) =>
        fontSet.load(`${weight} 16px ${EXPORT_IMAGE_FONT_FAMILY}`, sampleText),
      );
      await Promise.race([
        // Promise.allSettled（iOS 13・Chrome 76 から）は使わず、失敗を握りつぶしてから all で待つ
        Promise.all([...exportFontLoads, fontSet.ready].map((load) => Promise.resolve(load).catch(() => undefined))),
        new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
      ]);
    }
  } catch {
    // フォント待機失敗は無視して fallback フォントで続行する
  }
}

function detectLikelyIOS(): boolean {
  const ua = navigator.userAgent || "";
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/** saveExportImage に渡す browser adapter を組み立てる。 */
function createSaveAdapter(): SaveImageAdapter {
  const nav = navigator as Navigator & {
    share?: (data: unknown) => Promise<void>;
    canShare?: (data: unknown) => boolean;
  };
  return {
    isLikelyIOS,
    // share 呼び出し中は sharePending を立て、settle で下ろす。古い iOS では 1 回目が
    // 永遠に settle せず「共有中」のまま残るため、2 回目以降は isSharePending で検知して
    // share を呼ばず長押し保存へ回す（誤った成功トーストを避ける）。
    share:
      typeof nav.share === "function"
        ? (data) => {
            const p = nav.share!(data);
            setSharePending(true);
            const clear = () => setSharePending(false);
            p.then(clear, clear);
            return p;
          }
        : undefined,
    isSharePending,
    canShare: typeof nav.canShare === "function" ? (data) => nav.canShare!(data) : undefined,
    createFile: (parts, name, type) => new File(parts, name, { type }),
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    triggerDownload: (url, filename) => {
      const a = document.createElement("a");
      a.download = filename;
      a.href = url;
      a.click();
    },
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id) => window.clearTimeout(id),
    onPageHide: (fn) => {
      window.addEventListener("pagehide", fn);
      return () => window.removeEventListener("pagehide", fn);
    },
    // 共有シートが閉じてページに戻った瞬間を検知（hidden→visible / blur→focus）。
    // 一度 hidden/blur した後の復帰のみ発火し、シート提示前の誤発火を避ける。
    onVisibleAgain: (fn) => {
      let left = false;
      const onLeave = () => { left = true; };
      const onReturn = () => { if (left) fn(); };
      const onVis = () => {
        if (document.visibilityState === "hidden") onLeave();
        else onReturn();
      };
      document.addEventListener("visibilitychange", onVis);
      window.addEventListener("blur", onLeave);
      window.addEventListener("focus", onReturn);
      return () => {
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("blur", onLeave);
        window.removeEventListener("focus", onReturn);
      };
    },
  };
}

/**
 * 現行 props から ExportImageModel を構築し、Canvas 2D へ直接描画して保存する。
 * .exportSheet の clone・移動・reflow・reload はしない。style は読取のみ。
 * heavy solver を再実行せず、既に渡された props だけを使う。
 */
async function downloadCalcExportPng() {
  const el = exportSheetEl.value;
  if (!el) return;
  exportBusy.value = true;
  exportStatus.value = "";
  exportCsvMenuOpen.value = false;

  try {
    // webfont 待機（上限付き・非致命）
    await waitFontsReady(2500, el.textContent ?? "");

    // 操作開始時刻を 1 度だけ取得し、月表示と filename で共有する
    const now = new Date();
    const model = buildExportImageModel(props, {
      locale: locale.value,
      now,
      t: translate,
    });

    // style 読取（読取のみ）→ Canvas 生成・描画
    const canvas = createExportImageCanvas(model, el);
    const filename = `CandyBoost-Planner_${formatFileTimestamp(now)}.png`;

    const outcome = await saveExportImage(
      canvas,
      { filename, shareTitle: t("app.title") },
      createSaveAdapter(),
    );

    if (outcome.kind === "error") {
      exportStatus.value = t("status.exportFailed");
    } else if (outcome.kind === "manual-save") {
      // 共有が使えない（古いiOSで共有中のまま / 非セキュア等）→ アプリ内で長押し保存させる。
      // 未保存なので成功トーストは出さない。
      closeFallback();
      fallbackImageUrl.value = outcome.url;
    } else if (
      outcome.kind === "shared" ||
      outcome.kind === "downloaded" ||
      outcome.kind === "dismissed"
    ) {
      // shared: 共有成功 / downloaded: PC保存 / dismissed: 共有シートを閉じた（保存想定）
      // → 保存完了トーストを表示。cancelled は出さない。
      showToast(t("status.imageSaved"), { testId: "export-toast" });
    }
  } catch (e) {
    if (e instanceof ExportImageError && e.reason === "image_too_large") {
      exportStatus.value = t("status.imageTooLarge");
    } else {
      exportStatus.value = `${t("status.exportFailed")} [${e instanceof Error ? e.message : "unknown"}]`;
    }
  } finally {
    exportBusy.value = false;
  }
}
</script>
