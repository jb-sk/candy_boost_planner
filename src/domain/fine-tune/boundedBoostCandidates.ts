import { CANDY_VALUES, MAX_ACCEPTABLE_SURPLUS } from "../level-planner/constants";
import type { LevelPlannerInput, PokemonPlanInput, UniversalCandyStock } from "../level-planner/types";
import { boostRules } from "../pokesleep/boost-config";
import { minBoostForTarget } from "../pokesleep/minBoostForTarget";
import { simulateCandyRun } from "../pokesleep/simulateCandyBudget";
import { maxLevel } from "../pokesleep/tables";
import type { BoostAxis } from "./boostCandidates";
import { chooseSurplus, compareLines, completePolicy, scoreLines, type Consumption, type Score } from "./surplusOptimization";

type Progress = Pick<Score, "prefix" | "level" | "exp">;
type Bound = { values: number[]; progress: Progress; cost?: Consumption };
type Complete = Bound & { cost: Consumption };
type Stock = UniversalCandyStock & { index: number; value: number };

const MAX_STOCK_STATES = 256;
const MAX_TABLE_WORK = 250_000;
const progress = (a: Progress, b: Progress) => a.prefix - b.prefix || a.level - b.level || a.exp - b.exp;

/**
 * 種族・タイプが行専用なら、上位行から引き継ぐアイテムは万能S/M/Lだけ。
 * 1,101〜4,096通りの要求表がある場合に限り、さらに在庫表の作業量を制限する。
 */
export function canBoundBoosts(input: LevelPlannerInput, axes: BoostAxis[]): boolean {
  const { pokemonList, candyInventory: inv, boost } = input;
  const rule = boostRules[boost.kind];
  if (axes.length !== pokemonList.length || !Number.isInteger(rule.expMultiplier)
    || !Number.isInteger(rule.shardMultiplier) || !Number.isInteger(input.dreamShards)) return false;
  const count = (inv.universal.s + 1) * (inv.universal.m + 1) * (inv.universal.l + 1);
  if (count > MAX_STOCK_STATES || new Set(pokemonList.map(p => p.candyFamilyKey)).size !== axes.length
    || new Set(pokemonList.map(p => p.type)).size !== axes.length) return false;

  let work = 0;
  return pokemonList.every((p, i) => {
    if (p.pokemonId !== axes[i].id || !p.boostAllowed || p.itemsAllowed === false || p.candyTarget
      || p.targetLevel >= maxLevel || p.preferZeroSurplus) return false;
    const type = inv.typeCandy[p.type];
    const combinations = type ? (type.s + 1) * (type.m + 1) : 1;
    // 行ごとの全要求について、供給量の計算と万能残数の遷移を作る上限。
    work += (axes[i].max + 1) * count * (combinations + count);
    return work <= MAX_TABLE_WORK && axes[i].max === minBoostForTarget({
      srcLevel: p.currentLevel, expGot: p.currentExpInLevel, targetLevel: p.targetLevel,
      targetExpInLevel: p.targetExpInLevel, nature: p.nature, expType: p.expType,
      boostKind: boost.kind, maxBoost: boost.limit,
    });
  });
}

function stocks(max: UniversalCandyStock): Stock[] {
  const result: Stock[] = [];
  const value = CANDY_VALUES.universal;
  for (let l = 0; l <= max.l; l++) for (let m = 0; m <= max.m; m++) for (let s = 0; s <= max.s; s++) {
    result.push({ s, m, l, index: result.length, value: s * value.s + m * value.m + l * value.l });
  }
  return result;
}

