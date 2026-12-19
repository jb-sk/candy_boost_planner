<template>
  <!-- シンプルの上に重ねる小窓。背景で押して離すとキャンセルする -->
  <div
    class="fineTuneReport"
    data-testid="fine-tune-raise-report-overlay"
    @mousedown.capture="overlay.onMouseDown"
    @mouseup.capture="overlay.onMouseUp"
    @click.self="overlay.onClick"
    @keydown.tab="closeHint"
  >
    <div
      ref="rootRef"
      class="fineTuneReport__card"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      data-testid="fine-tune-raise-report"
      @click="closeHint"
      @scroll.capture="onHintScroll"
    >
      <!-- 全員達成時と、アメ節約・かけら節約で結果が違うときにタブを出す。選ぶと下書きもその結果に替わる（元に戻すは1件のまま）。
           かけら節約を裏で求めている間は、押せない「計算中」のタブを出しておき、同じ結果なら消す -->
      <div
        v-if="tabbed"
        class="fineTuneReport__tabs"
        role="tablist"
        :aria-label="t('calc.fineTune.raiseReport.savingTabs')"
        data-testid="fine-tune-raise-report-tabs"
        @keydown="onTabKeydown"
      >
        <button
          v-for="(option, i) in options"
          :id="`${tabId}-${i}`"
          :key="option.savings.join('-')"
          class="fineTuneReport__tab"
          :class="{ 'fineTuneReport__tab--on': i === selected }"
          type="button"
          role="tab"
          data-testid="fine-tune-raise-report-tab"
          :data-saving="option.savings.join(' ')"
          :aria-selected="i === selected"
          :aria-controls="panelId"
          :tabindex="i === selected ? 0 : -1"
          @click="emit('select', i)"
        >{{ savingLabel(option) }}</button>
        <button
          v-if="pending"
          class="fineTuneReport__tab fineTuneReport__tab--pending"
          type="button"
          role="tab"
          data-testid="fine-tune-raise-report-tab"
          data-saving="shards"
          data-pending="true"
          aria-selected="false"
          aria-disabled="true"
          tabindex="-1"
        >{{ t("calc.fineTune.raiseReport.savingPending", { name: t("calc.fineTune.raiseReport.savingShards") }) }}</button>
      </div>
      <div
        :id="panelId"
        class="fineTuneReport__panel"
        :role="tabbed ? 'tabpanel' : undefined"
        :aria-labelledby="tabbed ? `${tabId}-${selected}` : undefined"
      >
        <p :id="titleId" class="fineTuneReport__title" :class="{ 'fineTuneReport__title--tradeoff': slider }">
          <svg class="fineTuneReport__icon" aria-hidden="true" viewBox="0 0 16 16" width="16" height="16"><path :d="SPARKLE_PATH" fill="currentColor"/></svg>
          <span data-testid="fine-tune-raise-report-title">{{ title }}</span>
          <span v-if="slider" class="fineTuneReport__position" aria-hidden="true"
            :style="{ minWidth: (fmt(slider.count).length * 2 + 3) + 'ch' }">{{ positionText }}</span>
        </p>
        <p v-if="report.timedOut && report.rows.length" role="status">{{ t("calc.fineTune.raiseReport.timedOut") }}</p>
        <div v-if="slider && comparison" class="fineTuneReport__tradeoff" data-testid="fine-tune-tradeoff">
          <div class="fineTuneReport__balances">
            <div class="fineTuneReport__balanceMarks" aria-hidden="true">
              <span :title="t('calc.fineTune.raiseReport.universalEquivalent')">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <g transform="rotate(-34 12 12)">
                    <path d="M6 9 2 6.5Q.5 6 1 8l.8 4L1 16q-.5 2 1 1.5L6 15M18 9l4-2.5q1.5-.5 1 1.5l-.8 4 .8 4q.5 2-1 1.5L18 15"/>
                    <circle cx="12" cy="12" r="6.5"/>
                  </g>
                </svg>
              </span>
              <span :title="t('calc.fineTune.summary.shardsRemaining')">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d="M14.7 2.5C16.2 10.3 16.4 10.6 23 13c-6.6 2.1-7 2.8-8.3 10.4C13 15.9 12.4 15 6.3 13c6.1-2 6.7-2.8 8.4-10.5ZM5.4.5C6.2 4.2 6.3 4.6 10 6c-3.7 1.2-3.8 1.7-4.6 5.4C4.5 7.7 4.4 7.2.7 6 4.4 4.6 4.5 4.2 5.4.5ZM4.3 15q.7 3.3 3.6 4-2.9.8-3.6 4-.8-3.2-3.6-4 2.8-.7 3.6-4Z"/>
                </svg>
              </span>
            </div>
            <button type="button" :title="t('calc.fineTune.raiseReport.maxCandy')"
              :aria-label="t('calc.fineTune.raiseReport.preferCandy') + ' ' + comparison.left.description" @click="emit('tradeoff', 0)">
              <span>{{ t("calc.fineTune.raiseReport.preferCandy") }}</span>
              <strong>{{ comparison.left.candy }}</strong>
              <strong>{{ comparison.left.shards }}</strong>
            </button>
            <div class="fineTuneReport__selectedBalance" :title="comparison.current.description">
              <span>{{ t("calc.fineTune.raiseReport.selected") }}</span>
              <strong>{{ comparison.current.candy }}</strong>
              <strong>{{ comparison.current.shards }}</strong>
            </div>
            <button type="button" :title="t('calc.fineTune.raiseReport.maxShards')"
              :aria-label="t('calc.fineTune.raiseReport.preferShards') + ' ' + comparison.right.description" @click="emit('tradeoff', slider.count - 1)">
              <span>{{ t("calc.fineTune.raiseReport.preferShards") }}</span>
              <strong>{{ comparison.right.candy }}</strong>
              <strong>{{ comparison.right.shards }}</strong>
            </button>
          </div>
          <div class="fineTuneReport__range">
            <button type="button" :disabled="slider.index === 0" :aria-label="t('calc.fineTune.raiseReport.keepMoreCandy')"
              @click="emit('tradeoff', slider.index - 1)">
              <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18"><path d="m12.5 5-5 5 5 5"/></svg>
            </button>
            <input type="range" min="0" :max="slider.count - 1" step="1" :value="slider.index"
              :aria-label="t('calc.fineTune.raiseReport.tradeoff')" :aria-valuetext="positionText + '  ' + comparison.current.description"
              @input="onSlide">
            <button type="button" :disabled="slider.index === slider.count - 1" :aria-label="t('calc.fineTune.raiseReport.keepMoreShards')"
              @click="emit('tradeoff', slider.index + 1)">
              <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18"><path d="m7.5 5 5 5-5 5"/></svg>
            </button>
          </div>
        </div>
        <!-- スマホ幅ではあとEXPを到達Lvのチップに移し、名前も含めて1行に収める。 -->
        <div v-if="rows.length > 0" class="fineTuneReport__table" role="table" :aria-labelledby="titleId">
          <div class="fineTuneReport__head" role="row">
            <span class="fineTuneReport__h fineTuneReport__h--name" role="columnheader">{{ t("calc.fineTune.col.pokemon") }}</span>
            <span v-for="col in columns" :key="col.key" class="fineTuneReport__h" role="columnheader" :data-item="col.key">{{ col.label }}</span>
          </div>
          <div
            v-for="row in rows"
            :key="row.rowId"
            class="fineTuneReport__row"
            :class="{ 'fineTuneReport__row--raised': row.reach === 'better' }"
            role="row"
            data-testid="fine-tune-raise-report-row"
            :data-row-id="row.rowId"
            :data-level="row.level.dir"
            :data-reach="row.reach"
          >
            <span class="fineTuneReport__name" role="rowheader" :title="row.name">{{ row.name }}</span>
            <span
              class="fineTuneReport__cell"
              role="cell"
              data-testid="fine-tune-raise-report-item"
              data-item="level"
              :data-changed="String(row.level.dir !== 'same')"
            >
              <component :is="compact ? 'button' : 'span'" v-bind="compact ? levelButton(row) : {}">
                <template v-if="row.level.dir !== 'same'">
                  <span class="fineTuneReport__before">{{ row.level.before }}</span><span class="fineTuneReport__arrow"> → </span><span class="fineTuneReport__after" :class="{ 'fineTuneReport__after--down': row.level.dir === 'down' }">{{ row.level.after }}</span>
                </template>
                <span v-else class="fineTuneReport__same">{{ row.level.after }}</span>
              </component>
            </span>
            <!-- あとEXP（次のLvまで。操作パネルの「到達Lv 63（あとEXP 358）」と同じ）。後の値の色は到達点の向きで決める。
                 到達Lvが変わった行は後の値だけ（違うLvのあとEXPどうしは比べられない）。Lvが同じ行だけ「前 → 後」 -->
            <span
              class="fineTuneReport__cell"
              role="cell"
              data-testid="fine-tune-raise-report-item"
              data-item="expLeft"
              :data-changed="String(row.expLeft.changed)"
            >
              <template v-if="row.expLeft.changed">
                <template v-if="row.level.dir === 'same'"><span class="fineTuneReport__before">{{ row.expLeft.before }}</span><span class="fineTuneReport__arrow"> → </span></template><span class="fineTuneReport__after" :class="{ 'fineTuneReport__after--down': row.reach === 'worse', 'fineTuneReport__after--same': row.reach === 'same' }">{{ row.expLeft.after }}</span>
              </template>
              <span v-else-if="row.expLeft.after !== null" class="fineTuneReport__same">{{ row.expLeft.after }}</span>
              <span v-else class="fineTuneReport__srOnly">{{ t("calc.fineTune.raiseReport.unchanged") }}</span>
            </span>
            <span
              v-for="cell in row.deltas"
              :key="cell.key"
              class="fineTuneReport__cell fineTuneReport__delta"
              role="cell"
              data-testid="fine-tune-raise-report-item"
              :data-item="cell.key"
              :data-changed="String(cell.text !== null)"
            >
              <template v-if="cell.text !== null"><span class="fineTuneReport__sign">{{ cell.text[0] }}</span>{{ cell.text.slice(1) }}</template>
              <span v-else class="fineTuneReport__srOnly">{{ t("calc.fineTune.raiseReport.unchanged") }}</span>
            </span>
          </div>
        </div>
        <!-- 前の値・後の値・増減の札は、行をまたいで同じ幅の欄に右寄せし、→ と数字の桁を縦にそろえる（`remainingWidths`） -->
        <div v-if="remaining.length > 0" class="fineTuneReport__remaining" :style="remainingWidths" data-testid="fine-tune-raise-report-remaining">
          <p v-for="item in remaining" :key="item.key" class="fineTuneReport__rem" data-testid="fine-tune-raise-report-remaining-item" :data-item="item.key">
            <span class="fineTuneReport__remK">{{ item.label }}</span>
            <span class="fineTuneReport__remV">
              <span class="fineTuneReport__before fineTuneReport__remB">{{ item.before }}</span><span class="fineTuneReport__arrow"> → </span><span class="fineTuneReport__remAfter">{{ item.after }}</span><span class="fineTuneReport__remD" :title="item.deltaTitle"><template v-if="item.delta"><span class="fineTuneReport__sign">{{ item.delta[0] }}</span>{{ item.delta.slice(1) }}</template></span>
            </span>
          </p>
          <p v-if="report.carryover" class="fineTuneReport__carryoverNote">{{ t("calc.candy.carryoverNote") }}</p>
        </div>
      </div>
      <Teleport to="body">
        <div v-if="expHint" :id="hintId" ref="hintRef" class="fineTuneReport__expHint" role="tooltip"
          :style="{ left: expHint.left + 'px', top: expHint.top + 'px' }" @click="closeHint">
          <div>{{ expHint.name }}</div>
          <strong>{{ expHint.text }}</strong>
        </div>
      </Teleport>
      <!-- OK のときだけ選択中の結果を下書きに残す -->
      <div class="fineTuneReport__actions">
        <button
          class="btn fineTuneReport__cancel"
          type="button"
          data-testid="fine-tune-raise-report-cancel"
          @click="emit('cancel')"
        >{{ t("calc.fineTune.raiseReport.cancel") }}</button>
        <button
          ref="okRef"
          class="btn btn--primary fineTuneReport__ok"
          type="button"
          data-testid="fine-tune-raise-report-ok"
          @click="emit('close')"
        >{{ t("calc.fineTune.raiseReport.ok") }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { raiseHeadline, type BeforeAfter, type RaiseOption } from "../domain/fine-tune/raise";
import { universalValue } from "../domain/fine-tune/candyTradeoffs";
import { maxLevel } from "../domain/pokesleep/tables";
import type { UniversalCandyStock } from "../domain/level-planner/types";
import { useFocusTrap } from "../composables/useFocusTrap";
import { placeNearAnchor } from "../utils/anchoredPlacement";
import { createOverlayClickGuard, deltaText, SPARKLE_PATH } from "../utils/fineTuneView";

/**
 * 「最適化」で伸びたときの小窓。見出しは「〇〇の到達Lvが上がりました」（ほかにも上がった行があれば「〇〇など」）、
 * Lvの上がった行が無ければ「〇〇の経験値が増えました」（`raiseHeadline`）。
 * 変わった行（スライダーでは全員）ごとに、到達Lv・あとEXP（それぞれの列に前 → 後）と、伸ばす前からのアメブ・アメ合計・かけらの増減を
 * 表の形（列の見出しは1回、どの行も同じ列）で出し、最後にアメブ残り・かけら残り・万能アメ残りの前 → 後と増減を出す。
 * 減った行が出した側、増えた行が受け取った側（誰の分が誰へ回ったかは、ソルバーが上から順に配るので決まらない）。
 * 増減の数字に良し悪しの色は付けない（かけらの増は費用、アメブの減は出した側で、行によって良し悪しが逆になる）。
 * 色を付けるのは到達点（到達Lv・あとEXP）が変わったところだけで、到達点が良くなった行には下地を敷く。
 * アメ節約・かけら節約で結果が違うときは、上にタブを出す（`options` が2つ）。選ぶと親が下書きをその結果に替える。
 * かけら節約は親が裏で求める。その間（`pending`）は押せない「計算中」のタブを出す。
 * OK は結果を残す。キャンセル・枠外クリック・Escape は最適化前の下書きへ戻す（親）。
 */
const props = defineProps<{
  /** 伸ばした結果の通り（結果が同じなら1つ） */
  options: readonly RaiseOption[];
  /** 下書きに入っている通り */
  selected: number;
  /** 残りの節約するもの（かけら節約）を裏で求めている間 */
  pending: boolean;
  fmt: (n: number) => string;
}>();

const emit = defineEmits<{
  (e: "select", index: number): void;
  (e: "tradeoff", index: number): void;
  (e: "close"): void;
  (e: "cancel"): void;
}>();

const { t } = useI18n();
const overlay = createOverlayClickGuard(() => expHint.value ? closeHint() : emit("cancel"));
const id = useId();
const titleId = `${id}-title`;
const tabId = `${id}-tab`;
const panelId = `${id}-panel`;
const hintId = `${id}-exp-hint`;
const rootRef = ref<HTMLElement | null>(null);
const okRef = ref<HTMLButtonElement | null>(null);
useFocusTrap(rootRef, { initialFocus: () => okRef.value });

/** タブを出すか（通りが2つ、またはかけら節約を求めている間） */
const tabbed = computed(() => props.options.length > 1 || props.pending);

const report = computed(() => (props.options[props.selected] ?? props.options[0]!).report);
const wideScreen = window.matchMedia("(min-width: 680px)");
const compact = ref(!wideScreen.matches);
const hintRef = ref<HTMLElement | null>(null);
const expHint = ref<{
  rowId: string; name: string; text: string; left: number; top: number;
  anchor: HTMLElement; anchorTop: number;
} | null>(null);
function closeHint() {
  expHint.value = null;
}
function onHintScroll() {
  // タップ直前の自動スクロールの通知が遅れて届くことがある。表示後に位置が変わったときだけ閉じる。
  const hint = expHint.value;
  if (hint && hint.anchor.getBoundingClientRect().top !== hint.anchorTop) closeHint();
}
function onHintEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || !expHint.value) return;
  event.stopPropagation();
  closeHint();
}
function onResize() {
  compact.value = !wideScreen.matches;
  closeHint();
}
onMounted(() => {
  window.addEventListener("resize", onResize);
  // タップでボタンにフォーカスが残らなくても、親の window でのキャンセルより先にチップを閉じる。
  document.addEventListener("keydown", onHintEscape);
});
onUnmounted(() => {
  window.removeEventListener("resize", onResize);
  document.removeEventListener("keydown", onHintEscape);
});
watch([report, tabbed], closeHint);
const slider = computed(() => props.options[props.selected]?.tradeoff);
const positionText = computed(() => slider.value ? `${props.fmt(slider.value.index + 1)} / ${props.fmt(slider.value.count)}` : "");
// 探索済みの候補から両端と選択中の残数だけを読む。端の配分を適用し直す必要はない。
const comparison = computed(() => {
  const plan = slider.value;
  if (!plan) return null;
  const balanceAt = (index: number) => {
    const balance = plan.balances[index]!;
    const candy = props.fmt(universalValue(balance.universal));
    const equivalent = t("calc.fineTune.raiseReport.candyEquivalent", { count: candy });
    const shards = props.fmt(balance.shards);
    const description = `${t("calc.fineTune.raiseReport.universalEquivalent")} ${equivalent}  ${t("calc.fineTune.summary.shardsRemaining")} ${shards}`;
    return { candy, shards, description };
  };
  return { left: balanceAt(0), current: balanceAt(plan.index), right: balanceAt(plan.count - 1) };
});

