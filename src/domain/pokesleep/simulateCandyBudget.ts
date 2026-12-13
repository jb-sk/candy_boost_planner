import type { BoostEvent, ExpGainNature, ExpType } from "../types";
import { calcExp, calcExpPerCandy } from "./exp";
import { boostRules } from "./boost-config";
import { dreamShardsPerCandy, maxLevel } from "./tables";

export type CandyBudgetSubject = {
  currentLevel: number;
  currentExpInLevel: number;
  expType: ExpType;
  nature: ExpGainNature;
};

export type CandyBudgetResult = {
  level: number;
  expInLevel: number;
  boostUsed: number;
  normalUsed: number;
  shards: number;
  expGained: number;
};

export type CandyRunSpec = {
  boostBudget: number;
  normalBudget: number;
  totalCap: number;
  shardLimit: number;
  kind: BoostEvent;
} & (
  | { target: { level: number; expInLevel: number }; shouldContinue?: never }
  /** 任意の停止条件は1個ごとに判定する。 */
  | { shouldContinue: (level: number, expInLevel: number) => boolean; target?: never }
);

/**
 * アメブ優先・かけら課金・EXP加算を一意に実装する消費中核。
 *
 * 呼び出し元ごとの差は、アメブ／通常アメの別枠、総数上限、停止条件だけで表す。
 * **アメブ予算が残っている間は、かけら不足を理由に通常アメへ振り替えない。**
 */
export function simulateCandyRun(
  pokemon: CandyBudgetSubject,
  spec: CandyRunSpec,
): CandyBudgetResult {
  let level = pokemon.currentLevel;
  let expInLevel = pokemon.currentExpInLevel;
  let boost = spec.kind === "none" ? 0 : Math.max(0, Math.floor(spec.boostBudget));
  let normal = Math.max(0, Math.floor(spec.normalBudget));
  const totalCap = Math.max(0, Math.floor(spec.totalCap));
  let boostUsed = 0; let normalUsed = 0; let shards = 0;
  const target = spec.target;
  // 小数倍率では反復加算と乗算の丸めが異なり、残りかけらの割り算で消費数が0にもなる。
  // その場合は通常アメへ切り替わった後も、1個ごとの加算順を保つ。
  const rule = boostRules[spec.kind];
  const canBatch = target && Number.isInteger(rule.expMultiplier) && Number.isInteger(rule.shardMultiplier)
    && Number.isInteger(expInLevel) && Number.isInteger(target.expInLevel);
  while (level < maxLevel && boostUsed + normalUsed < totalCap) {
    if (target) {
      if (level > target.level || (level === target.level && expInLevel >= target.expInLevel)) break;
    } else if (!spec.shouldContinue(level, expInLevel)) break;
    const isBoost = boost > 0;
    const available = isBoost ? boost : normal;
    if (available <= 0) break;
    const shard = (dreamShardsPerCandy[level + 1] ?? 0)
      * (isBoost ? boostRules[spec.kind].shardMultiplier : 1);
    if (shards + shard > spec.shardLimit) break;
    const gain = calcExpPerCandy(level, pokemon.nature, isBoost ? spec.kind : 'none');
    // 同じLv・同じブーストなら単価とEXPは一定。次のLvまたは目標に届く最後の1個までまとめる。
    let needed = calcExp(level, level + 1, pokemon.expType);
    let count = 1;
    if (canBatch) {
      const end = level === target.level ? Math.min(needed, target.expInLevel) : needed;
      count = Math.min(
        available, totalCap - boostUsed - normalUsed,
        shard > 0 ? Math.floor((spec.shardLimit - shards) / shard) : Infinity,
        Math.max(1, Math.ceil((end - expInLevel) / gain)),
      );
    }
    if (isBoost) { boost -= count; boostUsed += count; } else { normal -= count; normalUsed += count; }
    expInLevel += gain * count;
    shards += shard * count;
    while (level < maxLevel) {
      if (expInLevel < needed) break;
      expInLevel -= needed;
      level++;
      if (level < maxLevel) needed = calcExp(level, level + 1, pokemon.expType);
    }
  }
  const expGained = calcExp(pokemon.currentLevel, level, pokemon.expType)
    + expInLevel
    - pokemon.currentExpInLevel;
  return {
    level,
    expInLevel: level >= maxLevel ? 0 : expInLevel,
    boostUsed,
    normalUsed,
    shards,
    expGained,
  };
}

/**
 * ブースト予算 boostBudget 個・総予算 totalBudget 個を消費して到達する地点。
 *
 * 「目標までに必要なアメ数」ではなく「与えた予算でどこまで届くか」を求める。
 * ソルバー（solveLevelPlan）と目標導出（deriveTarget）の両方から共有される。
 * UI から solveLevelPlan を静的 import しないよう、独立モジュールに置いている。
 *
 * **アメブ予算が残っている間は、かけら不足を理由に通常アメへ振り替えない。**
 * 振り替えると、ユーザーが選んでいないアメブ／通常アメの内訳が黙って作られる。
 * アメブを減らしてよいのはグローバル残数を超えているときだけで、その切り詰めは
 * 呼び出し側が `boostBudget` に反映してから渡す。solveLevelPlan の `simulate` と同じ規則。
 */
export function simulateCandyBudget(
  pokemon: CandyBudgetSubject,
  boostBudget: number,
  totalBudget: number,
  shardLimit: number,
  kind: BoostEvent,
): CandyBudgetResult {
  return simulateCandyRun(pokemon, {
    boostBudget,
    normalBudget: Infinity,
    totalCap: totalBudget,
    shardLimit,
    kind,
    target: { level: maxLevel, expInLevel: 0 },
  });
}
