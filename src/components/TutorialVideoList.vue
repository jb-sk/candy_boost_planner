<template>
  <section class="tutorialVideos" data-testid="help-videos">
    <button
      type="button"
      class="tutorialVideos__toggle"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="open ? LIST_ID : undefined"
      data-testid="help-videos-toggle"
      @click="emit('update:open', !open)"
    >
      <span class="tutorialVideos__heading">{{ t("help.videos.title") }}</span>
      <span class="tutorialVideos__total">{{ totalLabel }}</span>
      <svg class="tutorialVideos__chevron" :class="{ 'tutorialVideos__chevron--open': open }" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
    <!-- 閉じている間は描画しない（サムネイルを読み込まない）。 -->
    <ul v-if="open" :id="LIST_ID" ref="listRef" class="tutorialVideos__list">
      <li v-for="video in videos" :key="video.id" class="tutorialVideos__row">
        <button type="button" class="tutorialVideos__item" :data-video-id="video.id" @click="emit('select', video)">
          <img class="tutorialVideos__thumb" :src="tutorialVideoUrls(locale, video).thumbnail" width="54" height="96" alt="">
          <span class="tutorialVideos__text">
            <span class="tutorialVideos__title">{{ video.title }}</span>
            <span class="tutorialVideos__summary">{{ video.summary }}</span>
            <span class="tutorialVideos__duration">{{ formatClockDuration(video.durationSec) }}</span>
          </span>
          <span class="tutorialVideos__play" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18"><path d="M9 6.5v11l9-5.5z" fill="currentColor" /></svg>
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
  formatClockDuration,
  totalDurationSec,
  tutorialVideoUrls,
  type TutorialVideo,
} from "../config/tutorialVideos";
import { focusWithoutScroll } from "../utils/focusWithoutScroll";

const LIST_ID = "help-videos-list";

const props = defineProps<{
  videos: readonly TutorialVideo[];
  open: boolean;
}>();

const emit = defineEmits<{
  (e: "update:open", open: boolean): void;
  (e: "select", video: TutorialVideo): void;
}>();

const { t, locale } = useI18n();
const listRef = ref<HTMLElement | null>(null);

const totalLabel = computed(() => {
  const total = totalDurationSec(props.videos);
  const min = Math.floor(total / 60);
  const sec = total % 60;
  const duration = sec === 0
    ? t("help.videos.durationMin", { min })
    : t("help.videos.durationMinSec", { min, sec });
  return t("help.videos.total", { count: props.videos.length, duration });
});

/** 再生画面から一覧へ戻ったとき、見ていた動画の行へフォーカスを戻す。 */
function focusVideo(id: string): void {
  const item = listRef.value ? listRef.value.querySelector<HTMLElement>(`[data-video-id="${id}"]`) : null;
  if (item) focusWithoutScroll(item);
}

defineExpose({ focusVideo });
</script>