function onSlide(event: Event) {
  emit("tradeoff", Number((event.target as HTMLInputElement).value));
}

function savingLabel(option: RaiseOption): string {
  return option.savings[0] === "shards" ? t("calc.fineTune.raiseReport.savingShards") : t("calc.fineTune.raiseReport.savingCandy");
}

/** タブの ← → で隣の通りを選び、フォーカスも移す（タブの並びの決まり） */
function onTabKeydown(event: KeyboardEvent): void {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const count = props.options.length;
  const next = (props.selected + (event.key === "ArrowRight" ? 1 : count - 1)) % count;
  emit("select", next);
  document.getElementById(`${tabId}-${next}`)?.focus();
}

const title = computed(() => {
  if (slider.value) return t("calc.fineTune.raiseReport.balances");
  if (report.value.timedOut && report.value.rows.length === 0) return t("calc.fineTune.raiseReport.timeLimitReached");
  if (report.value.outsideGate) return t("calc.fineTune.raiseReport.outsideGate");
  const universal = report.value.universalRemaining;
  if (!report.value.rows.length && universalValue(universal.after) > universalValue(universal.before)) {
    return t("calc.fineTune.raiseReport.savedUniversal");
  }
  if (report.value.rows.length === 0) return t("calc.fineTune.raiseReport.noSavings");
  if (report.value.unchangedResource === "candy") return t("calc.fineTune.raiseReport.sameCandy");
  if (report.value.unchangedResource === "shards") return t("calc.fineTune.raiseReport.sameShards");
  const headline = raiseHeadline(report.value);
  if (headline.kind === "levelUp") {
    return t(headline.others ? "calc.fineTune.raiseReport.levelUpMany" : "calc.fineTune.raiseReport.levelUp", { name: headline.title });
  }
  if (headline.kind === "expGained") return t("calc.fineTune.raiseReport.expGained", { name: headline.title });
  return t("calc.fineTune.raiseReport.adjusted");
});

