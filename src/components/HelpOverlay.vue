<template>
  <div class="modal-overlay help-overlay" @click.self="$emit('close')">
    <div ref="modalRef" class="modal" tabindex="-1" role="dialog" aria-modal="true" :aria-label="t('help.title')">
      <header class="modal__header">
        <h2 class="modal__title">{{ t("help.title") }}</h2>
        <button class="modal__close" type="button" @click="$emit('close')" :aria-label="t('common.close')">×</button>
      </header>
      <div ref="bodyRef" class="modal__body" data-testid="help-panel-usage">
        <!-- 再生画面ではガイドを隠すだけにして、一覧の開閉と読み込んだサムネイルを残す。 -->
        <div v-show="!playingVideo">
          <TutorialVideoList
            v-if="tutorialVideos.length > 0"
            ref="videoListRef"
            v-model:open="videosOpen"
            :videos="tutorialVideos"
            @select="openVideo"
          />

          <section class="section">
            <h3>{{ t("help.results.title") }}</h3>
            <ul>
              <li><strong>{{ t("calc.row.required") }}</strong> {{ t("help.results.target") }}</li>
              <li><strong>{{ t("calc.row.used") }}</strong> {{ t("help.results.reachable") }}</li>
            </ul>
            <p>{{ t("help.results.amount") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.order.title") }}</h3>
            <p>{{ t("help.order.desc") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.reassign.title") }}</h3>
            <p>{{ t("help.reassign.desc") }}</p>
            <p>{{ t("help.reassign.reset") }}</p>
            <p>{{ t("help.reassign.minimum") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.optimize.title") }}</h3>
            <p>{{ t("help.optimize.desc") }}</p>
            <p>{{ t("help.optimize.saving") }}</p>
            <p>{{ t("help.optimize.lock") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.allocation.title") }}</h3>
            <p>{{ t("help.allocation.desc") }}</p>
            <p><strong>{{ t("help.allocation.priority") }}</strong></p>
            <p>{{ t("help.allocation.items") }}</p>
            <p>{{ t("help.allocation.carryover") }}</p>
            <p>{{ t("help.allocation.policy") }}</p>
            <ul>
              <li><strong>{{ t("settings.itemCompareModeSurplusFirst") }}</strong> {{ t("help.allocation.surplus") }}</li>
              <li><strong>{{ t("settings.itemCompareModeSurplusGateFirst") }}</strong> {{ t("help.allocation.balanced") }}</li>
              <li><strong>{{ t("settings.itemCompareModeLegacyImproved") }}</strong> {{ t("help.allocation.exp") }}</li>
            </ul>
            <p>{{ t("help.allocation.fallback") }}</p>
            <p>{{ t("help.allocation.optimizationScope") }}</p>
            <p>{{ t("help.allocation.bag") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.sleep.title") }}</h3>
            <p>{{ t("help.sleep.hours") }}</p>
            <p>{{ t("help.sleep.desc") }}</p>
            <p>{{ t("help.sleep.setup") }}</p>
            <p>{{ t("help.sleep.stock") }}</p>
            <p>{{ t("help.sleep.nap") }}</p>
            <p>{{ t("help.sleep.breakdown") }}</p>
          </section>

          <section class="section">
            <h3>{{ t("help.incense.title") }}</h3>
            <p>{{ t("help.incense.desc") }}</p>
            <ul>
              <li>{{ t("help.incense.gsd") }}</li>
              <li>{{ t("help.incense.seed") }}</li>
            </ul>
          </section>

          <section class="section">
            <h3>{{ t("help.data.title") }}</h3>
            <h4>{{ t("help.data.importTitle") }}</h4>
            <p>{{ t("help.data.import") }}</p>
            <h4>{{ t("help.data.planTitle") }}</h4>
            <p>{{ t("help.data.plan") }}</p>
            <h4>{{ t("help.data.backupTitle") }}</h4>
            <p>{{ t("help.data.backup") }}</p>
          </section>

          <details class="section">
            <summary>{{ t("help.sleepFormula.title") }}</summary>
            <ul class="formula__list">
              <li>
                <strong>{{ t("help.sleepFormula.scoreTitle") }}</strong>
                <code>{{ t("help.sleepFormula.scoreFormula") }}</code>
                <span class="formula__note">{{ t("help.sleepFormula.scoreNote") }}</span>
              </li>
              <li>
                <strong>{{ t("help.sleepFormula.expTitle") }}</strong>
                <code>{{ t("help.sleepFormula.expFormula") }}</code>
                <span class="formula__note">{{ t("help.sleepFormula.bonusNote") }}</span>
                <span class="formula__note">{{ t("help.sleepFormula.natureNote") }}</span>
              </li>
              <li>
                <strong>{{ t("help.sleepFormula.outerTitle") }}</strong>
                <code>{{ t("help.sleepFormula.outerFormula") }}</code>
                <span class="formula__note">{{ t("help.sleepFormula.gsdFormula") }}</span>
                <span class="formula__note">{{ t("help.sleepFormula.outerNote") }}</span>
              </li>
            </ul>
          </details>

          <section class="section">
            <h3>{{ t("help.credits.title") }}</h3>
            <p class="section__desc">{{ t("help.credits.desc") }}</p>
            <ul class="credits__list">
              <li>
                <a href="https://nitoyon.github.io/pokesleep-tool/iv/" target="_blank" rel="noopener noreferrer">{{ t("help.credits.nitoyon") }}</a>
                <span class="credits__note">{{ t("help.credits.pokemonData") }}</span>
              </li>
              <li>
                <a href="https://pks.raenonx.cc/" target="_blank" rel="noopener noreferrer">{{ t("help.credits.raenonx") }}</a>
                <span class="credits__note">{{ t("help.credits.expTable") }}</span>
              </li>
              <li>
                <a href="https://wikiwiki.jp/poke_sleep/" target="_blank" rel="noopener noreferrer">{{ t("help.credits.pokeSleepWiki") }}</a>
                <span class="credits__note">{{ t("help.credits.pokeSleepWikiNote") }}</span>
              </li>
              <li>
                <a :href="readmeUrl" target="_blank" rel="noopener noreferrer">{{ t("help.credits.readme") }}</a>
                <span class="credits__note">{{ t("help.credits.readmeNote") }}</span>
              </li>
            </ul>
          </section>
        </div>

        <!-- 行を押した処理の中で再生を頼めるよう、隠したまま置いておく（src を付けるまで何も読み込まない）。 -->
        <TutorialVideoPlayer
          v-if="tutorialVideos.length > 0"
          v-show="playingVideo"
          ref="playerRef"
          :video="playingVideo"
          @back="closeVideo"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useFocusTrap } from "../composables/useFocusTrap";
import { tutorialVideosFor, type TutorialVideo } from "../config/tutorialVideos";
import { isDocumentFullscreen } from "../utils/videoFullscreen";
import TutorialVideoList from "./TutorialVideoList.vue";
import TutorialVideoPlayer from "./TutorialVideoPlayer.vue";
const { t, locale } = useI18n();

const modalRef = ref<HTMLElement | null>(null);
useFocusTrap(modalRef);

// 動画は言語ごとに作る。動画の無い言語では一覧を出さない。
const tutorialVideos = computed(() => tutorialVideosFor(locale.value));
const videosOpen = ref(false);
const playingVideo = ref<TutorialVideo | null>(null);
const bodyRef = ref<HTMLElement | null>(null);
const videoListRef = ref<InstanceType<typeof TutorialVideoList> | null>(null);
const playerRef = ref<InstanceType<typeof TutorialVideoPlayer> | null>(null);
/** 再生画面へ移る前のガイドのスクロール位置。一覧へ戻ったときに戻す。 */
let guideScrollTop = 0;

/** 一覧の行を押した処理の中で呼ばれる。その場で再生を頼む（古い iOS は押した処理の中でしか許さない）。 */
function openVideo(video: TutorialVideo) {
  guideScrollTop = bodyRef.value ? bodyRef.value.scrollTop : 0;
  playingVideo.value = video;
  if (playerRef.value) playerRef.value.start(video);
}

async function closeVideo() {
  const id = playingVideo.value ? playingVideo.value.id : null;
  if (playerRef.value) playerRef.value.stop();
  playingVideo.value = null;
  await nextTick();
  if (bodyRef.value) bodyRef.value.scrollTop = guideScrollTop;
  if (id && videoListRef.value) videoListRef.value.focusVideo(id);
}

// 参照元の全一覧はREADMEにしかない。日本語UIでは日本語版READMEへ送る。
const readmeUrl = computed(() => (
  locale.value === "ja"
    ? "https://github.com/jb-sk/candy_boost_planner/blob/main/README.ja.md"
    : "https://github.com/jb-sk/candy_boost_planner/blob/main/README.md"
));

// ESCキーで閉じる。再生画面では一覧へ戻る（全画面の動画を閉じる ESC はブラウザに任せる）。
const emit = defineEmits<{ (e: "close"): void }>();
const handleKeydown = (e: KeyboardEvent) => {
  if (e.key !== "Escape" || isDocumentFullscreen()) return;
  if (playingVideo.value) {
    void closeVideo();
    return;
  }
  emit("close");
};

onMounted(() => window.addEventListener("keydown", handleKeydown));
onUnmounted(() => window.removeEventListener("keydown", handleKeydown));
</script>
