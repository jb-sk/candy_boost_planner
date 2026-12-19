import type { EvaluatedRows } from "../../composables/useCalcStore";
import { CANDY_VALUES } from "../level-planner/constants";
import type { CandySupplyBreakdown, LevelPlannerInput, LevelPlannerResult, UniversalCandyStock } from "../level-planner/types";
import { boostRules } from "../pokesleep/boost-config";
import { addExpToLevel, calcExp, calcExpAndCandyMixed } from "../pokesleep/exp";

export function universalValue(stock: UniversalCandyStock): number {
  const { s, m, l } = CANDY_VALUES.universal;
  return stock.s * s + stock.m * m + stock.l * l;
}

export interface Tradeoff {
  remaining: number;
  shards: number;
}

/** 万能が多い順に、かけら消費も改善する点だけを並べる。同じ消費なら先に確認した案を残す。 */
export async function tradeoffFront<T>(points: (Tradeoff & { resolve: () => T | undefined })[],
  before: number, checkpoint: Checkpoint) {
  // 旧ブラウザでも同点なら先に入れた保存済みの内訳を優先する。
  const ordered = points.map((point, index) => ({ ...point, index }))
    .sort((a, b) => b.remaining - a.remaining || a.shards - b.shards || a.index - b.index);
  const front: (Tradeoff & { choice: T })[] = [];
  let cost = Infinity;
  for (const { remaining, shards, resolve } of ordered) {
    if (remaining < before) break;
    if (shards >= cost) continue;
    if (!await checkpoint()) return [];
    // 内訳を復元できない見積もりで、それ以降の有効な候補を落とさない。
    const choice = resolve();
    if (choice === undefined) continue;
    front.push({ remaining, shards, choice });
    cost = shards;
  }
  return front;
}

export interface CandyAllocation extends Tradeoff {
  boosts: number[];
  supplies: CandySupplyBreakdown[];
}

interface Axis {
  // 大規模な探索は行単位でアメ合計 + アメブを維持する。直接列挙では行間の端数の相殺も扱う。
  units: number;
  unitsByBoost?: number[];
  reserved?: CandySupplyBreakdown;
  fixed: number;
  surplus: number;
  costs: number[];
  gap?: number;
}

interface CostAxis {
  costs: ArrayLike<number>;
  pivot: number;
}

function splitCosts(costs: ArrayLike<number>, gap: number): CostAxis {
  const max = costs.length - 1;
  let pivot = Math.max(0, Math.min(max, gap));
  while (pivot > 0 && !Number.isFinite(costs[pivot])) pivot--;
  while (pivot < max && !Number.isFinite(costs[pivot])) pivot++;
  return { costs, pivot };
}

function buildAxes(input: LevelPlannerInput, selected: LevelPlannerResult, evaluated: EvaluatedRows,
  movable: ReadonlySet<string>, sizes: number[], direct: boolean, exactSupply: boolean): Axis[] {
  const species = { ...selected.summary.speciesCandyRemaining };
  const types = { ...selected.summary.typeCandyRemaining };
  const { s, m } = CANDY_VALUES.type;
  return input.pokemonList.map((p, i) => {
    const line = selected.pokemonResults[i].reachableLine;
    const { boostedCandyUnits: boost, totalCandyUnitsUsed: candy } = line;
    const surplus = exactSupply ? 0 : line.surplusCandyValue;
    const view = evaluated.byId.get(p.pokemonId)!;
    if (!movable.has(p.pokemonId)) {
      const reserved = line.candyDemandMet && line.effectiveTargetReached ? undefined : line.candySupply;
      return { units: candy, fixed: boost, surplus, costs: [line.dreamShardsUsed], reserved };
    }

    const units = candy + boost;
    const sleep = view.sleepExp ?? 0;
    const goal = addExpToLevel(p.currentLevel, p.currentExpInLevel,
      calcExp(p.currentLevel, p.targetLevel, p.expType) + (p.targetExpInLevel ?? 0) - p.currentExpInLevel - sleep, p.expType);
    const max = sizes[i] - 1;
    const costs = new Array<number>(max + 1).fill(Infinity);
    const unitsByBoost = direct ? new Array<number>(max + 1) : undefined;
    for (let b = 0; b <= max; b++) {
      const run = calcExpAndCandyMixed({
        srcLevel: p.currentLevel, expGot: p.currentExpInLevel, expType: p.expType, nature: p.nature,
        dstLevel: goal.level, dstExpInLevel: goal.expInLevel, boost: input.boost.kind, boostCandy: b,
      });
      if (run.boostCandy !== b) continue;
      const actual = run.normalCandy + 2 * b;
      if (unitsByBoost) unitsByBoost[b] = actual;
      if (direct || actual === units) costs[b] = run.shards;
    }
    if (direct) return { units, unitsByBoost, fixed: 0, surplus, costs };

    // 共有在庫は現行案で使った分を各行に確保。残りは先頭から一度だけ数える。
    const used = line.candySupply;
    const unassigned = Math.min(species[p.candyFamilyKey] ?? 0, Math.max(0, units - used.species));
    species[p.candyFamilyKey] = (species[p.candyFamilyKey] ?? 0) - unassigned;
    const stock = types[p.type];
    const typeValue = (used.type.s + (stock?.s ?? 0)) * s + (used.type.m + (stock?.m ?? 0)) * m;
    delete types[p.type];
    const gap = units + surplus - used.species - unassigned - typeValue;
    if (boost <= max) costs[boost] = line.dreamShardsUsed;
    return { units, fixed: 0, surplus, costs, gap };
  });
}