type DeltaKey = "boost" | "candy" | "shards";

/** 到達Lv・あとEXP と、そのあとに並ぶ増減の列（見出しは本体の表と同じ呼び名） */
const columns = computed(() => [
  { key: "level", label: t("calc.fineTune.raiseReport.level") },
  { key: "expLeft", label: t("calc.fineTune.raiseReport.expLeft") },
  { key: "boost", label: t("calc.fineTune.col.boost") },
  { key: "candy", label: t("calc.fineTune.col.candyTotal") },
  { key: "shards", label: t("calc.fineTune.raiseReport.shards") },
]);

/** あとEXP の前 → 後。片方だけ無い（Lv70）ときは「—」、前後とも無ければ空欄。 */
function expLeftView(v: BeforeAfter<number | null>): { before: string; after: string | null; changed: boolean } {
  const text = (n: number | null) => (n === null ? "—" : props.fmt(n));
  return { before: text(v.before), after: v.after === null && v.before === null ? null : text(v.after), changed: v.before !== v.after };
}

/** 増減（変わっていなければ null） */
function delta(v: BeforeAfter<number>): string | null {
  return deltaText(v.before, v.after, props.fmt);
}

// スライダーを動かしても同じ位置で各行を見比べられるようにする。
const displayedRows = computed(() => slider.value ? report.value.allRows : report.value.rows);
const rows = computed(() => displayedRows.value.map((change) => {
  const { before, after } = change.level;
  const dir = after > before ? "up" : after < before ? "down" : "same";
  const deltas: { key: DeltaKey; text: string | null }[] = [
    { key: "boost", text: delta(change.boost) },
    { key: "candy", text: delta(change.candy) },
    { key: "shards", text: delta(change.shards) },
  ];
  return { rowId: change.rowId, name: change.title, level: { before, after, dir }, expLeft: expLeftView(change.expLeft), reach: change.reach, deltas };
}));

