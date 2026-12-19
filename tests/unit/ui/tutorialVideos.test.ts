import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AppLocale } from "../../../src/i18n";
import {
  formatClockDuration,
  totalDurationSec,
  TUTORIAL_VIDEOS,
  tutorialVideosFor,
  tutorialVideoUrls,
  type TutorialVideo,
} from "../../../src/config/tutorialVideos";

/**
 * 使い方ガイドの動画。一覧に出す情報と `public/tutorials/` のファイルがそろっているかを見る。
 * 動画を差し替えたときに、再生時間の書き換え忘れ・読み込みながら再生できない書き出し・
 * 大きすぎるサムネイルをここで止める。
 */
const PUBLIC_DIR = fileURLToPath(new URL("../../../public", import.meta.url));

function publicFile(url: string): string {
  return `${PUBLIC_DIR}${url}`;
}

type Mp4Box = { type: string; start: number; end: number };

function mp4Boxes(data: Buffer, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      size = Number(data.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    boxes.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

/** mp4 の moov/mvhd から長さ（秒）を読む。 */
function mp4DurationSec(data: Buffer): number {
  const moov = mp4Boxes(data, 0, data.length).find(box => box.type === "moov");
  if (!moov) throw new Error("moov がない");
  const mvhd = mp4Boxes(data, moov.start, moov.end).find(box => box.type === "mvhd");
  if (!mvhd) throw new Error("mvhd がない");
  const version = data.readUInt8(mvhd.start);
  if (version === 1) {
    const timescale = data.readUInt32BE(mvhd.start + 20);
    return Number(data.readBigUInt64BE(mvhd.start + 24)) / timescale;
  }
  const timescale = data.readUInt32BE(mvhd.start + 12);
  return data.readUInt32BE(mvhd.start + 16) / timescale;
}

/** JPEG の SOF から幅と高さを読む。 */
function jpegSize(data: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset + 9 < data.length) {
    if (data[offset] !== 0xff) throw new Error(`JPEG のマーカーが読めない: ${offset}`);
    const marker = data[offset + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
    }
    offset += 2 + data.readUInt16BE(offset + 2);
  }
  throw new Error("SOF がない");
}

const ENTRIES = (Object.keys(TUTORIAL_VIDEOS) as AppLocale[]).flatMap(locale =>
  (TUTORIAL_VIDEOS[locale] || []).map((video): [AppLocale, string, TutorialVideo] => [locale, video.id, video]),
);

describe("使い方ガイドの動画", () => {
  it("日本語と英語で同じ4本を、同じ順・同じ長さで出す", () => {
    const summary = (locale: AppLocale) => tutorialVideosFor(locale).map(video => [video.id, video.durationSec]);
    expect(summary("ja")).toEqual([
      ["01-add-import", 40],
      ["02-calculator", 100],
      ["03-optimize", 50],
      ["04-export", 40],
    ]);
    expect(summary("en")).toEqual(summary("ja"));
  });

  it.each(ENTRIES)("%s/%s: 再生時間が mp4 の長さとそろい、moov が先頭にある", (locale, _id, video) => {
    const data = readFileSync(publicFile(tutorialVideoUrls(locale, video).video));
    expect(Math.round(mp4DurationSec(data))).toBe(video.durationSec);
    // moov が mdat より後ろだと、全体を読み込むまで再生を始められない端末がある（ffmpeg の -movflags +faststart）
    const types = mp4Boxes(data, 0, data.length).map(box => box.type);
    expect(types.indexOf("moov")).toBeLessThan(types.indexOf("mdat"));
  });

  it.each(ENTRIES)("%s/%s: サムネイルは 180×320", (locale, _id, video) => {
    expect(jpegSize(readFileSync(publicFile(tutorialVideoUrls(locale, video).thumbnail)))).toEqual({ width: 180, height: 320 });
  });

  it("再生時間を「分:秒」で出し、合計を足す", () => {
    expect(formatClockDuration(40)).toBe("0:40");
    expect(formatClockDuration(100)).toBe("1:40");
    expect(formatClockDuration(605)).toBe("10:05");
    expect(totalDurationSec(tutorialVideosFor("ja"))).toBe(230);
  });
});
