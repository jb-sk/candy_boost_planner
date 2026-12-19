/**
 * 動画の全画面。
 *
 * - iPhone の Safari は要素の全画面（Fullscreen API）を持たない。`<video>` に `playsinline` を付けなければ、
 *   再生と同時に標準の全画面プレイヤーになる（`webkitDisplayingFullscreen` / `webkitExitFullscreen`）。
 * - Android の Chrome などは `requestFullscreen` で全画面にする。Chrome 71 より前は接頭辞付き（`webkitRequestFullscreen`）で、
 *   どちらも利用者の操作の直後でないと断られる。
 */

type WebkitFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};

type WebkitFullscreenVideo = HTMLVideoElement & {
  webkitRequestFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitExitFullscreen?: () => void;
};

/** 戻り値が Promise のときだけ、断られたときの例外を握る（古いブラウザは何も返さない）。 */
function ignoreRejection(result: unknown): void {
  if (result && typeof (result as Promise<void>).catch === "function") {
    (result as Promise<void>).catch(() => undefined);
  }
}

/**
 * 動画を全画面で再生する端末か。タッチが主で、画面の短い辺が 600px 未満の端末（スマホ）だけ。
 * PC とタブレットは画面内で再生し、全画面は操作バーから選ぶ。
 */
export function prefersFullscreenVideo(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches
    && Math.min(window.screen.width, window.screen.height) < 600;
}

/** ページのどこか（動画を含む）が全画面になっているか。 */
export function isDocumentFullscreen(): boolean {
  const doc = document as WebkitFullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/**
 * 動画を要素の全画面にする。Fullscreen API の無いブラウザ（iPhone の Safari）は何もしない
 * （`playsinline` を外しておけば、再生と同時に全画面になる）。
 */
export function requestVideoFullscreen(video: HTMLVideoElement): void {
  const target = video as WebkitFullscreenVideo;
  if (typeof target.requestFullscreen === "function") {
    ignoreRejection(target.requestFullscreen());
  } else if (typeof target.webkitRequestFullscreen === "function") {
    target.webkitRequestFullscreen();
  }
}

/** 動画が全画面なら閉じる。 */
export function exitVideoFullscreen(video: HTMLVideoElement): void {
  const doc = document as WebkitFullscreenDocument;
  const target = video as WebkitFullscreenVideo;
  if (doc.fullscreenElement === video && typeof doc.exitFullscreen === "function") {
    ignoreRejection(doc.exitFullscreen());
  } else if (doc.webkitFullscreenElement === video && typeof doc.webkitExitFullscreen === "function") {
    doc.webkitExitFullscreen();
  } else if (target.webkitDisplayingFullscreen && typeof target.webkitExitFullscreen === "function") {
    target.webkitExitFullscreen();
  }
}