/** スマホ幅の到達Lv。Lvが変わったときはPCの列と同じく後のあとEXPだけを出す。 */
function levelButton(row: (typeof rows.value)[number]) {
  const { rowId, name, level, expLeft } = row;
  const expanded = expHint.value?.rowId === rowId;
  const value = level.dir === "same" && expLeft.changed ? `${expLeft.before} → ${expLeft.after}` : expLeft.after;
  const text = level.after >= maxLevel ? t("calc.fineTune.exclusion.maxLevel") : `${t("calc.fineTune.raiseReport.expLeft")} ${value ?? "—"}`;
  const reached = level.dir === "same" ? level.after : `${level.before} → ${level.after}`;
  return {
    type: "button",
    class: "fineTuneReport__levelButton",
    "aria-expanded": expanded,
    "aria-describedby": expanded ? hintId : undefined,
    "aria-label": `${name} ${t("calc.fineTune.reach", { level: reached })} ${t("calc.fineTune.raiseReport.expLeft")}`,
    async onClick(event: MouseEvent) {
      event.stopPropagation();
      if (expanded) return closeHint();
      const anchor = event.currentTarget as HTMLElement;
      expHint.value = { rowId, name, text, left: 0, top: 0, anchor, anchorTop: anchor.getBoundingClientRect().top };
      await nextTick();
      if (hintRef.value && expHint.value?.rowId === rowId) {
        Object.assign(expHint.value, placeNearAnchor(anchor, hintRef.value));
      }
    },
  };
}

