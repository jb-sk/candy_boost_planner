import { MAX_ACCEPTABLE_SURPLUS } from "../level-planner/constants";
import { minimumCandyShortfall } from "../level-planner/minimumCandyShortfall";
import type { LevelPlannerInput, PokemonPlanResult } from "../level-planner/types";
import { boostRules } from "../pokesleep/boost-config";
import { calcExpPerCandy } from "../pokesleep/exp";
import { minBoostForTarget } from "../pokesleep/minBoostForTarget";
import { simulateCandyBudget, simulateCandyRun } from "../pokesleep/simulateCandyBudget";
import { maxLevel } from "../pokesleep/tables";
import type { RaiseSaving } from "./boostPlan";

type Line = Pick<PokemonPlanResult["reachableLine"], "level" | "expInLevel" | "candyDemandMet" | "effectiveTargetReached"
  | "totalCandyUnitsUsed" | "dreamShardsUsed" | "surplusCandyValue">;

/**
 * 1行の到達点を比べる（`compareResults` の1行分）。a が良ければ正、悪ければ負、同じなら 0。
 * - 両方で届いた行（`isDemandMet`）は同じ。届いた点は、アメの刻みで目標を少し越えた分だけ違うことがあり、越えた分を良しと
 *   すると、上の届いた行の端数のために下の行の到達点を下げる配り方を採ってしまう。アメの個数を指定した行がアメブ枠で削られて
 *   到達点が違うときも、配分器と同じく同じとみなす
 * - 片方だけ届いた行は、届いた方が良い（枠で削られた個数指定の行は、届いていても到達Lvが低いことがある）
 * - どちらも届かない行は Lv、同じなら Lv 内の EXP
 */
export function compareLines(a: Line, b: Line): number {
  if (a.candyDemandMet && b.candyDemandMet) return 0;
  if (a.candyDemandMet !== b.candyDemandMet) return a.candyDemandMet ? 1 : -1;
  if (a.level !== b.level) return a.level - b.level;
  return a.expInLevel - b.expInLevel;
}

export function surplusScore(input: LevelPlannerInput, results: ReadonlyMap<string, PokemonPlanResult>) {
  const lines = input.pokemonList.map(p => results.get(p.pokemonId)!.reachableLine);
  return scoreLines(input, lines, input.pokemonList.map(p => p.requestedBoostCandy));
}

export function scoreLines(input: LevelPlannerInput, lines: Line[], boosts: number[]) {
  let prefix = lines.findIndex(l => !l.candyDemandMet);
  if (prefix < 0) prefix = lines.length;
  const counted = lines.slice(0, prefix + 1);
  const boundary = prefix < lines.length ? prefix : lines.findIndex(l => !l.effectiveTargetReached);
  const line = lines[boundary];
  return {
    lines, prefix, boundary,
    valid: counted.every(l => l.surplusCandyValue <= MAX_ACCEPTABLE_SURPLUS),
    surplus: counted.reduce((n, l) => n + l.surplusCandyValue, 0),
    maxZero: counted.filter(l => l.level === maxLevel && l.surplusCandyValue === 0).length,
    candy: lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0),
    shards: lines.reduce((n, l) => n + l.dreamShardsUsed, 0),
    level: line?.level ?? 0,
    exp: line?.expInLevel ?? 0,
    unit: line ? calcExpPerCandy(line.level, input.pokemonList[boundary]!.nature, "none") : 0,
    boosts,
  };
}

export type Score = ReturnType<typeof surplusScore>;
export type Consumption = Pick<Score, "candy" | "shards" | "surplus">;

/** 全員達成時の比較と許容幅。探索中の下限と最終的な実消費で同じ規則を使う。 */
export function completePolicy(start: Consumption, saving: RaiseSaving) {
  const other = saving === "candy" ? "shards" : "candy";
  const costFirst = (a: Consumption, b: Consumption) =>
    a[saving] - b[saving] || a.surplus - b.surplus || a[other] - b[other];
  const surplusFirst = (a: Consumption, b: Consumption) =>
    a.surplus - b.surplus || a[saving] - b[saving] || a[other] - b[other];
  function allowance(cheapest: Consumption) {
    const saved = start[saving] - cheapest[saving];
    if (saved < 0) return undefined;
    const limit = start[saving] - Math.ceil(saved * 4 / 5);
    const otherLimit = Math.max(start[other], cheapest[other]);
    return (cost: Consumption) => cost[saving] <= limit && cost[other] <= otherLimit;
  }
  return { costFirst, surplusFirst, allowance };
}

/**
 * 到達済みの行を守り、最初の未達行を今のLv・EXPまで育てられるかの必要条件。
 * 在庫・かけらの不足が確定したら除外する。全員達成済みなら、達成を維持する場合の消費量も返す。
 * 上位の個数指定（睡眠前のアメも含む）は、候補ごとに再評価された個数を使う。
 */