function rowTable(input: LevelPlannerInput, p: PokemonPlanInput, axis: BoostAxis, stock: Stock[]) {
  const own = input.candyInventory.species[p.candyFamilyKey] ?? 0;
  const type = input.candyInventory.typeCandy[p.type] ?? { s: 0, m: 0 };
  const amounts: number[] = [];
  for (let s = 0; s <= type.s; s++) for (let m = 0; m <= type.m; m++) {
    amounts.push(s * CANDY_VALUES.type.s + m * CANDY_VALUES.type.m);
  }
  const target = { level: p.targetLevel, expInLevel: p.targetExpInLevel ?? 0 };
  return Array.from({ length: axis.max + 1 }, (_, boostBudget) => {
    const run = (totalCap: number, shardLimit = Infinity) => simulateCandyRun(p, {
      boostBudget, normalBudget: Infinity, totalCap, shardLimit, kind: input.boost.kind, target,
    });
    const goal = run(Infinity);
    const need = goal.boostUsed + goal.normalUsed;
    let surplus = own >= need ? 0 : Infinity;
    // 1行だけなら種族アメは min(在庫, 需要) 個。タイプM等で余りが3以上なら使えない。
    const supply = stock.map(used => {
      let total = used.value === 0 ? Math.min(own, need) : -1;
      if (own < need) for (const amount of amounts) {
        const supplied = own + amount + used.value;
        if (supplied > need + MAX_ACCEPTABLE_SURPLUS) continue;
        if (supplied >= need) surplus = Math.min(surplus, supplied - need);
        total = Math.max(total, Math.min(need, supplied));
      }
      return { used, total };
    });
    // 到達上限だけを求めるので、万能を余分に使っても進まない組は除ける。
    // 余りの下限は上で全ての組を比較済み。
    const options = supply.filter(x => x.total >= 0 && !supply.some(y => x !== y && y.total >= x.total
      && y.used.s <= x.used.s && y.used.m <= x.used.m && y.used.l <= x.used.l));
    function transition(left: Stock) {
      const next: number[] = [];
      let total = 0;
      for (const option of options) {
        const used = option.used;
        if (used.s > left.s || used.m > left.m || used.l > left.l) continue;
        total = Math.max(total, option.total);
        // 各種類が残数以内なので、通し番号を引くだけで残りの組の番号になる。
        if (option.total === need) next.push(left.index - used.index);
      }
      return { next, total };
    }
    const cache: ReturnType<typeof transition>[] = [];
    return { need, shards: goal.shards, surplus, run,
      step: (index: number) => cache[index] ??= transition(stock[index]) };
  });
}

function makeBound(input: LevelPlannerInput, axes: BoostAxis[]) {
  const stock = stocks(input.candyInventory.universal);
  const table = input.pokemonList.map((p, i) => rowTable(input, p, axes[i], stock));
  return (values: number[]): Bound => {
    let states = new Set([stock.length - 1]);
    let candy = 0, shards = 0, surplus = 0;
    for (let i = 0; i < table.length; i++) {
      const row = table[i][values[i]];
      const next = new Set<number>();
      let total = 0;
      for (const state of states) {
        const step = row.step(state);
        total = Math.max(total, step.total);
        for (const index of step.next) next.add(index);
      }
      if (!next.size || shards + row.shards > input.dreamShards) {
        const r = row.run(total, input.dreamShards - shards);
        return { values, progress: { prefix: i, level: r.level, exp: r.expInLevel } };
      }
      // 達成した行の消費は要求数で決まる。余りは各行が万能を独占した場合の下限。
      candy += row.need;
      shards += row.shards;
      surplus += row.surplus;
      states = next;
    }
    return { values, progress: { prefix: table.length, level: 0, exp: 0 }, cost: { candy, shards, surplus } };
  };
}

/**
 * 種族アメしかないときは各行の消費が一意に決まる。先頭で在庫が尽きると全要求が
 * 同じ上限になるので、下位行まで計算して両タブの最良案だけを通常計算で検証する。
 */