// 3S + 20M + 100L = n なので、Sは7n mod 20に20ずつ足した個数。
function minimumSmall(n: number): number {
  return (7 * n) % CANDY_VALUES.universal.m;
}

/** 交換後の全行の不足量を過不足なく埋める。Sを20個増やすとMが3個減る。 */
export function fillUniversal(needs: number[], stock: UniversalCandyStock): UniversalCandyStock[] | undefined {
  const { s, m, l } = CANDY_VALUES.universal;
  const small = needs.map(minimumSmall);
  const left = stock.s - small.reduce((a, b) => a + b, 0);
  if (left < 0) return;
  const medium = needs.map((n, i) => (n - s * small[i]) / m);
  if (medium.some(n => n < 0)) return;
  // M換算で、Lは5個分、追加のSは20個単位で3個分。Lの合計ごとに
  // 全行で使えるSの束数を最大化する。Sを先に使い切るとLを置けなくなる場合がある。
  const bundle = l / m;
  const total = medium.reduce((a, b) => a + b, 0);
  const packs = Math.floor(left / m);
  const limit = Math.min(stock.l, Math.floor(total / bundle));
  if (total > stock.m + packs * s + limit * bundle) return;
  let capacity = [0];
  const path: number[][] = [];
  for (const n of medium) {
    const available = Math.floor(n / bundle);
    const size = Math.min(limit + 1, capacity.length + available);
    const next = new Array<number>(size).fill(-1);
    const taken = new Array<number>(size);
    for (let i = 0; i < capacity.length; i++) {
      for (let count = 0; count <= available && i + count < size; count++) {
        const value = capacity[i] + Math.floor((n - count * bundle) / s);
        if (value > next[i + count]) {
          next[i + count] = value;
          taken[i + count] = count;
        }
      }
    }
    capacity = next;
    path.push(taken);
  }
  // 通常のアイテム優先度に合わせ、払える範囲でLを温存し、Sを優先する。
  let large = capacity.findIndex((max, count) => total - count * bundle - Math.min(max, packs) * s <= stock.m);
  if (large < 0) return;
  const result: UniversalCandyStock[] = [];
  let remaining = packs;
  for (let i = medium.length - 1; i >= 0; i--) {
    const count = path[i][large];
    large -= count;
    const rest = medium[i] - count * bundle;
    const extra = Math.min(remaining, Math.floor(rest / s));
    remaining -= extra;
    result[i] = { s: small[i] + extra * m, m: rest - extra * s, l: count };
  }
  return result;
}