/** 万能アメの S・M・L の個数（在庫の欄と同じ並び） */
function universalText(v: UniversalCandyStock): string {
  return `S${props.fmt(v.s)} M${props.fmt(v.m)} L${props.fmt(v.l)}`;
}

/**
 * アメブ残り・かけら残り・万能アメ残り・全員のアメ合計（変わったものだけ）。上部のサマリーと同じ数字が出るよう、前 → 後も添える。
 * 万能アメは全員で分け合う在庫なので、行ごとではなく残りの合計で出し、増減の札にはアメ換算の差を出す。
 * アメ合計は、アメ節約とかけら節約のタブを見比べるのに使う
 */
type RemainingItem = {
  key: string;
  label: string;
  before: string;
  after: string;
  delta: string;
  deltaTitle?: string;
};

const remaining = computed(() => {
  const items: RemainingItem[] = [];
  const push = (key: string, label: string, value: BeforeAfter<number>) => {
    const delta = deltaText(value.before, value.after, props.fmt);
    // 配分を動かす間は集計の行数を固定する。余り最小では同値でも両タブを比較できるようにする。
    if (slider.value || delta !== null || key === "surplus" || key === "carryover" || ((report.value.surplus || report.value.rows.length === 0) && (key === "candyUsed" || key === "shardsRemaining"))) {
      items.push({ key, label, before: props.fmt(value.before), after: props.fmt(value.after), delta: delta ?? "" });
    }
  };
  push("boostRemaining", t("calc.fineTune.summary.boostRemaining"), report.value.boostRemaining);
  push("shardsRemaining", t("calc.fineTune.summary.shardsRemaining"), report.value.shardsRemaining);
  const universal = report.value.universalRemaining;
  if (slider.value || universal.before.s !== universal.after.s || universal.before.m !== universal.after.m || universal.before.l !== universal.after.l) {
    const universalDelta = deltaText(universalValue(universal.before), universalValue(universal.after), props.fmt) ?? "";
    items.push({
      key: "universalRemaining",
      label: t("calc.fineTune.raiseReport.universalRemaining"),
      before: universalText(universal.before),
      after: universalText(universal.after),
      delta: universalDelta,
      deltaTitle: universalDelta
        ? `${t("calc.fineTune.raiseReport.universalEquivalent")} ${t("calc.fineTune.raiseReport.candyEquivalent", { count: universalDelta })}`
        : undefined,
    });
  }
  push("candyUsed", t("calc.fineTune.raiseReport.candyUsed"), report.value.candyUsed);
  if (report.value.surplus) push("surplus", t("calc.fineTune.raiseReport.surplus"), report.value.surplus);
  if (report.value.carryover) push("carryover", t("calc.candy.carryover"), report.value.carryover);
  return items;
});