function* speciesOnlyCandidates(input: LevelPlannerInput, grid: number[][], start: Score) {
  const initial = { score: start };
  const candidates = [initial];
  for (let i = 0; i < grid.length; i++) {
    if (i % 128 === 0) yield undefined;
    const values = grid[i];
    let shardLimit = input.dreamShards;
    let diff = 0;
    const lines = input.pokemonList.map((p, j) => {
      const target = { level: p.targetLevel, expInLevel: p.targetExpInLevel ?? 0 };
      const r = simulateCandyRun(p, {
        boostBudget: values[j], normalBudget: Infinity, kind: input.boost.kind, target,
        totalCap: input.candyInventory.species[p.candyFamilyKey] ?? 0, shardLimit,
      });
      shardLimit -= r.shards;
      const met = r.level > target.level || (r.level === target.level && r.expInLevel >= target.expInLevel);
      const line = {
        level: r.level, expInLevel: r.expInLevel, candyDemandMet: met, effectiveTargetReached: met,
        totalCandyUnitsUsed: r.boostUsed + r.normalUsed, dreamShardsUsed: r.shards, surplusCandyValue: 0,
      };
      if (diff === 0) diff = compareLines(line, start.lines[j]);
      return line;
    });
    if (diff >= 0) candidates.push({ score: scoreLines(input, lines, values) });
  }
  for (const saving of ["candy", "shards"] as const) {
    const best = chooseSurplus(initial, candidates, saving);
    if (best && best !== initial) yield best.score.boosts;
  }
}

/**
 * yield ごとに呼び出し側が通常計算を行い、採用可能な結果を pool に追加する。
 * 表の作成中も定期的に undefined を返し、時間切れ・中止・画面描画の確認を通す。
 */
export function* boundedBoostCandidates(
  input: LevelPlannerInput, axes: BoostAxis[], grid: number[][], start: Score,
  pool: readonly { score: Score }[],
): Generator<number[] | undefined> {
  const { universal, typeCandy } = input.candyInventory;
  if (!universal.s && !universal.m && !universal.l && input.pokemonList.every(p =>
    !typeCandy[p.type]?.s && !typeCandy[p.type]?.m)) {
    yield* speciesOnlyCandidates(input, grid, start);
    return;
  }
  const bound = makeBound(input, axes);
  const complete: Complete[] = [];
  const partial: Bound[] = [];
  for (let i = 0; i < grid.length; i++) {
    if (i % 128 === 0) yield undefined;
    const candidate = bound(grid[i]);
    if (candidate.cost) complete.push({ ...candidate, cost: candidate.cost });
    else partial.push(candidate);
  }

  // 最少消費を確定してから、節約の8割を維持する組を比較する。
  // 同点は変更行数などで逆転するため、下限が厳密に劣る場合だけ除く。
  const tried = new Set<Complete>();
  function* scan(
    compare: (a: Consumption, b: Consumption) => number,
    allowed: (cost: Consumption) => boolean,
  ): Generator<number[], Score | undefined> {
    let best: Score | undefined;
    let checked = 0;
    function update() {
      while (checked < pool.length) {
        const { score } = pool[checked++];
        if (score.boundary < 0 && allowed(score) && (!best || compare(score, best) < 0)) best = score;
      }
    }
    update();
    const list = complete.filter(c => allowed(c.cost)).sort((a, b) => compare(a.cost, b.cost));
    for (const c of list) {
      if (best && compare(c.cost, best) > 0) break;
      if (tried.has(c)) continue;
      tried.add(c);
      yield c.values;
      update();
    }
    return best;
  }
  for (const saving of ["candy", "shards"] as const) {
    const policy = completePolicy(start, saving);
    const cheapest = yield* scan(policy.costFirst, () => true);
    if (!cheapest || start.boundary >= 0) continue;
    const allowed = policy.allowance(cheapest);
    if (allowed) yield* scan(policy.surplusFirst, allowed);
  }
  if (pool.some(p => p.score.boundary < 0)) return;

  // 最良の進捗で余り0なら、それより低い到達点では勝てない。余りがある間は
  // 同じLvで通常アメ1個分の許容幅を残す。同じ進捗なら下位行の改善も調べる。
  let top: Score | undefined;
  let checked = 0;
  partial.sort((a, b) => progress(b.progress, a.progress));
  for (const { values, progress: upper } of partial) {
    while (checked < pool.length) {
      const { score } = pool[checked++];
      if (!top || (progress(score, top) || top.surplus - score.surplus) > 0) top = score;
    }
    if (top && progress(upper, top) < 0) {
      if (top.surplus === 0 || upper.prefix !== top.prefix || upper.level !== top.level || top.exp - upper.exp > top.unit) break;
    }
    yield values;
  }
}
