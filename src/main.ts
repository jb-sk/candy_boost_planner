import "./backup/promotePendingRestoreOnStartup";
import "@fontsource-variable/inter";
import "@fontsource-variable/noto-sans-jp";

import { createApp } from "vue";
import App from "./App.vue";

import { createAppI18n, ensureLocaleMessagesLoaded, normalizeLocale } from "./i18n";
import { installPersistFlushHandlers } from "./persistence/deferredPersist";
import { migrateStoredIndividuals } from "./persistence/legacyIndividuals";
import { installFlexGapPolyfill } from "./utils/flexGapPolyfill";
import { isPerfEnabled } from "./utils/perf";
import { preventIosInputZoom } from "./utils/preventIosInputZoom";

// 旧データの個体属性をボックスへ移す。ストアが保存データを読む（マウントする）より前に行う
migrateStoredIndividuals();

// iOS が小さい文字の入力欄・選択欄のフォーカスで画面を拡大しないようにする（ピンチでの拡大はできる）
preventIosInputZoom();

// The app restores reload positions after async panels and planner results have
// settled. Disable the browser's competing reload restoration to avoid a
// two-step jump now that the document itself owns scrolling.
if ("scrollRestoration" in history) {
  history.scrollRestoration = "manual";
}

// Cloudflare Web Analytics (optional)
// Set VITE_CF_WEB_ANALYTICS_TOKEN in your environment to enable.
const cfToken = (import.meta.env.VITE_CF_WEB_ANALYTICS_TOKEN ?? "").trim();
if (cfToken) {
  const s = document.createElement("script");
  s.defer = true;
  s.src = "https://static.cloudflareinsights.com/beacon.min.js";
  s.setAttribute("data-cf-beacon", JSON.stringify({ token: cfToken }));
  document.head.appendChild(s);
}

const savedLocale = localStorage.getItem("candy-boost-planner:lang");
const detectedLocale = savedLocale ?? (navigator.language.startsWith("en") ? "en" : "ja");
const initialLocale = normalizeLocale(detectedLocale);
const i18n = createAppI18n(initialLocale);
const removePersistFlushHandlers = installPersistFlushHandlers();
if (import.meta.hot) import.meta.hot.dispose(removePersistFlushHandlers);

if (isPerfEnabled()) {
  void import("./utils/interactionPerf").then(({ installInteractionObserver }) => installInteractionObserver());
}

// Theme CSS loading
// Production: loaded via blocking <link> in index.html (vite-plugin-theme-css)
// Development: loaded via dynamic import below
import { DEFAULT_THEME_ID, DESIGN_STORAGE_KEY } from "./config/themes";

async function boot() {
  await ensureLocaleMessagesLoaded(i18n, initialLocale);

  if (import.meta.env.DEV) {
    const design = localStorage.getItem(DESIGN_STORAGE_KEY) || DEFAULT_THEME_ID;
    const themes: Record<string, () => Promise<unknown>> =
      import.meta.glob("./styles/*.css");
    const loader = themes[`./styles/${design}.css`];
    if (loader) {
      await loader();
    } else {
      await import("./styles/blue.css");
    }
  }
  // In production, theme CSS is already loaded by the inline script in <head>
  // flex の gap が効かない古い端末だけ、描画の前から margin で補う。
  installFlexGapPolyfill();
  createApp(App).use(i18n).mount("#app");
}

boot();
