import { describe, expect, it } from "vitest";
import {
  buildExportImageModel,
  type ExportImageSource,
  type ExportImageTranslate,
} from "./exportImageModel";

const TAU = Math.PI * 2;

/** key と params をそのまま返すテスト用翻訳関数。 */
const fakeT: ExportImageTranslate = (key, params) =>
  params
    ? `${key}(${Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(",")})`
    : key;

function makeSource(overrides: Partial<ExportImageSource> = {}): ExportImageSource {
  return {
    rows: [
      {
        id: "r1",
        title: "ピカチュウ",
        natureLabel: "EXP▲▲",
        srcLevel: 10,
        dstLevel: 30,
        boostCandy: 50,
        normalCandy: 1500,
        totalCandy: 1550,
        shards: 12345,
        candySupply: "万S475",
      },
    ],
    totals: { boostCandy: 50, normalCandy: 1500, totalCandy: 1550, shards: 12345 },
    boostUnused: 0,
    shardsCap: 4000000,
    boostCap: 50,
    universalCandyRanking: [],
    universalCandyUsedTotal: { s: 0, m: 0, l: 0 },
    boostKind: "full",
    hasCandyStock: true,
    ...overrides,
  };
}

const jaPresentation = (t: ExportImageTranslate = fakeT) => ({
  locale: "ja",
  now: new Date(2026, 6, 19),
  t,
});

describe("buildExportImageModel — 情報同等性とブランド", () => {
  it("年月を英語でも年・月へ分けて描画できる形で保持する", () => {
    const model = buildExportImageModel(makeSource(), { ...jaPresentation(), locale: "en" });
    expect(model.yearPartLabel).toBe("2026");
    expect(model.monthPartLabel).toBe("Jul");
  });

  it("full モードで brandBoost・7列・boost/normal 値を含む", () => {
    const model = buildExportImageModel(makeSource({ boostKind: "full" }), jaPresentation());
    expect(model.brandLabel).toBe("calc.export.brandBoost");
    expect(model.appName).toBe("calc.export.appName");
    expect(model.brandProduct).toBe("calc.export.brandProduct");
    expect(model.planLabel).toBe("calc.export.planBoost");
    expect(model.yearPartLabel).toBe("2026年");
    expect(model.monthPartLabel).toBe("7月");
    expect(model.columns.map((c) => c.key)).toEqual([
      "name",
      "start", "fed",
      "boost",
      "normal",
      "total",
      "shards",
    ]);
    expect(model.rows[0].boostCandy).toBe("50");
    expect(model.rows[0].normalCandy).toBe("1,500");
    expect(model.rows[0].totalCandy).toBe("1,550");
    expect(model.rows[0].natureLabel).toBe("EXP▲▲");
    expect(model.rows[0].natureTone).toBe("up");
    expect(model.totalRow.boostCandy).toBe("50");
  });

  it("mini モードで brandMini・7列を維持する", () => {
    const model = buildExportImageModel(makeSource({ boostKind: "mini" }), jaPresentation());
    expect(model.brandLabel).toBe("calc.export.brandMini");
    expect(model.planLabel).toBe("calc.export.planMini");
    expect(model.columns).toHaveLength(7);
    expect(model.rows[0].boostCandy).toBeDefined();
  });

  it("none モードで brand・5列・boost/normal を省く", () => {
    const model = buildExportImageModel(makeSource({ boostKind: "none" }), jaPresentation());
    expect(model.brandLabel).toBe("calc.export.brand");
    expect(model.planLabel).toBe("calc.export.plan");
    expect(model.columns.map((c) => c.key)).toEqual(["name", "start", "fed", "total", "shards"]);
    expect(model.rows[0].boostCandy).toBeUndefined();
    expect(model.rows[0].normalCandy).toBeUndefined();
    expect(model.totalRow.boostCandy).toBeUndefined();
    expect(model.totalRow.normalCandy).toBeUndefined();
    // Total/Shards は none でも残る
    expect(model.rows[0].totalCandy).toBe("1,550");
    expect(model.rows[0].shards).toBe("12,345");
  });

  it("育成リスト列に candySupply 専用列を作らない", () => {
    const model = buildExportImageModel(makeSource(), jaPresentation());
    expect(model.columns.some((c) => (c.key as string) === "candySupply")).toBe(false);
    expect(model.columns.some((c) => c.label.includes("candySupply"))).toBe(false);
  });

  it("Lv はアメ到達地点と睡眠後の着地点を分けて保持する", () => {
    const source = makeSource();
    source.rows[0] = {
      ...source.rows[0],
      srcLevel: 25,
      dstLevel: 70,
      candyReachLevel: 68,
      sleepTargetLevel: 70,
      restMinutes: 120000,
    };
    const model = buildExportImageModel(source, jaPresentation());

    expect(model.rows[0]).toMatchObject({
      srcLevel: "25",
      dstLevel: "70",
      candyReachLevel: "68",
      sleepTargetLevel: "70",
      restTime: "2000h",
    });
  });

  it("島の預け時間は分まで残し、睡眠と区別する", () => {
    const source = makeSource();
    source.rows[0] = { ...source.rows[0], restOnIsland: true, restMinutes: 125, sleepTargetLevel: 30 };
    const model = buildExportImageModel(source, jaPresentation());
    expect(model.rows[0]).toMatchObject({ islandLabel: "calc.export.imageIsland", restTime: "2h5m" });
  });

  it("旧データでは最終目標Lvをアメ到達Lvのフォールバックにする", () => {
    const model = buildExportImageModel(makeSource(), jaPresentation());
    expect(model.rows[0].candyReachLevel).toBe("30");
    expect(model.rows[0].sleepTargetLevel).toBeUndefined();
    expect(model.rows[0].restTime).toBe("–");
  });
});

