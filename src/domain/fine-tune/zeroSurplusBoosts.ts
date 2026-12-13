import { CANDY_VALUES } from "../level-planner/constants";
import type { CandyInventory, LevelPlannerInput, PokemonPlanResult, UniversalCandyStock } from "../level-planner/types";
import { simulateCandyRun } from "../pokesleep/simulateCandyBudget";
import type { BoostAxis } from "./boostCandidates";

// アイテムの合計価値を添字にする表の上限。超えた場合は従来の追加探索を使う。
const MAX_ITEM_VALUE = 512;

/**
 * 種族アメを引いた残りを過不足なく埋めるのに必要な万能S・M・Lの下限。
 * 種類ごとに別の配り方で最少になり得るので、3つの下限は配分そのものではない。
 */
function universalMinimums(max: number, types: Set<string>, inventory: CandyInventory) {
  const table: (UniversalCandyStock | undefined)[] = Array(max + 1);
  table[0] = { s: 0, m: 0, l: 0 };
  function add(value: number, count: number, size?: keyof UniversalCandyStock) {
    // 在庫を1, 2, 4, …と残りに分け、各束を一度だけ使う。
    count = Math.min(count, Math.floor(max / value));
    for (let bundle = 1; count > 0; bundle *= 2) {
      const n = Math.min(bundle, count);
      count -= n;
      for (let total = max; total >= n * value; total--) {
        const from = table[total - n * value];
        if (!from) continue;
        const best = table[total] ??= { s: Infinity, m: Infinity, l: Infinity };
        best.s = Math.min(best.s, from.s + (size === "s" ? n : 0));
        best.m = Math.min(best.m, from.m + (size === "m" ? n : 0));
        best.l = Math.min(best.l, from.l + (size === "l" ? n : 0));
      }
    }
  }
  for (const type of types) {
    const stock = inventory.typeCandy[type];
    if (!stock) continue;
    add(CANDY_VALUES.type.s, stock.s);
    add(CANDY_VALUES.type.m, stock.m);
  }
  for (const size of ["s", "m", "l"] as const) add(CANDY_VALUES.universal[size], inventory.universal[size], size);
  return table;
}

/** 暫定案の到達点を保ち、余り0を狙える組を両タブの消費順で推薦する。採否は通常計算で決める。 */
export function zeroSurplusBoosts(
  input: LevelPlannerInput, axes: BoostAxis[], grid: number[][], rows: PokemonPlanResult[],
): number[][] {
  const { pokemonList, boost, candyInventory } = input;
  // 固定行があると上位の使用量に応じて残り枠が変わる。睡眠・個数指定も従来の探索に任せる。
  if (axes.length !== pokemonList.length || pokemonList.some((p, i) => p.pokemonId !== axes[i].id
    || p.candyTarget || p.itemsAllowed === false || rows[i]?.pokemonId !== p.pokemonId)) return [];
  const families = new Map<string, { indexes: number[]; types: Set<string> }>();
  const costs = pokemonList.map((p, i) => {
    const family = families.get(p.candyFamilyKey) ?? { indexes: [], types: new Set<string>() };
    families.set(p.candyFamilyKey, family);
    family.indexes.push(i);
    family.types.add(p.type);
    const line = rows[i].reachableLine;
    const target = line.candyDemandMet ? { level: p.targetLevel, expInLevel: p.targetExpInLevel ?? 0 } : line;
    return Array.from({ length: Math.min(axes[i].max, boost.limit) + 1 }, (_, b) => {
      const run = simulateCandyRun(p, {
        boostBudget: b, normalBudget: Infinity, totalCap: Infinity, shardLimit: Infinity, kind: boost.kind, target,
      });
      return { candy: run.boostUsed + run.normalUsed, shards: run.shards, used: run.boostUsed };
    });
  });
  const groups = [];
  let maxTotal = 0;
  for (const [key, { indexes, types }] of families) {
    const stock = candyInventory.species[key] ?? 0;
    const max = Math.max(0, indexes.reduce((sum, i) => sum + costs[i][0].candy, 0) - stock);
    maxTotal += max;
    if (maxTotal > MAX_ITEM_VALUE) return [];
    groups.push({ indexes, stock, minimums: universalMinimums(max, types, candyInventory) });
  }
  const stock = candyInventory.universal;
  // 別系統で同じタイプを使う場合も、全体では在庫を一度だけ数える。
  const combined = universalMinimums(maxTotal, new Set(pokemonList.map(p => p.type)), candyInventory);
  type Estimate = { vector: number[]; candy: number; shards: number; changes: number };
  let candyBest: Estimate | undefined;
  let shardsBest: Estimate | undefined;
  outer: for (const vector of grid) {
    let candy = 0, shards = 0, changes = 0;
    let total = 0, s = 0, m = 0, l = 0;
    for (const group of groups) {
      let need = -group.stock;
      for (const i of group.indexes) {
        const cost = costs[i][vector[i]];
        if (cost.used !== vector[i]) continue outer;
        if (cost.used !== pokemonList[i].requestedBoostCandy) changes++;
        need += cost.candy;
        candy += cost.candy;
        shards += cost.shards;
      }
      need = Math.max(0, need);
      total += need;
      const min = group.minimums[need];
      if (!min) continue outer;
      s += min.s;
      m += min.m;
      l += min.l;
    }
    if (!combined[total] || s > stock.s || m > stock.m || l > stock.l || shards > input.dreamShards) continue;
    // 同じ消費なら変更行が少ない案、さらに同じなら列挙順（上の行からの辞書順）を保つ。
    if (!candyBest || (candy - candyBest.candy || shards - candyBest.shards || changes - candyBest.changes) < 0) {
      candyBest = { vector, candy, shards, changes };
    }
    if (!shardsBest || (shards - shardsBest.shards || candy - shardsBest.candy || changes - shardsBest.changes) < 0) {
      shardsBest = { vector, candy, shards, changes };
    }
  }
  return candyBest && shardsBest ? [candyBest.vector, shardsBest.vector] : [];
}
