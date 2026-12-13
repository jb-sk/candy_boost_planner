<template>
  <div ref="root" class="exportStats">
    <div
      v-for="card in cards"
      :key="card.key"
      class="statCard"
      :class="`statCard--${card.key}`"
      :style="{ '--card-weight': cardWeight(card.key, cards.length) }"
      data-testid="statCard"
    >
      <div class="statCard__label">{{ card.label }}</div>
      <div class="statCard__value">
        <span>{{ card.value }}</span>
      </div>
      <button
        v-if="card.sticker"
        type="button"
        class="usageSticker"
        :data-testid="card.key + 'Sticker'"
        :aria-label="card.sticker.description"
        @click="toggleSticker($event, card.key)"
        @blur="openSticker = null"
        @keydown.esc="dismissSticker"
      >
        <svg :viewBox="`0 0 ${STICKER.width} ${STICKER.height}`" aria-hidden="true" focusable="false">
          <g :transform="`rotate(${STICKER.angle} ${STICKER.centerX} ${STICKER.centerY})`">
            <path :d="STICKER.face" class="usageSticker__shadow" transform="translate(0 2)" fill="#16385a" opacity=".22" />
            <path :d="STICKER.face" class="usageSticker__face" stroke="white" stroke-width="3" />
            <path v-if="card.sticker.sparkle" :d="STICKER.stars" fill="#ffbd15" stroke="white" stroke-width="1.4" data-testid="boostSparkles" />
            <path v-else :d="STICKER.rays" class="usageSticker__rays" />
            <text :x="STICKER.centerX" :y="STICKER.baseline" text-anchor="middle">{{ card.sticker.text }}</text>
          </g>
        </svg>
        <span class="usageSticker__tip" :class="{ 'is-open': openSticker === card.key }" aria-hidden="true">{{ card.sticker.description }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { cardWeight } from "../export/exportImageLayout";
import type { ExportStatCard } from "../export/exportImageModel";
import { STICKER } from "../export/usageSticker";

const props = defineProps<{ cards: ExportStatCard[] }>();
const root = ref<HTMLElement | null>(null);
const openSticker = ref<ExportStatCard["key"] | null>(null);

function toggleSticker(event: MouseEvent, key: ExportStatCard["key"]) {
  // タップでボタンにフォーカスしない Safari でも、外を押したら blur で閉じる。
  (event.currentTarget as HTMLButtonElement).focus();
  openSticker.value = openSticker.value === key ? null : key;
}

function dismissSticker(event: KeyboardEvent) {
  if (!openSticker.value) return;
  event.stopPropagation();
  openSticker.value = null;
}

// 元のサイズで測り直すので、画面を広げたときは縮小を解除できる。
function fitShardTotal() {
  const value = root.value?.querySelector<HTMLElement>(".statCard--shards .statCard__value");
  const text = value?.querySelector("span");
  if (!value || !text) return;
  text.style.fontSize = "";
  const available = value.clientWidth;
  const width = text.getBoundingClientRect().width;
  if (available > 0 && width > available) {
    text.style.fontSize = `${(available - 1) / width}em`;
  }
}

watch(() => props.cards, fitShardTotal, { flush: "post" });
onMounted(() => {
  fitShardTotal();
  if (document.fonts) void document.fonts.ready.then(fitShardTotal);
  window.addEventListener("resize", fitShardTotal);
});
onUnmounted(() => window.removeEventListener("resize", fitShardTotal));
</script>
