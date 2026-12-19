import type { AppLocale } from "../i18n";

/**
 * 使い方ガイドの「動画で見る」に並べる動画。
 *
 * 動画は音声・字幕・操作画面がその言語で作られているので、言語ごとに持つ（日本語・英語）。
 * 動画の無い言語を足したときは「動画で見る」を出さず、テキストの説明だけにする。
 *
 * ファイルは `public/tutorials/<言語>/` に置き、ビルドで処理させない（JS のチャンクに入れず、
 * ガイドのチャンクを先読みしても動画とサムネイルは読み込まれない）。1本ごとに次の2つを置く。
 * - `<id>.mp4`: 本体。864×1536・H.264／AAC。moov を先頭に置く（読み込みながら再生できる）
 * - `<id>.jpg`: 一覧のサムネイル。180×320
 */
export interface TutorialVideo {
  /** ファイル名（拡張子なし） */
  id: string;
  title: string;
  /** 一覧でタイトルの下に出す補足 */
  summary: string;
  /** 再生時間（秒）。単体テストが mp4 の実際の長さとそろっているかを見る */
  durationSec: number;
}

export const TUTORIAL_VIDEOS: Readonly<Partial<Record<AppLocale, readonly TutorialVideo[]>>> = {
  ja: [
    { id: "01-add-import", title: "ポケモンの追加・インポート", summary: "お気に入り・長押しで計算機へ", durationSec: 40 },
    { id: "02-calculator", title: "計算機と結果の見方", summary: "アメブ種別・睡眠EXPの内訳", durationSec: 100 },
    { id: "03-optimize", title: "シンプル画面での最適化", summary: "在庫設定・アメ節約とかけら節約", durationSec: 50 },
    { id: "04-export", title: "育成プランの保存・復元", summary: "画像・CSV／TSV・バックアップ", durationSec: 40 },
  ],
  en: [
    { id: "01-add-import", title: "Add & import Pokémon", summary: "Favorites · press and hold to add to the calculator", durationSec: 40 },
    { id: "02-calculator", title: "Using the calculator", summary: "Candy Boost type · Sleep EXP breakdown", durationSec: 100 },
    { id: "03-optimize", title: "Optimize your team", summary: "Candy stock · Save candy vs. Save shards", durationSec: 50 },
    { id: "04-export", title: "Export & back up your plan", summary: "Image · CSV/TSV · Backup", durationSec: 40 },
  ],
};

export function tutorialVideosFor(locale: AppLocale): readonly TutorialVideo[] {
  return TUTORIAL_VIDEOS[locale] || [];
}

export function tutorialVideoUrls(locale: AppLocale, video: TutorialVideo): { video: string; thumbnail: string } {
  const base = `${import.meta.env.BASE_URL}tutorials/${locale}/${video.id}`;
  return { video: `${base}.mp4`, thumbnail: `${base}.jpg` };
}

/** 一覧の各動画の再生時間。ブラウザの動画の操作バーと同じ「1:40」の形。 */
export function formatClockDuration(totalSec: number): string {
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec < 10 ? "0" : ""}${sec}`;
}

export function totalDurationSec(videos: readonly TutorialVideo[]): number {
  return videos.reduce((sum, video) => sum + video.durationSec, 0);
}
