import { describe, expect, it } from "vitest";
import { fillUniversal, tradeoffFront, universalValue } from "../candyTradeoffs";

describe("最適化の万能アメ配分", () => {
  it("復元できない見積もりでは別の候補を除外せず、同点では先に入れた内訳を残す", async () => {
    const front = await tradeoffFront([
      { remaining: 100, shards: 10, resolve: () => undefined },
      { remaining: 100, shards: 20, resolve: () => "saved" },
      { remaining: 100, shards: 20, resolve: () => "another" },
      { remaining: 99, shards: 15, resolve: () => "valid" },
      { remaining: 98, shards: 14, resolve: () => "below" },
    ], 99, async () => true);
    expect(front.map(p => p.choice)).toEqual(["saved", "valid"]);
  });

  it("Sを使うとMが不足する場合はLだけで払える", () => {
    expect(fillUniversal([100], { s: 20, m: 0, l: 1 })).toEqual([{ s: 0, m: 0, l: 1 }]);
    expect(fillUniversal([100], { s: 20, m: 2, l: 1 })).toEqual([{ s: 20, m: 2, l: 0 }]);
  });

  it("2行がS・M・Lを共有する場合の可否を在庫内の全組み合わせと照合する", () => {
    const stock = { s: 23, m: 3, l: 2 };
    const possible = new Set<number>();
    for (let s = 0; s <= stock.s; s++) for (let m = 0; m <= stock.m; m++) for (let l = 0; l <= stock.l; l++) {
      const a = universalValue({ s, m, l });
      for (let x = 0; x <= stock.s - s; x++) for (let y = 0; y <= stock.m - m; y++) for (let z = 0; z <= stock.l - l; z++) {
        possible.add(a * 1000 + universalValue({ s: x, m: y, l: z }));
      }
    }
    const limit = universalValue(stock);
    const mismatches = [];
    for (let a = 0; a <= limit; a++) for (let b = 0; a + b <= limit; b++) {
      const result = fillUniversal([a, b], stock);
      const [x, y] = result ?? [];
      if (!!result !== possible.has(a * 1000 + b) || (x && y && (universalValue(x) !== a || universalValue(y) !== b
        || x.s + y.s > stock.s || x.m + y.m > stock.m || x.l + y.l > stock.l))) mismatches.push([a, b]);
    }
    expect(mismatches).toEqual([]);
  });
});