describe("buildExportImageModel — stat cards", () => {
  it("boost 未使用が 0 のとき unused カードを出さない", () => {
    const model = buildExportImageModel(makeSource({ boostUnused: 0 }), jaPresentation());
    expect(model.statCards.map((c) => c.key)).toEqual(["boost", "normal", "shards"]);
  });

  it("boost 未使用が正のとき unused カードを出す", () => {
    const model = buildExportImageModel(
      makeSource({ boostUnused: 300, boostCap: 350 }),
      jaPresentation(),
    );
    const unused = model.statCards.find((c) => c.key === "unused");
    expect(unused).toBeDefined();
    expect(unused?.value).toBe("300");
  });

  it("none モードでは boost/unused カードを出さない", () => {
    const model = buildExportImageModel(
      makeSource({ boostKind: "none", boostUnused: 300 }),
      jaPresentation(),
    );
    expect(model.statCards.map((c) => c.key)).toEqual(["normal", "shards"]);
  });
});

describe("buildExportImageModel — 使用率ステッカー", () => {
  it("アメブだけが使い切りで光る", () => {
    const { statCards } = buildExportImageModel(makeSource({ boostCap: 50, shardsCap: 12345 }), jaPresentation());
    expect(statCards.find(c => c.key === "boost")?.sticker).toMatchObject({ text: "100%!", sparkle: true });
    expect(statCards.find(c => c.key === "shards")?.sticker).toMatchObject({ text: "100%!", sparkle: false });
    expect(statCards.find(c => c.key === "normal")?.sticker).toBeUndefined();
  });

  it("残り1個なら99%まで。未設定のかけらには出さない", () => {
    const { statCards } = buildExportImageModel(makeSource({
      totals: { boostCandy: 3499, normalCandy: 0, totalCandy: 3499, shards: 12345 },
      boostCap: 3500, boostUnused: 1, shardsCap: 0,
    }), jaPresentation());
    expect(statCards.filter(c => c.sticker).map(c => c.key)).toEqual(["boost"]);
    expect(statCards[0].sticker).toMatchObject({ text: "99%!", sparkle: false });
  });

  it("上限が0なら光らず、使用率も表示しない", () => {
    const { statCards } = buildExportImageModel(makeSource({
      totals: { boostCandy: 0, normalCandy: 0, totalCandy: 0, shards: 0 },
      boostCap: 0, shardsCap: 0,
    }), jaPresentation());
    expect(statCards.every(c => !c.sticker)).toBe(true);
  });
});

describe("buildExportImageModel — 在庫警告", () => {
  it("アメ在庫が空のとき警告を出す", () => {
    const model = buildExportImageModel(makeSource({ hasCandyStock: false }), jaPresentation());
    expect(model.noStockWarning).toBe("calc.export.noStockWarning");
  });

  it("アメ在庫があれば警告を出さない", () => {
    const model = buildExportImageModel(makeSource(), jaPresentation());
    expect(model.noStockWarning).toBeUndefined();
  });

  it("在庫があれば、実使用アメ・かけらが 0 でも警告を出さない", () => {
    // 元Lv＝目標Lvの行や、睡眠だけで目標に届く行では在庫があっても使用量が 0 になる
    const model = buildExportImageModel(
      makeSource({ totals: { boostCandy: 0, normalCandy: 0, totalCandy: 0, shards: 0 } }),
      jaPresentation(),
    );
    expect(model.noStockWarning).toBeUndefined();
  });
});