// かけら・万能アメの桁数で集計の折り返しが変わらないようにする。
// 候補一覧と最適化前の値は共通なので、配分を動かすたびに数え直さない。
const balances = computed(() => slider.value?.balances);
const shardsBefore = computed(() => report.value.shardsRemaining.before);
const universalBefore = computed(() => universalValue(report.value.universalRemaining.before));
const balanceWidths = computed(() => {
  let shards = 0;
  let universal = 0;
  let delta = 0;
  for (const balance of balances.value ?? []) {
    shards = Math.max(shards, props.fmt(balance.shards).length);
    universal = Math.max(universal, universalText(balance.universal).length);
    delta = Math.max(
      delta,
      deltaText(shardsBefore.value, balance.shards, props.fmt)?.length ?? 0,
      deltaText(universalBefore.value, universalValue(balance.universal), props.fmt)?.length ?? 0,
    );
  }
  return { after: Math.max(universal, shards), delta };
});

/**
 * 残りの段の欄の幅（文字数。CSS で `ch` に直す）。どの行も、前の値・後の値・増減の札をいちばん長い行の幅にそろえる。
 * 幅は CSS で最小幅でなく決まった幅にし、1文字ぶん余らせる。字体によっては数字が等幅（`tabular-nums`）にならず、
 * 中身で欄が広がると行ごとに端がずれるため
 */
const remainingWidths = computed(() => {
  const longest = (pick: (item: RemainingItem) => string) => Math.max(0, ...remaining.value.map((item) => pick(item).length));
  return {
    "--rem-before": String(longest((item) => item.before)),
    "--rem-after": String(Math.max(balanceWidths.value.after, longest((item) => item.after))),
    "--rem-delta": String(Math.max(balanceWidths.value.delta, longest((item) => item.delta))),
  };
});
</script>
