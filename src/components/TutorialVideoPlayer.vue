<template>
  <div ref="rootRef" class="tutorialPlayer" data-testid="help-video-player">
    <div class="tutorialPlayer__bar">
      <button ref="backRef" type="button" class="tutorialPlayer__back" @click="emit('back')">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>{{ t("help.videos.back") }}</span>
      </button>
      <h3 v-if="video" class="tutorialPlayer__title">{{ video.title }}</h3>
    </div>
    <div ref="frameRef" class="tutorialPlayer__frame" :style="frameStyle">
      <!-- 縦横比 9:16 の枠。古い端末は aspect-ratio を読めないので padding-top で高さを作る。 -->
      <div class="tutorialPlayer__ratio">
        <!--
          src は start() で付ける。src の無い間は何も読み込まない。
          playsinline はスマホ以外だけ付ける。スマホの iPhone は、付けなければ再生と同時に標準の全画面プレイヤーになる。
        -->
        <video
          ref="videoRef"
          class="tutorialPlayer__video"
          controls
          :playsinline="!fullscreenPlayback"
          preload="none"
          width="864"
          height="1536"
          @ended="onEnded"
        />
      </div>
    </div>
    <!-- 標準の操作ボタンを Tab で通り終えたところ。useFocusTrap がガイドの先頭へ回す。 -->
    <span tabindex="0" data-focus-trap-end></span>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { tutorialVideoUrls, type TutorialVideo } from "../config/tutorialVideos";
import { focusWithoutScroll } from "../utils/focusWithoutScroll";
import { exitVideoFullscreen, prefersFullscreenVideo, requestVideoFullscreen } from "../utils/videoFullscreen";

/**
 * 使い方ガイドの再生画面。
 *
 * ガイドを開いている間、隠したまま1つだけ置いておき、一覧の行を押した処理の中で start() を呼ぶ。
 * 古い iOS の Safari は、再生（と、再生に伴う全画面）を押した処理の中でしか許さない。
 * 押した後に描いた部品から頼む作りや、テンプレートで src を結ぶ作り（付くのが処理の後）では断られた。
 */
defineProps<{
  /** 再生中の動画。タイトルに使う。一覧を出している間は null */
  video: TutorialVideo | null;
}>();

const emit = defineEmits<{ (e: "back"): void }>();

const { t, locale } = useI18n();
const rootRef = ref<HTMLElement | null>(null);
const backRef = ref<HTMLButtonElement | null>(null);
const frameRef = ref<HTMLElement | null>(null);
const videoRef = ref<HTMLVideoElement | null>(null);
/** スマホは全画面で再生する（画面内では縦長の動画が小さくなる）。PC とタブレットは画面内で再生する。 */
const fullscreenPlayback = prefersFullscreenVideo();

/**
 * 動画の枠の最大幅。画面内で再生するとき、縦長の動画と操作バー・字幕がスクロールせずに見えるよう、
 * ガイドの本文に残る高さから決める。画面の高さ（vh）は使わない: iPhone の Safari ではツールバーの裏まで含み、
 * 動画の下の端が切れる。
 */
const frameMaxWidth = ref<number | null>(null);
const frameStyle = computed(() => (frameMaxWidth.value === null ? undefined : { maxWidth: `${frameMaxWidth.value}px` }));

function fitFrame(): void {
  const root = rootRef.value;
  const frame = frameRef.value;
  const body = root ? root.parentElement : null;
  // 隠れている間は測れない（表示したときに測る）。
  if (!root || !frame || !body || root.getClientRects().length === 0) return;
  const frameTop = frame.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
  const height = body.clientHeight - frameTop - (parseFloat(getComputedStyle(body).paddingBottom) || 0);
  // 高さが足りないときは 0 にして、CSS の min-width（180px）で止める（負の値は指定ごと無効になる）。
  frameMaxWidth.value = Math.max(0, Math.floor(height * 9 / 16));
}

/**
 * 一覧の行を押した処理の中で呼ぶ。動画を付けて、その場で再生（スマホは全画面）を頼む。
 * ブラウザが許さないとき（省電力モードなど）は、止まったまま操作バーの再生ボタンを待つ。
 */
function start(video: TutorialVideo): void {
  const root = rootRef.value;
  const element = videoRef.value;
  if (!root || !element) return;
  element.setAttribute("src", tutorialVideoUrls(locale.value, video).video);
  // 親の v-show が表示に切り替えるのはこの処理の後なので、隠れたまま再生を頼まないよう先に出す。
  root.style.display = "";
  if (fullscreenPlayback) requestVideoFullscreen(element);
  const playing = element.play();
  if (playing && typeof playing.catch === "function") playing.catch(() => undefined);

  void nextTick(() => {
    // 再生画面は先頭から見せる。フォーカスより先に戻す（preventScroll の無い古い iOS では、
    // focusWithoutScroll がフォーカス前の位置を次の描画で戻すため）。
    const body = root.parentElement;
    if (body) body.scrollTop = 0;
    fitFrame();
    // 押した行は一覧ごと隠れるので、フォーカスを再生画面の先頭へ移す。
    if (backRef.value) focusWithoutScroll(backRef.value);
  });
}

/**
 * 一覧へ戻る・ガイドを閉じるときに呼ぶ。音声を止め、読み込み途中の通信も打ち切る。
 * 全画面の間は「動画一覧へ」も閉じるボタンも押せず ESC も効かないので、全画面を閉じる必要はない。
 */
function stop(): void {
  const element = videoRef.value;
  if (!element || !element.hasAttribute("src")) return;
  element.pause();
  element.removeAttribute("src");
  element.load();
}

/** 見終わったら全画面を閉じ、再生画面（「動画一覧へ」）へ戻す。 */
function onEnded(): void {
  if (videoRef.value) exitVideoFullscreen(videoRef.value);
}

defineExpose({ start, stop });

// 本文の高さが変わるのは画面の大きさが変わるとき（回転・ツールバーの出入りを含む）。
onMounted(() => window.addEventListener("resize", fitFrame));
onBeforeUnmount(() => {
  window.removeEventListener("resize", fitFrame);
  stop();
});
</script>
