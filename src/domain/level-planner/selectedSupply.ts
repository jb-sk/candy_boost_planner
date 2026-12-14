import type { CandySupplyBreakdown, LevelPlannerInput } from "./types";

// 名前や別系統の在庫の変更では、ユーザーが選んだ配分を解除しない。
function allocationKey(input: LevelPlannerInput): string {
  const { species, typeCandy, universal } = input.candyInventory;
  return JSON.stringify([
    input.boost.kind, input.boost.limit, input.dreamShards, input.options?.itemCompareMode,
    universal.s, universal.m, universal.l,
    input.pokemonList.map(p => [
      p.pokemonId, p.pokedexId, p.candyFamilyKey, p.type, p.currentLevel, p.currentExpInLevel,
      p.targetLevel, p.targetExpInLevel, p.nature, p.expType, p.requestedBoostCandy, p.boostAllowed,
      p.itemsAllowed, p.candyTarget?.totalCandyUnits, p.candyTarget?.boostedCandyUnits,
      species[p.candyFamilyKey] ?? 0, typeCandy[p.type]?.s ?? 0, typeCandy[p.type]?.m ?? 0,
    ]),
  ]);
}

export function encodeSupply(input: LevelPlannerInput, { rows, minimumRemaining, reach }: NonNullable<LevelPlannerInput["selectedSupply"]>): string {
  return JSON.stringify([allocationKey(input), rows.map(({ species, type, universal }) =>
    [species, type.s, type.m, universal.s, universal.m, universal.l]), minimumRemaining, reach]);
}

export function readSupply(input: LevelPlannerInput, saved: string): LevelPlannerInput["selectedSupply"] {
  let data: unknown;
  try {
    data = JSON.parse(saved);
  } catch {
    return;
  }
  if (!Array.isArray(data) || data[0] !== allocationKey(input)) return;
  const minimumRemaining = data[2];
  if (!Number.isSafeInteger(minimumRemaining) || minimumRemaining < 0) return;
  const amounts: unknown = data[1];
  if (!Array.isArray(amounts) || amounts.length !== input.pokemonList.length) return;
  const supplies: CandySupplyBreakdown[] = [];
  for (const row of amounts) {
    if (!Array.isArray(row) || row.length !== 6 || !row.every(n => Number.isSafeInteger(n) && n >= 0)) return;
    const [species, ts, tm, s, m, l] = row;
    supplies.push({ species, type: { s: ts, m: tm }, universal: { s, m, l } });
  }
  const reach = data[3];
  if (reach == null) return { rows: supplies, minimumRemaining };
  if (!Array.isArray(reach) || reach.length !== amounts.length
    || !reach.every(row => Array.isArray(row) && row.length === 2 && row.every(n => Number.isSafeInteger(n) && n >= 0))) return;
  return { rows: supplies, minimumRemaining, reach };
}