describe("buildExportImageModel — locale と now", () => {
  it("ja で年月の各要素と数値書式を固定する", () => {
    const model = buildExportImageModel(makeSource(), {
      locale: "ja",
      now: new Date(2026, 6, 19),
      t: fakeT,
    });
    expect(model.yearPartLabel).toBe("2026年");
    expect(model.monthPartLabel).toBe("7月");
    expect(model.rows[0].shards).toBe("12,345");
  });

  it("en で年月の各要素の書式が変わる", () => {
    const model = buildExportImageModel(makeSource(), {
      locale: "en",
      now: new Date(2026, 6, 19),
      t: fakeT,
    });
    expect(model.yearPartLabel).toBe("2026");
    expect(model.monthPartLabel).toBe("Jul");
  });
});

describe("buildExportImageModel — pie", () => {
  const rankingItem = (over: Partial<ExportImageSource["universalCandyRanking"][number]>) => ({
    id: "x",
    pokemonName: "X",
    universalValue: 1,
    usagePct: 0,
    uniSUsed: 0,
    uniMUsed: 0,
    uniLUsed: 0,
    typeSUsed: 0,
    typeMUsed: 0,
    ...over,
  });

  it("ランキング空なら pie は undefined", () => {
    const model = buildExportImageModel(makeSource({ universalCandyRanking: [] }), jaPresentation());
    expect(model.pie).toBeUndefined();
  });

  it("universalValue 合計が 0 なら pie は undefined", () => {
    const model = buildExportImageModel(
      makeSource({
        universalCandyRanking: [rankingItem({ id: "a", universalValue: 0 })],
      }),
      jaPresentation(),
    );
    expect(model.pie).toBeUndefined();
  });

  it("単一スライスは 0..2π で displayPct 100", () => {
    const model = buildExportImageModel(
      makeSource({
        universalCandyRanking: [
          rankingItem({ id: "a", pokemonName: "ゴローニャ", universalValue: 1425, uniSUsed: 475, typeMUsed: 3 }),
        ],
        universalCandyUsedTotal: { s: 475, m: 0, l: 0 },
      }),
      jaPresentation(),
    );
    expect(model.pie).toBeDefined();
    const slices = model.pie!.slices;
    expect(slices).toHaveLength(1);
    expect(slices[0].startAngle).toBe(0);
    expect(slices[0].endAngle).toBeCloseTo(TAU, 10);
    expect(slices[0].displayPct).toBe(100);
    expect(slices[0].universalDetail).toBe("calc.export.labelUni S475");
    expect(slices[0].typeDetail).toBe("calc.export.labelType M3");
    expect(model.pie!.totalLabels[0]).toContain("calc.export.totalUniversalS");
    expect(model.pie!.totalLabels[0]).toContain("475");
    expect(model.pie!.centerValue).toBe("1,425");
    expect(model.pie!.centerLabel).toBe("calc.export.candyEquivalent");
  });

  it("複数スライスは連続し最後の endAngle は厳密に 2π、合計角も 2π", () => {
    const model = buildExportImageModel(
      makeSource({
        universalCandyRanking: [
          rankingItem({ id: "a", pokemonName: "A", universalValue: 300, uniLUsed: 3 }),
          rankingItem({ id: "b", pokemonName: "B", universalValue: 100, uniMUsed: 5 }),
        ],
        universalCandyUsedTotal: { s: 0, m: 5, l: 3 },
      }),
      jaPresentation(),
    );
    const slices = model.pie!.slices;
    expect(slices).toHaveLength(2);
    expect(slices[0].startAngle).toBe(0);
    expect(slices[0].colorIndex).toBe(0);
    expect(slices[1].colorIndex).toBe(1);
    // 連続性
    expect(slices[1].startAngle).toBeCloseTo(slices[0].endAngle, 10);
    // 最後は厳密に 2π
    expect(slices[slices.length - 1].endAngle).toBe(TAU);
    // 合計角
    const sweep = slices.reduce((s, sl) => s + (sl.endAngle - sl.startAngle), 0);
    expect(sweep).toBeCloseTo(TAU, 10);
    // 表示 %（75 / 25）
    expect(slices[0].displayPct).toBe(75);
    expect(slices[1].displayPct).toBe(25);
    expect(model.pie!.centerValue).toBe("400");
  });

  it("8 スライス超で colorIndex が 8 で循環する", () => {
    const items = Array.from({ length: 9 }, (_, i) =>
      rankingItem({ id: `p${i}`, pokemonName: `P${i}`, universalValue: 1 }),
    );
    const model = buildExportImageModel(
      makeSource({ universalCandyRanking: items }),
      jaPresentation(),
    );
    const slices = model.pie!.slices;
    expect(slices[8].colorIndex).toBe(0);
  });
});