/** 共有系統とタイプは行順に実在庫を減らす。行別の費用表だけでは実行可能と判定しない。 */
function allocate(input: LevelPlannerInput, axes: Axis[], vector: number[]): CandyAllocation | undefined {
  const inventory = input.candyInventory;
  const species = { ...inventory.species };
  const types = { ...inventory.typeCandy };
  const stockLeft = { ...inventory.universal };
  // 未達行の取り分を先に確保する。上位の同系統・同タイプにも使わせない。
  for (let i = 0; i < axes.length; i++) {
    const used = axes[i].reserved;
    if (!used) continue;
    const { candyFamilyKey, type } = input.pokemonList[i];
    species[candyFamilyKey] = (species[candyFamilyKey] ?? 0) - used.species;
    const stock = types[type] ?? { s: 0, m: 0 };
    types[type] = { s: stock.s - used.type.s, m: stock.m - used.type.m };
    stockLeft.s -= used.universal.s;
    stockLeft.m -= used.universal.m;
    stockLeft.l -= used.universal.l;
  }
  const needs: number[] = [];
  const supplies: CandySupplyBreakdown[] = [];
  const { s, m } = CANDY_VALUES.type;
  let shards = 0;
  for (const [i, p] of input.pokemonList.entries()) {
    const axis = axes[i], b = vector[i];
    shards += axis.costs[b];
    if (!Number.isFinite(shards) || shards > input.dreamShards) return;
    if (axis.reserved) {
      needs.push(0);
      supplies.push(axis.reserved);
      continue;
    }
    const total = (axis.unitsByBoost?.[b] ?? axis.units) + axis.surplus - b;
    const available = species[p.candyFamilyKey] ?? 0;
    const used = Math.min(total, available);
    species[p.candyFamilyKey] = available - used;
    const remaining = total - used;
    const stock = types[p.type] ?? { s: 0, m: 0 };
    let ts = 0, tm = 0;
    // 同じ価値のMをSに替える周期は4個。直近4通りから最大の交換量を選ぶ。
    const high = Math.min(stock.m, Math.floor(remaining / m));
    for (let n = high; n >= 0 && n > high - s; n--) {
      const count = Math.min(stock.s, Math.floor((remaining - n * m) / s));
      if (count * s + n * m > ts * s + tm * m) { ts = count; tm = n; }
    }
    const exchange = Math.min(Math.floor(tm / s), Math.floor((stock.s - ts) / m));
    ts += exchange * m;
    tm -= exchange * s;
    types[p.type] = { s: stock.s - ts, m: stock.m - tm };
    needs.push(remaining - ts * s - tm * m);
    supplies.push({ species: used, type: { s: ts, m: tm }, universal: { s: 0, m: 0, l: 0 } });
  }
  const universal = fillUniversal(needs, stockLeft);
  if (!universal) return;
  supplies.forEach((supply, i) => { if (!axes[i].reserved) supply.universal = universal[i]; });
  return {
    boosts: vector.map((b, i) => b + axes[i].fixed), supplies, shards,
    remaining: universalValue(stockLeft) - needs.reduce((a, b) => a + b, 0),
  };
}

type Checkpoint = () => Promise<boolean>;

/**
 * 余り・アメ合計を変えずに、万能の必要数が減る区間と種族在庫が残る区間を
 * 分けて畳み込む。2表の最安値は下限。復元後の費用と交換内訳で採否を決める。
 */
async function costTable(axes: CostAxis[], budget: number, tail: boolean, checkpoint: Checkpoint) {
  let costs = new Float64Array(budget + 1).fill(Infinity);
  costs[0] = 0;
  const path: Uint32Array[] = [];
  let last = 0;
  for (const axis of axes) {
    const start = tail ? axis.pivot : 0;
    const end = tail ? axis.costs.length - 1 : axis.pivot;
    const offset = tail ? axis.costs[start] : 0;
    const next = new Float64Array(budget + 1).fill(Infinity);
    const taken = new Uint32Array(budget + 1);
    for (let b = start; b <= end; b++) {
      if (b % 128 === 0 && !await checkpoint()) return;
      const cost = axis.costs[b] - offset;
      if (!Number.isFinite(cost)) continue;
      const added = b - start;
      const bound = Math.min(last, budget - added);
      for (let j = 0; j <= bound; j++) {
        const sum = costs[j] + cost;
        if (sum < next[j + added]) {
          next[j + added] = sum;
          taken[j + added] = added;
        }
      }
    }
    path.push(taken);
    costs = next;
    last = Math.min(budget, last + end - start);
  }
  return {
    costs,
    restore(n: number) {
      const v: number[] = [];
      for (let i = path.length - 1; i >= 0; i--) {
        v[i] = path[i][n];
        n -= v[i];
      }
      return v;
    },
  };
}

async function offerByCost(axes: CostAxis[], budget: number, checkpoint: Checkpoint, offer: (v: number[]) => void) {
  const head = await costTable(axes, budget, false, checkpoint);
  if (!head) return false;
  const tail = await costTable(axes, budget, true, checkpoint);
  if (!tail) return false;
  for (let e = 0; e <= budget; e++) {
    if (e % 128 === 0 && !await checkpoint()) return false;
    if (!Number.isFinite(head.costs[budget - e] + tail.costs[e])) continue;
    const extra = tail.restore(e);
    offer(head.restore(budget - e).map((b, i) => b + extra[i]));
  }
  return true;
}

