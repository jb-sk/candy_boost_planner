<template>
  <section id="neo-calc" class="panel panel--calc" data-scroll-anchor="panel:calc">
    <div class="panel__head">
      <h2 class="panel__title">{{ t("calc.title") }}</h2>
    </div>

    <div class="calcSticky">
      <div class="calcSticky__summary" data-testid="calc-sticky-summary" @click="stickyExpanded = !stickyExpanded">
        <button
          type="button"
          class="calcSticky__toggle"
          :class="{ 'calcSticky__toggle--expanded': stickyExpanded }"
          :aria-expanded="stickyExpanded"
          :aria-label="t(stickyExpanded ? 'calc.summaryCollapse' : 'calc.summaryExpand')"
          @click.stop="stickyExpanded = !stickyExpanded"
        ></button>
        <div ref="summaryBodyRef" class="calcSticky__summaryBody" :aria-busy="calc.planResultPending.value ? 'true' : undefined">
          <button v-if="showNoStockWarning" type="button" class="calcSticky__noStock" data-testid="calc-no-stock-warning" @click.stop="$emit('open-settings')">{{ t("calc.export.noStockWarning") }}</button>
          <span
            v-if="calc.boostKind.value !== 'none'"
            class="calcSumInline calcSumInline--boostTotal"
            :class="{
              'calcSumInline--boostTotalMini': calc.boostKind.value === 'mini',
              'calcSumInline--danger': calc.boostCandyOver.value > 0,
            }"
          >
            <span class="calcSumInline__k">{{ t("calc.summaryLabels.boostTotal") }}</span>
            <span class="calcSumInline__v">{{ calc.planResult.value ? calc.fmtNum(calc.totalBoostCandyUsed.value) : '-' }}</span>
          </span>
          <span
            v-if="calc.boostKind.value !== 'none' && calc.rowsView.value.length > 0 && (!calc.planResult.value || calc.boostCandyUnused.value > 0)"
            class="calcSumInline calcSumInline--unused"
            :class="{ 'calcSumInline--danger': calc.planResult.value && calc.boostCandyUnused.value > 0 }"
          >
            <span class="calcSumInline__k">{{ t("calc.summaryLabels.boostUnused") }}</span>
            <span class="calcSumInline__v">{{ calc.planResult.value ? calc.fmtNum(calc.boostCandyUnused.value) : '-' }}</span>
          </span>
          <!--
            指定したのに枠が回らなかったアメブの合計（行ごとの不足の総和）。
            boostCandyOver は「実使用 − 上限」でソルバーが必ず上限内に収めるため常に0以下になり、
            全体で枠が足りない状態を表現できない。超過時だけ出す。
          -->
          <span
            v-if="calc.boostKind.value !== 'none' && calc.boostCandyShortageTotal.value > 0"
            class="calcSumInline calcSumInline--boostShortage calcSumInline--danger"
          >
            <span class="calcSumInline__k">{{ t("calc.summaryLabels.boostShortage") }}</span>
            <span class="calcSumInline__v">{{ calc.fmtNum(calc.boostCandyShortageTotal.value) }}</span>
          </span>
          <span class="calcSumInline calcSumInline--shards" :class="{ 'calcSumInline--danger': calc.shardsOver.value > 0 }">
            <span class="calcSumInline__k">{{ t("calc.summaryLabels.shardsTotal") }}</span>
            <span class="calcSumInline__v">{{ calc.planResult.value ? calc.fmtNum(calc.totalShardsUsed.value) : '-' }}</span>
          </span>
          <template v-if="calc.rowsView.value.length > 0">
            <span class="calcSumInline calcSumInline--candy calcSumInline--candyS" :class="{ 'calcSumInline--danger': calc.planResult.value && calc.universalCandyNeeded.value.s > candyStore.universalCandy.value.s }">
              <span class="calcSumInline__k">{{ t("calc.candy.universalSummaryS") }}</span>
              <span class="calcSumInline__v">{{ calc.planResult.value ? calc.universalCandyNeeded.value.s : '-' }}/{{ candyStore.universalCandy.value.s }}</span>
            </span>
            <span class="calcSumInline calcSumInline--candy calcSumInline--candyM" :class="{ 'calcSumInline--danger': calc.planResult.value && calc.universalCandyNeeded.value.m > candyStore.universalCandy.value.m }">
              <span class="calcSumInline__k">M</span>
              <span class="calcSumInline__v">{{ calc.planResult.value ? calc.universalCandyNeeded.value.m : '-' }}/{{ candyStore.universalCandy.value.m }}</span>
            </span>
            <span class="calcSumInline calcSumInline--candy calcSumInline--candyL" :class="{ 'calcSumInline--danger': calc.planResult.value && calc.universalCandyNeeded.value.l > candyStore.universalCandy.value.l }">
              <span class="calcSumInline__k">L</span>
              <span class="calcSumInline__v">{{ calc.planResult.value ? calc.universalCandyNeeded.value.l : '-' }}/{{ candyStore.universalCandy.value.l }}</span>
            </span>
          </template>
        </div>
      </div>
      <div
        v-if="stickyExpanded"
        class="calcSum calcSum--bar calcSum--sparkle"
        :class="{
          'calcSum--danger': calc.shardsOver.value > 0 || calc.boostCandyOver.value > 0,
          'calcSum--muted': calc.shardsCap.value <= 0,
        }"
      >
        <div class="calcBarBlock calcBarBlock--candy" data-testid="calc-boost-candy-block" v-if="calc.boostKind.value !== 'none'" :class="{ 'calcBarBlock--danger': calc.boostCandyOver.value > 0 }">
          <div class="calcSum__head">
            <div class="calcSum__k">
              <span class="calcSum__kText">
                {{ t("calc.boostCandyUsage", { pct: calc.boostCandyUsagePctRounded.value }) }}
                <span v-if="calc.showBoostCandyFire.value" aria-hidden="true"> 🔥</span>
              </span>
              <span v-if="calc.boostCandyOver.value > 0" class="calcSum__overVal"> (+{{ calc.fmtNum(calc.boostCandyOver.value) }})</span>
            </div>
            <span v-if="calc.activeRowId.value && calc.activeRowBoostCandyUsed.value > 0" class="calcSum__selectedVal">{{ t("calc.selectedUsage", { pct: calc.activeRowBoostCandyUsagePct.value }) }}</span>
            <div class="calcSum__k calcSum__k--right">
              {{ t("calc.cap", { cap: calc.fmtNum(calc.boostCandyCap.value) }) }}
            </div>
          </div>
          <div
            class="calcBar"
            data-testid="calc-boost-candy-bar"
            role="progressbar"
            :aria-valuenow="Math.max(0, calc.totalBoostCandyUsed.value)"
            aria-valuemin="0"
            :aria-valuemax="Math.max(1, calc.boostCandyCap.value)"
            :aria-label="t('calc.boostCandyUsageAria', { pct: calc.boostCandyUsagePctRounded.value, cap: calc.fmtNum(calc.boostCandyCap.value) })"
          >
            <div class="calcBar__track">
              <!-- 選択中ポケモン分 -->
              <div class="calcBar__fill calcBar__fill--candy calcBar__fill--active" :style="{ width: `${calc.activeRowBoostCandyFillPct.value}%` }"></div>
              <!-- 他ポケモン分 -->
              <div class="calcBar__fill calcBar__fill--candy calcBar__fill--others" :style="{ width: `${calc.otherRowsBoostCandyFillPct.value}%` }"></div>
              <!-- 超過分 -->
              <div
                v-if="calc.boostCandyOver.value > 0 && calc.boostCandyCap.value > 0"
                class="calcBar__over"
                :style="{ width: `${calc.boostCandyOverPctForBar.value}%` }"
              ></div>
            </div>
          </div>
        </div>

        <div class="calcBarBlock calcBarBlock--shards" data-testid="calc-shards-block">
          <div class="calcSum__head">
            <div class="calcSum__k">
              <span class="calcSum__kText">
                {{
                  calc.shardsCap.value > 0
                    ? t("calc.shardsUsage", { pct: calc.shardsUsagePctRounded.value })
                    : t("calc.shardsUsageDash")
                }}
                <span v-if="calc.showShardsFire.value" aria-hidden="true"> 🔥</span>
              </span>
              <span v-if="calc.shardsOver.value > 0" class="calcSum__overVal"> (+{{ calc.fmtNum(calc.shardsOver.value) }})</span>
            </div>
            <span v-if="calc.activeRowId.value && calc.activeRowShardsUsed.value > 0" class="calcSum__selectedVal">{{ t("calc.selectedUsage", { pct: calc.activeRowShardsUsagePct.value }) }}</span>
            <div class="calcSum__k calcSum__k--right">
              {{ calc.shardsCap.value > 0 ? t("calc.cap", { cap: calc.fmtNum(calc.shardsCap.value) }) : t("calc.capUnset") }}
            </div>
          </div>
          <div
            class="calcBar"
            data-testid="calc-shards-bar"
            role="progressbar"
            :aria-valuenow="Math.max(0, calc.totalShardsUsed.value)"
            aria-valuemin="0"
            :aria-valuemax="Math.max(1, calc.shardsCap.value)"
            :aria-label="
              calc.shardsCap.value > 0
                ? t('calc.shardsUsageAria', { pct: calc.shardsUsagePctRounded.value, cap: calc.fmtNum(calc.shardsCap.value) })
                : t('calc.shardsCapUnsetAria')
            "
          >
            <div class="calcBar__track">
              <!-- 選択中ポケモン分 -->
              <div class="calcBar__fill calcBar__fill--active" :style="{ width: `${calc.activeRowShardsFillPct.value}%` }"></div>
              <!-- 他ポケモン分 -->
              <div class="calcBar__fill calcBar__fill--others" :style="{ width: `${calc.otherRowsShardsFillPct.value}%` }"></div>
              <!-- 超過分 -->
              <div
                v-if="calc.shardsOver.value > 0 && calc.shardsCap.value > 0"
                class="calcBar__over"
                :style="{ width: `${calc.shardsOverPctForBar.value}%` }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- FLIP が書く margin-bottom は並びに影響しないので、古い端末の gap の補正に付け直させない -->
    <div ref="calcFollowingRef" class="calcFollowing" data-testid="calc-following" data-flex-gap-ignore-style>
    <div class="calcActions" :class="{ 'calcActions--withOptimize': canFineTune && calc.boostKind.value !== 'none' }" data-testid="calc-actions">
      <button class="btn btn--primary calcActions__settings" data-testid="settings-open-button-desktop" data-onboarding="settings" type="button" @click="$emit('open-settings')" :title="t('common.settings')">
        {{ t("common.settingsShort") }}
      </button>
      <button class="btn btn--primary" data-testid="calc-export-button" type="button" @click="calc.openExport()" :disabled="!calc.rowsView.value.length || calc.planResultPending.value || !calc.planResult.value" :title="t('calc.export.open')">
        {{ t("calc.export.openShort") }}
      </button>
      <!-- 補助の操作は小さく薄いボタンにまとめ、設定・育成プランより目立たせない。
           スロットへの操作（コピー・ペースト・クリア）は選択中のスロットタブのメニュー（SlotTabMenu）に置く。 -->
      <div class="calcActions__group calcActions__tools">
        <!-- 全体を見ながらアメブ・目標Lv・順番を試すモーダルの入口。対象にできる行が1行以上のときだけ出す。
             アメブなしの種別でも出す（目標Lv・並べ替えは動かせる） -->
        <button
          v-if="canFineTune"
          class="btn btn--soft calcActions__fineTune"
          data-testid="fine-tune-open-button"
          type="button"
          @click="$emit('open-fine-tune')"
          :title="t('calc.fineTune.openTitle')"
        >
          <span>{{ t("calc.fineTune.open") }}</span>
          <template v-if="calc.boostKind.value !== 'none'">
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path :d="SPARKLE_PATH" fill="currentColor"/></svg>
            <span>{{ t("calc.fineTune.raise") }}</span>
          </template>
        </button>
        <!-- 並べ替え・上位削除のあと「最初から考え直す」ための入口。
             アメブなしの種別では配るものが無いので出さない。 -->
        <button
          v-if="calc.boostKind.value !== 'none'"
          class="btn btn--soft"
          data-testid="calc-reassign-boost-button"
          type="button"
          @click="calc.resetAllBoostCandy()"
          :disabled="!calc.rowsView.value.length"
          :title="t('calc.reassignBoostTitle')"
        >
          {{ t("calc.reassignBoost") }}
        </button>
      </div>
      <!-- ?perf=1 限定のデバッグ用ボタン。通常の操作と混ざらないよう改行して下の行にまとめる。 -->
      <div v-if="calc.debugExportEnabled || calc.debugNowEnabled" class="calcActions__debug" data-testid="calc-debug-actions">
        <button v-if="calc.debugExportEnabled" class="btn btn--ghost" data-testid="calc-debug-export-button" type="button" @click="copyDebugExport()" :disabled="!calc.rowsView.value.length || calc.planResultPending.value || (!calc.planResult.value && calc.pokemonResultByRowId.value.size === 0)" title="検算用TSVをコピー">
          検算TSV
        </button>
        <span v-if="debugExportStatus" class="calcActions__status" data-testid="calc-debug-export-status">{{ debugExportStatus }}</span>
        <!-- ?perf=1 限定。睡眠EXPボーナスは日で変わるので、満月日やイベント期間へ
             時計を進めて内訳を確かめるためのデバッグ用。未設定＝現在日時。
             入力欄は見せず、ボタンの上に透明で重ねてタップを受けさせる。 -->
        <div v-if="calc.debugNowEnabled" class="calcActions__group calcActions__debugNow">
          <button
            class="btn btn--ghost"
            data-testid="calc-debug-now-button"
            type="button"
            :title="calc.debugNowText.value ? '現在日時の上書きを解除' : 'デバッグ用に現在日時を上書きする'"
            @click="calc.debugNowText.value = ''"
          >
            {{ calc.debugNowText.value ? "日時解除" : "日時変更" }}
          </button>
          <!-- 未設定のあいだはこの入力欄がボタン全面を覆い、タップがそのままピッカーになる。
               上書き中はボタン（解除）を前に出すため、pointer-events を落とす。 -->
          <input
            ref="debugNowInput"
            class="calcActions__debugNowInput"
            :class="{ 'calcActions__debugNowInput--inert': calc.debugNowText.value }"
            data-testid="calc-debug-now-input"
            type="datetime-local"
            tabindex="-1"
            aria-hidden="true"
            :value="calc.debugNowText.value"
            @click="openDebugNowPicker()"
            @change="calc.debugNowText.value = ($event.target as HTMLInputElement).value"
          />
          <span v-if="calc.debugNowText.value" class="calcActions__status" data-testid="calc-debug-now-value">
            {{ calc.debugNowText.value.replace("T", " ") }}
          </span>
        </div>
      </div>
    </div>

    <div class="calcSlots">
      <div class="slotTabs" data-testid="calc-slot-tabs">
        <template v-for="i in 3" :key="i">
          <!-- 選択中タブ: アメブの種類とスロットへの操作のメニュー -->
          <div
            v-if="calc.activeSlotTab.value === i - 1"
            class="slotTab slotTab--active"
            :class="tabDragClass(i - 1)"
            data-testid="calc-slot-tab-active"
            @pointerdown="onTabPress(i - 1, $event)"
            @touchstart.passive="onTabPress(i - 1, $event)"
            @mousedown="onTabPress(i - 1, $event)"
          >
            <SlotTabMenu
              :boost-kind="calc.boostKind.value"
              :kinds="boostKindOptions"
              :row-count="calc.rowsView.value.length"
              :paste-count="calc.slotClipboardRowCount.value"
              @select-kind="calc.setSlotBoostKind($event)"
              @copy="calc.copySlot()"
              @paste="calc.pasteSlot()"
              @clear="calc.clear()"
            />
          </div>
          <!-- 非選択タブ: テキスト表示 -->
          <button
            v-else
            class="slotTab"
            :class="tabDragClass(i - 1)"
            data-testid="calc-slot-tab"
            @click="!tabDragging && calc.switchToSlot(i - 1)"
            @pointerdown="onTabPress(i - 1, $event)"
            @touchstart.passive="onTabPress(i - 1, $event)"
            @mousedown="onTabPress(i - 1, $event)"
          >
            {{ getSlotBoostKindLabel(i - 1) }}
          </button>
        </template>
      </div>
    </div>

    <!-- コンテンツエリアのラッパー -->
    <div class="calcSlotContainer" :class="{ 'calcSlotContainer--pickerOpen': rowLevelPickerOpen }">
      <div class="calcRows" data-testid="calc-rows" v-if="calc.rowsView.value.length">
      <div
        v-for="(r, rowIdx) in calc.rowsView.value"
        :key="r.id"
        class="calcRow"
        data-testid="calc-row"
        :data-scroll-anchor="`calc-row:${r.id}`"
        :class="{
          'calcRow--active': r.id === calc.activeRowId.value,
          'calcRow--dragOver': r.id === calc.dragOverRowId.value,
          'calcRow--dragging': r.id === calc.dragRowId.value,
          'calcRow--linkBroken': r.linkBroken,
        }"
        @click="calc.activeRowId.value = r.id"
      >
        <div class="calcRow__head">
          <div class="calcRow__headLeft">
            <button
              data-testid="dragHandle"
              class="btn btn--ghost btn--xs calcRow__dragHandle"
              type="button"
              :title="t('calc.row.dragReorder')"
              :aria-label="t('calc.row.dragReorder')"
              @pointerdown="rowDrag.onHandlePress(r.id, $event)"
              @touchstart="rowDrag.onHandlePress(r.id, $event)"
              @mousedown="rowDrag.onHandlePress(r.id, $event)"
              @click.stop
            >
              <svg class="calcRow__dragIcon" aria-hidden="true" viewBox="0 0 16 17" width="14" height="15"><path d="M4.5 5.5L8 2 11.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 11.5L8 15 11.5 11.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <NatureSelect
              class="calcRow__natureSelect"
              compact
              :model-value="r.nature"
              :disabled="r.linkBroken"
              :caption="t('calc.row.natureCaption')"
              :label="t('calc.row.nature')"
              :label-normal="t('calc.row.natureNormal')"
              :label-up="t('calc.row.natureUp')"
              :label-down="t('calc.row.natureDown')"
              @update:model-value="calc.setNature(r.id, $event)"
              @click.stop
            />
            <div class="calcRow__title">{{ r.title }}</div>
          </div>
          <div class="calcRow__headRight">
            <button data-testid="moveUpBtn" class="linkBtn" type="button" @click.stop="calc.moveRowUp(r.id)" :disabled="!calc.canMoveRowUp(r.id)">↑</button>
            <button data-testid="moveDownBtn" class="linkBtn" type="button" @click.stop="calc.moveRowDown(r.id)" :disabled="!calc.canMoveRowDown(r.id)">↓</button>
            <button data-testid="deleteBtn" class="linkBtn linkBtn--danger" type="button" @click.stop="calc.removeRowById(r.id)">{{ t("common.delete") }}</button>
          </div>
        </div>

        <!-- リンク切れの間は出し続ける（トーストはすぐ消えるので使わない） -->
        <p v-if="r.linkBroken" class="calcRow__linkBroken" data-testid="calc-row-link-broken" role="alert">{{ t("calc.linkBroken") }}</p>

        <div class="calcRow__grid" :class="{ 'calcRow__grid--normal': calc.boostKind.value === 'none' }">
          <div class="field field--sm">
            <span class="field__label">{{ t("calc.row.srcLevel") }}</span>
            <LevelPicker
              data-testid="srcLevel"
              @update:open="rowLevelPickerOpen = $event"
              keypad
              :model-value="r.srcLevel"
              @update:model-value="(lv, coalesce) => calc.setSrcLevel(r.id, lv, coalesce)"
              :label="`${t('calc.row.srcLevel')}: Lv${r.srcLevel}`"
              :max="r.dstLevel"
              :disabled="r.linkBroken"
            />
          </div>

          <label class="field field--sm">
            <span class="field__label">{{ t("calc.row.expRemaining") }}</span>
            <input
              data-testid="expRemaining"
              :disabled="r.linkBroken"
              v-keypad="t('calc.row.expRemaining')"
              :value="expRemainingInputValue(r)"
              type="number"
              min="1"
              class="field__input"
              :placeholder="t('calc.row.expRemainingPh')"
              @focus="onExpRemainingFocus(r)"
              @blur="onExpRemainingBlur(r)"
              @input="onExpRemainingDraftInput(r.id, ($event.target as HTMLInputElement).value)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
          </label>

          <div class="field field--sm">
            <span class="field__label">
              {{ t("calc.row.dstLevel") }}
              <!-- あとEXPは行データから同期計算する（§10.10）。planner を待たないので段差が出ない -->
              <span v-if="r.targetExpToNextLevel > 0" style="font-weight:normal; margin-left:4px; opacity:0.8">
                {{ t("calc.row.expLeftNext", { exp: calc.fmtNum(r.targetExpToNextLevel) }) }}
              </span>
            </span>
            <LevelPicker
              data-testid="dstLevel"
              @update:open="rowLevelPickerOpen = $event"
              keypad
              :model-value="r.dstLevel"
              @update:model-value="(lv, coalesce) => calc.setDstLevel(r.id, lv, coalesce)"
              :label="`${t('calc.row.dstLevel')}: Lv${r.dstLevel}`"
              :min="r.srcLevel"
              :max="MAX_LEVEL"
            >
              <!-- ラベル名は現在Lvピッカー（スロット未使用＝既定の label 表示）と形式を揃える -->
              <template #title>
                {{ t("calc.row.dstLevel") }}: Lv{{ r.srcLevel }} → Lv{{ r.dstLevel }}
                <span v-if="rowShortage(r).targetPickerLabel" class="levelPick__shortage">{{ rowShortage(r).targetPickerLabel }}</span>
              </template>
            </LevelPicker>
          </div>
          <label class="field field--sm" v-if="r.pokedexId">
            <span class="field__label">{{ t("calc.row.speciesCandy") }}</span>
            <input
              data-testid="speciesCandy"
              v-keypad="t('calc.row.speciesCandy')"
              type="number"
              min="0"
              class="field__input"
              :value="speciesCandyInputValue(r.pokedexId!)"
              @focus="onSpeciesCandyFocus(r.pokedexId!)"
              @input="onSpeciesCandyDraftInput(r.pokedexId!, ($event.target as HTMLInputElement).value)"
              @blur="onSpeciesCandyBlur(r.pokedexId!)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
          </label>

          <div class="field field--sm" v-if="calc.boostKind.value !== 'none'">
            <span class="field__label">{{ t("calc.row.boostReachLevel") }}</span>
            <LevelPicker
              data-testid="boostReachLevel"
              @update:open="rowLevelPickerOpen = $event"
              keypad
              :model-value="r.ui.boostReachLevel"
              @update:model-value="(lv, coalesce) => calc.setBoostLevel(r.id, lv, coalesce)"
              :label="`${t('calc.row.boostReachLevel')}: Lv${r.ui.boostReachLevel}`"
              :min="r.srcLevel"
              :max="r.ui.boostReachLevelMax"
              :can-exceed-max="r.ui.boostFillToCapAvailable"
              @exceed-max="calc.fillBoostCandyToCap(r.id)"
              :disabled="r.ui.boostInputDisabled"
              :note="r.ui.noCandyHintKey !== null
                ? t(r.ui.noCandyHintKey)
                : boostCapHint(r)"
              :alert="r.ui.boostQuotaViolation === 'reach' ? boostQuotaHint(r) : undefined"
              :class="{
                'levelPick--sleepCapped': r.ui.boostSleepCapped,
                'levelPick--allSleep': r.ui.noCandyHintKey !== null,
                'levelPick--overQuota': r.ui.boostQuotaViolation === 'reach',
              }"
              :title="boostReachWarnings(r).length ? boostReachWarnings(r).join('\n') : undefined"
            >
              <template #title>
                {{ t("calc.row.boostReachLevel") }}: Lv{{ r.srcLevel }} → Lv{{ r.ui.boostReachLevel }}
                <!-- この欄にかかっている制限を、不足ラベルと同じ位置で先に知らせる。
                     詳しい打ち手は下の alert（常時）と note（上限に届いたときだけ）。
                     **マークは1つだけ出す。** 制限が2つ重なったときに ⚠️ が並ぶと誤字に見える。 -->
                <span
                  v-if="boostReachWarnings(r).length"
                  class="levelPick__capWarn"
                  data-testid="level-picker-warn"
                  :title="boostReachWarnings(r).join('\n')"
                >⚠️</span>
                <span v-if="rowShortage(r).boostPickerLabel" class="levelPick__shortage">{{ rowShortage(r).boostPickerLabel }}</span>
              </template>
            </LevelPicker>
          </div>
          <div class="field field--sm" v-if="calc.boostKind.value !== 'none'">
            <div class="field__labelRow">
              <span class="field__label">{{ t("calc.row.boostCandyCount") }}</span>
              <!-- 中の案内に警告があるときは赤枠にして、開く前に気づけるようにする（睡眠の頭打ちは除く）。 -->
              <button
                data-testid="hintBtn"
                type="button"
                class="hintIcon"
                :class="{ 'hintIcon--warn': boostCandyHintRedRowIds.has(r.id) }"
                :aria-label="t(boostCandyHintWarningRowIds.has(r.id) ? 'calc.row.boostCandyHintWarnLabel' : 'calc.row.boostCandyHintLabel')"
                @click.stop.prevent="showHint($event, r)"
              >?</button>
              <button
                data-testid="boostCandyReset"
                type="button"
                class="hintIcon hintIcon--reset"
                style="margin-left: 4px;"
                :aria-label="t('calc.row.boostCandyCountReset')"
                :title="t('calc.row.boostCandyCountReset')"
                :disabled="r.ui.noCandyHintKey !== null"
                @click.stop.prevent="calc.resetRowBoostCandy(r.id)"
              ><svg class="hintIcon__resetSvg" style="pointer-events: none;" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v4h4"/><path d="M3 7a5.5 5.5 0 1 1 1 4"/></svg></button>
            </div>
            <!--
              アメブ上限を超えた個数はそのまま残す（「目標まで」行を理論値として使うため）。
              使えない分は到達可能行で通常アメに置き換わるので、入力欄でも超過を示し、
              隣の ? から上限を変更できることへ誘導する。
            -->
            <!--
              睡眠EXPだけで目標に届く行は入力させない（アメブ目標Lvと同じ扱い）。
              上限0の欄を編集可能にすると、何を打っても「明示的に0個」が確定してしまう。
              上限が 1 以上ある行は、その範囲内なら今までどおり入力できる。
            -->
            <input
              data-testid="boostCandyCount"
              v-keypad="{
                label: t('calc.row.boostCandyCount'),
                reset: { label: t('calc.row.boostCandyCountReset'), action: () => onBoostCandyKeypadReset(r) },
                placeholder: boostCandyPlaceholder(r),
              }"
              :value="boostCandyInputValue(r)"
              :placeholder="boostCandyPlaceholder(r)"
              type="number"
              min="0"
              :max="r.ui.boostCandyInputMax"
              :disabled="r.ui.boostInputDisabled"
              class="field__input field__input--boostDerived"
              :class="{
                'field__input--overQuota': r.ui.boostQuotaViolation === 'count',
                'field__input--sleepCapped': r.ui.boostSleepCapped,
                'field__input--allSleep': r.ui.noCandyHintKey !== null,
              }"
              :title="r.ui.boostCapActive
                ? boostCapHint(r)
                : (r.ui.boostQuotaViolation === 'count' ? boostQuotaHint(r) : undefined)"
              :aria-invalid="r.ui.boostQuotaViolation === 'count' ? 'true' : undefined"
              @focus="onBoostCandyFocus(r)"
              @input="onBoostCandyDraftInput(r, $event)"
              @blur="onBoostCandyBlur(r)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
          </div>
          <div class="field field--sm">
            <!-- label ではなく div。ヒントボタンを label 内に置くと、押した時点で
                 入力欄へフォーカスが移ってしまう（アメブ個数欄と同じ構造にする）。 -->
            <div class="field__labelRow">
              <span class="field__label">{{ t("calc.row.candyTarget") }}</span>
              <button
                data-testid="candyTargetHintBtn"
                type="button"
                class="hintIcon"
                @click.stop.prevent="showHint($event, r, 'candyTarget')"
              >?</button>
            </div>
            <input
              data-testid="candyTarget"
              v-keypad="t('calc.row.candyTarget')"
              type="number"
              min="0"
              class="field__input"
              :class="{ 'field__input--allSleep': r.sleepTargetMode !== undefined }"
              :disabled="r.sleepTargetMode !== undefined"
              :value="candyTargetInputValue(r)"
              :placeholder="candyTargetPlaceholder(r)"
              @focus="onCandyTargetFocus(r)"
              @blur="onCandyTargetBlur(r)"
              @input="onCandyTargetDraftInput(r.id, ($event.target as HTMLInputElement).value)"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
          </div>
          <div class="field field--sm">
            <div class="field__labelRow">
              <span class="field__label">{{ t("calc.row.sleepTarget") }}</span>
              <button
                data-testid="sleepTargetCurrentHours"
                type="button"
                class="field__labelLink"
                :disabled="r.linkBroken"
                :title="t('calc.sleep.currentSleepHours')"
                @click.stop="showSleepHint($event, r.id)"
              >{{ t("calc.row.sleepTargetCurrent", { hours: calc.fmtNum(r.sleepHours ?? 0) }) }}</button>
              <!--
                睡眠チーム（1晩5匹）の警告はここへ戻さないこと。
                入力欄の見出しは幅が無く、英語だと文字が見切れる。結果行の「内訳」の
                右へ警告マークを置き、クリックでヒントを開く形にした。
              -->
            </div>
            <SleepTargetSelect
              :choice="sleepTargetChoiceOf(r)"
              :sleep-hours="r.sleepHours ?? 0"
              :hours-options="SLEEP_TARGET_HOURS_OPTIONS"
              @change="(target, options) => calc.setRowSleepTarget(r.id, target, options)"
            />
          </div>
        </div>

        <!-- 目標まで／到達可能の結果表示 -->
        <div class="calcRow__resultCollapse">
          <!-- 目標まで行。到達可能行と表示値が違うときだけ出す対比用の補助行 -->
          <div
            v-if="rowP(r) && !rowLinesIdentical(r)"
            data-testid="resultRowRequired"
            class="calcRow__resultRow calcRow__resultRow--required"
          >
            <span class="calcRow__resultLabel" data-testid="result-required-label">{{ t("calc.row.required") }}</span>
              <span class="calcRow__resultItems">{{ ' ' }}<span class="calcRow__res" data-testid="result-required-boost" v-if="calc.boostKind.value !== 'none'">
                <span class="calcRow__k">{{ t("calc.row.breakdownBoost") }}</span>
                <span class="calcRow__num" data-testid="result-required-boost-value" :class="{ 'calcRow__num--danger': isDanger(r, 'boost') }">{{ calc.fmtNum(rowP(r)?.targetLine.boostedCandyUnits ?? 0) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-required-normal" v-if="calc.boostKind.value !== 'none'">
                <span class="calcRow__k">{{ t("calc.row.breakdownNormal") }}</span>
                <span class="calcRow__num" data-testid="result-required-normal-value">{{ calc.fmtNum(rowP(r)?.targetLine.nonBoostCandyUnits ?? 0) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-required-candy">
                <span class="calcRow__k">{{ t(calc.boostKind.value === 'none' ? "calc.row.candy" : "calc.row.candyTotal") }}</span>
                <span class="calcRow__num" data-testid="result-required-candy-value" :class="{ 'calcRow__num--danger': isDanger(r, 'candy') }">{{ calc.fmtNum(rowP(r)?.targetLine.totalCandyUnitsUsed ?? 0) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-required-shards">
                <span class="calcRow__k">{{ t("calc.row.shards") }}</span>
                <span class="calcRow__num" data-testid="result-required-shards-value" :class="{ 'calcRow__num--danger': isDanger(r, 'shards') }">{{ calc.fmtNum(rowP(r)?.targetLine.dreamShardsUsed ?? 0) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res calcRow__res--text" data-testid="result-required-items" v-if="(rowItemUsageMaps.target.get(r.id) ?? []).length > 0">
                <span class="calcRow__k">{{ t("calc.row.itemRequired") }}</span>
                <span class="calcRow__num calcRow__num--text" data-testid="result-required-items-value">
                  <template v-for="(item, idx) in (rowItemUsageMaps.target.get(r.id) ?? [])" :key="idx">
                    <span :class="{ 'calcRow__num--danger': item.isDanger }">{{ item.label }} {{ item.valueText ?? item.value }}</span>
                    <span v-if="idx < (rowItemUsageMaps.target.get(r.id) ?? []).length - 1">, </span>
                  </template>
                </span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-required-surplus" v-if="getSurplusValue(r, 'target') > 0">
                <span class="calcRow__k">{{ t("calc.candy.surplus") }}</span>
                <span class="calcRow__num">{{ getSurplusValue(r, 'target') }}</span>
              </span>
              <!--
                ★不足表示（アメ不足 / アメブ不足 / かけら不足）をこの「目標まで」行へ足さないこと。★

                「目標まで」は在庫を無視した理論値の行で、不足は在庫と突き合わせた結果である。
                置き場所は「到達可能」行だけ（下の resultRowReachable）。ここに複製すると
                同じ不足が2箇所に散り、片方だけ直る事故になる（設計書§10.10 に前例あり）。

                過去に「目標まで」行へ不足表示を足す形で何度も復活しているが、その用途は
                レベルピッカーの不足ラベル（`rowLimitingShortageLabel`）とサマリーの「アメブ不足」、
                および「目標まで」行の赤字（律速要因の項目）が担当する。

                回帰テスト: tests/e2e/07-level-planner-inventory.spec.ts
                「目標まで行には不足を表示しない」
              -->
            </span>
          </div>

          <!-- 到達可能行。常に表示し、ボーナス明細もこの中に置く。 -->
          <div
            data-testid="resultRowReachable"
            :data-onboarding="rowIdx === 0 ? 'result-row' : undefined"
            class="calcRow__resultRow calcRow__resultRow--used"
          >
            <span v-if="!rowLinesIdentical(r)" class="calcRow__resultLabel" data-testid="result-reachable-label">{{ t("calc.row.used") }}</span>
            <span class="calcRow__resultItems">{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-boost" v-if="calc.boostKind.value !== 'none'">
                <span class="calcRow__k">{{ t("calc.row.breakdownBoost") }}</span>
                <span class="calcRow__num" data-testid="result-reachable-boost-value" :class="{ 'calcRow__num--danger': isDanger(r, 'boost') }">{{ fmtOrDash(rowP(r)?.reachableLine.boostedCandyUnits) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-normal" v-if="calc.boostKind.value !== 'none'">
                <span class="calcRow__k">{{ t("calc.row.breakdownNormal") }}</span>
                <span class="calcRow__num" data-testid="result-reachable-normal-value">{{ fmtOrDash(rowP(r)?.reachableLine.nonBoostCandyUnits) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-candy">
                <span class="calcRow__k">{{ t(calc.boostKind.value === 'none' ? "calc.row.candy" : "calc.row.candyTotal") }}</span>
                <span class="calcRow__num" data-testid="result-reachable-candy-value" :class="{ 'calcRow__num--danger': isDanger(r, 'candy') }">{{ fmtOrDash(rowP(r)?.reachableLine.totalCandyUnitsUsed) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-shards">
                <span class="calcRow__k">{{ t("calc.row.shards") }}</span>
                <span class="calcRow__num" data-testid="result-reachable-shards-value" :class="{ 'calcRow__num--danger': isDanger(r, 'shards') }">{{ fmtOrDash(rowP(r)?.reachableLine.dreamShardsUsed) }}</span>
              </span>{{ ' ' }}<span class="calcRow__res calcRow__res--text" data-testid="result-reachable-items" v-if="rowP(r) && (rowItemUsageMaps.reachable.get(r.id) ?? []).length > 0">
                <span class="calcRow__k">{{ t("calc.row.itemUsage") }}</span>
                <span class="calcRow__num calcRow__num--text" data-testid="result-reachable-items-value">
                  <template v-for="(item, idx) in (rowItemUsageMaps.reachable.get(r.id) ?? [])" :key="idx">
                    <span :class="{ 'calcRow__num--danger': item.isDanger }">{{ item.label }} {{ item.valueText ?? item.value }}</span>
                    <span v-if="idx < (rowItemUsageMaps.reachable.get(r.id) ?? []).length - 1">, </span>
                  </template>
                </span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-surplus" v-if="getSurplusValue(r, 'reachable') > 0">
                <span class="calcRow__k">{{ t("calc.candy.surplus") }}</span>
                <span class="calcRow__num">{{ getSurplusValue(r, 'reachable') }}</span>
              </span>{{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-carryover" v-if="rowP(r)?.shardCarryover">
                <span class="calcRow__k">{{ t("calc.candy.carryover") }}</span>
                <span class="calcRow__num">{{ rowP(r)?.shardCarryover }}</span>
                <button
                  type="button"
                  class="hintIcon"
                  style="margin-left: 4px; position: relative; top: -1px;"
                  :aria-label="t('calc.candy.carryoverHintLabel')"
                  :aria-expanded="hintState.visible && hintState.kind === 'carryover' && hintState.rowId === r.id"
                  @click.stop.prevent="showHint($event, r, 'carryover')"
                >?</button>
              </span>
              <!-- 不足量（到達Lvの前に表示）。中身は rowShortage() が組み立てる。
                   「目標まで」行へ複製しないこと（RowShortageView の説明を参照） -->
              <template v-for="chip in rowP(r) ? rowShortage(r).chips : []" :key="chip.label">
                {{ ' ' }}<span class="calcRow__res" data-testid="result-reachable-shortage">
                  <span class="calcRow__k calcRow__k--danger">{{ chip.label }}</span>
                  <span class="calcRow__num calcRow__num--danger">{{ chip.value }}</span>
                </span>
              </template>{{ ' ' }}<span v-if="rowP(r)" class="calcRow__res" data-testid="result-reachable-level">
                <span class="calcRow__k calcRow__k--info">{{ t(reachedLevelLabelKey(r)) }}</span>
                <span class="calcRow__num calcRow__num--info" data-testid="result-reachable-level-value">{{ rowP(r)?.reachableLine.level }}</span>
                <span class="calcRow__k calcRow__k--info" v-if="(rowP(r)?.reachableLine.expToNextLevel ?? 0) > 0" style="margin-left: 4px;">({{ t("calc.row.expRemaining") }}</span>
                <span class="calcRow__num calcRow__num--info" v-if="(rowP(r)?.reachableLine.expToNextLevel ?? 0) > 0">{{ calc.fmtNum(rowP(r)?.reachableLine.expToNextLevel ?? 0) }}</span><span class="calcRow__k calcRow__k--info" v-if="(rowP(r)?.reachableLine.expToNextLevel ?? 0) > 0">)</span>
              </span>
              {{ ' ' }}<span class="calcRow__res" data-testid="result-remaining-exp" v-if="(rowP(r)?.shortage.expToTarget ?? 0) > 0">
                <span class="calcRow__k calcRow__k--info">{{ t("calc.row.remainingExp") }}</span>
                <span class="calcRow__num calcRow__num--info" data-testid="result-remaining-exp-value">{{ calc.fmtNum(rowP(r)?.shortage.expToTarget ?? 0) }}</span>
                <span class="calcRow__sleepTime" :data-testid="remainingTimeView(r.id)!.testid" v-if="remainingTimeView(r.id)">
                  {{ remainingTimeView(r.id)!.text }}
                </span>
                <button
                  v-if="remainingTimeView(r.id)?.halfHint"
                  type="button"
                  class="hintIcon"
                  style="margin-left: 4px;"
                  data-testid="nap-ticket-half-hint"
                  :aria-label="t('calc.row.napTicketHalfNote')"
                  @click.stop.prevent="showHint($event, r, 'napTicketHalf')"
                >?</button>
              </span>
              <!--
                睡眠込みの着地点。**残EXP の後ろに置く**（設計書『睡眠育成の拡張』§3.11）。
                残EXP の「約96日（1248時間）」は目標Lvへ届く時間、こちらは睡眠目標を寝きった時点で、
                時間軸が違う。**これから寝る時間を同じ単位で隣に並べて読み分けさせる。**
                アメ到達Lv の直後へ戻さないこと（時間の対応が読めなくなる）。
                「あとEXP」は添えない（小数がその役割。§3.8）。
              -->
              {{ ' ' }}<span class="calcRow__res" :data-testid="reachLevelView(r)!.testid" v-if="rowP(r) && reachLevelView(r)">
                <span class="calcRow__k calcRow__k--info">{{ t(reachLevelView(r)!.labelKey) }}</span>
                <span class="calcRow__num calcRow__num--info" :data-testid="reachLevelView(r)!.testid + '-value'">{{ reachLevelView(r)!.text }}</span>
              </span>
              <!--
                ボーナス内訳の展開リンク（結果の最後・睡眠時間の右側）。
                中身は最大5行になり得るので**行の下へ縦に**開く（横へ流すと結果行と混ざる）。
              -->
              {{ ' ' }}<span class="calcRow__res calcRow__res--last" v-if="rowP(r) && rowBonusPanelMap.get(r.id)">
                <button
                  type="button"
                  class="linkBtn calcRow__bonusToggle"
                  data-testid="result-bonus-toggle"
                  :aria-expanded="isBonusDetailsOpen(r.id)"
                  @click.stop="toggleBonusDetails(r.id)"
                >{{ t("calc.row.sleepBonusesLabel") }}</button>
              </span>
              <!--
                睡眠チーム（1晩5匹）からあふれた行の警告。**結果の最後尾**に置く。
                入力欄の見出しへ戻さないこと（幅が無く、英語だと見切れる）。
                説明は title ではなくクリックで開くヒントにする（スマホは title を出せない）。
              -->
              {{ ' ' }}<span class="calcRow__res" v-if="rowP(r) && calc.rowRestCapacityOverflow(r.id) !== null">
                <button
                  type="button"
                  class="calcRow__sleepTeamWarn"
                  data-testid="rest-capacity-overflow"
                  :aria-label="restCapacityOverflowNote(r.id)"
                  @click.stop="showHint($event, r, 'restCapacity')"
                >⚠️</button>
              </span>
            </span>
            <!-- 展開したボーナス明細とイベント一覧。中身は rowBonusPanelMap が組み立て済み。 -->
            <BonusDetails
              v-if="rowP(r) && isBonusDetailsOpen(r.id) && rowBonusPanelMap.get(r.id)"
              :panel="rowBonusPanelMap.get(r.id)!"
            />
          </div>
        </div>
      </div>
      <button class="btn btn--primary calcRows__addBtn" type="button" data-testid="calc-add-pokemon-btn" data-onboarding="add-pokemon" @click="$emit('open-add-modal')">
        + {{ t("addModal.title") }}
      </button>
    </div>
    <div class="calcEmpty" data-testid="calc-empty" v-else>
      <div class="calcEmpty__content">
        <div class="calcEmpty__title">{{ t("addModal.emptyState") }}</div>
        <button class="btn btn--primary btn--lg" type="button" data-testid="calc-empty-add-btn" data-onboarding="add-pokemon" @click="$emit('open-add-modal')">
          {{ t("addModal.emptyAdd") }}
        </button>

        <!-- Onboarding tour: show dummy result row preview so step 3 has a real target -->
        <!--
          ピカチュウ（expType 600, 性格normal）Lv.1→Lv.10、アメブ0個、かけら在庫872 のときの実測値。
          目標まで: 39個 / 1,384かけら（calcExpAndCandyMixed）
          到達可能: 28個 / 872かけら → Lv8 + あとEXP125、残り440EXP（≒5日）
          かけら不足 512 = 1,384 − 872。睡眠5日は onboardingSleepTimeText と一致する。
          結果行の項目・順序は上の実データ行（:426-530）に合わせること。
        -->
        <div v-if="onboardingDemoVisible" class="calcEmpty__demo" data-onboarding="result-row">
          <div class="calcRow__title calcEmpty__demoTitle">{{ t("onboarding.demoTitle") }}</div>
          <div class="calcRow__resultCollapse">
            <div class="calcRow__resultRow calcRow__resultRow--required">
              <span class="calcRow__resultLabel">{{ t("calc.row.required") }}</span>
              <span class="calcRow__resultItems">{{ ' ' }}<span class="calcRow__res" v-if="calc.boostKind.value !== 'none'">
                  <span class="calcRow__k">{{ t("calc.row.breakdownBoost") }}</span>
                  <span class="calcRow__num">0</span>
                </span>{{ ' ' }}<span class="calcRow__res" v-if="calc.boostKind.value !== 'none'">
                  <span class="calcRow__k">{{ t("calc.row.breakdownNormal") }}</span>
                  <span class="calcRow__num">39</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                  <span class="calcRow__k">{{ t(calc.boostKind.value === 'none' ? "calc.row.candy" : "calc.row.candyTotal") }}</span>
                  <span class="calcRow__num">39</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                  <span class="calcRow__k">{{ t("calc.row.shards") }}</span>
                  <span class="calcRow__num">1,384</span>
                </span>
              </span>
            </div>
            <div class="calcRow__resultRow calcRow__resultRow--used">
              <span class="calcRow__resultLabel">{{ t("calc.row.used") }}</span>
              <span class="calcRow__resultItems">{{ ' ' }}<span class="calcRow__res" v-if="calc.boostKind.value !== 'none'">
                  <span class="calcRow__k">{{ t("calc.row.breakdownBoost") }}</span>
                  <span class="calcRow__num">0</span>
                </span>{{ ' ' }}<span class="calcRow__res" v-if="calc.boostKind.value !== 'none'">
                  <span class="calcRow__k">{{ t("calc.row.breakdownNormal") }}</span>
                  <span class="calcRow__num">28</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                  <span class="calcRow__k">{{ t(calc.boostKind.value === 'none' ? "calc.row.candy" : "calc.row.candyTotal") }}</span>
                  <span class="calcRow__num">28</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                  <span class="calcRow__k">{{ t("calc.row.shards") }}</span>
                  <span class="calcRow__num">872</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                  <span class="calcRow__k calcRow__k--danger">{{ t("calc.row.shardsShortage") }}</span>
                  <span class="calcRow__num calcRow__num--danger">512</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                   <span class="calcRow__k calcRow__k--info">{{ t("calc.row.reachedLv") }}</span>
                   <span class="calcRow__num calcRow__num--info">8</span>
                   <span class="calcRow__k calcRow__k--info" style="margin-left: 4px;">({{ t("calc.row.expRemaining") }}</span>
                   <span class="calcRow__num calcRow__num--info">125</span><span class="calcRow__k calcRow__k--info">)</span>
                </span>{{ ' ' }}<span class="calcRow__res">
                   <span class="calcRow__k calcRow__k--info">{{ t("calc.row.remainingExp") }}</span>
                   <span class="calcRow__num calcRow__num--info">440</span>
                   <span class="calcRow__sleepTime">{{ onboardingSleepTimeText }}</span>
                </span>
              </span>
            </div>
          </div>
        </div>

        <!-- Normal empty state steps (hidden during onboarding) -->
        <div v-else class="calcEmpty__list">
          <div>{{ t("calc.emptySteps.step1") }}</div>
          <div>{{ t("calc.emptySteps.step2") }}</div>
          <i18n-t keypath="calc.emptySteps.step3" tag="div" scope="global">
            <template #settingsLink>
              <button type="button" class="calcEmpty__linkBtn" data-testid="calc-empty-settings-link" @click="$emit('open-settings')">
                {{ t("common.settings") }}
              </button>
            </template>
          </i18n-t>
        </div>
      </div>
      <div class="calcEmpty__link">
        {{ t("calc.emptyLinkPre") }}<button type="button" class="calcEmpty__linkBtn" data-testid="calc-empty-help-link" @click="$emit('open-help')">{{ t("calc.emptyLinkText") }}</button>{{ t("calc.emptyLinkPost") }}
      </div>
    </div>
    </div>
    </div>

    <RowReorderNav :nav="rowDrag.nav" :set-list="rowDrag.setNavList" />

    <Teleport to="body">
      <div v-if="hintState.visible" class="hintOverlay" data-testid="calc-hint-overlay" @click.stop="closeHint"></div>
      <div
        v-if="hintState.visible"
        ref="hintPopoverRef"
        class="hintPopover hintPopover--anchored"
        data-testid="calc-hint-popover"
        :style="{ left: hintState.left + 'px', top: hintState.top + 'px' }"
        @click.stop
      ><!--
        本文は開始タグ直後から改行なしで書く。.hintPopover へ直接 white-space: pre-line を
        当てると、テンプレートのインデント由来の改行まで拾ってしまう。
        警告マークは文字列に混ぜず別要素にする（混ぜるとベースライン揃えで下がって見える）。

        どの案内を出すかは各 computed が kind で判断する。ここで枝を分けないこと
        （分けると入れ子が深くなり、案内の追加ごとに置き場所を選び直すことになる）。
      --><p v-if="hintBoostCandyWarnings.quota" class="hintPopover__warn hintPopover__warn--alert" data-testid="calc-hint-quota-warn"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.quota }}</span></p>
        <p v-if="hintBoostCandyWarnings.cap" class="hintPopover__warn" data-testid="calc-hint-cap-warn"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.cap }}</span></p>
        <p v-if="hintBoostCapNote" class="hintPopover__note" data-testid="calc-hint-cap-note">{{ hintBoostCapNote }}</p>
        <p v-if="hintBoostCandyWarnings.minimizeFallback" class="hintPopover__warn" data-testid="calc-hint-minimize-fallback-note"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.minimizeFallback }}</span></p>
        <p v-if="hintBoostCandyWarnings.minimizeSharedStock" class="hintPopover__warn" data-testid="calc-hint-minimize-shared-stock-note"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.minimizeSharedStock }}</span></p>
        <div v-if="hintBoostCandyWarnings.adviceReach && hintBoostAdvice?.reach" class="hintPopover__advice" data-testid="calc-hint-boost-advice-reach">
          <p class="hintPopover__warn"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.adviceReach }}</span></p>
          <button type="button" class="btn btn--primary btn--xs" data-testid="calc-hint-boost-advice-reach-apply" @click="applyBoostAdvice(hintBoostAdvice.reach.boostCandy)">{{ t('calc.row.boostAdviceApply', { count: calc.fmtNum(hintBoostAdvice.reach.boostCandy) }) }}</button>
        </div>
        <div v-if="hintBoostCandyWarnings.adviceSurplus && hintBoostAdvice?.surplus" class="hintPopover__advice" data-testid="calc-hint-boost-advice-surplus">
          <p class="hintPopover__warn"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintBoostCandyWarnings.adviceSurplus }}</span></p>
          <button type="button" class="btn btn--primary btn--xs" data-testid="calc-hint-boost-advice-surplus-apply" @click="applyBoostAdvice(hintBoostAdvice.surplus.boostCandy)">{{ t('calc.row.boostAdviceApply', { count: calc.fmtNum(hintBoostAdvice.surplus.boostCandy) }) }}</button>
        </div>
        <p v-if="hintAllSleepNote" class="hintPopover__warn" data-testid="calc-hint-all-sleep-note"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintAllSleepNote }}</span></p>
        <p v-if="hintRestCapacityNote" class="hintPopover__warn" data-testid="calc-hint-sleep-team-note"><span class="hintPopover__warnMark">⚠️</span><span>{{ hintRestCapacityNote }}</span></p>
        <p v-if="hintNapTicketHalfNote" class="hintPopover__note" data-testid="calc-hint-nap-ticket-half-note">{{ hintNapTicketHalfNote }}</p>
        <p v-if="hintState.kind === 'carryover'" class="hintPopover__note" role="status">{{ t('calc.candy.carryoverHint') }}</p>
        <template v-if="hintState.kind === 'candyTarget'"
          ><p class="hintPopover__note">{{ t('calc.row.candyTargetHintNote') }}</p>
          <div class="hintPopover__field" data-testid="candy-target-min-boost-tool">
            <!-- 睡眠目標がある行では、目標Lvは睡眠込みの最終Lv（アメは睡眠EXPを戻した点まで。useCalcStore の applyMinBoostForCandyTarget） -->
            <p class="hintPopover__note" data-testid="candy-target-min-boost-note">{{ t(hintRow?.sleepTargetHours !== undefined ? 'calc.row.candyTargetMinBoostNoteWithSleep' : 'calc.row.candyTargetMinBoostNote') }}</p>
            <span class="field__label">{{ t('calc.row.candyTargetMinBoostLevel') }}</span>
            <!-- 計算行の目標Lvと同じレベルピッカー。タッチ端末では欄を押すとテンキー、▼でスライダーとチップ。
                 押せないときは▼も閉じる（ピッカーの disabled は▼を開けたままにする作りなので、ここで止める）。 -->
            <div class="hintPopover__inputRow">
              <LevelPicker
                data-testid="candy-target-min-boost-level"
                class="hintPopover__levelPick"
                :class="{ 'hintPopover__levelPick--disabled': !canRunMinBoostForCandyTarget }"
                keypad
                :model-value="minBoostCandyTargetLevel"
                :label="t('calc.row.candyTargetMinBoostLevel')"
                :min="minBoostCandyTargetMin"
                :max="MAX_LEVEL"
                :disabled="!canRunMinBoostForCandyTarget"
                @update:model-value="onMinBoostCandyTargetLevelChange"
              >
                <!-- 行の目標Lvのピッカーと同じく、選んでいるLvを見出しに出す（スライダーで動かすと元の欄が隠れていても読める） -->
                <template #title>{{ t('calc.row.candyTargetMinBoostLevel') }}: Lv{{ hintRow?.srcLevel }} → Lv{{ minBoostCandyTargetLevel }}</template>
              </LevelPicker>
              <button
                type="button"
                class="btn btn--primary btn--xs"
                data-testid="candy-target-min-boost-run"
                :disabled="!canRunMinBoostForCandyTarget"
                @click="runMinBoostForCandyTarget"
              >{{ t('calc.row.candyTargetMinBoostRun') }}</button>
            </div>
            <p v-if="minBoostNeededCandy !== null" class="hintPopover__note" role="status" data-testid="candy-target-min-boost-unreachable">
              {{ t('calc.row.candyTargetMinBoostUnreachable', { count: calc.fmtNum(minBoostNeededCandy) }) }}
            </p>
          </div>
        </template
        >
        <template v-else-if="hintState.kind === 'boostCandy'"
          ><p class="hintPopover__heading">{{ t('calc.row.boostCandyCount') }}</p
          ><p class="hintPopover__note">{{ t('calc.row.boostCandyCountHintNote') }}</p>
        <!-- 設定のアメブ最小化を OFF にしている人が、このポケモンだけ最小化するためのチェックボックス。
             文言は設定と同じ。設定が ON なら全行が対象なので出さない。
             印の付いた行は、個数指定・睡眠目標で一時的に対象外でも外せるように出す。 -->
        <label v-if="showRowMinimizeBoost" class="inlineCheck hintPopover__check" data-testid="row-minimize-boost">
          <input
            type="checkbox"
            data-testid="row-minimize-boost-checkbox"
            :checked="hintRow?.boostMinimizeRow === true"
            @change="onRowMinimizeBoostChange(($event.target as HTMLInputElement).checked)"
          />
          <span>{{ t('settings.minimizeBoostLabel') }}</span>
        </label>
        <p class="hintPopover__heading">{{ t('calc.boostRemainingLabel') }}</p
          ><p class="hintPopover__note">{{ t('calc.row.boostRemainingHintNote') }}</p>
        <!-- 設定モーダルを開かずここで直接変えられるようにする。値の正規化・全行再計算は
             ストアの onBoostCandyRemainingInput が担当する（SettingsOverlay と同じ入口）。
             空欄で既定の上限へ戻る。ラベルは直上の見出しが兼ねる。 -->
        <div class="hintPopover__field">
          <div class="hintPopover__inputRow">
            <input
              id="calc-hint-boost-remaining"
              data-testid="calc-hint-boost-remaining-input"
              v-keypad="{ label: t('calc.boostRemainingLabel'), placeholder: t('calc.boostRemainingPlaceholder', { cap: calc.fmtNum(calc.boostCandyDefaultCap.value) }), placeholderChip: t('common.default') }"
              :value="boostRemainingInputValue"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              class="field__input hintPopover__input"
              :placeholder="t('calc.boostRemainingPlaceholder', { cap: calc.fmtNum(calc.boostCandyDefaultCap.value) })"
              :title="t('calc.boostRemainingHelp')"
              @focus="onBoostRemainingFocus"
              @input="onBoostRemainingDraftInput(($event.target as HTMLInputElement).value)"
              @blur="onBoostRemainingBlur"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
          </div>
        </div>
        </template>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="sleepHintState.visible" class="hintOverlay" data-testid="sleep-hint-overlay" @click.stop="closeSleepHint"></div>
      <div
        v-if="sleepHintState.visible"
        ref="sleepHintPopoverRef"
        class="hintPopover hintPopover--anchored sleepHintPopover"
        data-testid="sleep-hint-popover"
        :style="{ left: sleepHintState.left + 'px', top: sleepHintState.top + 'px' }"
        @click.stop
      >
        <p class="sleepHintPopover__text">{{ t('calc.sleep.sleepBtnHintText') }}</p>
        <button type="button" class="hintLink" data-testid="sleep-hint-open-settings" @click="openSleepSettings">
          {{ t('calc.sleep.openSettings') }}
        </button>
        <div class="hintPopover__field">
          <label class="hintPopover__label">{{ t('calc.sleep.currentSleepHours') }}</label>
          <div class="hintPopover__inputRow">
            <input
              type="number"
              min="0"
              step="1"
              class="field__input hintPopover__input hintPopover__input--wide"
              data-testid="sleep-hint-hours-input"
              v-keypad="t('calc.sleep.currentSleepHours')"
              :value="sleepHintHoursInputValue"
              @focus="onSleepHintHoursFocus"
              @input="onSleepHintHoursInput(($event.target as HTMLInputElement).value)"
              @blur="onSleepHintHoursBlur"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            />
            <span class="hintPopover__unit">h</span>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, reactive, nextTick, onUnmounted, inject, watch } from "vue";
import { useI18n } from "vue-i18n";
import LevelPicker from "./LevelPicker.vue";
import { vKeypad } from "../composables/useNumericKeypad";
import { useDismissOnScroll } from "../composables/useDismissOnScroll";
import { useSummaryFlip } from "../composables/useSummaryFlip";
import { SPARKLE_PATH } from "../utils/fineTuneView";
import { placeNearAnchor } from "../utils/anchoredPlacement";
import NatureSelect from "./NatureSelect.vue";
import SleepTargetSelect from "./SleepTargetSelect.vue";
import SlotTabMenu from "./SlotTabMenu.vue";
import type { CalcStore, CalcRowView, RestResource, RowRemainingTime } from "../composables/useCalcStore";
import { NAP_ISLAND_TICKET_MINUTES } from "../domain/pokesleep/nap-island";
import { sleepTargetChoiceOf, sleepTargetTraits } from "../domain/sleep-target";
import type { PokemonPlanLine, PokemonPlanResult, ShortageType } from "../domain/level-planner/types";
import { calcSleepLandingLevel, calcSleepReachLevel } from "../domain/level-planner/sleepReachLevel";
import { useCandyStore } from "../composables/useCandyStore";
import { useDraftField } from "../composables/useDraftField";
import { commitFocusedInput } from "../utils/commitFocusedInput";
import { getTypeName } from "../domain/pokesleep/pokemon-types";
import { maxLevel as MAX_LEVEL } from "../domain/pokesleep/tables";
import {
  formatNapIslandDuration,
  formatNapTicketCount,
  formatSleepTimeResult,
  type SleepTimeFormatTokens,
} from "../domain/pokesleep/sleep-growth-format";
import { formatReachLevelText, sleepTimeFormatTokens } from "../utils/sleepTimeText";
import { calcExp } from "../domain/pokesleep/exp";
import { SLEEP_TARGET_HOURS_OPTIONS } from "../persistence/calc";
import { normalizeSleepHoursInput } from "../domain/box/sleep-milestones";
import type { BoostEvent } from "../domain/types";
import { candyRemainder, fmtNumOrDash, isSameDisplayedLine, lineSurplus } from "../utils/resultRowDisplay";
import { sleepExpEventFlowers } from "../domain/pokesleep/_generated/sleep-exp-events";
import BonusDetails from "./BonusDetails.vue";
import { buildBonusPanelView, type BonusPanelView } from "../utils/bonusPanelView";
import type { AppLocale } from "../i18n";
import { suppressNextClick } from "../utils/suppressNextClick";
import { trackPress, type Press } from "../utils/trackPress";
import { useRowReorderDrag } from "../composables/useRowReorderDrag";
import RowReorderNav from "./RowReorderNav.vue";


const emit = defineEmits<{
  (e: "open-help"): void;
  (e: "open-settings"): void;
  (e: "open-add-modal"): void;
  (e: "open-fine-tune"): void;
}>();

const props = defineProps<{
  calc: CalcStore;
}>();

const calc = props.calc;
const { t, locale } = useI18n();

/** シンプルモードの入口を出すか（ポケモンが1匹でもいれば出す） */
const canFineTune = computed(() => calc.rows.value.length > 0);

/** 行ごとの計画結果（テンプレートで getPokemonResult を繰り返さず Map を O(1) 参照） */
function rowP(r: CalcRowView): PokemonPlanResult | null {
  return calc.pokemonResultByRowId.value.get(r.id) ?? null;
}

const rowLinesIdenticalMap = computed(() => {
  const map = new Map<string, boolean>();
  for (const r of calc.rowsView.value) {
    const p = rowP(r);
    map.set(r.id, p ? isSameDisplayedLine(p.targetLine, p.reachableLine) : true);
  }
  return map;
});

function rowLinesIdentical(r: CalcRowView): boolean {
  return rowLinesIdenticalMap.value.get(r.id) ?? true;
}

/**
 * まだ結果が無い間は `-`。値があるときだけ数値を出す（0 は 0 と表示する）。
 *
 * `-` になるのは**一度も結果が出ていない**ときだけ（初回ロード直後・行が0件・入力が組めない・
 * 新規追加行がまだ結果 Map に無い）。**再計算中は前回の結果が残る**ので `-` へは落ちない
 * （`planResult` は上書きされるだけで、再計算の開始時に `null` へ戻らない）。
 */
function fmtOrDash(value: number | undefined | null): string {
  return fmtNumOrDash(value, calc.fmtNum);
}
const candyStore = useCandyStore();

// ?perf=1 のデバッグ用「現在日時」。重ねた透明な入力欄へのタップでピッカーを開く。
const debugNowInput = ref<HTMLInputElement | null>(null);
function openDebugNowPicker(): void {
  const el = debugNowInput.value;
  // Safari（iOSを含む）に showPicker() は無い。そちらは入力欄への直タップで
  // ネイティブピッカーが開くので、呼べるブラウザだけ明示的に開く。
  if (el && typeof el.showPicker === "function") el.showPicker();
}

const debugExportStatus = ref("");
let debugExportStatusTimer: ReturnType<typeof setTimeout> | null = null;

async function copyDebugExport() {
  if (debugExportStatusTimer) clearTimeout(debugExportStatusTimer);
  debugExportStatus.value = "生成中...";
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  const result = await calc.copyDebugExportTsv();
  debugExportStatus.value = result === "copied"
    ? "コピーしました"
    : result === "downloaded"
      ? "ファイル保存しました"
      : "出力失敗";
  debugExportStatusTimer = setTimeout(() => {
    debugExportStatus.value = "";
    debugExportStatusTimer = null;
  }, 2500);
}

/** Onboarding demo row visibility (injected from App.vue) */
const _onboardingDemoVisible = inject<import("vue").Ref<boolean>>("onboardingDemoVisible");
const onboardingDemoVisible = computed(() => _onboardingDemoVisible?.value ?? false);
/** Sticky summary bar expand/collapse */
const stickyExpanded = ref(false);

/** 在庫未設定警告: ポケモン登録済みだが実使用のアメ・かけらが両方0 */
/**
 * 「在庫を設定してください」の表示条件。
 *
 * アメ在庫が空のときだけ出す。実使用アメが 0 かどうかで判定してはいけない
 *（元Lv＝目標Lvの行や、睡眠だけで目標に届く行は在庫があっても 0 になる）。
 */
const showNoStockWarning = computed(() => calc.rowsView.value.length > 0 && !candyStore.hasAnyStock.value);

/** サマリーは自然な高さのまま変わる。計算結果が届いたときの動きは useSummaryFlip を参照。 */
const calcFollowingRef = ref<HTMLElement | null>(null);
const summaryBodyRef = ref<HTMLElement | null>(null);
// 行の結果の一覧を見る。全体計画の結果に加えて、種族不明の行の結果（その行だけで解いたもの）も別に届く。
// 結果が1つも無くなった（行を全部消した）ときは null にして動かさない
useSummaryFlip({
  following: calcFollowingRef,
  summaryBody: summaryBodyRef,
  result: () => (calc.planResult.value || calc.pokemonResultByRowId.value.size > 0 ? calc.pokemonResultByRowId.value : null),
});

/**
 * expRemaining の表示値。計算機では常に実際の数値を表示する。
 * レベルアップ直後（expRemaining >= toNext or <= 0）のときは toNext を表示。
 */
function displayExpRemaining(r: CalcRowView): string {
  const toNext = Math.max(0, calcExp(r.srcLevel, r.srcLevel + 1, r.expType));
  if (r.expRemaining >= toNext || r.expRemaining <= 0) return String(toNext);
  return String(r.expRemaining);
}

/** あとEXP: フォーカス中のみ編集中の文字列（空欄・途中入力を許し、blur でストアへ確定） */
const expRemainingDraftByRowId = reactive<Record<string, string>>({});

function expRemainingInputValue(r: CalcRowView): string {
  const d = expRemainingDraftByRowId[r.id];
  if (d !== undefined) return d;
  return displayExpRemaining(r);
}

function onExpRemainingFocus(r: CalcRowView) {
  expRemainingDraftByRowId[r.id] = displayExpRemaining(r);
}

function onExpRemainingDraftInput(rowId: string, v: string) {
  expRemainingDraftByRowId[rowId] = v;
}

function onExpRemainingBlur(r: CalcRowView) {
  const draft = expRemainingDraftByRowId[r.id];
  if (draft === undefined) return;
  delete expRemainingDraftByRowId[r.id];
  calc.onRowExpRemaining(r.id, draft);
}

/** 種族アメはフォーカスアウト／Enterで確定する。 */
const speciesCandyDraftByPokedexId = reactive<Record<number, string>>({});

function speciesCandyInputValue(pokedexId: number): string {
  return speciesCandyDraftByPokedexId[pokedexId]
    ?? String(candyStore.getSpeciesCandyFor(pokedexId));
}

function onSpeciesCandyFocus(pokedexId: number) {
  speciesCandyDraftByPokedexId[pokedexId] = String(candyStore.getSpeciesCandyFor(pokedexId));
}

function onSpeciesCandyDraftInput(pokedexId: number, value: string) {
  speciesCandyDraftByPokedexId[pokedexId] = value;
}

function onSpeciesCandyBlur(pokedexId: number) {
  const draft = speciesCandyDraftByPokedexId[pokedexId];
  if (draft === undefined) return;
  delete speciesCandyDraftByPokedexId[pokedexId];
  const value = Math.max(0, Math.floor(Number(draft) || 0));
  if (value !== candyStore.getSpeciesCandyFor(pokedexId)) {
    calc.updateSpeciesCandy(pokedexId, value);
  }
}

// ボーナス明細の展開状態（行ごと）。
const bonusDetailsRows = ref<Set<string>>(new Set());

function toggleBonusDetails(rowId: string) {
  if (bonusDetailsRows.value.has(rowId)) {
    bonusDetailsRows.value.delete(rowId);
  } else {
    bonusDetailsRows.value.add(rowId);
  }
  bonusDetailsRows.value = new Set(bonusDetailsRows.value);
}

function isBonusDetailsOpen(rowId: string): boolean {
  return bonusDetailsRows.value.has(rowId);
}

watch(() => calc.activeSlotTab.value, () => {
  bonusDetailsRows.value = new Set();
});
watch(() => calc.rowsView.value.map(row => row.id), ids => {
  const valid = new Set(ids);
  bonusDetailsRows.value = new Set([...bonusDetailsRows.value].filter(id => valid.has(id)));
});

/** 選択中タブのメニューに並べるアメブの種類（倍率つきの名前） */
const boostKindOptions = computed<{ value: BoostEvent; label: string }[]>(() => [
  { value: "full", label: calc.fullLabel.value },
  { value: "mini", label: calc.miniLabel.value },
  { value: "none", label: calc.noneLabel.value },
]);

/**
 * スロットごとのアメブ種別ラベルを取得（非選択タブ用）
 */
function getSlotBoostKindLabel(slotIndex: number): string {
  const slot = calc.slots.value[slotIndex];
  const boostKind = slot?.boostKind ?? 'mini';
  switch (boostKind) {
    case 'full': return t('calc.boostKindFullShort');
    case 'mini': return t('calc.boostKindMiniShort');
    case 'none': return t('calc.boostKindNoneShort');
    default: return t('calc.boostKindMiniShort');
  }
}

// ===== 行ドラッグ（全行ナビゲーション付き） =====
// つかんで動かす処理は useRowReorderDrag、浮かぶ一覧は RowReorderNav.vue。
// 行の強調（calc.dragRowId / dragOverRowId）は計算機の都合なので、ここでストアへ書き写す。
// 確定（calc.moveRow）はつかんでいる行が残っている間に呼ばれるので、flush: "sync" で書き写しを遅らせない。
const rowDrag = useRowReorderDrag({
  items: () => calc.rowsView.value.map((row) => ({ id: row.id, title: row.title })),
  onCommit: (rowId, toIndex) => calc.moveRow(rowId, toIndex),
});
watch(rowDrag.draggingId, (id) => { calc.dragRowId.value = id; }, { flush: "sync" });
watch(rowDrag.overId, (id) => { calc.dragOverRowId.value = id; }, { flush: "sync" });

onUnmounted(() => {
  if (tabPress) endTabDrag(false);
  if (debugExportStatusTimer) clearTimeout(debugExportStatusTimer);
});

// ===== タブドラッグ（並べ替え） =====
const tabDragFrom = ref<number | null>(null);
const tabDragOver = ref<number | null>(null);
const tabDragging = ref(false);

const TAB_DRAG_THRESHOLD = 8; // px: これ以上動いたらドラッグ開始

/** 押している指・ポインターの追跡（入力のまとめは trackPress.ts）。 */
let tabPress: Press | null = null;
let tabDragTabsEl: Element | null = null;

function onTabPress(slotIndex: number, ev: Event) {
  if (tabPress) return;
  const press = trackPress(ev, {
    move: ({ x, y }) => moveTabDrag(x, y),
    end: endTabDrag,
  });
  if (!press) return;
  tabPress = press;
  tabDragFrom.value = slotIndex;
  tabDragging.value = false;
  tabDragTabsEl = (ev.currentTarget as HTMLElement).closest(".slotTabs");
}

/** 動かした。ドラッグが始まっていれば true（指ではページのスクロールを止める）。 */
function moveTabDrag(x: number, y: number): boolean {
  if (!tabPress) return false;
  if (!tabDragging.value) {
    const dx = Math.abs(x - tabPress.x);
    const dy = Math.abs(y - tabPress.y);
    if (dx < TAB_DRAG_THRESHOLD && dy < TAB_DRAG_THRESHOLD) return false;
    // 縦方向のほうが大きければスクロール意図なのでキャンセル
    if (dy > dx) {
      endTabDrag(false);
      return false;
    }
    tabDragging.value = true;
  }
  // 指・マウスの位置からどのタブの上にいるか判定
  const tabs = tabDragTabsEl?.querySelectorAll<HTMLElement>(".slotTab") ?? [];
  for (let i = 0; i < tabs.length; i++) {
    const rect = tabs[i].getBoundingClientRect();
    if (x >= rect.left && x <= rect.right) {
      tabDragOver.value = i;
      break;
    }
  }
  return true;
}

/** 離した（commit）・取り消された。 */
function endTabDrag(commit: boolean) {
  const from = tabDragFrom.value;
  const to = tabDragOver.value;
  if (commit && tabDragging.value && from !== null && to !== null && from !== to) {
    calc.swapSlots(from, to);
  }
  // ドラッグした後の click は1回だけ捨てる（離した位置のタブへ切り替わらない・メニューが開かないように）。次の操作の始まりで解除する
  if (tabDragging.value) suppressNextClick(tabPress?.touch ? "touchstart" : "mousedown");
  tabPress?.stop();
  tabPress = null;
  tabDragTabsEl = null;
  tabDragFrom.value = null;
  tabDragOver.value = null;
  tabDragging.value = false;
}

function tabDragClass(slotIndex: number): Record<string, boolean> {
  return {
    "slotTab--dragSource": tabDragging.value && tabDragFrom.value === slotIndex,
    "slotTab--dragOver": tabDragging.value && tabDragOver.value === slotIndex && tabDragFrom.value !== slotIndex,
  };
}

// ─────────────────────────────────────────────────────────────
// アメ個数指定は Enter / フォーカスアウトで確定する。
//
// 1文字ごとに反映すると "158" が 1 → 15 → 158 と流れ、最初の "1" で
// アメブ個数が内数クランプされ（n := min(n, m)）、そのまま復元されない。
// あとEXP欄と同じドラフト方式（expRemainingDraftByRowId）に揃えている。
// ─────────────────────────────────────────────────────────────
const candyTargetDraftByRowId = reactive<Record<string, string>>({});

/** アメブ個数も個数指定と同じく、フォーカスアウト／Enterで確定する。 */
/** 行のレベルピッカーが開いているか（一度に開けるのは1つ）。開いている間だけスロットの箱をサマリーより上に出す */
const rowLevelPickerOpen = ref(false);
const boostCandyDraftByRowId = reactive<Record<string, string>>({});

/**
 * 保存したアメブ個数。最小化が届いて最小値を使っている行は、個数が残っていても空欄にし、最小値をプレースホルダで出す
 * （このポケモンだけ ON の行は元の個数を残し、在庫で届かないときに使う）
 */
function displayBoostCandy(r: CalcRowView): string {
  return r.boostOrExpAdjustment === undefined || r.ui.boostMinimized ? "" : String(r.boostOrExpAdjustment);
}

function boostCandyInputValue(r: CalcRowView): string {
  return boostCandyDraftByRowId[r.id] ?? displayBoostCandy(r);
}

/**
 * アメブ個数のプレースホルダ（入力欄とテンキーで共通）。
 * 空欄で確定すると行のリセットと同じ結果になるので、明示個数のある行を編集している間は
 * リセット後の値を出す（`ui.boostCandyInput` はその明示個数なので、消しても同じ数が薄く出てしまう）。
 */
function boostCandyPlaceholder(r: CalcRowView): string {
  const afterReset = r.boostOrExpAdjustment !== undefined && !r.ui.boostMinimized ? boostCandyAfterResetByRowId.value[r.id] : undefined;
  return String(afterReset ?? r.ui.boostCandyInput);
}

/**
 * 編集中の欄だけ、リセット後の値を求めておく。リセットの割り当ては全行を歩くので、描画のたびに求めない。
 * キーの増減（フォーカス・確定）だけを追い、打鍵（ドラフトの値の変化）では計算し直さない。
 */
const boostCandyAfterResetByRowId = computed(() => {
  const out: Record<string, number | undefined> = {};
  for (const id of Object.keys(boostCandyDraftByRowId)) out[id] = calc.boostCandyAfterReset(id);
  return out;
});

function onBoostCandyFocus(r: CalcRowView) {
  boostCandyDraftByRowId[r.id] = displayBoostCandy(r);
}

/**
 * アメブ個数のドラフト更新。
 *
 * 未入力の欄で ▲▼（スピナー・矢印キー・ホイール）を押すと、ブラウザは `min`（0）や 1 から
 * 数え始める。画面には自動値がプレースホルダで出ているので、そこから飛んだ値が入ると
 * 「表示と1つ違う数を入れたつもりが、まったく別の数になる」。**自動値を起点に1つ動かす。**
 *
 * ▲▼ は `inputType` を持たない（文字入力は `insertText`）。これで打鍵と区別する。
 */
function onBoostCandyDraftInput(r: CalcRowView, ev: Event) {
  const value = (ev.target as HTMLInputElement).value;
  const previous = boostCandyDraftByRowId[r.id];
  const isStepper = !(ev as InputEvent).inputType;
  if (isStepper && (previous === "" || previous === undefined)) {
    const base = r.ui.boostCandyInput;
    const stepped = Number(value) >= 1 ? base + 1 : base - 1;
    boostCandyDraftByRowId[r.id] = String(
      Math.max(0, Math.min(stepped, r.ui.boostCandyInputMax)),
    );
    return;
  }
  boostCandyDraftByRowId[r.id] = value;
}

function onBoostCandyBlur(r: CalcRowView) {
  const draft = boostCandyDraftByRowId[r.id];
  if (draft !== undefined) {
    delete boostCandyDraftByRowId[r.id];
    if (draft !== displayBoostCandy(r)) calc.onRowBoostCandy(r.id, draft);
  }
}

/**
 * テンキーのリセットキー。テンキーは開いたままなので blur が起きない。打ちかけの値を捨ててから
 * リセットする（残すと入力欄にドラフトが出続け、閉じたときの blur でリセット後の状態へ確定される）。
 */
function onBoostCandyKeypadReset(r: CalcRowView) {
  delete boostCandyDraftByRowId[r.id];
  calc.resetRowBoostCandy(r.id);
}

function displayCandyTarget(r: CalcRowView): string {
  return r.candyTarget === undefined ? "" : String(r.candyTarget);
}

function candyTargetInputValue(r: CalcRowView): string {
  const d = candyTargetDraftByRowId[r.id];
  return d !== undefined ? d : displayCandyTarget(r);
}

/**
 * 個数指定欄のプレースホルダ。
 *
 * 「アメ在庫＋睡眠」では在庫が個数を決めるので、**その行が使うアメ数**を出す。
 * 空欄のままだと「アメを使わない行」と見分けが付かない。
 * 導出値なので、アメブ個数欄と同じくプレースホルダ（薄いグレー）で見せる（操作仕様§8）。
 */
function candyTargetPlaceholder(r: CalcRowView): string {
  const stock = calc.rowStockCandyTargetFor(r.id);
  return stock === undefined ? t('calc.row.candyTargetNone') : calc.fmtNum(stock);
}

function onCandyTargetFocus(r: CalcRowView) {
  candyTargetDraftByRowId[r.id] = displayCandyTarget(r);
}

function onCandyTargetDraftInput(rowId: string, value: string) {
  candyTargetDraftByRowId[rowId] = value;
}

function onCandyTargetBlur(r: CalcRowView) {
  const draft = candyTargetDraftByRowId[r.id];
  if (draft === undefined) return;
  delete candyTargetDraftByRowId[r.id];
  if (draft === displayCandyTarget(r)) return;

  calc.onRowCandyTarget(r.id, draft);
}

/**
 * 「到達可能」行のLvの呼び名（操作仕様§8.2）。
 *
 * この行のLvは**アメを使い終えた地点**で、睡眠EXPを含まない。**そのあとに睡眠が続く行だけ**
 * 「アメ到達Lv」と限定する。続かない行ではそれが最終到達点そのものなので限定語を付けない。
 *
 * 「そのあとに睡眠が続く」は2通りある。**睡眠目標が設定されているかで判定してはいけない**
 * （目標時間を寝終えた行は睡眠EXPが 0 になり、そこが最終到達点になる）。
 *
 * 1. 数値の睡眠目標で、これから乗る睡眠EXPが 1 以上ある
 * 2. 睡眠EXPを導出しないモード（すべて睡眠 / アメ在庫＋睡眠）で、残EXPが正
 *    — この2つは `S = 0` なので 1 では拾えない。残りは隣に出る「残EXP 約N日」が担当する
 */
function reachedLevelLabelKey(r: CalcRowView): string {
  if (calc.rowSleepExpFor(r.id) > 0) return "calc.row.candyReachedLv";
  const sleepCoversRest = r.sleepTargetMode !== undefined
    && (rowP(r)?.shortage.expToTarget ?? 0) > 0;
  return sleepCoversRest ? "calc.row.candyReachedLv" : "calc.row.reachedLv";
}

/**
 * 残EXPを埋める時間の表示用データ。行ごとに1回だけ `rowRemainingTimeFor` を引く
 * （アイテム欄のチケット枚数も同じ値を使う）。どちらの時間かはストアが `kind` で返す。
 */
const rowRemainingTimeMap = computed(() => {
  const map = new Map<string, RowRemainingTime | null>();
  for (const r of calc.rowsView.value) {
    map.set(r.id, calc.rowRemainingTimeFor(r.id, rowP(r)?.shortage.expToTarget ?? 0));
  }
  return map;
});

type RemainingTimeView = { testid: string; text: string; halfHint: boolean };

/** 残EXPの時間。`kind` で書式を選ぶだけ（モードの判定はストアが済ませている） */
function remainingTimeView(rowId: string): RemainingTimeView | null {
  const time = rowRemainingTimeMap.value.get(rowId);
  if (!time) return null;
  if (time.kind === "napIsland") {
    return {
      testid: "result-nap-time",
      text: `${t("calc.row.napIslandTime")} ${formatNapIslandDuration(time.result.minutes, getSleepTimeFormatTokens(), "full")}`,
      halfHint: time.ticketHalf,
    };
  }
  const text = formatSleepTimeResult(time.result, getSleepTimeFormatTokens());
  return text ? { testid: "result-sleep-time", text, halfHint: false } : null;
}

type ReachLevelView = { testid: string; labelKey: string; text: string };

/**
 * 「睡眠到達Lv」「島到達Lv」の表示文（設計書『睡眠育成の拡張』§3、『おひるね島』§6.3）。出さない行では null。
 *
 * 規則は `calcSleepReachLevel` が正本で、ここは書式だけを持つ。
 * **「約」は Lv70 でも付ける。** 小数を落とすのは分母が無いから（§3.4）で、
 * 推定値であること（§3.9）は変わらない。
 *
 * **睡眠は「これから寝る時間」を括弧で添える。** 隣の残EXPが「目標Lvまで 約96日（1248時間）」で、
 * こちらは「睡眠目標を寝きった時点」という**別の時間軸**なので、
 * 同じ単位（これから寝る時間）を並べて読み分けられるようにする（§3.11）。
 * 島は隣の「おひるね島 〇日〇時間〇分」と同じ時点なので括弧は付けない。
 *
 * **アメ不足・かけら不足がある行は、目標に届かなくても着地点を出す**。
 * 不足で目標まで届かないとき、睡眠（・島）のあとどこまで上がるのかが画面から読めないため。
 * 不足の判定は不足チップと同じ律速要因（`rowShortage` の `limiting`）。
 */
function reachLevelView(r: CalcRowView): ReachLevelView | null {
  const p = rowP(r);
  const after = calc.rowReachAfterRemainingFor(r.id);
  if (!p || !after) return null;

  const params = {
    reachedLevel: p.reachableLine.level,
    reachedExpInLevel: p.reachableLine.expInLevel,
    sleepExp: after.kind === "napIsland" ? after.napGainedExp : after.sleepExp,
    targetLevel: p.targetLevel,
    targetExpInLevel: p.targetExpInLevel,
    expType: r.expType,
  };
  const limiting = rowShortage(r).limiting;
  const reach = limiting === "candy" || limiting === "shards"
    ? calcSleepLandingLevel(params)
    : calcSleepReachLevel(params);
  if (!reach.shown) return null;

  return after.kind === "napIsland"
    ? { testid: "result-nap-reached-level", labelKey: "calc.row.napReachedLv", text: formatReachLevelText(t, reach) }
    : { testid: "result-sleep-reached-level", labelKey: "calc.row.sleepReachedLv", text: formatReachLevelText(t, reach, after.hours) };
}

function getSleepTimeFormatTokens(): SleepTimeFormatTokens {
  return sleepTimeFormatTokens(t);
}

/**
 * オンボーディングのダミー結果行に出す睡眠時間。設定値に左右されないよう固定にしている。
 * 残り440EXP・1日8.5h・睡眠EXPボーナス0体・GSD込みで `calcSleepTimeForExp` が返す値と一致する。
 * ダミー行の数値（CalcPanel の calcEmpty__demo）を変えるときはここも合わせること。
 */
const onboardingSleepTimeText = computed(() =>
  formatSleepTimeResult(
    { kind: "long-term-estimate", requiredDays: 5, totalMinutes: 5 * 8.5 * 60, growthIncenseCount: 0, skipsLastDayIncense: false },
    getSleepTimeFormatTokens()
  )
);

// PokemonPlanResult への直接アクセス: calc.getPokemonResult(rowId) を使用

// アイテム使用リストの項目型
// `valueText` は表示用の完成文字列（チケットの「2枚（2枚目は3分）」など）。無ければ `value` をそのまま出す
type ItemUsageItem = { label: string; value: number; valueText?: string; isDanger: boolean };

// アイテム使用リストの赤字判定モード（個数指定行は目標まで行と同値になったため廃止。設計書§4.2）
type ItemDangerMode = 'target' | 'reachable';

// 共通ヘルパー: アイテム使用リストを生成
function buildItemUsageList(
  r: CalcRowView,
  mode: ItemDangerMode,
  pCached?: PokemonPlanResult | null,
  // 成長のお香は目標まで行と到達可能行で同じ値なので、行あたり1回だけ数えて渡す。
  growthIncenseCached?: number,
  // おひるね島のチケット枚数も目標まで行と到達可能行で同じなので、行あたり1回だけ引いて渡す。
  remainingCached?: RowRemainingTime | null
): ItemUsageItem[] {
  const p = pCached !== undefined ? pCached : rowP(r);
  if (!p) return [];

  // モードに応じてアイテムソースを決定
  const sourceLine: PokemonPlanLine = mode === 'target' ? p.targetLine : p.reachableLine;
  const sourceItems = sourceLine.candySupply;

  const items: ItemUsageItem[] = [];
  const typeName = getTypeName(r.pokemonType ?? "unknown", locale.value);
  const uniLabel = t("calc.export.labelUni");

  // 赤字判定関数。
  // 目標まで行・到達可能行とも万能Sのみ、アメが律速のときに赤字（設計書§10.15）。
  // 個数指定＝目標になったため、個数指定ありでも抑止しない（設計書§4.9）。
  const getDanger = (itemType: 'typeS' | 'typeM' | 'uniS' | 'uniM' | 'uniL'): boolean => {
    if (itemType === 'uniS') return p.constraintDiagnosis.limitingFactor === 'candy';
    return false;
  };

  // タイプアメ
  if (sourceItems.type.s > 0) {
    items.push({ label: `${typeName}S`, value: sourceItems.type.s, isDanger: getDanger('typeS') });
  }
  if (sourceItems.type.m > 0) {
    items.push({ label: `${typeName}M`, value: sourceItems.type.m, isDanger: getDanger('typeM') });
  }

  // 万能アメ
  if (sourceItems.universal.s > 0) {
    items.push({ label: `${uniLabel}S`, value: sourceItems.universal.s, isDanger: getDanger('uniS') });
  }
  if (sourceItems.universal.m > 0) {
    items.push({ label: `${uniLabel}M`, value: sourceItems.universal.m, isDanger: getDanger('uniM') });
  }
  if (sourceItems.universal.l > 0) {
    items.push({ label: `${uniLabel}L`, value: sourceItems.universal.l, isDanger: getDanger('uniL') });
  }

  // 成長のお香。アメと違って在庫も律速も持たないので赤字にはしない。
  // 睡眠設定から決まる値で「目標まで」「到達可能」のどちらでも同じ個数になる。
  // 「すべて睡眠」の行はアメを1個も配らないので、リストはお香だけになる。
  const growthIncense = growthIncenseCached ?? calc.rowGrowthIncenseCountFor(r.id);
  if (growthIncense > 0) {
    items.push({ label: t("calc.row.growthIncense"), value: growthIncense, isDanger: false });
  }

  // おひるね島のチケット。お香と同じく赤字にしない。チケットを使わない答え（枚数 0）は出さない。
  if (remainingCached?.kind === "napIsland" && remainingCached.result.ticketCount > 0) {
    const { ticketCount, lastTicketMinutes } = remainingCached.result;
    items.push({
      label: t("calc.row.napTicket"),
      value: ticketCount,
      valueText: formatNapTicketCount(ticketCount, lastTicketMinutes, NAP_ISLAND_TICKET_MINUTES, getSleepTimeFormatTokens(), {
        count: (count) => t("calc.row.napTicketCount", { count }),
        countWithLast: (count, duration) => t("calc.row.napTicketCountWithLast", { count, duration }),
      }),
      isDanger: false,
    });
  }

  return items;
}

function getSurplusValue(r: CalcRowView, mode: ItemDangerMode): number {
  const p = rowP(r);
  if (!p) return 0;
  return mode === 'target' ? lineSurplus(p.targetLine) : candyRemainder(p).surplus;
}

/** 行ごとのアイテム内訳（1 computed にまとめ、行あたり rowP は1回だけ） */
const rowItemUsageMaps = computed(() => {
  const target = new Map<string, ItemUsageItem[]>();
  const reachable = new Map<string, ItemUsageItem[]>();
  for (const r of calc.rowsView.value) {
    const p = rowP(r);
    const growthIncense = calc.rowGrowthIncenseCountFor(r.id);
    const remaining = rowRemainingTimeMap.value.get(r.id) ?? null;
    target.set(r.id, buildItemUsageList(r, "target", p, growthIncense, remaining));
    reachable.set(r.id, buildItemUsageList(r, "reachable", p, growthIncense, remaining));
  }
  return { target, reachable };
});

// 「目標まで」行の表示条件は `rowItemUsageMaps.target` の中身をそのまま見る（到達可能行と同じ形）。
// かつては candySupply を直接読み直す `hasItemUsage` を持っていたが、
// 判定と中身が別々になるため、成長のお香を足したときに「お香だけの行で枠が出ない」事故になった。
// 種族アメだけで足りた行は中身が空になるので、これまでどおり枠ごと出ない。

/**
 * `rowSleepBonusBreakdownFor` は計画日数ぶんを再集計するので、行ごとに1回だけ呼ぶ。
 * その1回の結果から同じ `needed` 期間を表・イベント一覧・通知へ配り、
 * 「表に出ていないイベントが一覧に出る」期間の配線事故を防ぐ。
 * 純関数が `undefined` を返した行は、結果行のリンクも明細も出さないため Map に入れない。
 */
const rowBonusPanelMap = computed(() => {
  const map = new Map<string, BonusPanelView>();
  const translate = (key: string, params?: Record<string, unknown>) => t(key, params as never);
  for (const r of calc.rowsView.value) {
    // 計画日数ぶんの重い再集計は行ごとに1回だけ。その結果を表示専用の純関数へ渡す。
    const breakdown = calc.rowSleepBonusBreakdownFor(r.id);
    const view = buildBonusPanelView({
      contributions: breakdown.contributions,
      nights: breakdown.nights,
      neededFrom: breakdown.neededFrom,
      neededTo: breakdown.neededTo,
      realEvents: calc.realOccurrences.value,
      projectedEvents: calc.projectedOccurrences.value,
      flowers: sleepExpEventFlowers,
      flowerSegments: calc.blueSeedSegments.value,
      shifts: calc.blueSeedShifts.value,
      t: translate,
      locale: locale.value as AppLocale,
      fmtNum: calc.fmtNum,
    });
    if (view) map.set(r.id, view);
  }
  return map;
});

// ============================================================
// 不足表示（赤字・不足チップ・レベルピッカーのラベル）
// ============================================================

const SHORTAGE_LABEL_KEYS = {
  candy: 'calc.row.candyShortage',
  boost: 'calc.row.boostCandyShortage',
  shards: 'calc.row.shardsShortage',
} as const;

/**
 * 行の不足表示のビューモデル。**画面に出る不足の表現はすべてここから引く。**
 *
 * ### 律速要因（`limiting`）で1つに絞る
 *
 * `shortage.candyToTarget` / `dreamShardShortage` は **他の制約を理論値に置いた独立仮定**の値
 * （`calcDiagnosis` が `byCandy` / `byShards` を別々に simulate している）。非0のものを全部出すと、
 * 必要量がたまたま残り在庫以下に収まった行だけアメ不足が消え、行ごとに1つ出たり2つ出たりして
 * 「どれが本質か」が読めない。そこで `limitingFactor` に一致するものだけを出す（設計書§10.12）。
 *
 * ### 赤の意味は「足りない」ではなく「今これが効いている」
 *
 * 資源ごとの充足で塗ると、律速がかけらへ移ったときに**アメ不足が悪化しているのにアメが黒へ戻る**
 * という逆転が起きる。「赤は1つだけ」と「一度赤くなったら戻らない」は論理的に両立しないため、
 * 赤の意味の方を変えた（設計書§10.15）。目標Lvピッカーのラベルも同じ基準。
 *
 * ### アメブ枠不足だけは別軸
 *
 * `boostCandyUnavailable` は**目標到達の可否と切り離した**指標で、到達している行にも出る
 * （`.agent/level-planner-allocation-policy-spec.md` §4）。`limitingFactor` は未到達の行でしか
 * 非nullにならないので、律速に混ぜると可視化が消える。ラベルはアメブ目標Lvピッカーが担当する。
 *
 * ### チップの置き場所
 *
 * `chips` を出してよいのは「到達可能」行（`resultRowReachable`）だけ。
 * 「目標まで」行は在庫を無視した理論値なので、在庫と突き合わせた結果である不足は持たない。
 * 「目標まで」行へ不足を複製する実装が過去に何度も復活しているが、追加しないこと。
 */
type RowShortageView = {
  /** 赤くする資源。`limitingFactor` そのもの（不足量が0でも赤くする） */
  limiting: ShortageType | null;
  /** アメブ枠が確保できなかったか */
  boostQuota: boolean;
  /** 「到達可能」行に出す不足チップ。律速 → アメブ枠 の順 */
  chips: { label: string; value: string }[];
  /** 目標Lvピッカーのラベル（アメ不足 / かけら不足） */
  targetPickerLabel: string | null;
  /** アメブ目標Lvピッカーのラベル（アメブ不足） */
  boostPickerLabel: string | null;
};

const EMPTY_ROW_SHORTAGE: RowShortageView = {
  limiting: null, boostQuota: false, chips: [], targetPickerLabel: null, boostPickerLabel: null,
};

function buildRowShortage(p: PokemonPlanResult | null): RowShortageView {
  if (!p) return EMPTY_ROW_SHORTAGE;

  // `limitingFactor === 'boost'` は実質発生しない。アメブ枠の不足は通常アメで補填されるため
  // 枠を取られた行も目標へ到達し、到達すれば limitingFactor は null になる。
  // 根拠は single-pipeline.test.ts「アメブ枠を取られた行は通常アメで補填されて到達し、
  // 律速要因にはならない」。来た場合もピッカーのラベルはアメブ側が担当する。
  const limiting = p.constraintDiagnosis.limitingFactor;
  const limitingAmount = limiting === 'candy'
    ? p.shortage.candyToTarget
    : limiting === 'shards' ? p.shortage.dreamShardShortage : 0;
  const boostQuota = Math.max(0, p.shortage.boostCandyUnavailable);

  const chips: { label: string; value: string }[] = [];
  // 律速 → アメブ枠 の順。原因として重い方を先に置く。
  if (limiting && Number.isFinite(limitingAmount) && limitingAmount > 0) {
    chips.push({ label: t(SHORTAGE_LABEL_KEYS[limiting]), value: calc.fmtNum(limitingAmount) });
  }
  if (boostQuota > 0) {
    chips.push({ label: t(SHORTAGE_LABEL_KEYS.boost), value: calc.fmtNum(boostQuota) });
  }

  return {
    limiting,
    boostQuota: boostQuota > 0,
    chips,
    // ピッカーは自分が操作する対象の不足だけを担当する。
    targetPickerLabel: limiting === 'candy' || limiting === 'shards'
      ? t(SHORTAGE_LABEL_KEYS[limiting])
      : null,
    boostPickerLabel: boostQuota > 0 ? t(SHORTAGE_LABEL_KEYS.boost) : null,
  };
}

const rowShortages = computed(() => {
  const map = new Map<string, RowShortageView>();
  for (const r of calc.rowsView.value) map.set(r.id, buildRowShortage(rowP(r)));
  return map;
});

function rowShortage(r: CalcRowView): RowShortageView {
  return rowShortages.value.get(r.id) ?? EMPTY_ROW_SHORTAGE;
}

/**
 * 赤字判定。`rowShortage()` の薄いラッパー（テンプレートを読みやすく保つため）。
 *
 * 内訳（アメブ／通常アメ）の「通常アメ」は塗らない。アメが律速なら「アメ合計」だけを赤くする。
 */
function isDanger(r: CalcRowView, field: 'boost' | 'candy' | 'shards'): boolean {
  const s = rowShortage(r);
  return field === 'boost' ? s.boostQuota : s.limiting === field;
}

const BOOST_QUOTA_HINT_KEYS = {
  count: 'calc.row.boostCandyOverQuota',
  reach: 'calc.row.boostReachOverQuota',
} as const;

/** 睡眠EXPによる頭打ちの案内（アメ在庫＋睡眠の在庫の頭打ちは出さない。isBoostCapActive）。 */
function boostCapHint(r: CalcRowView): string | undefined {
  return r.ui.boostCapActive ? t('calc.row.boostSleepCapHint', { level: r.ui.boostReachLevelMax }) : undefined;
}

/**
 * 睡眠の頭打ちを警告にせず、注記として出す行。アメブ目標Lvが自動（ピッカーで選んでおらず、アメブ個数も未入力）の行。
 *
 * 既定のアメブ目標Lvが目標Lvと同じだと、睡眠目標のある行では必ず T' を超えて頭打ちになる。
 * 「目標までアメブ」が「T' までアメブ」になるだけで意図どおりなので、赤枠・⚠️ にはしない
 * （睡眠EXPだけで目標へ届く行も同じ）。破線（boostSleepCapped）は
 * 「それ以上上げられない」ことを表すので、こちらでも出す。
 * ピッカーで選んだ行・アメブ個数を手入力した行は、自分で選んだ値が頭打ちになっているので警告のまま（従来どおり）。
 */
function isBoostCapNoteOnly(r: CalcRowView): boolean {
  return r.ui.boostCapActive
    && ((r.boostReachAuto !== false && r.boostOrExpAdjustment === undefined) || r.ui.boostMinimized);
}

/**
 * アメブ枠超過の警告文。減らす対象が欄によって違うので、持ち主（`ui.boostQuotaViolation`）から引く。
 *
 * 持ち主の判定はストア側が持つ。ここで `boostOrExpAdjustment` の有無を見て組み立て直すと、
 * 保存表現の都合が UI の分岐に漏れる。
 */
function boostQuotaHint(r: CalcRowView): string | undefined {
  const owner = r.ui.boostQuotaViolation;
  return owner ? t(BOOST_QUOTA_HINT_KEYS[owner]) : undefined;
}

/**
 * アメブ目標Lv欄にかかっている制限の一覧。マークの有無と tooltip の本文をここから引く。
 * 打ち手が要る順（枠超過 → 睡眠または在庫の頭打ち）に並べる。ポップオーバー内の順序と同じ。
 */
function boostReachWarnings(r: CalcRowView): string[] {
  const warnings: string[] = [];
  if (r.ui.boostQuotaViolation === 'reach') warnings.push(t('calc.row.boostReachOverQuota'));
  const capHint = boostCapHint(r);
  if (capHint && !isBoostCapNoteOnly(r)) warnings.push(capHint);
  return warnings;
}

type BoostCandyHintWarnings = {
  quota?: string;
  cap?: string;
  minimizeFallback?: string;
  minimizeSharedStock?: string;
  adviceSurplus?: string;
  adviceReach?: string;
};

/**
 * アメブ個数の ? に出す警告。**? の赤枠とポップオーバーの本文はどちらもここから引く。**
 * 別々の式にすると、警告を足したときに片方だけ更新して食い違う。
 *
 * - quota: アメブ枠の超過。このヒントの中から上限そのものを変えられるので、打ち手の1つとして併記する
 * - cap: 睡眠の頭打ち（アメブ側の話なので、アメ個数指定のヒントには出さない）。
 *   アメブ目標Lvが自動の行では警告にしない（isBoostCapNoteOnly。注記は hintBoostCapNote）
 * - minimizeFallback: アメブ最小化（設定、またはこのポケモンだけ）が ON なのに、この行に回るアメ在庫で目標Lvに届かず元のアメブ個数・アメブ目標Lvを使っている
 * - minimizeSharedStock: 上に同じアメを使う行があり、在庫をそちらが先に使った（minimizeFallback の補足。単独では出ない）
 * - adviceSurplus / adviceReach: 境界の行で、アメブを減らすと余りが減る・目標Lvに届く（計算機はアメブを余りの都合で減らさないので、
 *   おすすめとして知らせる。`PokemonPlanResult.boostAdvice`。境界修正設計書 §9.3）
 *
 * 「すべて睡眠」の案内は含めない。ユーザーが選んだモードで欄が無効になっている理由の説明で、
 * 直すべき問題ではない（赤くすると入力エラーのように見える）。
 */
function boostCandyHintWarnings(r: CalcRowView): BoostCandyHintWarnings {
  return {
    quota: boostQuotaHint(r),
    cap: isBoostCapNoteOnly(r) ? undefined : boostCapHint(r),
    minimizeFallback: r.ui.boostMinimizeFallback
      ? t('calc.row.boostMinimizeFallbackHint', { count: calc.fmtNum(r.ui.boostMinimizeFallbackNeededCandy ?? 0) })
      : undefined,
    minimizeSharedStock: r.ui.boostMinimizeFallbackSharedStock ? t('calc.row.boostMinimizeSharedStockHint') : undefined,
    ...boostAdviceWarnings(r),
  };
}

/** アメブを減らすと得なときのおすすめの文言（境界の行だけ。ソルバーが求めた `boostAdvice`） */
function boostAdviceWarnings(r: CalcRowView): Pick<BoostCandyHintWarnings, 'adviceSurplus' | 'adviceReach'> {
  const result = rowP(r);
  const advice = result?.boostAdvice;
  return {
    adviceSurplus: advice?.surplus
      ? t(result?.shardCarryover ? 'calc.row.boostAdviceUnusedHint' : 'calc.row.boostAdviceSurplusHint', {
        count: calc.fmtNum(advice.surplus.boostCandy),
        before: calc.fmtNum(advice.surplus.surplusBefore),
        after: calc.fmtNum(advice.surplus.surplusAfter),
        level: advice.surplus.levelAfter,
      })
      : undefined,
    adviceReach: advice?.reach ? t('calc.row.boostAdviceReachHint', { count: calc.fmtNum(advice.reach.boostCandy) }) : undefined,
  };
}

/** ヒントを開いている行のおすすめ（「{n}個にする」ボタン用） */
const hintBoostAdvice = computed(() => {
  const row = hintRow.value;
  return hintState.value.kind === 'boostCandy' && row ? rowP(row)?.boostAdvice ?? null : null;
});

/** おすすめのアメブ個数をその行のアメブ個数に入れる（アメブ個数欄へ入れたのと同じ） */
function applyBoostAdvice(count: number): void {
  const row = hintRow.value;
  if (!row) return;
  delete boostCandyDraftByRowId[row.id];
  calc.onRowBoostCandy(row.id, String(count));
}

/** ? の中に警告がある行（読み上げのラベル用）。行ごとにテンプレートから引くので、まとめて1回だけ求める。 */
const boostCandyHintWarningRowIds = computed(() => new Set(
  calc.rowsView.value
    .filter((r) => Object.values(boostCandyHintWarnings(r)).some((w) => w !== undefined))
    .map((r) => r.id),
));

/**
 * ? を赤枠にする行。睡眠の頭打ち（cap）だけでは赤くしない。
 * 睡眠目標を入れると頭打ちになるのは設定どおりの結果で、直すべき入力の誤りではないため。
 * 警告文（ポップオーバーの ⚠️）は残す。
 */
const boostCandyHintRedRowIds = computed(() => new Set(
  calc.rowsView.value
    .filter((r) => {
      const { cap: _cap, ...others } = boostCandyHintWarnings(r);
      return Object.values(others).some((w) => w !== undefined);
    })
    .map((r) => r.id),
));

// ヒントアイコン用
// ヒントポップオーバーの状態
type HintKind = 'boostCandy' | 'candyTarget' | 'restCapacity' | 'napTicketHalf' | 'carryover';

/**
 * ヒントの状態は**どの行のどのヒントか**と位置だけを持つ。
 *
 * 案内文をここへ焼き付けてはいけない。このポップオーバーの中からアメブ上限を変えられるので、
 * 超過を解消しても警告が消えないまま残る（開き直すまで直らない）。文言は行から都度引く。
 */
const hintState = ref<{ visible: boolean; left: number; top: number; kind: HintKind; rowId?: string }>({
  visible: false,
  left: 0,
  top: 0,
  kind: 'boostCandy'
});

const hintRow = computed(() =>
  hintState.value.rowId ? calc.rowsView.value.find((r) => r.id === hintState.value.rowId) ?? null : null
);

const minBoostCandyTargetLevel = ref<number>(MAX_LEVEL);
/** 個数指定では目標Lvに届かなかったときの、届くのに必要なアメ数。届いた・未計算なら null。 */
const minBoostNeededCandy = ref<number | null>(null);
/** 目標Lvの下限。現在Lvちょうどでは上げる余地がないので、その1つ上から。 */
const minBoostCandyTargetMin = computed(() => Math.min(MAX_LEVEL, (hintRow.value?.srcLevel ?? 0) + 1));
const canRunMinBoostForCandyTarget = computed(() => {
  const row = hintRow.value;
  return hintState.value.kind === "candyTarget"
    && row !== null
    && (row.candyTarget ?? 0) > 0
    && sleepTargetTraits(row).candy === "normal"
    && calc.boostKind.value !== "none"
    && row.srcLevel < MAX_LEVEL;
});

function onMinBoostCandyTargetLevelChange(level: number): void {
  minBoostCandyTargetLevel.value = level;
  minBoostNeededCandy.value = null;
}

// このポケモンだけのアメブ最小化。値は保存せず、設定 ON と同じく毎回導出する。
const showRowMinimizeBoost = computed(() => {
  const row = hintRow.value;
  if (hintState.value.kind !== "boostCandy" || !row || calc.minimizeBoost.value) return false;
  return row.boostMinimizeRow === true || calc.canSetRowMinimizeBoost(row.id);
});

function onRowMinimizeBoostChange(on: boolean): void {
  const row = hintRow.value;
  if (!row) return;
  calc.setRowMinimizeBoost(row.id, on);
}

function runMinBoostForCandyTarget(): void {
  const row = hintRow.value;
  if (!row || !canRunMinBoostForCandyTarget.value) return;
  const result = calc.applyMinBoostForCandyTarget(row.id, minBoostCandyTargetLevel.value);
  minBoostNeededCandy.value = result.kind === "unreachable" ? result.neededCandy : null;
}

// アメブ個数のヒントの警告。中身と出す条件は `boostCandyHintWarnings` が持つ。
/** 警告にしない睡眠の頭打ちの注記（isBoostCapNoteOnly）。アメブ個数のヒントにだけ出す。 */
const hintBoostCapNote = computed(() => {
  const row = hintRow.value;
  return hintState.value.kind === 'boostCandy' && row && isBoostCapNoteOnly(row) ? boostCapHint(row) : undefined;
});

const hintBoostCandyWarnings = computed<BoostCandyHintWarnings>(() => {
  const row = hintRow.value;
  return hintState.value.kind === 'boostCandy' && row ? boostCandyHintWarnings(row) : {};
});

/**
 * 「すべて睡眠」でアメ関連の欄が無効化されている理由。**破線の理由はここだけで読める。**
 *
 * 頭打ち（`boostCandyHintWarnings` の cap）と違い、**両方のヒントに出す。** すべて睡眠ではアメ個数指定も
 * 無効化されるので、アメブ側の話では済まない。
 *
 * title には出さない（スマホでは表示されない）。アメブ目標Lvは disabled でピッカーが
 * 開かないため、あちらの `note` も読めない。残る経路がこのヒントだけ。
 */
const hintAllSleepNote = computed(() => {
  // 入力欄が無効な理由は、アメブ・アメ個数指定のヒントだけに載せる。
  const kind = hintState.value.kind;
  const row = kind === 'boostCandy' || kind === 'candyTarget' ? hintRow.value : null;
  if (!row) return undefined;
  if (row.ui.noCandyHintKey !== null) return t(row.ui.noCandyHintKey);
  // 「アメ在庫＋睡眠」でもアメブは使えるので、無効なのは個数指定だけ。
  // アメブ個数のヒントには出さない（あちらの欄は無効になっていない）。
  if (sleepTargetTraits(row).candy === 'stockOnly' && kind === 'candyTarget') return t('calc.row.sleepTargetStockHint');
  return undefined;
});

/** 定員を超えた資源ごとの案内文。 */
const REST_CAPACITY_OVERFLOW_NOTE_KEY = {
  sleep: 'calc.row.sleepTeamOverflowNote',
  napIsland: 'calc.row.napIslandOverflowNote',
} as const satisfies Record<RestResource, string>;

function restCapacityOverflowNote(rowId: string): string {
  const resource = calc.rowRestCapacityOverflow(rowId);
  return resource === null ? '' : t(REST_CAPACITY_OVERFLOW_NOTE_KEY[resource]);
}

/**
 * 睡眠チーム（1晩5匹）などの定員からあふれた行の案内。
 * 赤い面（`--alert`）にはしない。制約違反ではなく「同時には実行できない」という
 * 段取りの話で、赤で塗ると入力エラーのように見える。
 */
const hintRestCapacityNote = computed(() =>
  hintState.value.kind === 'restCapacity' && hintState.value.rowId
    ? restCapacityOverflowNote(hintState.value.rowId)
    : undefined
);

/** 「おひるね島＋チケ」の答えが7日未満のときの注記。間違いではなく選べる情報なので、警告（⚠️）にしない */
const hintNapTicketHalfNote = computed(() =>
  hintState.value.kind === 'napTicketHalf' ? t('calc.row.napTicketHalfNote') : undefined
);

const hintPopoverRef = ref<HTMLElement | null>(null);

const {
  text: boostRemainingInputValue,
  focus: onBoostRemainingFocus,
  input: onBoostRemainingDraftInput,
  blur: onBoostRemainingBlur,
} = useDraftField(() => calc.boostCandyRemainingText.value, (v) => calc.onBoostCandyRemainingInput(v));

/**
 * ヒント（「？」と累計睡眠時間）を開いた後に大きさを測り、対象の近くへ置く（anchoredPlacement.ts）。
 * 位置はページ座標なので、ページがスクロールしても対象の行に付いて動く（.hintPopover--anchored）。
 */
async function placeHint(anchor: Element, popover: () => HTMLElement | null, state: { left: number; top: number }): Promise<void> {
  await nextTick();
  const el = popover();
  if (el) Object.assign(state, placeNearAnchor(anchor, el));
}

async function showHint(ev: MouseEvent, row?: CalcRowView, kind: HintKind = 'boostCandy') {
  const anchor = (ev.currentTarget ?? ev.target) as Element;
  minBoostNeededCandy.value = null;
  if (kind === "candyTarget" && row) {
    minBoostCandyTargetLevel.value = Math.min(MAX_LEVEL, Math.max(row.srcLevel + 1, row.dstLevel));
  }
  hintState.value = { visible: true, left: 0, top: 0, kind, rowId: row?.id };
  await placeHint(anchor, () => hintPopoverRef.value, hintState.value);
}

// ヒントを閉じる前に入力中の欄を確定させる。起きるのは、iOS でフォーカスできない要素
// （外側の .hintOverlay）を押したときや、ホイールで閉じたとき（closeAllHints）。
function closeHint() {
  commitFocusedInput(hintPopoverRef.value);
  hintState.value.visible = false;
}

// ── 睡眠ヒント専用ポップオーバー ──
const sleepHintState = ref<{ visible: boolean; rowId: string; left: number; top: number }>({
  visible: false, rowId: "", left: 0, top: 0,
});
const sleepHintPopoverRef = ref<HTMLElement | null>(null);

const sleepHintRowSleepHours = computed(() => {
  if (!sleepHintState.value.visible) return 0;
  const row = calc.rowsView.value.find(r => r.id === sleepHintState.value.rowId);
  return row?.sleepHours ?? 0;
});

/**
 * 累計睡眠時間の入力（仕様書 §8.1）。他の数値欄と同じくドラフトで持ち、blur で確定する。
 * change では確定しないこと（テンキーで書き換えた値では change が出ない。useNumericKeypad.ts）。
 */
const {
  text: sleepHintHoursInputValue,
  focus: onSleepHintHoursFocus,
  input: onSleepHintHoursInput,
  blur: onSleepHintHoursBlur,
} = useDraftField(
  () => String(sleepHintRowSleepHours.value),
  (v) => calc.setRowSleepHours(sleepHintState.value.rowId, normalizeSleepHoursInput(v)),
);

async function showSleepHint(ev: MouseEvent, rowId: string) {
  const anchor = (ev.currentTarget ?? ev.target) as Element;
  sleepHintState.value = { visible: true, rowId, left: 0, top: 0 };
  await placeHint(anchor, () => sleepHintPopoverRef.value, sleepHintState.value);
}

function closeSleepHint() {
  commitFocusedInput(sleepHintPopoverRef.value);
  sleepHintState.value.visible = false;
}

function closeAllHints(): void {
  if (hintState.value.visible) closeHint();
  if (sleepHintState.value.visible) closeSleepHint();
}

// スクロールしようとしたらヒントを閉じる（仕組みは useDismissOnScroll.ts。設定のヒントと共用）
useDismissOnScroll(() => hintState.value.visible || sleepHintState.value.visible, closeAllHints);

function openSleepSettings() {
  closeSleepHint();
  emit('open-settings');
}

</script>
