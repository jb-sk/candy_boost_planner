import type { LevelPlannerInput, LevelPlannerResult } from "../level-planner/types";
import { boostRules } from "../pokesleep/boost-config";
import { simulateCandyRun } from "../pokesleep/simulateCandyBudget";

export interface ShardMinimum {
  boosts: Map<string, number>;
  shards: number;
}

/**
 * 最後の1匹だけ未達で、手持ちとアメブ枠を余りなく使い切った場合の下限。
 * 通常アメ換算で「実消費 + アメブ」を使う。各行で今の到達にこれ以上必要なら、
 * どの行にも今より多く回せない。最後の行の到達点が同じことも全ての個数で調べる。
 * 在庫の種類は一度無視するため、得られた配分は必ず通常計算で検証する。
 */
export async function findShardMinimum(
  input: LevelPlannerInput, initial: LevelPlannerResult, checkpoint: () => Promise<boolean>,
): Promise<ShardMinimum | undefined> {
  const { pokemonList, boost } = input;
  const { speciesCandyRemaining, universalCandyRemaining: universal, typeCandyRemaining, totalSupplied } = initial.summary;
  const rule = boostRules[boost.kind];
  const last = pokemonList.length - 1;
  if (last < 1 || initial.summary.fullyReachedCount !== last || initial.lossLedger.hasLoss
    || rule.expMultiplier !== 2 || !Number.isInteger(rule.shardMultiplier)
    || !boost.limit || totalSupplied.totalBoostedCandyUnits !== boost.limit
    || universal.s || universal.m || universal.l) return;

  const units: number[] = [];
  for (const [i, p] of pokemonList.entries()) {
    const type = typeCandyRemaining[p.type];
    const result = initial.pokemonResults[i];
    if (p.candyTarget || !p.boostAllowed || p.itemsAllowed === false || result?.pokemonId !== p.pokemonId
      || speciesCandyRemaining[p.candyFamilyKey] || type?.s || type?.m) return;
    const line = result.reachableLine;
    if (line.candyDemandMet !== (i < last) || line.surplusCandyValue !== 0) return;
    units.push(line.totalCandyUnitsUsed + line.boostedCandyUnits);
  }

  const costs: number[][] = [];
  let high = 0;
  for (const [i, p] of pokemonList.entries()) {
    const line = initial.pokemonResults[i].reachableLine;
    const target = i === last ? line : { level: p.targetLevel, expInLevel: p.targetExpInLevel ?? 0 };
    const row: number[] = [];
    // これより多くブーストすると、その分だけで今の換算個数を超える。
    const max = Math.min(boost.limit, Math.floor(units[i] / 2));
    for (let b = 0; b <= max; b++) {
      if (b % 256 === 0 && !await checkpoint()) return;
      const run = simulateCandyRun(p, {
        boostBudget: b, normalBudget: Infinity, totalCap: Infinity, shardLimit: Infinity, kind: boost.kind, target,
      });
      if (run.boostUsed !== b || run.normalUsed + 2 * b !== units[i]) return;
      if (i === last && (run.level !== line.level || run.expInLevel !== line.expInLevel)) return;
      row.push(run.shards);
      high = Math.max(high, run.shards);
    }
    costs.push(row);
  }

  // アメブ合計 B が固定なら Σ h_i(b_i) >= λB + Σ min_b(h_i(b) - λb)。
  // λを上げると各行で選ぶ個数は減らない。各行の費用が凸である必要はない。
  // 最小点が一意で合計がちょうど B なら、この組で下限を達成する。
  if (!Number.isSafeInteger(high * boost.limit)) return;
  let low = 0;
  while (low <= high) {
    const price = Math.floor((low + high) / 2);
    let sum = 0, shards = 0, unique = true;
    const boosts = new Map<string, number>();
    for (const [i, row] of costs.entries()) {
      let pick = 0, best = row[0], tied = false;
      for (let b = 1; b < row.length; b++) {
        const value = row[b] - price * b;
        if (value < best) {
          pick = b;
          best = value;
          tied = false;
        } else if (value === best) tied = true;
      }
      if (tied) unique = false;
      boosts.set(pokemonList[i].pokemonId, pick);
      sum += pick;
      shards += row[pick];
    }
    if (unique && sum === boost.limit) return { boosts, shards };
    if (sum <= boost.limit) low = price + 1;
    else high = price - 1;
  }
}