export function checkReachCost(input: LevelPlannerInput, before: Score): "impossible" | "unknown" | { candy: number; shards: number; maxLevelCount: number } {
  const complete = before.boundary < 0;
  const rows = input.pokemonList.slice(0, before.prefix + 1);
  // 境界自体が個数指定なら、以前のLv・EXPより手前でも指定数を満たして次の行へ進める。
  if (!complete && (rows.length <= before.prefix || rows[before.prefix]!.candyTarget)) return "unknown";
  let remaining = input.boost.limit;
  let candy = 0;
  let shards = 0;
  let maxLevelCount = 0;
  const demands = rows.map((p, i) => {
    const cap = p.boostAllowed ? Math.min(p.requestedBoostCandy, remaining) : 0;
    const boostBudget = p.candyTarget ? Math.min(cap, p.candyTarget.boostedCandyUnits) : minBoostForTarget({
      srcLevel: p.currentLevel, expGot: p.currentExpInLevel, targetLevel: p.targetLevel,
      targetExpInLevel: p.targetExpInLevel, expType: p.expType, nature: p.nature,
      boostKind: input.boost.kind, maxBoost: cap,
    });
    const old = before.lines[i]!;
    const goal = { level: Math.min(p.targetLevel, maxLevel), expInLevel: p.targetLevel >= maxLevel ? 0 : p.targetExpInLevel ?? 0 };
    const used = p.candyTarget
      ? simulateCandyBudget(p, boostBudget, p.candyTarget.totalCandyUnits, Infinity, input.boost.kind)
      : simulateCandyRun(p, {
        boostBudget, normalBudget: Infinity, totalCap: Infinity, shardLimit: Infinity, kind: input.boost.kind,
        target: i < before.prefix || atLeast(old, goal) ? goal : old,
      });
    remaining -= used.boostUsed;
    if (used.level === maxLevel) maxLevelCount++;
    candy += used.boostUsed + used.normalUsed;
    shards += used.shards;
    return { candyFamilyKey: p.candyFamilyKey, type: p.type, totalCandy: used.boostUsed + used.normalUsed };
  });
  if (minimumCandyShortfall(demands, input.candyInventory) > 0) return "impossible";
  // 小数倍率では合計と残額からの逐次減算で丸め順が異なるので、かけら上限は計算機で判定する。
  if (!Number.isInteger(boostRules[input.boost.kind].shardMultiplier)) return "unknown";
  if (shards > input.dreamShards) return "impossible";
  return complete ? { candy, shards, maxLevelCount } : "unknown";
}

function atLeast(line: Line, before: Pick<Line, 'level' | 'expInLevel'>): boolean {
  return line.level > before.level || (line.level === before.level && line.expInLevel >= before.expInLevel);
}

/** compareResults が同点とする個数指定の行も、実効目標と進捗を守る。 */
export function keepsTargets(before: Score, after: Score): boolean {
  if (after.prefix < before.prefix) return false;
  for (let i = 0; i < before.prefix; i++) {
    const old = before.lines[i]!;
    const next = after.lines[i]!;
    if (!next.effectiveTargetReached && (old.effectiveTargetReached || !atLeast(next, old))) return false;
  }
  return before.boundary < 0 || before.boundary !== after.boundary
    || atLeast(after.lines[before.boundary]!, before.lines[before.boundary]!);
}

interface Candidate {
  score: Score;
}

/** いずれの許容幅も集合全体の最良値を基準にする。比較のたびに基準を動かさない。 */
export function chooseSurplus<T extends Candidate>(initial: T, candidates: readonly T[], saving: RaiseSaving): T | undefined {
  if (!candidates.length) return undefined;
  const other = saving === "candy" ? "shards" : "candy";
  const start = initial.score;
  const changes = (s: Score) => s.boosts.filter((n, i) => n !== start.boosts[i]).length;
  function best(pool: readonly T[], compare: (a: Score, b: Score) => number): T {
    return pool.reduce((x, y) => {
      const a = x.score;
      const b = y.score;
      const cmp = compare(a, b) || b.maxZero - a.maxZero || Number(y === initial) - Number(x === initial)
        || changes(a) - changes(b);
      if (cmp) return cmp < 0 ? x : y;
      const i = a.boosts.findIndex((n, j) => n !== b.boosts[j]);
      return i < 0 || a.boosts[i]! < b.boosts[i]! ? x : y;
    });
  }

  const complete = candidates.filter(c => c.score.boundary < 0);
  if (complete.length) {
    const policy = completePolicy(start, saving);
    const cheapest = best(complete, policy.costFirst);
    if (start.boundary >= 0) return cheapest;
    const allowed = policy.allowance(cheapest.score);
    return allowed ? best(complete.filter(c => allowed(c.score)), policy.surplusFirst) : undefined;
  }
  if (start.boundary < 0) return undefined;

  const surplusFirst = (a: Score, b: Score) => a.surplus - b.surplus || b.exp - a.exp
    || a[saving] - b[saving] || a[other] - b[other];
  const progress = (a: Score, b: Score) => b.prefix - a.prefix || b.boundary - a.boundary
    || b.level - a.level || b.exp - a.exp;
  const top = best(candidates, progress).score;
  const improved = progress(top, start) < 0;
  // 境界が動かなくても、下の行に回せる独立の在庫・枠が残る場合がある。
  if (!improved) {
    const lower = (a: Score, b: Score) => {
      for (let i = top.boundary + 1; i < a.lines.length; i++) {
        const x = a.lines[i]!;
        const y = b.lines[i]!;
        const diff = compareLines(y, x);
        if (diff) return diff;
      }
      return 0;
    };
    const same = candidates.filter(c => progress(c.score, top) === 0 && c.score.surplus <= start.surplus);
    if (same.length) {
      const next = best(same, lower);
      if (lower(next.score, start) < 0) return best(same.filter(c => lower(c.score, next.score) === 0), surplusFirst);
    }
  }
  const eligible = candidates.filter(({ score: s }) => {
    if (s.prefix !== top.prefix || s.boundary !== top.boundary || s.level !== top.level) return false;
    if (!improved) return s.exp === start.exp && s[saving] <= start[saving];
    if (top.exp - s.exp > top.unit) return false;
    return s.boundary !== start.boundary || s.level !== start.level || s.exp > start.exp;
  });
  return eligible.length ? best(eligible, surplusFirst) : undefined;
}