export async function candyAllocations(input: LevelPlannerInput, selected: LevelPlannerResult,
  evaluated: EvaluatedRows, movable: ReadonlySet<string>, checkpoint: Checkpoint, exactSupply = false): Promise<CandyAllocation[]> {
  if (boostRules[input.boost.kind].expMultiplier !== 2 || movable.size < 2
    || !universalValue(input.candyInventory.universal)
    || input.pokemonList.some((p, i) => p.itemsAllowed === false || !evaluated.byId.has(p.pokemonId)
      || p.pokemonId !== selected.pokemonResults[i]?.pokemonId)) return [];
  const budget = selected.pokemonResults.reduce((sum, row) =>
    sum + (movable.has(row.pokemonId) ? row.reachableLine.boostedCandyUnits : 0), 0);
  if (!budget || !await checkpoint()) return [];
  const sizes = input.pokemonList.map(p => movable.has(p.pokemonId)
    ? 1 + Math.min(budget, evaluated.byId.get(p.pokemonId)!.fullBoost) : 1);
  const largest = sizes.indexOf(Math.max(...sizes));
  const direct = sizes.reduce((n, size, i) => i === largest ? n : n * size, 1) <= 4096;
  const axes = buildAxes(input, selected, evaluated, movable, sizes, direct, exactSupply);
  const candidates: CandyAllocation[] = [];
  const offer = (vector: number[]) => {
    const point = allocate(input, axes, vector);
    if (point) candidates.push(point);
  };
  // 小規模では在庫の境目に依存せず、同じ合計で可能な組を直接調べる。
  if (direct) {
    const v: number[] = [];
    function visit(i: number, left: number) {
      if (i === axes.length) {
        if (Number.isFinite(axes[largest].costs[left])) {
          v[largest] = left;
          if (axes.reduce((delta, a, j) => delta + ((a.unitsByBoost?.[v[j]] ?? a.units) - a.units), 0) === 0) offer(v);
        }
      } else if (i === largest) visit(i + 1, left);
      else {
        for (let n = 0; n <= left && n < sizes[i]; n++) {
          if (!Number.isFinite(axes[i].costs[n])) continue;
          v[i] = n;
          visit(i + 1, left - n);
        }
      }
    }
    visit(0, budget);
    return candidates;
  }
  // 今の取り分で払える候補も残す。系統内で取り分を変えるときはこの端数制約も変わる。
  const groups = new Map<string, number[]>();
  const individual = axes.map((axis, i) => {
    if (axis.gap === undefined) return { costs: axis.costs, pivot: 0 };
    const p = input.pokemonList[i];
    const key = `${p.candyFamilyKey}:${p.type}`;
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
    const costs = axis.costs.slice();
    const boost = selected.pokemonResults[i].reachableLine.boostedCandyUnits;
    for (let b = Math.max(0, axis.gap - 37); b < axis.gap && b < costs.length; b++) {
      const need = axis.gap - b;
      if (b !== boost && minimumSmall(need) * CANDY_VALUES.universal.s > need) costs[b] = Infinity;
    }
    return splitCosts(costs, axis.gap);
  });
  if (!await offerByCost(individual, budget, checkpoint, offer)) return [];

  // 同系統・同タイプの行は、1匹のアメブを増やして浮く種族アメを別の行に回せる。
  // 系統のアメブ合計ごとに最安の内訳を求め、万能が不要になる境目も系統全体で扱う。
  const combined = individual.slice();
  const restore: ((v: number[]) => boolean)[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const members = group.map(i => ({ costs: axes[i].costs, pivot: axes[i].costs.length - 1 }));
    const limit = Math.min(budget, members.reduce((n, a) => n + a.pivot, 0));
    const family = await costTable(members, limit, false, checkpoint);
    if (!family) return [];
    const gap = group.reduce((n, i) => n + axes[i].gap!, 0);
    combined[group[0]] = splitCosts(family.costs, gap);
    for (const i of group.slice(1)) combined[i] = { costs: [0], pivot: 0 };
    restore.push(v => {
      // 前半と後半を足すと、EXPの段差でアメ合計を維持できない個数になることがある。
      const total = v[group[0]];
      if (!Number.isFinite(family.costs[total])) return false;
      const boosts = family.restore(total);
      group.forEach((i, j) => { v[i] = boosts[j]; });
      return true;
    });
  }
  if (restore.length) {
    await offerByCost(combined, budget, checkpoint, v => {
      for (const expand of restore) if (!expand(v)) return;
      offer(v);
    });
  }
  return candidates;
}
