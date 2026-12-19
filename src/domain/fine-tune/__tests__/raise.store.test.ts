import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, ref } from "vue";
import type { Composer } from "vue-i18n";
import type { CalcRow, CalcStore } from "../../../composables/useCalcStore";
import { useCandyStore } from "../../../composables/useCandyStore";
import { useFineTune } from "../../../composables/useFineTune";
import { cancelPersist } from "../../../persistence/deferredPersist";
import { toRows } from "../../../persistence/calc";
import { universalValue } from "../candyTradeoffs";
import * as tradeoffs from "../candyTradeoffs";
import { addBoxRow, createCalcStore } from "../../../../tests/helpers/fakeIndividuals";
import { solveLevelPlan, solveSelectedSupply } from "../../level-planner/core/solveLevelPlan";
import type { ItemCompareMode, LevelPlannerInput, LevelPlannerResult } from "../../level-planner/types";
import { canAutoAdjustBoost, stockReachesTarget, type BoostLocks } from "../draft";
import { __boostPlanTestHooks, planBoosts } from "../boostPlan";
import { PLANNER_DEADLINE_MS } from "../../level-planner/constants";
import { encodeSupply } from "../../level-planner/selectedSupply";
import { calcExp } from "../../pokesleep/exp";
import { getPokemonExpType, getPokemonType } from "../../pokesleep/pokemon-names";
import type { GameDate } from "../../pokesleep/game-date";
import type { ExpGainNature } from "../../types";
import {
  RAISE_MAX_REPAIRS,
  RAISE_TIME_BUDGET_MS,
  checkRaise,
  compareResults,
  createRaiseCache,
  mergeRaiseOptions,
  raiseHeadline,
  raiseLevels,
  type RaiseInput,
  type RaiseOption,
  type RaiseOutcome,
  type RaiseReport,
  type RaiseRowChange,
} from "../raise";

/**
 * 本物のストアとソルバーで「最適化」を確かめる。
 * テストデータは実在のポケモン。タイプとEXPタイプは図鑑から取得する。
 */

const t = ((key: string) => key) as unknown as Composer["t"];

function installLocalStorageMock() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    },
    configurable: true,
    writable: true,
  });
}

interface RowSpec {
  boxId: string;
  pokedexId: number;
  form?: number;
  nature?: ExpGainNature;
  /** 現在Lv。省略は 10 */
  src?: number;
  expRemaining?: number;
  dst: number;
  /** 明示アメブ。省略は導出 */
  boost?: number;
}

interface World {
  boostKind?: "full" | "mini" | "none";
  boostLimit: number;
  shards: number;
  species: Array<[number, number]>;
  universal?: { s: number; m: number; l: number };
  rows: RowSpec[];
}

describe("raiseLevels: 本物のストアとソルバー", () => {
  const candyStore = useCandyStore();
  let originalInventory: ReturnType<typeof candyStore.getInventory>;
  let scope: ReturnType<typeof effectScope>;

  beforeEach(() => {
    scope = effectScope();
    cancelPersist();
    installLocalStorageMock();
    originalInventory = candyStore.getInventory();
    candyStore.resetInventory();
  });

  afterEach(() => {
    // 共通の在庫を戻すときに、前のテストの計算機まで再計算させない。
    scope.stop();
    candyStore.restoreInventory(originalInventory);
    cancelPersist();
  });

  function build(world: World, currentGameDate?: GameDate) {
    const store: CalcStore = scope.run(() => createCalcStore({ locale: ref("ja"), t, currentGameDate }))!;
    store.setSlotBoostKind(world.boostKind ?? "full");
    store.onBoostCandyRemainingInput(String(world.boostLimit));
    store.onTotalShardsInput(String(world.shards));
    for (const [dex, count] of world.species) store.updateSpeciesCandy(dex, count);
    store.updateUniversalCandy(world.universal ?? { s: 0, m: 0, l: 0 });
    for (const spec of world.rows) {
      addBoxRow(store, {
        boxId: spec.boxId, pokedexId: spec.pokedexId, srcLevel: spec.src ?? 10, dstLevelDefault: spec.dst,
        pokemonType: getPokemonType(spec.pokedexId, spec.form), expType: getPokemonExpType(spec.pokedexId, spec.form),
        nature: spec.nature ?? "normal", expRemaining: spec.expRemaining,
      });
      const id = store.rows.value[store.rows.value.length - 1]!.id;
      if (spec.boost !== undefined) store.onRowBoostCandy(id, String(spec.boost));
    }
    return store;
  }

  function solveOf(store: CalcStore, rows: readonly CalcRow[]): LevelPlannerResult {
    return solveLevelPlan(store.evaluateRows(rows).plannerInput!);
  }

  function input(store: CalcStore, boostLimit: number, extra: Partial<RaiseInput> = {}): RaiseInput & { solves: () => number } {
    let solves = 0;
    return {
      deps: { evaluateRows: store.evaluateRows, withExplicitBoost: store.withExplicitBoost },
      base: { boostLimit },
      rows: store.rows.value,
      solve: async (planner: LevelPlannerInput) => {
        solves += 1;
        return solveLevelPlan(planner);
      },
      solves: () => solves,
      ...extra,
    };
  }

  it("系統合算でLv25と30をまたぐときも、復元した全候補でアメブ合計を保つ", async () => {
    const expRemaining = calcExp(24, 25, getPokemonExpType(25)) - 30;
    const store = build({
      boostLimit: 312, shards: 2_000_000, species: [[25, 180]],
      universal: { s: 1000, m: 100, l: 0 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, src: 24, expRemaining, dst: 31, boost: 56 },
        { boxId: "raichu", pokedexId: 26, src: 24, expRemaining, dst: 31, boost: 56 },
        { boxId: "eevee1", pokedexId: 133, dst: 50, boost: 100 },
        { boxId: "eevee2", pokedexId: 133, dst: 50, boost: 100 },
      ],
    });
    const evaluated = store.evaluateRows(store.rows.value);
    const plan = evaluated.plannerInput!;
    const selected = solveLevelPlan(plan);
    const movable = new Set(plan.pokemonList.map(p => p.pokemonId));
    const candidates = await tradeoffs.candyAllocations(plan, selected, evaluated, movable, async () => true);
    expect(candidates.length).toBeGreaterThan(0);
    expect(new Set(candidates.map(c => c.boosts.reduce((sum, n) => sum + n, 0)))).toEqual(new Set([312]));
  });

  function buildSharedTeam(size: 7 | 9) {
    const extraStock: World["species"] = size === 9 ? [[113, 2773], [71, 1220]] : [];
    const store = build({
      boostLimit: 3500, shards: 11_000_000,
      species: [
        [697, size === 7 ? 1386 : 1381], [246, size === 7 ? 2317 : 2312], [780, 1099], [214, 787], [907, 2571], [132, 1520],
        ...extraStock,
      ],
      universal: { s: 416, m: 110, l: 9 },
      rows: ([
        { boxId: "tyrantrum", pokedexId: 697, src: 16, dst: 70, boost: 840 },
        { boxId: "pupitar", pokedexId: 247, src: 23, dst: 60, expRemaining: 135, nature: "down", boost: 713 },
        { boxId: "drampa", pokedexId: 780, src: 25, dst: 70, expRemaining: 453, nature: "down", boost: 914 },
        { boxId: "heracross", pokedexId: 214, src: 25, dst: 70, expRemaining: 574, boost: 728 },
        size === 7
          ? { boxId: "larvitar", pokedexId: 246, src: 16, dst: 60, nature: "up", boost: 305 }
          : { boxId: "larvitar", pokedexId: 246, src: 60, dst: 70, nature: "up" },
        { boxId: "floragato", pokedexId: 907, src: 20, dst: 60, boost: 0 },
        { boxId: "ditto", pokedexId: 132, src: 24, dst: 70, boost: 240 },
        { boxId: "chansey", pokedexId: 113, src: 16, dst: 70, nature: "down", boost: 0 },
        { boxId: "victreebel", pokedexId: 71, src: 15, dst: 60, boost: 65 },
      ] satisfies RowSpec[]).slice(0, size),
    }, "2026-12-19");
    if (size === 9) store.setBoostLevel(store.rows.value[4]!.id, 60);
    store.setItemCompareMode("legacyImproved");
    // 未使用のくさを含め、TSVの対象5タイプの初期在庫を再現する。
    store.updateTypeCandy("Rock", { s: 0, m: 4 });
    store.updateTypeCandy("Dragon", { s: 5, m: 1 });
    store.updateTypeCandy("Bug", { s: 5, m: 1 });
    store.updateTypeCandy("Normal", { s: 0, m: 5 });
    store.updateTypeCandy("Grass", { s: 6, m: 2 });
    store.updateSleepSettings({
      dailySleepHours: 13, sleepExpBonusCount: 2, growthIncenseNormalPerWeek: 0,
      useProjectedEvents: true, blueSeedPlantWeekday: 1, blueSeedIncenseDays: 7,
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: true, afterFullMoon: false },
    });
    store.setRowSleepHours(store.rows.value[2]!.id, 42);
    store.setRowSleepHours(store.rows.value[3]!.id, 14);
    for (const i of [0, 2, 5]) store.setRowSleepTarget(store.rows.value[i]!.id, 1000);
    for (const i of [3, 6]) store.setRowSleepTarget(store.rows.value[i]!.id, 2000);
    if (size === 9) {
      store.setRowSleepTarget(store.rows.value[8]!.id, 1000);
      store.setRowSleepTarget(store.rows.value[7]!.id, 2000);
    }
    return store;
  }

  it("EXP最大で睡眠目標のメタモンにアメブ枠が回らなくても、全員が届くアメ節約・かけら節約を選べる", async () => {
    const store = buildSharedTeam(7);
    const fineTune = scope.run(() => useFineTune(store, { t, solvePlan: async plan => solveLevelPlan(plan) }))!;
    await vi.waitFor(() => expect(fineTune.ready.value).toBe(true), { timeout: 5000 });
    const before = fineTune.latest.value!.result;
    expect(before.summary.dreamShardsRemaining).toBe(2_854_671);
    expect(before.pokemonResults[6]!.reachableLine).toMatchObject({
      candyDemandMet: true, effectiveTargetReached: false, boostedCandyUnits: 0, level: 59,
    });
    expect(fineTune.raiseCheck.value.kind).toBe("possible");
    const out = await fineTune.raiseAll();
    if (out.kind !== "raised") throw new Error(out.kind);
    const options = await out.more ?? out.options;
    expect(options.map(o => o.savings)).toEqual([["candy"], ["shards"]]);
    const [candy, shards] = options;
    for (const option of options) {
      expect(option.result.pokemonResults.every(p => p.reachableLine.effectiveTargetReached)).toBe(true);
      expect(option.report.lead?.rowId).toBe(store.rows.value[6]!.id);
      expect(option.result.pokemonResults[6]!.reachableLine.level).toBe(61);
    }
    expect(candy!.report.candyUsed).toEqual({ before: 11_974, after: 12_214 });
    expect(candy!.tradeoff!.count).toBeGreaterThan(1);
    expect(universalValue(candy!.result.summary.universalCandyRemaining)).toBe(778);
    expect(candy!.report.shardsRemaining.after).toBe(3_164_553);
    expect(shards!.report.candyUsed.after).toBe(12_992);
    expect(shards!.report.shardsRemaining.after).toBe(3_899_796);
    expect(fineTune.selectRaiseOption(shards!, out.version)).not.toBeNull();
    expect(fineTune.latest.value!.result).toBe(shards!.result);
  });

  it("未達のまま保存した配分から全員が届く案へ変える初回も、万能アメの残数を選べる", async () => {
    const store = buildSharedTeam(7);
    // 修正前の最適化で先頭5匹に3,500枠を使い、メタモンの要求240枠が残った状態。
    const boosts = [599, 981, 641, 540, 739];
    const rows = store.rows.value.map((row, i) => i < boosts.length
      ? store.withExplicitBoost(row, boosts[i]!, { preserveTargetForExplicitBoost: true }) : row);
    const plan = store.evaluateRows(rows).plannerInput!;
    const before = solveLevelPlan(plan);
    expect(before.summary.dreamShardsRemaining).toBe(3_169_854);
    expect(universalValue(before.summary.universalCandyRemaining)).toBe(1018);
    rows[0] = { ...rows[0]!, optimizedCandyPlan: encodeSupply(plan, {
      rows: before.pokemonResults.map(p => p.reachableLine.candySupply),
      minimumRemaining: 1018,
      reach: before.pokemonResults.map(p => [p.reachableLine.level, p.reachableLine.expInLevel]),
    }) };
    const saved = toRows(JSON.parse(JSON.stringify(rows)), 2);
    expect(store.evaluateRows(saved).plannerInput!.selectedSupply?.minimumRemaining).toBe(1018);
    const initialResult = solveOf(store, saved);
    expect(initialResult.pokemonResults[6]!.reachableLine.effectiveTargetReached).toBe(false);
    const candy = firstOf(await raiseLevels(input(store, 3500, {
      rows: saved, initialResult, includeTradeoffs: true, untilRaised: true,
    })));
    expect(candy.result.pokemonResults.every(p => p.reachableLine.effectiveTargetReached)).toBe(true);
    expect(candy.tradeoff?.count).toBeGreaterThan(1);
    expect(universalValue(candy.result.summary.universalCandyRemaining)).toBe(778);
    expect(solveOf(store, candy.rows).summary).toEqual(candy.result.summary);
  });

  it("万能アメがなく上の行が固定でも、睡眠目標の行で通常アメを増やせる", async () => {
    const store = build({
      boostLimit: 10, shards: 1_000_000, species: [[25, 1000], [133, 1000]],
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 30, boost: 10 },
        { boxId: "eevee", pokedexId: 133, dst: 30, boost: 10 },
      ],
    });
    store.setItemCompareMode("surplusGateFirst");
    store.setRowSleepTarget(store.rows.value[1]!.id, 100);
    const boostLocks: BoostLocks = { [store.rows.value[0]!.id]: true };
    const initialResult = solveOf(store, store.rows.value);
    expect(initialResult.pokemonResults[1]!.reachableLine).toMatchObject({
      candyDemandMet: true, effectiveTargetReached: false, boostedCandyUnits: 0,
    });
    expect(check(store, boostLocks, initialResult).kind).toBe("possible");
    const option = firstOf(await raiseLevels(input(store, 10, { initialResult, boostLocks })));
    expect(option.rows[0]).toBe(store.rows.value[0]);
    expect(option.result.pokemonResults[1]!.reachableLine).toMatchObject({
      effectiveTargetReached: true, boostedCandyUnits: 0,
    });
  });

  it("EXP最大でサナギラスとヨーギラスのアメを共有し、くさの余り3個を許して9匹を育てられる", async () => {
    const store = buildSharedTeam(9);
    const before = solveOf(store, store.rows.value);
    expect(before.summary.dreamShardsRemaining).toBe(689_413);
    expect(before.summary.universalCandyRemaining).toEqual({ s: 5, m: 25, l: 9 });
    const out = await raiseLevels(input(store, 3500, { includeTradeoffs: true, initialResult: before, untilRaised: true }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const [candy, shards] = out.options;
    // 余り1個を使い切ると、万能は現在の1,415個分か、最大1,416個分が残る。
    // サナギラスのアメブを増やし、種族アメ428個をヨーギラスに回すと両方でかけらが浮く。
    const slider = candy!.tradeoff!;
    expect(slider.count).toBe(2);
    for (const [index, remaining, shardsLeft] of [[0, 1416, 855_922], [1, 1415, 856_897]] as const) {
      const choice = slider.select(index)!;
      const { summary, pokemonResults } = choice.result;
      expect(summary.totalNeed.totalCandyUnits).toBe(15_377);
      expect(universalValue(summary.universalCandyRemaining)).toBe(remaining);
      expect(summary.dreamShardsRemaining).toBe(shardsLeft);
      expect(pokemonResults[1]!.reachableLine.candySupply.species).toBe(1884);
      expect(pokemonResults[4]!.reachableLine.candySupply.species).toBe(428);
      expect(pokemonResults.every(p => p.reachableLine.surplusCandyValue === 0)).toBe(true);
      const reach = (r: LevelPlannerResult) => r.pokemonResults.map(({ reachableLine: l }) => [l.level, l.expInLevel]);
      expect(reach(choice.result)).toEqual(reach(before));
      expect(solveOf(store, choice.rows).summary).toEqual(summary);
    }
    expect(shards!.report.timedOut).toBeFalsy();
    expect(shards!.report.shardsRemaining.after).toBeGreaterThan(689_413);
    const results = shards!.result.pokemonResults;
    expect(results.every(p => p.candyDemandMet && p.reachableLine.effectiveTargetReached)).toBe(true);
    expect(results[1]!.reachableLine.candySupply.species + results[4]!.reachableLine.candySupply.species).toBe(2312);
    expect(results[8]!.reachableLine.surplusCandyValue).toBe(3);
    // 余り最小なら同じアメブでは59個分を補えず、58個分で止まる。
    store.setItemCompareMode("surplusFirst");
    const gated = solveOf(store, shards!.rows);
    expect(gated.summary.fullyReachedCount).toBe(8);
    expect(gated.pokemonResults[8]!.reachableLine.totalCandyUnitsUsed).toBe(1278);
  });

  it("8匹の睡眠込みの計画で、ジジーロンの余り1個を使い切ってアメブを移せる", async () => {
    const store = build({
      boostLimit: 3500, shards: 11_000_000,
      species: [[697, 1381], [248, 2312], [780, 1099], [214, 787], [908, 2571], [132, 1520], [113, 2773], [71, 1220]],
      universal: { s: 416, m: 110, l: 9 },
      rows: [
        { boxId: "tyrantrum", pokedexId: 697, src: 16, dst: 70, boost: 762 },
        { boxId: "tyranitar", pokedexId: 248, src: 23, dst: 60, expRemaining: 135, nature: "down", boost: 713 },
        { boxId: "drampa", pokedexId: 780, src: 25, dst: 70, expRemaining: 453, nature: "down", boost: 1361 },
        { boxId: "heracross", pokedexId: 214, src: 25, dst: 70, expRemaining: 574, boost: 392 },
        { boxId: "meowscarada", pokedexId: 908, src: 20, dst: 60, boost: 44 },
        { boxId: "ditto", pokedexId: 132, src: 24, dst: 70, boost: 26 },
        { boxId: "chansey", pokedexId: 113, src: 16, dst: 70, nature: "down", boost: 129 },
        { boxId: "victreebel", pokedexId: 71, src: 15, dst: 60, boost: 73 },
      ],
    }, "2026-12-19");
    store.setItemCompareMode("legacyImproved");
    // TSVで確認できた使用数だけをタイプアメ在庫とする。
    store.updateTypeCandy("Rock", { s: 0, m: 4 });
    store.updateTypeCandy("Dragon", { s: 5, m: 1 });
    store.updateTypeCandy("Bug", { s: 5, m: 1 });
    store.updateSleepSettings({
      dailySleepHours: 8.5, sleepExpBonusCount: 2, growthIncenseNormalPerWeek: 0,
      useProjectedEvents: true, blueSeedPlantWeekday: 1, blueSeedIncenseDays: 7,
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: true, afterFullMoon: false },
    });
    store.setRowSleepHours(store.rows.value[2]!.id, 42);
    store.setRowSleepHours(store.rows.value[3]!.id, 14);
    for (const i of [0, 2, 4, 7]) store.setRowSleepTarget(store.rows.value[i]!.id, 1000);
    for (const i of [3, 5, 6]) store.setRowSleepTarget(store.rows.value[i]!.id, 2000);
    const before = solveOf(store, store.rows.value);
    expect(before.pokemonResults.map(p => p.reachableLine.surplusCandyValue)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    expect(before.summary.totalDreamShardsUsed).toBe(7_515_781);
    const out = await raiseLevels(input(store, 3500, { includeTradeoffs: true }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const option = out.options[0]!;
    expect(option.tradeoff).toMatchObject({ count: 2, index: 0 });
    // 左端は万能アメ換算218個、右端は219個のままかけらを2,496個節約。
    expect(option.result.summary.universalCandyUsed).toEqual({ s: 66, m: 1, l: 0 });
    expect(option.result.summary.totalDreamShardsUsed).toBe(7_515_781);
    const best = option.tradeoff!.select(1)!;
    const after = best.result;
    expect(after.summary.totalDreamShardsUsed).toBe(7_513_285);
    expect(after.summary.totalNeed.totalCandyUnits).toBe(10902);
    expect(after.summary.universalCandyUsed).toEqual({ s: 73, m: 0, l: 0 });
    const reach = (result: LevelPlannerResult) => result.pokemonResults.map(({ reachableLine: l }) => [l.level, l.expInLevel]);
    for (const choice of [option, best]) {
      expect(reach(choice.result)).toEqual(reach(before));
      expect(choice.result.pokemonResults.every(p => p.reachableLine.surplusCandyValue === 0)).toBe(true);
      expect(solveOf(store, choice.rows).summary).toEqual(choice.result.summary);
    }
    const again = await raiseLevels(input(store, 3500, { rows: best.rows, includeTradeoffs: true }));
    if (again.kind !== "raised") throw new Error(again.kind);
    expect(again.options[0]!.tradeoff).toMatchObject({ count: 2, index: 1 });
  });

  it("7匹の睡眠込みの計画で全540段階の交換内訳を復元し、在庫変更時は解除する", async () => {
    const store = build({
      boostLimit: 3500, shards: 11_000_000,
      species: [[780, 1065], [214, 787], [248, 2293], [908, 0], [132, 1520], [113, 2768], [71, 1219]],
      universal: { s: 421, m: 109, l: 9 },
      rows: [
        { boxId: "drampa", pokedexId: 780, src: 25, dst: 70, expRemaining: 453, nature: "down", boost: 483 },
        { boxId: "heracross", pokedexId: 214, src: 25, dst: 70, expRemaining: 622, boost: 408 },
        { boxId: "tyranitar", pokedexId: 248, src: 23, dst: 60, expRemaining: 868, nature: "down", boost: 756 },
        { boxId: "meowscarada", pokedexId: 908, src: 20, dst: 60, expRemaining: 515, boost: 443 },
        { boxId: "ditto", pokedexId: 132, src: 24, dst: 70, expRemaining: 600, boost: 415 },
        { boxId: "chansey", pokedexId: 113, src: 16, dst: 70, expRemaining: 454, nature: "down", boost: 557 },
        { boxId: "victreebel", pokedexId: 71, src: 15, dst: 60, expRemaining: 440, boost: 438 },
      ],
    }, "2026-12-13");
    store.setItemCompareMode("surplusFirst");
    store.updateTypeCandy("Dragon", { s: 5, m: 1 });
    store.updateTypeCandy("Bug", { s: 5, m: 1 });
    store.updateTypeCandy("Grass", { s: 6, m: 2 });
    store.updateSleepSettings({
      dailySleepHours: 13, sleepExpBonusCount: 2, growthIncenseNormalPerWeek: 0,
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: true, afterFullMoon: false },
    });
    for (const i of [1, 4, 5]) store.setRowSleepTarget(store.rows.value[i]!.id, 2000);
    const run = input(store, 3500, { includeTradeoffs: true });
    const out = await raiseLevels(run);
    if (out.kind !== "raised") throw new Error(out.kind);
    const slider = out.options[0]!.tradeoff!;
    expect(slider).toMatchObject({ count: 540, index: 0 });
    expect(universalValue(out.options[0]!.result.summary.universalCandyRemaining)).toBe(1019);
    expect(out.options[0]!.result.summary.dreamShardsRemaining).toBe(2_479_450);
    expect(out.options[1]!.tradeoff).toBeUndefined();
    const calls = run.solves();
    let previous = Infinity;
    for (let i = 0; i < slider.count; i++) {
      const option = slider.select(i)!;
      const summary = option.result.summary;
      expect(summary.fullyReachedCount).toBe(7);
      expect(summary.totalNeed.totalCandyUnits).toBe(13005);
      expect(option.report.surplus?.after).toBe(0);
      expect(universalValue(summary.universalCandyRemaining)).toBe(1019 - i);
      expect(summary.totalDreamShardsUsed).toBeLessThan(previous);
      previous = summary.totalDreamShardsUsed;
    }
    expect(run.solves()).toBe(calls);
    // この地点はアメブ数だけを保存すると万能残りが715に変わる。
    const picked = slider.select(280)!;
    expect(store.applyFineTuneDraft({ expectedBase: run.rows, rows: picked.rows, speciesCandy: {}, label: "最適化" })).toBe(true);
    const saved = toRows(JSON.parse(JSON.stringify(store.rows.value)), 2);
    const reloaded = solveOf(store, saved);
    expect(reloaded.summary).toEqual(picked.result.summary);
    expect(universalValue(reloaded.summary.universalCandyRemaining)).toBe(739);
    const again = await raiseLevels(input(store, 3500, { rows: saved, includeTradeoffs: true }));
    if (again.kind !== "raised") throw new Error(again.kind);
    expect(again.options[0]!.tradeoff).toMatchObject({ count: 540, index: 280 });
    expect(again.options[0]!.result.summary).toEqual(picked.result.summary);
    store.updateUniversalCandy({ s: 420, m: 109, l: 9 });
    expect(store.evaluateRows(saved).plannerInput!.selectedSupply).toBeUndefined();
  }, 20_000);

  it("余りゼロの追加探索で時間切れになっても、元の余りで選べる配分は残す", async () => {
    const store = build({
      boostLimit: 180, shards: 3_000_000, species: [[25, 999], [133, 0]],
      universal: { s: 300, m: 10, l: 1 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 40, boost: 180 },
        { boxId: "eevee", pokedexId: 133, dst: 40, boost: 0 },
      ],
    });
    store.setItemCompareMode("legacyImproved");
    let clock = 0;
    const allocate = tradeoffs.candyAllocations;
    const spy = vi.spyOn(tradeoffs, "candyAllocations").mockImplementation((...args) => {
      if (args[5]) clock = 101;
      return allocate(...args);
    });
    try {
      const out = await raiseLevels(input(store, 180, { includeTradeoffs: true, now: () => clock, timeBudgetMs: 100 }));
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(clock).toBe(101);
      expect(out.options[0]!.tradeoff?.count ?? 0).toBeGreaterThan(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("行ごとのアメ端数が相殺する配分を含め、再実行しても44段階を維持する", async () => {
    const store = build({
      boostLimit: 180, shards: 3_000_000, species: [[25, 999], [133, 0]],
      universal: { s: 300, m: 10, l: 1 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 40, boost: 180 },
        { boxId: "eevee", pokedexId: 133, dst: 40, boost: 0 },
      ],
    });
    store.setItemCompareMode("surplusFirst");
    const out = await raiseLevels(input(store, 180, { includeTradeoffs: true }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const option = out.options[0]!;
    expect(option.tradeoff?.count).toBe(44);
    expect(universalValue(option.report.universalRemaining.after)).toBe(783);
    const end = option.tradeoff!.select(43)!;
    expect(end.result.summary.totalDreamShardsUsed).toBe(184817);
    expect(universalValue(end.report.universalRemaining.after)).toBe(740);
    const again = await raiseLevels(input(store, 180, { rows: end.rows, includeTradeoffs: true }));
    if (again.kind !== "raised") throw new Error(again.kind);
    expect(again.options[0]!.tradeoff).toMatchObject({ count: 44, index: 43 });
    expect(solveOf(store, option.rows).summary).toEqual(option.result.summary);
  });

  it("元の配分を選び直した場合も再表示時に推奨位置へ戻らない", async () => {
    const store = build({
      boostLimit: 60, shards: 3_000_000, species: [[25, 999], [133, 0]],
      universal: { s: 300, m: 10, l: 1 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 40, boost: 15 },
        { boxId: "eevee", pokedexId: 133, dst: 40, boost: 45 },
      ],
    });
    store.setItemCompareMode("surplusFirst");
    const out = await raiseLevels(input(store, 60, { includeTradeoffs: true }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const slider = out.options[0]!.tradeoff!;
    expect(slider).toMatchObject({ count: 16, index: 0 });
    const original = slider.select(15)!;
    expect(original.report.rows).toEqual([]);
    expect(original.report.allRows.map(r => r.rowId)).toEqual(original.rows.map(r => r.id));
    const again = await raiseLevels(input(store, 60, { rows: original.rows, includeTradeoffs: true }));
    if (again.kind !== "raised") throw new Error(again.kind);
    expect(again.options[0]!.tradeoff).toMatchObject({ count: 16, index: 15 });
  });

  it.each([
    { locked: true, stock: 999, exchanged: 0, carryover: 0 },
    { locked: false, stock: 999, exchanged: 0, carryover: 0 },
    { locked: true, stock: 0, exchanged: 6, carryover: 2 },
  ])("未達のヒトカゲを含め全員の到達LvとEXPを保ち、保存後も2案を復元する（固定 $locked・持ち越し $carryover）", async ({ locked, stock, exchanged, carryover }) => {
    const store = build({
      boostLimit: 6, shards: 149_374, species: [[25, 999], [133, 0], [4, stock]],
      universal: { s: 300, m: 10, l: 1 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 40, boost: 6 },
        { boxId: "eevee", pokedexId: 133, dst: 40, boost: 0 },
        { boxId: "charmander", pokedexId: 4, src: 69, dst: 70, boost: 0 },
      ],
    });
    store.setItemCompareMode("surplusFirst");
    const boostLocks: BoostLocks = locked ? { [store.rows.value[2]!.id]: true } : {};
    const run = (rows = store.rows.value) => raiseLevels(input(store, 6, { rows, boostLocks, includeTradeoffs: true }));
    const out = await run();
    const slider = firstOf(out).tradeoff!;
    expect(slider).toMatchObject({ count: 2, index: 0 });
    if (out.kind !== "raised") throw new Error(out.kind);
    expect(out.options[1]!.tradeoff).toBeUndefined();
    for (const [index, universal, shards] of [[0, 608, 96], [1, 607, 102]] as const) {
      const selected = slider.select(index)!;
      const { result } = selected;
      expect(result.pokemonResults.map(({ reachableLine: l }) => [l.level, l.expInLevel, l.candyDemandMet]))
        .toEqual([[40, 22, true], [40, 22, true], [69, 100, false]]);
      expect(result.summary.totalNeed.totalCandyUnits).toBe(1194);
      expect(result.summary.dreamShardsRemaining).toBe(shards);
      expect(universalValue(result.summary.universalCandyRemaining)).toBe(universal - exchanged);
      expect(selected.report.carryover?.after ?? 0).toBe(carryover);
      expect(selected.report.surplus?.after).toBe(0);
      const saved = toRows(JSON.parse(JSON.stringify(selected.rows)), 2);
      const plan = store.evaluateRows(saved).plannerInput!;
      expect(plan.selectedSupply?.reach?.[2]).toEqual([69, 100]);
      const restored = solveLevelPlan(plan);
      expect(restored.summary).toEqual(result.summary);
      expect(restored.pokemonResults.map(r => r.reachableLine)).toEqual(result.pokemonResults.map(r => r.reachableLine));
      expect(firstOf(await run(saved)).tradeoff).toMatchObject({ count: 2, index });
      // 保存された到達点までかけらが足りない場合や、保存値が一致しない場合は採らない。
      expect(solveSelectedSupply({ ...plan, dreamShards: result.summary.totalDreamShardsUsed - 1 })).toBeUndefined();
      plan.selectedSupply!.reach![2] = [69, 75];
      expect(solveSelectedSupply(plan)).toBeUndefined();
    }
  });

  it("共有系統とタイプの在庫を二重消費せず、固定行はどの配分でも変えない", async () => {
    const store = build({
      boostLimit: 80, shards: 3_000_000, species: [[25, 100], [133, 999]],
      universal: { s: 300, m: 10, l: 1 },
      rows: [
        { boxId: "pikachu", pokedexId: 25, dst: 40, boost: 0 },
        { boxId: "raichu", pokedexId: 26, dst: 25, boost: 20 },
        { boxId: "eevee", pokedexId: 133, dst: 40, boost: 60 },
      ],
    });
    store.setItemCompareMode("surplusFirst");
    store.updateTypeCandy("Electric", { s: 3, m: 1 });
    const lock = store.rows.value[1]!.id;
    const out = await raiseLevels(input(store, 80, { includeTradeoffs: true, boostLocks: { [lock]: true } }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const slider = out.options[0]!.tradeoff!;
    expect(slider.count).toBeGreaterThan(1);
    for (const i of [0, slider.index, slider.count - 1]) {
      const selected = slider.select(i)!;
      expect(selected.rows[1]!.boostOrExpAdjustment).toBe(20);
      const r = solveOf(store, selected.rows);
      expect(r.summary).toEqual(selected.result.summary);
      expect(r.summary.speciesCandyUsed["25"]).toBe(100);
      expect(r.summary.typeCandyUsed.Electric).toEqual({ s: 3, m: 1 });
    }
  }, 15_000);

  /** 解かずに見込みを出す（今の行一覧とその結果から） */
  function check(store: CalcStore, boostLocks?: BoostLocks, result: LevelPlannerResult = solveOf(store, store.rows.value)) {
    return checkRaise({ rows: store.rows.value, boostLocks, evaluated: store.evaluateRows(store.rows.value), result });
  }

  const reachedIds = (result: LevelPlannerResult) =>
    result.pokemonResults.filter((p) => p.reachableLine.effectiveTargetReached).map((p) => p.pokemonId);
  const lineOf = (result: LevelPlannerResult, id: string) => result.pokemonResults.find((r) => r.pokemonId === id)!.reachableLine;

  /** 伸びた結果の先頭の通り（アメ節約。はじめに下書きへ入れる通り） */
  function firstOf(out: RaiseOutcome): RaiseOption {
    expect(out.kind).toBe("raised");
    if (out.kind !== "raised") throw new Error(`raised ではない: ${out.kind}`);
    return out.options[0]!;
  }

  /** 伸ばしたあとの結果は前より良く、前に届いていた行は届いたまま。アメブは全アメブ点と枠を超えない */
  function expectRaised(store: CalcStore, boostLimit: number, before: LevelPlannerResult, rows: readonly CalcRow[], result: LevelPlannerResult) {
    expect(compareResults(result, before, store.rows.value)).toBeGreaterThan(0);
    for (const id of reachedIds(before)) expect(reachedIds(result)).toContain(id);
    // 入れる行一覧をもう一度解いても同じ結果
    expect(compareResults(solveOf(store, rows), result, rows)).toBe(0);
    const usedOf = (list: readonly CalcRow[]) => {
      let used = 0;
      for (const item of store.evaluateRows(list).byId.values()) {
        expect(item.effectiveBoost).toBeLessThanOrEqual(item.fullBoost);
        used += item.effectiveBoost;
      }
      return used;
    };
    // 枠を超えない（はじめから超えていた分は増やさない）
    expect(usedOf(rows)).toBeLessThanOrEqual(Math.max(boostLimit, usedOf(store.rows.value)));
    // 顔ぶれと順番は変えない
    expect(rows.map((r) => r.id)).toEqual(store.rows.value.map((r) => r.id));
  }

  /** ピカチュウ（アメブ 100）が万能アメ L を使い、ヒトカゲ（別の種族・別のタイプ）が届かない場面。ピカチュウのアメブを増やすと万能アメが浮く */
  const SHARED_UNIVERSAL: World = {
    boostLimit: 3000,
    shards: 100_000_000,
    species: [[25, 50], [4, 30]],
    universal: { s: 0, m: 0, l: 7 },
    rows: [
      { boxId: "p", pokedexId: 25, dst: 40, boost: 100 },
      { boxId: "h", pokedexId: 4, dst: 40 },
    ],
  };

  /** ピカチュウ（届いている）とヒトカゲ（種族アメが 600 個で、アメブ枠を分け合うと全アメブ点に届かない）。ピカチュウのアメブを減らして枠を空ける */
  const SLOT_SHARED: World = {
    boostLimit: 450,
    shards: 12_000_000,
    species: [[25, 99_999], [4, 600]],
    rows: [
      { boxId: "p", pokedexId: 25, dst: 40 },
      { boxId: "h", pokedexId: 4, dst: 60 },
    ],
  };

  /**
   * 2行を同時に動かさないと伸びない場面。ピカチュウ・イーブイ（どちらも Lv10→40・種族アメは全アメブ点の要る数 +3 個だけ）が
   * かけらの大半を使い、ヒトカゲ（固定して使う）が次のアメブ1個ぶんのかけらに届かずに止まっている
   */
  const SIMULTANEOUS: World = {
    boostLimit: 3000,
    shards: 1_259_000,
    species: [[25, 302], [133, 302], [4, 99_999]],
    rows: [
      { boxId: "p", pokedexId: 25, dst: 40 },
      { boxId: "e", pokedexId: 133, dst: 40 },
      { boxId: "h", pokedexId: 4, dst: 60 },
    ],
  };

  it("上の行のアメブを増やして万能アメを浮かせ、届かない行が届く（配り方をモデルで求め、本物のソルバーで確かめて入れる）", async () => {
    const store = build({
      boostLimit: 3000,
      shards: 100_000_000,
      species: [[25, 100]],
      universal: { s: 25, m: 0, l: 0 },
      rows: [
        { boxId: "a", pokedexId: 25, dst: 30, boost: 0 },
        { boxId: "b", pokedexId: 133, dst: 40 },
      ],
    });
    const before = solveOf(store, store.rows.value);
    expect(reachedIds(before)).not.toContain(store.rows.value[0]!.id);
    const out = firstOf(await raiseLevels(input(store, 3000)));
    expectRaised(store, 3000, before, out.rows, out.result);
    expect(reachedIds(out.result)).toContain(store.rows.value[0]!.id);
    // 小窓の万能アメ残りは、前後の結果の集計そのもの（全員で分け合う在庫なので、行ごとには出さない）
    expect(out.report.universalRemaining).toEqual({ before: before.summary.universalCandyRemaining, after: out.result.summary.universalCandyRemaining });
  });

  it("アメブ枠が足りないとき、届いている上の行のアメブを減らし、その分を届かない行へ回す", async () => {
    const store = build(SLOT_SHARED);
    const [p, h] = store.rows.value.map((r) => r.id) as [string, string];
    const before = solveOf(store, store.rows.value);
    expect(reachedIds(before)).toEqual([p]);
    const out = firstOf(await raiseLevels(input(store, 450)));
    expectRaised(store, 450, before, out.rows, out.result);
    const evaluated = store.evaluateRows(out.rows);
    expect(evaluated.byId.get(p)!.effectiveBoost).toBeLessThan(store.evaluateRows(store.rows.value).byId.get(p)!.effectiveBoost);
    expect(evaluated.byId.get(h)!.effectiveBoost).toBeGreaterThan(store.evaluateRows(store.rows.value).byId.get(h)!.effectiveBoost);
  });

  it("固定した行のアメブは、どの通りでも動かさない。固定していない行は動いて伸びる", async () => {
    // ピカチュウを固定すると、枠 450 のうちピカチュウが使う分は動かず、ヒトカゲには全アメブ点まで回らない。
    // ヒトカゲを動かすのではなく、ピカチュウの代わりにヒトカゲを固定すると、ピカチュウが枠を空けられる
    const store = build(SLOT_SHARED);
    const [p, h] = store.rows.value.map((r) => r.id) as [string, string];
    const boostOf = (rows: readonly CalcRow[], id: string) => store.evaluateRows(rows).byId.get(id)!.effectiveBoost;
    const lockedP = await raiseLevels(input(store, 450, { boostLocks: { [p]: true } }));
    if (lockedP.kind === "raised") {
      for (const option of lockedP.options) expect(boostOf(option.rows, p)).toBe(boostOf(store.rows.value, p));
    } else {
      expect(lockedP.kind).toBe("unchanged");
    }
    const lockedH = await raiseLevels(input(store, 450, { boostLocks: { [h]: true } }));
    if (lockedH.kind === "raised") {
      for (const option of lockedH.options) expect(boostOf(option.rows, h)).toBe(boostOf(store.rows.value, h));
    } else {
      expect(lockedH.kind).toBe("unchanged");
    }
    // 両方固定すれば動かす行が無い。解かずに伸ばせないと分かる
    const both = input(store, 450, { boostLocks: { [p]: true, [h]: true }, initialResult: solveOf(store, store.rows.value) });
    expect((await raiseLevels(both)).kind).toBe("unchanged");
    expect(both.solves()).toBe(0);
    expect(check(store, { [p]: true, [h]: true }).kind).toBe("unchanged");
  });

  it("アメ節約とかけら節約で配り方が分かれると2通りを返し、同じ入力は解き直さない。分けて呼んでも同じ通りになる（S67）", async () => {
    // ピカチュウは全アメブ点まで入れても種族アメが足りず、イーブイはアメブ 0 で種族アメが足りない。
    // イーブイが自分のアメブを増やすと届く。増やす量が多いほどアメが少なくかけらが多い
    const store = build({
      boostLimit: 3000,
      shards: 100_000_000,
      species: [[25, 20], [133, 100]],
      rows: [
        { boxId: "p", pokedexId: 25, dst: 25 },
        { boxId: "e", pokedexId: 133, dst: 20, boost: 0 },
      ],
    });
    store.setItemCompareMode("surplusGateFirst");
    const [, e] = store.rows.value.map((r) => r.id) as [string, string];
    const keys: string[] = [];
    const run = input(store, 3000, {
      solve: async (planner: LevelPlannerInput) => {
        keys.push(JSON.stringify(planner));
        return solveLevelPlan(planner);
      },
    });
    const out = await raiseLevels(run);
    expect(out.kind).toBe("raised");
    if (out.kind !== "raised") return;
    // 解いた入力はどれも違う（アメ節約で解いたものは、かけら節約で解き直さない）
    expect(new Set(keys).size).toBe(keys.length);
    expect(out.options.map((o) => o.savings)).toEqual([["candy"], ["shards"]]);
    const [candy, shards] = out.options as [RaiseOption, RaiseOption];
    const before = solveOf(store, store.rows.value);
    expectRaised(store, 3000, before, candy.rows, candy.result);
    expectRaised(store, 3000, before, shards.rows, shards.result);
    const shardsOf = (o: RaiseOption) => o.result.pokemonResults.reduce((sum, r) => sum + r.reachableLine.dreamShardsUsed, 0);
    expect(candy.report.candyUsed.after).toBeLessThan(shards.report.candyUsed.after);
    expect(shardsOf(shards)).toBeLessThan(shardsOf(candy));
    const eBoost = (o: RaiseOption) => store.evaluateRows(o.rows).byId.get(e)!.effectiveBoost;
    expect(eBoost(candy)).toBeGreaterThan(eBoost(shards));

    // 節約するものを分けて呼んでも（アメ節約を先に出し、かけら節約を後から求める）、解いた結果の置き場を渡せば
    // 解き直さず、まとめて求めたのと同じ通りになる。モデルの置き場を渡せば、後から求めるかけら節約は
    // 到達の決め方を求め直さない（配り方を求める satisfy 1回だけ）
    keys.length = 0;
    const cache = createRaiseCache();
    const first = await raiseLevels({ ...run, savings: ["candy"], cache });
    __boostPlanTestHooks.resetStats();
    const rest = await raiseLevels({ ...run, savings: ["shards"], cache });
    expect(__boostPlanTestHooks.stats.satisfyCalls).toBe(1);
    expect(cache.planners.size).toBe(1);
    expect(new Set(keys).size).toBe(keys.length);
    if (first.kind !== "raised" || rest.kind !== "raised") throw new Error("伸びていない");
    expect(first.options.map((o) => o.savings)).toEqual([["candy"]]);
    const merged = mergeRaiseOptions(first.options, rest.options);
    expect(merged.map((o) => o.savings)).toEqual([["candy"], ["shards"]]);
    expect(merged.map((o) => o.rows)).toEqual(out.options.map((o) => o.rows));
    // 同じ行一覧の通りは、前の通りへ節約するものを足して1つにまとめる（もとの並びは変えない）
    const same = mergeRaiseOptions(first.options, [{ ...first.options[0]!, savings: ["shards"] }]);
    expect(same.map((o) => o.savings)).toEqual([["candy", "shards"]]);
    expect(first.options[0]!.savings).toEqual(["candy"]);
  });

  it("配り方が同じになる節約するものは、同じ入力を解き直さず、1つの通りにまとめる", async () => {
    const store = build(SLOT_SHARED);
    store.setItemCompareMode("surplusGateFirst");
    const keys: string[] = [];
    const run = input(store, 450, {
      initialResult: solveOf(store, store.rows.value),
      solve: async (planner: LevelPlannerInput) => {
        keys.push(JSON.stringify(planner));
        return solveLevelPlan(planner);
      },
    });
    const out = await raiseLevels(run);
    expect(out.kind).toBe("raised");
    if (out.kind !== "raised") return;
    expect(new Set(keys).size).toBe(keys.length);
    // 通りの数だけ（多くて2つ）解く
    expect(keys.length).toBeLessThanOrEqual(2);
    expect(out.options.length).toBe(keys.length);
    expect(out.options.flatMap((o) => o.savings)).toEqual(["candy", "shards"]);
  });

  /**
   * 2行を同時に動かさないと伸びない場面。ピカチュウ・イーブイ（どちらも Lv10→40・種族アメは全アメブ点の要る数 +3 個だけ）が
   * かけらの大半を使い、ヒトカゲ（固定）が次のアメブ1個ぶんのかけらに届かずに止まっている。
   * 1行が減らせるアメブは3個ぶん（アメが3個増えるところまで）で、浮くかけらでは次の1個に足りない。2行とも減らすと届く。
   * 1歩ずつ1行だけを動かす探し方では伸ばせない（S71）
   */
  describe("2行を同時に動かさないと伸びない場面", () => {
    it("ピカチュウ・イーブイを同時に動かせば、ヒトカゲが伸びる。1行だけでは解かずに伸びないと分かる", async () => {
      const store = build(SIMULTANEOUS);
      store.setItemCompareMode("surplusGateFirst");
      const [p, e, h] = store.rows.value.map((r) => r.id) as [string, string, string];
      const before = solveOf(store, store.rows.value);
      expect(lineOf(before, h).candyDemandMet).toBe(false);
      // 1行だけ動かせるとき（もう1行とヒトカゲを固定）は伸びない。動かす行があるので見込みは possible（モデルで判断しない）、
      // 押すとモデルで伸びないと分かり、解かずに unchanged
      for (const fixed of [p, e]) {
        const locks = { [fixed]: true, [h]: true } as const;
        expect(check(store, locks, before)).toEqual({ kind: "possible" });
        const only = input(store, 3000, { boostLocks: locks, initialResult: before });
        expect((await raiseLevels(only)).kind).toBe("unchanged");
        expect(only.solves()).toBe(0);
      }
      // 2行なら押すと伸びる
      const locks = { [h]: true } as const;
      expect(check(store, locks, before)).toEqual({ kind: "possible" });
      const out = firstOf(await raiseLevels(input(store, 3000, { boostLocks: locks, initialResult: before })));
      expectRaised(store, 3000, before, out.rows, out.result);
      expect(lineOf(out.result, h).expInLevel).toBeGreaterThan(lineOf(before, h).expInLevel);
      const evaluated = store.evaluateRows(out.rows);
      const boostBefore = store.evaluateRows(store.rows.value);
      expect(evaluated.byId.get(p)!.effectiveBoost).toBeLessThan(boostBefore.byId.get(p)!.effectiveBoost);
      expect(evaluated.byId.get(e)!.effectiveBoost).toBeLessThan(boostBefore.byId.get(e)!.effectiveBoost);
      expect(evaluated.byId.get(h)!.effectiveBoost).toBe(boostBefore.byId.get(h)!.effectiveBoost);
    });
  });

  /**
   * 直し（設計書 §5.5）。作り物のソルバーで、はじめと違う入力を解くたびに、最初の `times` 回だけ `shape` で結果を作り物にし、
   * それ以降は本物の結果を返す。`keys` は解いた入力（同じ入力は解き直さないので、直しで配り方が変わると増える）。
   * 場面は「2行を同時に動かさないと伸びない場面」（`SIMULTANEOUS`。ヒトカゲを固定）。上の行（ピカチュウ）の要るアメに足すと、
   * ピカチュウが減らせるアメブが減るので、配り方が変わる
   */
  interface FakeContext {
    /** 行ID（上から） */
    ids: string[];
    before: LevelPlannerResult;
  }
  function repairWorld(fake: { times: number; shape: (result: LevelPlannerResult, ctx: FakeContext) => LevelPlannerResult }, mode?: ItemCompareMode) {
    const store = build(SIMULTANEOUS);
    store.setItemCompareMode(mode ?? "surplusGateFirst");
    const ids = store.rows.value.map((r) => r.id);
    const before = solveOf(store, store.rows.value);
    const initialKey = JSON.stringify(store.evaluateRows(store.rows.value).plannerInput);
    const keys: string[] = [];
    const run = input(store, SIMULTANEOUS.boostLimit, {
      initialResult: before,
      boostLocks: { [ids[2]!]: true },
      solve: async (planner: LevelPlannerInput) => {
        const key = JSON.stringify(planner);
        if (key === initialKey) return before;
        keys.push(key);
        const result = solveLevelPlan(planner);
        return keys.length <= fake.times ? fake.shape(result, { ids, before }) : result;
      },
    });
    return { store, ids, before, run: { ...run, savings: ["candy"] as const }, keys };
  }

  /** ピカチュウがモデルでは届くのに、ソルバーでは届かなかった（足りないアメ 1 個）形 */
  const shortOfCandy = (result: LevelPlannerResult, { ids }: FakeContext): LevelPlannerResult => ({
    ...result,
    pokemonResults: result.pokemonResults.map((r) => (r.pokemonId === ids[0]
      ? { ...r, shortage: { ...r.shortage, candyToTarget: 1 }, reachableLine: { ...r.reachableLine, candyDemandMet: false, effectiveTargetReached: false } }
      : r)),
  });

  it("直し: モデルで届くとした行がソルバーで届かなければ、足りなかったアメを要るアメに足して求め直し、2回目で採れる", async () => {
    // 直さなくても伸びる場面（作り物にしなければ1回で採れる）
    const probe = repairWorld({ times: 0, shape: (r) => r });
    const out0 = firstOf(await raiseLevels(probe.run));
    expect(probe.keys).toHaveLength(1);

    const w = repairWorld({ times: 1, shape: shortOfCandy });
    const out = firstOf(await raiseLevels(w.run));
    // 2回解いた（1回目は作り物で採れず、直して求め直した2回目で採れた）。入力が違う = margins がアメブの配り方を変えた
    expect(w.keys).toHaveLength(2);
    expect(w.keys[0]).not.toBe(w.keys[1]);
    expectRaised(w.store, 3000, w.before, out.rows, out.result);
    const [p, , h] = w.ids as [string, string, string];
    expect(lineOf(out.result, h).expInLevel).toBeGreaterThan(lineOf(w.before, h).expInLevel);
    // ピカチュウが減らすアメブは、足したアメの分だけ少ない
    const boostOf = (store: CalcStore, rows: readonly CalcRow[], id: string) => store.evaluateRows(rows).byId.get(id)!.effectiveBoost;
    expect(boostOf(w.store, out.rows, p)).toBeGreaterThan(boostOf(probe.store, out0.rows, probe.ids[0]!));
  });

  it(`直しは ${RAISE_MAX_REPAIRS} 回まで。直しても採れなければ、その節約するものは伸びなかったとする（unchanged）`, async () => {
    const w = repairWorld({ times: 99, shape: shortOfCandy });
    expect((await raiseLevels(w.run)).kind).toBe("unchanged");
    // はじめの1回と、直しの回数（同じ入力は解き直さないので、これ以下）
    expect(w.keys.length).toBeGreaterThanOrEqual(2);
    expect(w.keys.length).toBeLessThanOrEqual(RAISE_MAX_REPAIRS + 1);
  });

  it(`時間の上限は計算機と同じ（ソルバー1回の締切 ${PLANNER_DEADLINE_MS}ms）で、節約するものをまたいで1回の呼び出しで数える`, async () => {
    expect(RAISE_TIME_BUDGET_MS).toBe(PLANNER_DEADLINE_MS);
    // アメ節約で解いている間に上限を超え、採れなかった: かけら節約も解かない
    let clock = 0;
    const w = repairWorld({ times: 99, shape: (r, ctx) => { clock = 9000; return shortOfCandy(r, ctx); } });
    expect(await raiseLevels({ ...w.run, savings: ["candy", "shards"], now: () => clock, timeBudgetMs: 8000 }))
      .toEqual({ kind: "unchanged", limitingFactor: null, timedOut: true });
    expect(w.keys).toHaveLength(1);
  });

  it("時間の上限は解き始める前に見る。解いている間に超えても採れる結果は採り、採れなければ直しを始めない", async () => {
    // 解いている間に上限を超えた（解き終えた結果は採る条件を満たす）: 採る
    let clockOk = 0;
    const ok = repairWorld({ times: 1, shape: (r) => { clockOk = 9000; return r; } });
    expect((await raiseLevels({ ...ok.run, now: () => clockOk, timeBudgetMs: 8000 })).kind).toBe("raised");
    expect(ok.keys).toHaveLength(1);
    // 解いている間に上限を超え、採れなかった: 直して解き直さない
    let clockNg = 0;
    const ng = repairWorld({ times: 99, shape: (r, ctx) => { clockNg = 9000; return shortOfCandy(r, ctx); } });
    expect((await raiseLevels({ ...ng.run, now: () => clockNg, timeBudgetMs: 8000 })).kind).toBe("unchanged");
    expect(ng.keys).toHaveLength(1);
  });

  it("EXP最大でドオーとヌオーの共有在庫を含めて不足を判定し、ダークライまでの配分を確定する", async () => {
    const store = build({
      boostLimit: 3500, shards: 12_500_000, species: [[711, 500], [980, 300]],
      universal: { s: 410, m: 105, l: 9 },
      rows: [
        { boxId: "gourgeist", pokedexId: 711, form: 9, src: 1, dst: 70 },
        { boxId: "clodsire", pokedexId: 980, dst: 60 },
        { boxId: "darkrai", pokedexId: 491, src: 25, dst: 60, boost: 1015 },
        { boxId: "quagsire", pokedexId: 195, nature: "down", src: 30, dst: 60, boost: 0 },
      ],
    });
    store.setItemCompareMode("legacyImproved");
    store.updateTypeCandy("Poison", { m: 4 });
    store.updateTypeCandy("Water", { s: 12 });
    const initialResult = solveOf(store, store.rows.value);
    expect(initialResult.performance?.prefixSearch).toMatchObject({ maxFeasiblePrefix: 2, inconclusive: 0, rejected: 0 });
    expect(initialResult.performance?.boundarySearch).toMatchObject({ targetTotalCandy: 2670, selectedTotalCandy: 2643 });
    expect(initialResult.pokemonResults.map(p => p.reachableLine.level)).toEqual([70, 60, 59, 31]);
    expect(check(store, undefined, initialResult)).toEqual({ kind: "possible" });
    const run = input(store, 3500, { initialResult });
    expect(await raiseLevels(run)).toEqual({ kind: "unchanged", limitingFactor: "candy" });
    expect(run.solves()).toBe(0);
  });

  describe("余り最小の候補を通常計算で比較する", () => {
    it("追加候補の行を評価している間に期限を過ぎたら、その候補の計算は始めない", async () => {
      const store = build({
        boostLimit: 10, shards: 100_000, species: [[25, 100]],
        rows: [{ boxId: "pikachu", pokedexId: 25, dst: 11, boost: 0 }],
      });
      store.setItemCompareMode("surplusFirst");
      let clock = 0;
      const run = input(store, 10, {
        initialResult: solveOf(store, store.rows.value),
        now: () => clock, timeBudgetMs: 100,
        deps: {
          withExplicitBoost: store.withExplicitBoost,
          evaluateRows: (rows, species) => {
            const evaluated = store.evaluateRows(rows, species);
            // モデル案の計算後に試す中間の個数で、入力の準備中に時間切れにする。
            if (evaluated.plannerInput?.pokemonList[0]?.requestedBoostCandy === 1) clock = 101;
            return evaluated;
          },
        },
      });
      const solve = run.solve;
      const out = await raiseLevels({ ...run, solve: async plan => {
        expect(clock).toBeLessThanOrEqual(100);
        return solve(plan);
      } });
      expect(firstOf(out).report.timedOut).toBe(true);
    });

    it("ミニ19枠で上の余り0と目標を守り、ピカチュウをLv11・106 EXPまで伸ばす", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 19, shards: 6028, species: [[1, 13], [25, 26]],
        universal: { s: 3, m: 2, l: 1 },
        // Lv9を入力後にアメブ25個を指定すると目標はLv13・283 EXPに変わる。
        rows: [{ boxId: "bulbasaur", pokedexId: 1, src: 17, dst: 21, boost: 14 },
          { boxId: "pikachu", pokedexId: 25, src: 8, dst: 9, boost: 25 }],
      });
      store.setItemCompareMode("surplusFirst");
      const initialResult = solveOf(store, store.rows.value);
      expect(initialResult.pokemonResults[1]!.reachableLine).toMatchObject({ level: 8, expInLevel: 160 });
      const out = await raiseLevels(input(store, 19, { initialResult }));
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options).toHaveLength(2);
      for (const option of out.options) {
        expect(option.result.pokemonResults.map(p => p.reachableLine)).toMatchObject([
          { level: 21, expInLevel: 36, boostedCandyUnits: 8, surplusCandyValue: 0 },
          { level: 11, expInLevel: 106, boostedCandyUnits: 0, surplusCandyValue: 0 },
        ]);
      }
    });

    it("ミニ31枠で万能Lをピカチュウとゼニガメに分割できない場合は配分を変えない", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 31, shards: 7026, species: [[25, 12], [7, 17]],
        universal: { s: 3, m: 0, l: 1 },
        rows: [{ boxId: "pikachu", pokedexId: 25, src: 7, dst: 9, boost: 12 },
          { boxId: "squirtle", pokedexId: 7, src: 6, dst: 9, boost: 31 }],
      });
      store.setItemCompareMode("surplusFirst");
      expect((await raiseLevels(input(store, 31))).kind).toBe("unchanged");
    });

    it("追加案で時間切れになっても、最初の探索で再評価が必要になった保留案を先に調べる", async () => {
      const dex = [980, 195, 7, 25, 26];
      const store = build({
        boostKind: "mini", boostLimit: 55, shards: 999_999, species: [[980, 16], [7, 31], [25, 61]],
        universal: { s: 47, m: 0, l: 2 },
        rows: [
          { boxId: "clodsire", pokedexId: 980, dst: 16 },
          { boxId: "quagsire", pokedexId: 195, dst: 17, nature: "down" },
          { boxId: "squirtle", pokedexId: 7, dst: 14, nature: "up" },
          { boxId: "pikachu", pokedexId: 25, dst: 15 },
          { boxId: "raichu", pokedexId: 26, dst: 16, nature: "down" },
        ],
      });
      for (const id of dex) store.updateTypeCandy(getPokemonType(id), { s: 4, m: 0 });
      store.setItemCompareMode("surplusFirst");
      let clock = 0;
      const calls: string[] = [];
      const out = await raiseLevels(input(store, 55, {
        initialResult: solveOf(store, store.rows.value), now: () => clock, timeBudgetMs: 100,
        deps: {
          withExplicitBoost: store.withExplicitBoost,
          evaluateRows: (rows, species) => {
            const evaluated = store.evaluateRows(rows, species);
            // かけら節約タブの暫定案から作った候補の準備中に期限を超える。
            if (evaluated.plannerInput?.pokemonList.map(p => p.requestedBoostCandy).join(",") === "0,25,2,0,0") clock = 101;
            return evaluated;
          },
        },
        solve: async plan => {
          calls.push(plan.pokemonList.map(row => row.requestedBoostCandy).join(","));
          return solveLevelPlan(plan);
        },
      }));
      expect(firstOf(out).report.timedOut).toBe(true);
      expect(calls).not.toContain("0,25,2,0,0");
      expect(calls).toContain("29,25,0,0,0");
      expect(calls).toContain("31,23,0,0,0");
    });

    it("55枠でミニリュウとラティアスのかけら節約案を調整し、全列挙と同じ余り0にする", async () => {
      const store = build({
        boostLimit: 55, shards: 999_999, species: [[147, 50], [380, 10]],
        universal: { s: 17, m: 2, l: 0 },
        rows: [{ boxId: "dratini", pokedexId: 147, dst: 15, nature: "up" },
          { boxId: "latias", pokedexId: 380, dst: 15, nature: "up" }],
      });
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 55, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      const option = out.options.find(o => o.savings.includes("shards"))!;
      const lines = option.result.pokemonResults.map(p => p.reachableLine);
      // 最初の候補だけではアメブ0・2で余り1。両方を2個にすると節約の許容範囲内で余り0になる。
      expect(lines.map(l => [l.boostedCandyUnits, l.effectiveTargetReached, l.surplusCandyValue]))
        .toEqual([[2, true, 0], [2, true, 0]]);
      expect(lines.reduce((n, l) => n + l.dreamShardsUsed, 0)).toBe(8186);
      expect(run.solves()).toBeLessThanOrEqual(120);
    });

    // アメブ要求を全列挙したときの両タブの結果。先頭からの達成数、境界のLvとEXP、
    // 余り、アメ消費、かけら消費、各行のアメブ実使用数を比較する。
    it.each([
      {
        name: "3匹の配分を一緒に変えて両タブの余りを0にする",
        world: {
          species: [[25, 33], [133, 36], [39, 18]], universal: { s: 3, m: 2, l: 0 },
          rows: [{ boxId: "pikachu", pokedexId: 25, dst: 16 },
            { boxId: "eevee", pokedexId: 133, dst: 16, nature: "up" },
            { boxId: "jigglypuff", pokedexId: 39, dst: 15, nature: "up" }],
        },
        types: [[25, 2, 1], [133, 1, 0], [39, 3, 0]],
        expected: [[3, 0, 0, 0, 135, 11833, [4, 12, 5]], [3, 0, 0, 0, 152, 9217, [0, 3, 1]]],
      },
      {
        name: "ドオーとヌオーで種族アメ、ヌオーとゼニガメでタイプアメを共有する",
        world: {
          species: [[980, 57], [7, 24]], universal: { s: 0, m: 3, l: 0 },
          rows: [{ boxId: "clodsire", pokedexId: 980, dst: 15, nature: "up" },
            { boxId: "quagsire", pokedexId: 195, dst: 15, nature: "down" },
            { boxId: "squirtle", pokedexId: 7, dst: 15, nature: "down", boost: 16 }],
        },
        types: [[980, 1, 1], [7, 3, 0]],
        expected: [[3, 0, 0, 0, 142, 12010, [4, 9, 8]], [3, 0, 0, 0, 158, 9584, [1, 0, 4]]],
      },
      {
        name: "未達のゼニガメのEXPを維持しながらかけらを減らす",
        world: {
          species: [[980, 37], [7, 23]], universal: { s: 9, m: 1, l: 0 },
          rows: [{ boxId: "clodsire", pokedexId: 980, dst: 14, nature: "down" },
            { boxId: "quagsire", pokedexId: 195, dst: 16, nature: "down" },
            { boxId: "squirtle", pokedexId: 7, dst: 16, nature: "down", boost: 19 }],
        },
        types: [[980, 3, 0], [7, 3, 0]],
        expected: [[2, 12, 302, 0, 131, 11362, [6, 7, 8]], [2, 12, 302, 0, 131, 11362, [6, 7, 8]]],
      },
      {
        name: "ミニでアメ消費が同じならかけらが1少ない案を選ぶ",
        world: {
          boostKind: "mini", species: [[1, 27], [4, 50], [7, 22]], universal: { s: 3, m: 2, l: 0 },
          rows: [{ boxId: "bulbasaur", pokedexId: 1, dst: 14 },
            { boxId: "charmander", pokedexId: 4, dst: 16, nature: "up" },
            { boxId: "squirtle", pokedexId: 7, dst: 14 }],
        },
        types: [[1, 3, 1], [4, 1, 1], [7, 2, 0]],
        expected: [[3, 0, 0, 0, 109, 9135, [5, 6, 10]], [3, 0, 0, 0, 128, 7212, [0, 2, 0]]],
      },
      {
        name: "ミニでかけらの上限内に収めて余りを0にする",
        world: {
          boostKind: "mini", shards: 9277, species: [[25, 16], [133, 20], [39, 30]], universal: { s: 5, m: 0, l: 0 },
          rows: [{ boxId: "pikachu", pokedexId: 25, dst: 14, nature: "up" },
            { boxId: "eevee", pokedexId: 133, dst: 14, nature: "down" },
            { boxId: "jigglypuff", pokedexId: 39, dst: 15, boost: 21 }],
        },
        types: [[25, 2, 1], [133, 0, 1], [39, 1, 1]],
        expected: [[3, 0, 0, 0, 109, 9075, [9, 2, 10]], [3, 0, 0, 0, 118, 8142, [3, 2, 7]]],
      },
    ] satisfies Array<{
      name: string;
      world: Omit<World, "boostLimit" | "shards"> & { shards?: number };
      types: Array<[number, number, number]>;
      expected: Array<(number | number[])[]>;
    }>)("21枠で全列挙と一致する — $name", async ({ world, types, expected }) => {
      const store = build({ boostLimit: 21, shards: 999_999, ...world });
      for (const [dex, s, m] of types) store.updateTypeCandy(getPokemonType(dex), { s, m });
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 21, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options.map(option => {
        const lines = option.result.pokemonResults.map(p => p.reachableLine);
        const i = lines.findIndex(l => !l.candyDemandMet);
        return [i < 0 ? lines.length : i, lines[i]?.level ?? 0, lines[i]?.expInLevel ?? 0,
          lines.reduce((n, l) => n + l.surplusCandyValue, 0),
          lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0),
          lines.reduce((n, l) => n + l.dreamShardsUsed, 0), lines.map(l => l.boostedCandyUnits)];
      })).toEqual(expected);
      expect(run.solves()).toBeLessThanOrEqual(120);
    });

    it("ミニ9枠でプリンが全列挙と同じLv13・282 EXPに届く2案を比較する", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 9, shards: 999_999,
        species: [[25, 41], [133, 24], [39, 11], [147, 13], [54, 56]],
        universal: { s: 3, m: 0, l: 0 },
        rows: [
          { boxId: "pikachu", pokedexId: 25, dst: 14, nature: "down" },
          { boxId: "eevee", pokedexId: 133, dst: 13 },
          { boxId: "jigglypuff", pokedexId: 39, dst: 14, nature: "up" },
          { boxId: "dratini", pokedexId: 147, dst: 15 },
          { boxId: "psyduck", pokedexId: 54, dst: 14, nature: "up" },
        ],
      });
      for (const [dex, s] of [[25, 1], [133, 0], [39, 2], [147, 2], [54, 3]] as const) {
        store.updateTypeCandy(getPokemonType(dex), { s, m: 1 });
      }
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 9, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      // 2・2・5・0・0 でも282 EXPだが、かけらを6個多く使う。従来の探索では235 EXP。
      expect(out.options).toHaveLength(2);
      for (const option of out.options) {
        const lines = option.result.pokemonResults.map(p => p.reachableLine);
        expect(lines.map(l => l.boostedCandyUnits)).toEqual([2, 5, 2, 0, 0]);
        expect(lines[2]).toMatchObject({ level: 13, expInLevel: 282, surplusCandyValue: 0 });
        expect(lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0)).toBe(176);
        expect(lines.reduce((n, l) => n + l.dreamShardsUsed, 0)).toBe(10_594);
      }
      expect(run.solves()).toBeLessThanOrEqual(3 + 2); // モデル案3回と同じ到達上限の2案
    });

    it("全員達成なら両タブの節約の許容幅を別々に扱い、2,002通りの全列挙と一致する", async () => {
      const store = build({
        boostLimit: 9, shards: 999_999, species: [[1, 42], [4, 15], [7, 33], [25, 21], [133, 12]],
        universal: { s: 9, m: 2, l: 0 },
        rows: [
          { boxId: "bulbasaur", pokedexId: 1, dst: 13 },
          { boxId: "charmander", pokedexId: 4, dst: 13 },
          { boxId: "squirtle", pokedexId: 7, dst: 15 },
          { boxId: "pikachu", pokedexId: 25, dst: 14, nature: "up" },
          { boxId: "eevee", pokedexId: 133, dst: 14, nature: "up" },
        ],
      });
      for (const [dex, s, m] of [[1, 1, 0], [4, 2, 0], [7, 0, 1], [25, 1, 0], [133, 2, 0]] as const) {
        store.updateTypeCandy(getPokemonType(dex), { s, m });
      }
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 9, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options.map(o => {
        const lines = o.result.pokemonResults.map(p => p.reachableLine);
        expect(lines.every(l => l.candyDemandMet && !l.surplusCandyValue)).toBe(true);
        return [lines.map(l => l.boostedCandyUnits), lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0),
          lines.reduce((n, l) => n + l.dreamShardsUsed, 0)];
      })).toEqual([[[0, 0, 5, 3, 1], 165, 10_545], [[0, 0, 2, 2, 1], 169, 9_947]]);
      expect(run.solves()).toBeLessThanOrEqual(30);
    });

    it("種族アメだけでプリンが育たない場合も、同じ到達点の3,003通りから下位行まで比べる", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 10, shards: 999_999,
        species: [[25, 83], [133, 41], [39, 0], [147, 77], [54, 71]],
        rows: [
          { boxId: "pikachu", pokedexId: 25, dst: 14 },
          { boxId: "eevee", pokedexId: 133, dst: 13, nature: "up" },
          { boxId: "jigglypuff", pokedexId: 39, dst: 14, nature: "up" },
          { boxId: "dratini", pokedexId: 147, dst: 14, nature: "up" },
          { boxId: "psyduck", pokedexId: 54, dst: 14 },
        ],
      });
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 10, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      const lines = out.options[0].result.pokemonResults.map(p => p.reachableLine);
      expect(lines.map(l => l.boostedCandyUnits)).toEqual([5, 0, 0, 0, 5]);
      expect(lines.reduce((n, l) => n + l.dreamShardsUsed, 0)).toBe(9000);
      expect(run.solves()).toBeLessThanOrEqual(8);
    });

    it("10匹で万能アメだけを併用するときは、余りのある3匹を同時に調整する", async () => {
      const dex = [1, 4, 7, 25, 133, 147, 380, 39, 54, 52];
      const store = build({
        boostLimit: 3500, shards: 99_999_999, species: dex.map(id => [id, 150]),
        universal: { s: 100, m: 25, l: 8 },
        rows: dex.map(id => ({ boxId: String(id), pokedexId: id, dst: 35 })),
      });
      store.setItemCompareMode("surplusFirst");
      const run = input(store, 3500, { initialResult: solveOf(store, store.rows.value), now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      const option = out.options.find(o => o.savings.includes("shards"))!;
      const lines = option.result.pokemonResults.map(p => p.reachableLine);
      expect(lines.every(l => l.effectiveTargetReached && l.surplusCandyValue === 0)).toBe(true);
      expect(lines.reduce((n, l) => n + l.dreamShardsUsed, 0)).toBeLessThanOrEqual(930_527);
      expect(run.solves()).toBeLessThanOrEqual(120);
    });

    it("10匹達成後は両方の余り0案に勝てない候補を省き、両タブの節約結果を保つ", async () => {
      const dex = [1, 4, 7, 25, 133, 147, 380, 39, 54, 52];
      const store = build({
        boostLimit: 3500, shards: 99_999_999, species: dex.map(id => [id, 150]),
        universal: { s: 100, m: 25, l: 8 },
        rows: dex.map(id => ({ boxId: String(id), pokedexId: id, dst: 35 })),
      });
      for (const id of dex) store.updateTypeCandy(getPokemonType(id), { s: 4, m: 3 });
      store.setItemCompareMode("surplusFirst");
      const initialResult = solveOf(store, store.rows.value);
      const run = input(store, 3500, { initialResult, now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      // 全119候補を解いたときと同じアメ・かけら消費。実行時間ではなく再計算の回数を検査する。
      expect(run.solves()).toBeLessThanOrEqual(3);
      expect(out.options.map(({ result }) => {
        const lines = result.pokemonResults.map(p => p.reachableLine);
        expect(lines.every(l => l.effectiveTargetReached && l.surplusCandyValue === 0)).toBe(true);
        return [lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0), lines.reduce((n, l) => n + l.dreamShardsUsed, 0)];
      })).toEqual([[2408, 1_208_666], [3737, 717_675]]);
    }, 15_000);

    it("睡眠目標を含む10匹で、余り0のクレセリアに届かない候補を除いて両タブの配分を保つ", async () => {
      const store = build({
        boostLimit: 3500, shards: 10_000_000,
        species: [[702, 100], [380, 507], [780, 656], [245, 478], [442, 223], [488, 500], [317, 272]],
        universal: { s: 432, m: 102, l: 9 },
        rows: [
          { boxId: "dedenne1", pokedexId: 702, src: 65, dst: 70, boost: 0 },
          { boxId: "latias", pokedexId: 380, src: 60, dst: 70, boost: 425 },
          { boxId: "drampa", pokedexId: 780, src: 25, dst: 60, boost: 696, nature: "down" },
          { boxId: "suicune", pokedexId: 245, src: 61, dst: 65, boost: 383, nature: "down" },
          { boxId: "dedenne2", pokedexId: 702, src: 63, dst: 70, boost: 0, nature: "down" },
          { boxId: "spiritomb", pokedexId: 442, src: 63, dst: 70, boost: 123 },
          { boxId: "cresselia", pokedexId: 488, src: 25, dst: 70, boost: 0 },
          { boxId: "heracross", pokedexId: 214, src: 25, dst: 70, boost: 0 },
          { boxId: "vikavolt", pokedexId: 738, src: 25, dst: 60, boost: 0, nature: "down" },
          { boxId: "swalot", pokedexId: 317, src: 57, expRemaining: 980, dst: 60, boost: 0, nature: "down" },
        ],
      }, "2026-12-13");
      store.setItemCompareMode("surplusFirst");
      store.updateTypeCandy("Dragon", { s: 13 });
      store.updateTypeCandy("Dark", { m: 3 });
      store.updateTypeCandy("Psychic", { s: 18, m: 10 });
      store.updateTypeCandy("Bug", { m: 1 });
      store.updateSleepSettings({
        dailySleepHours: 13, growthIncenseNormalPerWeek: 1,
        growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: true, afterFullMoon: true },
      });
      store.setRowSleepTarget(store.rows.value[2]!.id, 1000);
      store.setRowSleepTarget(store.rows.value[9]!.id, 2000);
      const initialResult = solveOf(store, store.rows.value);
      expect(initialResult.summary.dreamShardsRemaining).toBe(1_236_046);
      expect(initialResult.pokemonResults[6]!.reachableLine).toMatchObject({ level: 49, expInLevel: 1118 });
      const run = input(store, 3500, { initialResult, now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      // 変更前に時間制限を外して121回再計算した結果。実行時間の代わりに呼び出し回数を検査する。
      expect(run.solves()).toBeLessThanOrEqual(9);
      for (const option of out.options) {
        const carryover = option.savings[0] === "candy" ? 18 : 16;
        expect(option.result.pokemonResults[7]!.reachableLine.surplusCandyValue).toBe(carryover);
        expect(option.report.surplus).toEqual({ before: 0, after: 0 });
        expect(option.report.carryover).toEqual({ before: 0, after: carryover });
      }
      expect(out.options.map(({ result }) => {
        const lines = result.pokemonResults.map(p => p.reachableLine);
        expect(lines[6]).toMatchObject({ level: 58, expInLevel: 1035 });
        expect(lines[9]).toMatchObject({ totalCandyUnitsUsed: 0, expToTarget: 6452, surplusExp: 0 });
        expect(lines.slice(0, 7).every(l => l.surplusCandyValue === 0)).toBe(true);
        return [lines.map(l => l.boostedCandyUnits), lines.reduce((n, l) => n + l.totalCandyUnitsUsed, 0), result.summary.dreamShardsRemaining];
      })).toEqual([
        [[1, 315, 775, 298, 73, 61, 1331, 0, 0, 0], 7156, 71],
        [[0, 315, 775, 298, 73, 62, 1331, 0, 0, 0], 7158, 79],
      ]);
    }, 15_000);

    function buildRaichuTeam() {
      const store = build({
        boostLimit: 3500, shards: 10_000_000, species: [[133, 500], [25, 300]],
        universal: { s: 400, m: 100, l: 12 },
        rows: [
          { boxId: "eevee", pokedexId: 133, form: 1, src: 1, dst: 70 },
          { boxId: "pikachu", pokedexId: 25, form: 11, dst: 60 },
          { boxId: "mew", pokedexId: 151, src: 25, dst: 60, boost: 1015 },
          { boxId: "raichu", pokedexId: 26, src: 30, dst: 60, boost: 0 },
        ],
      });
      store.setItemCompareMode("surplusFirst");
      return store;
    }

    it("ライチュウの在庫上限43個分の到達を保ち、両タブでかけら消費の下限を達成する", async () => {
      const store = buildRaichuTeam();
      const initialResult = solveOf(store, store.rows.value);
      expect(initialResult.performance?.boundarySearch).toMatchObject({
        targetTotalCandy: 1581, selectedTotalCandy: 43, checkedLowerTotals: 1, selectedBoundaryExpInLevel: 346,
      });
      const run = input(store, 3500, { initialResult, now: () => 0 });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options).toHaveLength(2);
      expect(run.solves()).toBe(1);
      for (const option of out.options) {
        const lines = option.result.pokemonResults.map(p => p.reachableLine);
        expect(lines.map(l => l.boostedCandyUnits)).toEqual([890, 870, 1719, 21]);
        expect(lines[3]).toMatchObject({ level: 31, expInLevel: 346, totalCandyUnitsUsed: 22,
          candySupply: { species: 1, universal: { s: 7, m: 0, l: 0 } } });
        expect(option.report.shardsRemaining.after - option.report.shardsRemaining.before).toBe(1_007_273);
        expect(option.result.summary.totalDreamShardsUsed).toBe(6_317_021);
        expect(option.report.surplus?.after).toBe(0);
        expect(option.report.candyUsed.after).toBe(5200);
        expect(compareResults(option.result, initialResult, store.rows.value)).toBe(0);
        expect(solveOf(store, option.rows).pokemonResults.map(p => p.reachableLine)).toEqual(lines);
      }
      const again = input(store, 3500, { rows: out.options[0].rows, initialResult: out.options[0].result, now: () => 0 });
      expect((await raiseLevels(again)).kind).toBe("unchanged");
      expect(again.solves()).toBe(0);
    }, 15_000);

    it("ライチュウのアメブを固定したら、下限案で動かさず上位3匹だけで節約する", async () => {
      const store = buildRaichuTeam();
      const run = input(store, 3500, { initialResult: solveOf(store, store.rows.value), now: () => 0,
        boostLocks: { [store.rows.value[3].id]: true } });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options).toHaveLength(2);
      for (const option of out.options) {
        const lines = option.result.pokemonResults.map(p => p.reachableLine);
        expect(lines.map(l => l.boostedCandyUnits)).toEqual([890, 891, 1719, 0]);
        expect(lines.slice(0, 3).every(l => l.candyDemandMet)).toBe(true);
        expect(lines[3]).toMatchObject({ level: 31, expInLevel: 346, totalCandyUnitsUsed: 43 });
        expect(option.report.surplus?.after).toBe(0);
        expect(option.report.candyUsed.after).toBe(5200);
        expect(option.report.shardsRemaining.after - option.report.shardsRemaining.before).toBe(977_672);
      }
    }, 15_000);

    it("同じLvで通常アメ1個分だけEXPを譲り、余りをなくす。目標Lvのまま適用し、再実行でさらに伸ばせる", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 16, shards: 36184, species: [[1, 29], [147, 123]],
        universal: { s: 4, m: 1, l: 0 },
        rows: [{ boxId: "b", pokedexId: 1, src: 35, dst: 36, boost: 2 }, { boxId: "d", pokedexId: 147, src: 46, dst: 48, boost: 6 }],
      });
      const run = input(store, 16, { untilRaised: true });
      const out = await raiseLevels(run);
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options.map(o => o.savings)).toEqual([["candy"], ["shards"]]);
      const id = store.rows.value[1]!.id;
      for (const o of out.options) {
        expect(o.report.surplus).toEqual({ before: 1, after: 0 });
        expect(lineOf(o.result, id)).toMatchObject({ level: 47, expInLevel: 1478 });
        expect(o.rows.map(r => r.boostOrExpAdjustment)).toEqual([1, 0]);
        expect(o.rows.map(r => r.dstLevel)).toEqual([36, 48]);
        expect(o.rows.every(r => r.candyTarget === undefined)).toBe(true);
        expect(store.applyFineTuneDraft({ expectedBase: store.rows.value, rows: o.rows, speciesCandy: {}, label: "最適化" })).toBe(true);
        const result = solveOf(store, store.rows.value);
        expect(result.pokemonResults.map(p => p.reachableLine)).toEqual(o.result.pokemonResults.map(p => p.reachableLine));
      }
      const again = firstOf(await raiseLevels(input(store, 16)));
      expect(lineOf(again.result, id)).toMatchObject({ level: 47, expInLevel: 1503 });
      expect(again.report.surplus).toEqual({ before: 0, after: 2 });
    });

    it("最大7個の8割を切り上げて6個節約する。再実行では残る1個を節約する", async () => {
      const store = build({
        boostLimit: 27, shards: 199593, species: [[25, 195], [7, 190]], universal: { s: 3, m: 1, l: 0 },
        rows: [{ boxId: "p", pokedexId: 25, src: 58, dst: 60, boost: 6 }, { boxId: "s", pokedexId: 7, src: 50, dst: 53, boost: 3 }],
      });
      const first = firstOf(await raiseLevels(input(store, 27)));
      expect(first.report.candyUsed).toEqual({ before: 397, after: 391 });
      expect(first.report.surplus).toEqual({ before: 2, after: 0 });
      const again = firstOf(await raiseLevels(input(store, 27, { rows: first.rows, initialResult: first.result })));
      expect(again.report.candyUsed.after).toBe(390);
      expect(again.report.surplus!.after).toBe(2);
    });

    it("余りを減らすためにアメ節約で35個を超えない。かけら節約では余り0を選べる", async () => {
      const store = build({
        boostLimit: 16, shards: 4029, species: [[147, 34], [1, 0]], universal: { s: 3, m: 3, l: 0 },
        rows: [{ boxId: "d", pokedexId: 147, src: 26, dst: 27, boost: 0 }, { boxId: "b", pokedexId: 1, src: 12, dst: 13, boost: 4 }],
      });
      const out = await raiseLevels(input(store, 16));
      if (out.kind !== "raised") throw new Error(out.kind);
      expect(out.options.map(o => [o.report.candyUsed.after, o.report.surplus!.after])).toEqual([[35, 2], [37, 0]]);
      expect(out.options[1]!.report.shardsRemaining.after).toBe(328);
    });

    it("全員達成後、余りを減らしてもアメ消費が同じならアメ節約なしと示す", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 20, shards: 4288, species: [[4, 28], [133, 21]], universal: { s: 4, m: 2, l: 1 },
        rows: [{ boxId: "h", pokedexId: 4, src: 16, dst: 18, boost: 2 }, { boxId: "e", pokedexId: 133, src: 14, dst: 17, boost: 2 }],
      });
      const option = firstOf(await raiseLevels(input(store, 20)));
      expect(option.report.candyUsed).toEqual({ before: 54, after: 54 });
      expect(option.report.surplus).toEqual({ before: 1, after: 0 });
      expect(option.report.unchangedResource).toBe("candy");
    });

    it("最初の未達行より下でも、使い切れない18個を目標超過の2個とかけら不足の16個に分ける", async () => {
      const store = build({
        boostLimit: 16, shards: 28158, species: [[1, 97], [7, 0]], universal: { s: 1, m: 3, l: 1 },
        rows: [{ boxId: "b", pokedexId: 1, src: 45, dst: 48, boost: 8 }, { boxId: "s", pokedexId: 7, src: 7, dst: 10, boost: 3 }],
      });
      const out = await raiseLevels(input(store, 16));
      if (out.kind !== "raised") throw new Error(out.kind);
      for (const option of out.options) {
        const lines = option.result.pokemonResults.map(p => p.reachableLine);
        expect(lines[0]!.candyDemandMet).toBe(false);
        expect(lines.map(l => l.surplusCandyValue)).toEqual([0, 18]);
        expect(option.report.surplus).toEqual({ before: 0, after: 2 });
        expect(option.report.carryover).toEqual({ before: 0, after: 16 });
      }
    });

    it("上の未達行が伸びなくても到達点と余りを守り、下の行のEXPを伸ばす", async () => {
      const store = build({
        boostKind: "mini", boostLimit: 9, shards: 16448, species: [[25, 60], [1, 5]], universal: { s: 3, m: 1, l: 1 },
        rows: [{ boxId: "p", pokedexId: 25, src: 43, dst: 45, boost: 1 }, { boxId: "b", pokedexId: 1, src: 14, dst: 16, boost: 4 }],
      });
      const option = firstOf(await raiseLevels(input(store, 9)));
      expect(option.report.surplus).toEqual({ before: 0, after: 0 });
      expect(option.result.pokemonResults.map(p => [p.reachableLine.level, p.reachableLine.expInLevel]))
        .toEqual([[44, 787], [14, 200]]);
    });

    it("アメ個数指定行の要求は固定し、上の行でアメブ枠を空けて目標を達成する", async () => {
      const store = build({
        boostLimit: 10, shards: 100000, species: [[25, 100], [4, 10]],
        rows: [{ boxId: "p", pokedexId: 25, dst: 11, boost: 10 }, { boxId: "h", pokedexId: 4, dst: 20, boost: 10 }],
      });
      const id = store.rows.value[1]!.id;
      store.onRowCandyTarget(id, "10");
      expect(lineOf(solveOf(store, store.rows.value), id)).toMatchObject({ candyDemandMet: true, effectiveTargetReached: false });
      expect(check(store).kind).toBe("possible");
      const option = firstOf(await raiseLevels(input(store, 10)));
      expect(option.rows[1]).toBe(store.rows.value[1]);
      expect(lineOf(option.result, id)).toMatchObject({ candyDemandMet: true, effectiveTargetReached: true });
    });

    it("上位で枠を空けて固定行の実使用数を増やす。要求数は維持する", async () => {
      const store = build({
        boostLimit: 10, shards: 100000, species: [[25, 100], [4, 10]],
        rows: [{ boxId: "p", pokedexId: 25, dst: 11, boost: 10 }, { boxId: "h", pokedexId: 4, dst: 20, boost: 10 }],
      });
      const fixed = store.rows.value[1]!;
      const best = firstOf(await raiseLevels(input(store, 10, { boostLocks: { [fixed.id]: true } })));
      expect(best.rows[1]).toBe(fixed);
      expect(lineOf(best.result, fixed.id)).toMatchObject({ level: 12, expInLevel: 79, boostedCandyUnits: 10 });
    });
  });

  describe("余り最小のゲート（S69）", () => {
    /** ピカチュウの余りを 3 にして、各行余り0〜2を破らせる */
    const breakGate = (result: LevelPlannerResult, { ids }: FakeContext): LevelPlannerResult => ({
      ...result,
      pokemonResults: result.pokemonResults.map((r) => (r.pokemonId === ids[0]
        ? { ...r, reachableLine: { ...r.reachableLine, surplusCandyValue: 3 } }
        : r)),
    });

    it("今が各行余り0〜2を満たしていれば、到達が伸びても余り3以上の行が出る結果は採らず、直しても採れなければ unchanged。EXP最大は採る", async () => {
      const surplusFirst = repairWorld({ times: Infinity, shape: breakGate }, "surplusFirst");
      for (const id of surplusFirst.ids) expect(lineOf(surplusFirst.before, id).surplusCandyValue).toBeLessThanOrEqual(2);
      expect((await raiseLevels(surplusFirst.run)).kind).toBe("unchanged");
      const legacy = repairWorld({ times: 99, shape: breakGate }, "legacyImproved");
      const out = firstOf(await raiseLevels(legacy.run));
      expect(compareResults(out.result, legacy.before, legacy.store.rows.value)).toBeGreaterThan(0);
      expect(legacy.keys).toHaveLength(1);
    });

    it("ゲートを破ったときは、破ったいちばん上の行に1を足して求め直し、破らない結果が出れば採る", async () => {
      const w = repairWorld({ times: 1, shape: breakGate }, "surplusFirst");
      const out = firstOf(await raiseLevels(w.run));
      // 1回目は余りで採れず、直して2回目で採れた（入力が違う = 足した1がアメブの配り方を変えた）
      expect(w.keys.length).toBeGreaterThanOrEqual(2);
      expect(w.keys[0]).not.toBe(w.keys[1]);
      expect(compareResults(out.result, w.before, w.store.rows.value)).toBeGreaterThan(0);
      expect(lineOf(out.result, w.ids[0]!).surplusCandyValue).toBeLessThanOrEqual(2);
    });

    it("現在が範囲外でも上位と境界の余りを2個以内に戻す", async () => {
      const store = build(SHARED_UNIVERSAL);
      store.setItemCompareMode("surplusFirst");
      const [p, h] = store.rows.value.map((r) => r.id) as [string, string];
      const before = solveOf(store, store.rows.value);
      expect(lineOf(before, p).surplusCandyValue).toBeGreaterThan(2);
      const out = firstOf(await raiseLevels(input(store, 3000, { initialResult: before, savings: ["candy"] })));
      for (const id of [p, h]) expect(lineOf(out.result, id).surplusCandyValue).toBeLessThanOrEqual(2);
    });

    /**
     * フシギダネ（Lv11→16）とミニリュウ（EXPタイプ900、Lv16→19）。余り最小で、押す前はフシギダネだけ届き、各行余り0〜2。
     * アメブを両方0にすると、ソルバーは余り0〜2では誰も届かないのでバランスへ切り替え、2匹とも届くが余りが3以上になる。
     * その結果は余りゲートで捨てる（S69）。バランスでは押す前から2匹とも届いている
     */
    it("両方0の案を除外した後も、範囲内の別の配分を探す", async () => {
      const store = build({
        boostLimit: 11,
        shards: 17705,
        species: [[1, 36], [147, 21]],
        universal: { s: 2, m: 1, l: 1 },
        rows: [{ boxId: "b", pokedexId: 1, src: 11, dst: 16, boost: 26 }, { boxId: "d", pokedexId: 147, src: 16, dst: 19, boost: 27 }],
      });
      store.setItemCompareMode("surplusFirst");
      const [b, d] = store.rows.value.map((r) => r.id) as [string, string];
      const before = solveOf(store, store.rows.value);
      expect(lineOf(before, b).candyDemandMet).toBe(true);
      expect(lineOf(before, d).candyDemandMet).toBe(false);
      expect(lineOf(before, b).surplusCandyValue).toBeLessThanOrEqual(2);
      const out = await raiseLevels(input(store, 11, { initialResult: before }));
      const candidate = firstOf(out);
      for (const id of [b, d]) expect(lineOf(candidate.result, id).surplusCandyValue).toBeLessThanOrEqual(2);
      // バランスでは押す前から2匹とも届いている
      store.setItemCompareMode("surplusGateFirst");
      expect(await raiseLevels(input(store, 11))).toMatchObject({ kind: "raised", options: [{ savings: ["candy"] }, { savings: ["shards"] }] });
    });
  });

  it("伸ばしたときの増減（report）は、伸ばす前と後の評価・結果そのもので、変わった行だけを行の順に並べる", async () => {
    const store = build(SLOT_SHARED);
    const [p, h] = store.rows.value.map((r) => r.id) as [string, string];
    const beforeRows = store.rows.value;
    const beforeResult = solveOf(store, beforeRows);
    const out = firstOf(await raiseLevels(input(store, 450)));
    const { report } = out;
    // ピカチュウがアメブを出し、ヒトカゲが受け取って届くLvが上がる
    expect(report.rows.map((r) => r.rowId)).toEqual([p, h]);
    const beforeEval = store.evaluateRows(beforeRows);
    const afterEval = store.evaluateRows(out.rows);
    const rowLine = (result: LevelPlannerResult, id: string) => lineOf(result, id);
    for (const change of report.rows) {
      const id = change.rowId;
      expect(change.boost).toEqual({ before: beforeEval.byId.get(id)!.effectiveBoost, after: afterEval.byId.get(id)!.effectiveBoost });
      expect(change.candy).toEqual({ before: rowLine(beforeResult, id).totalCandyUnitsUsed, after: rowLine(out.result, id).totalCandyUnitsUsed });
      expect(change.shards).toEqual({ before: rowLine(beforeResult, id).dreamShardsUsed, after: rowLine(out.result, id).dreamShardsUsed });
      expect(change.level).toEqual({ before: rowLine(beforeResult, id).level, after: rowLine(out.result, id).level });
      // あとEXP は到達点の次のLvまでの EXP（Lv70・0 は null）
      const expLeft = (line: ReturnType<typeof rowLine>) => (line.level < 70 && line.expToNextLevel > 0 ? line.expToNextLevel : null);
      expect(change.expLeft).toEqual({ before: expLeft(rowLine(beforeResult, id)), after: expLeft(rowLine(out.result, id)) });
    }
    const [pc, hc] = report.rows as [(typeof report.rows)[number], (typeof report.rows)[number]];
    expect(pc.boost.after).toBeLessThan(pc.boost.before);
    expect(hc.boost.after).toBeGreaterThan(hc.boost.before);
    expect(hc.level.after).toBeGreaterThan(hc.level.before);
    expect(hc.expLeft.after).not.toBeNull();
    // ピカチュウは前後とも届いているので同じ、ヒトカゲは良くなった
    expect(pc.reach).toBe("same");
    expect(hc.reach).toBe("better");
    // 到達点が良くなったいちばん上の行はヒトカゲ（ピカチュウは前後とも届いているので比べない）。見出しはヒトカゲのレベルアップ
    expect(report.lead).toEqual({ rowId: h, title: hc.title });
    expect(raiseHeadline(report)).toEqual({ kind: "levelUp", title: hc.title, others: false });
    const used = (list: readonly CalcRow[]) => [...store.evaluateRows(list).byId.values()].reduce((sum, item) => sum + item.effectiveBoost, 0);
    expect(report.boostRemaining).toEqual({ before: 450 - used(beforeRows), after: 450 - used(out.rows) });
    expect(report.shardsRemaining).toEqual({
      before: beforeResult.summary.dreamShardsRemaining,
      after: out.result.summary.dreamShardsRemaining,
    });
    // 全員のアメ合計（アメ節約・かけら節約を見比べる）
    const candyOf = (result: LevelPlannerResult) => result.pokemonResults.reduce((sum, r) => sum + r.reachableLine.totalCandyUnitsUsed, 0);
    expect(report.candyUsed).toEqual({ before: candyOf(beforeResult), after: candyOf(out.result) });
  });

  it("伸ばしたときの増減（report）に、何も変わらなかった行は入らない", async () => {
    // イーブイは上でアメが潤沢に届いており、アメブ枠を分け合わない（下の2匹のやりとりで変わらない）
    const store = build({
      boostLimit: 450,
      shards: 12_000_000,
      species: [[133, 99_999], [25, 99_999], [4, 600]],
      rows: [
        { boxId: "e", pokedexId: 133, dst: 20, boost: 0 },
        { boxId: "p", pokedexId: 25, dst: 40 },
        { boxId: "h", pokedexId: 4, dst: 60 },
      ],
    });
    const [e] = store.rows.value.map((r) => r.id) as [string];
    const out = firstOf(await raiseLevels(input(store, 450)));
    const before = lineOf(solveOf(store, store.rows.value), e);
    const after = lineOf(out.result, e);
    expect(after.totalCandyUnitsUsed).toBe(before.totalCandyUnitsUsed);
    expect(after.dreamShardsUsed).toBe(before.dreamShardsUsed);
    expect(out.report.rows.map((r) => r.rowId)).not.toContain(e);
    expect(out.report.rows.length).toBeGreaterThan(0);
  });

  it("かけらが足りないとき、アメの余っている上の行のアメブを減らしてかけらを浮かせ、下の行が伸びる", async () => {
    const store = build({
      boostLimit: 3000,
      shards: 1_450_000,
      species: [[25, 99_999], [133, 99_999], [4, 99_999], [7, 99_999]],
      rows: [
        { boxId: "p", pokedexId: 25, dst: 40 },
        { boxId: "e", pokedexId: 133, dst: 40 },
        { boxId: "h", pokedexId: 4, dst: 60 },
        { boxId: "z", pokedexId: 7, dst: 45 },
      ],
    });
    const before = solveOf(store, store.rows.value);
    const out = firstOf(await raiseLevels(input(store, 3000)));
    expectRaised(store, 3000, before, out.rows, out.result);
    expect(reachedIds(out.result).length).toBeGreaterThan(reachedIds(before).length);
  });

  it("全員達成後も両方の節約案を出し、現状と同じ配分は解き直さない。アメブなしは unavailable", async () => {
    const all = build({ boostLimit: 3000, shards: 100_000_000, species: [[25, 99_999]], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }] });
    const allInput = input(all, 3000);
    const out = await raiseLevels(allInput);
    if (out.kind !== "raised") throw new Error(out.kind);
    expect(out.options.map(o => o.savings)).toEqual([["candy"], ["shards"]]);
    expect(out.options[0]!.rows).toBe(allInput.rows);
    const shards = out.options[1]!.report.shardsRemaining;
    expect(shards.after).toBeGreaterThan(shards.before);
    expect(allInput.solves()).toBeLessThanOrEqual(all.evaluateRows(all.rows.value).byId.get(allInput.rows[0]!.id)!.fullBoost + 1);
    const locked = input(all, 3000, { boostLocks: { [allInput.rows[0]!.id]: true } });
    const fixed = await raiseLevels(locked);
    if (fixed.kind !== "raised") throw new Error(fixed.kind);
    expect(fixed.options.map(o => o.report.rows)).toEqual([[], []]);
    expect(locked.solves()).toBe(1);
    const none = build({ boostKind: "none", boostLimit: 0, shards: 100, species: [], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }] });
    const noneInput = input(none, 0);
    expect(await raiseLevels(noneInput)).toEqual({ kind: "unavailable" });
    expect(noneInput.solves()).toBe(0);
  });

  it.each(["surplusGateFirst", "legacyImproved"] as const)("%s で全員達成後にかけら節約だけ時間切れなら、アメ節約は完了扱いのまま", async mode => {
    const store = build({
      boostLimit: 3000, shards: 100_000_000, species: [[25, 99_999]],
      rows: [{ boxId: "pikachu", pokedexId: 25, dst: 40, boost: 100 }],
    });
    store.setItemCompareMode(mode);
    let clock = 0;
    const run = input(store, 3000, {
      initialResult: solveOf(store, store.rows.value),
      now: () => clock, timeBudgetMs: 100,
      solve: async plan => {
        const result = solveLevelPlan(plan);
        clock = 101;
        return result;
      },
    });
    const out = await raiseLevels(run);
    if (out.kind !== "raised") throw new Error(out.kind);
    const [candy, shards] = out.options;
    expect(candy!.report.candyUsed.after).toBeLessThan(candy!.report.candyUsed.before);
    expect(candy!.report.timedOut).toBeFalsy();
    expect(shards!.report.timedOut).toBe(true);
    expect(shards!.rows).toBe(run.rows);
  });

  it("全員達成後の中間の配分からは、目標を維持してアメとかけらをそれぞれ減らせる", async () => {
    const store = build({ boostLimit: 3000, shards: 100_000_000, species: [[25, 99_999]], rows: [{ boxId: "pikachu", pokedexId: 25, dst: 40, boost: 100 }] });
    const out = await raiseLevels(input(store, 3000, { untilRaised: true }));
    if (out.kind !== "raised") throw new Error(out.kind);
    const [candy, shards] = out.options;
    expect(candy!.report.candyUsed.after).toBeLessThan(candy!.report.candyUsed.before);
    expect(shards!.report.shardsRemaining.after).toBeGreaterThan(shards!.report.shardsRemaining.before);
    for (const o of out.options) expect(o.result.pokemonResults.every(p => p.reachableLine.effectiveTargetReached)).toBe(true);
  });

  it("モデルでも伸びなければ unchanged（アメもかけらも無い）。解いたのは今の結果だけ", async () => {
    const store = build({ boostLimit: 3000, shards: 0, species: [], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }, { boxId: "b", pokedexId: 133, dst: 30 }] });
    const run = input(store, 3000);
    expect((await raiseLevels(run)).kind).toBe("unchanged");
    expect(run.solves()).toBe(1);
  });

  it("アメが足りず、上の行に種族アメの余りが無いときは、アメブを付け替えても合計が変わらないので、モデルで伸びないと分かり、解かずに unchanged（candy）を返す", async () => {
    // p は種族アメをちょうど使い切って届き、アメブ枠も p が使い切る。e はアメ（種族アメ・万能アメ）が足りない
    const store = build({ boostLimit: 3000, shards: 100_000_000, species: [[25, 99_999], [133, 50]], rows: [{ boxId: "p", pokedexId: 25, dst: 30 }, { boxId: "e", pokedexId: 133, dst: 40 }] });
    store.setItemCompareMode("surplusGateFirst");
    const [p, e] = store.rows.value.map((r) => r.id) as [string, string];
    const first = store.evaluateRows(store.rows.value).byId.get(p)!;
    store.updateSpeciesCandy(25, first.candyNeed);
    store.onBoostCandyRemainingInput(String(first.effectiveBoost));
    const before = solveOf(store, store.rows.value);
    const byId = new Map(before.pokemonResults.map((r) => [r.pokemonId, r]));
    expect(byId.get(p)!.reachableLine.effectiveTargetReached).toBe(true);
    expect(byId.get(e)!.constraintDiagnosis.limitingFactor).toBe("candy");
    const run = input(store, first.effectiveBoost, { initialResult: before });
    expect(await raiseLevels(run)).toEqual({ kind: "unchanged", limitingFactor: "candy" });
    // 今の結果を渡したので、1回も解かない
    expect(run.solves()).toBe(0);
    // 見込みはモデルで判断しないので possible（押せる見た目）。押せば上のとおり解かずに unchanged と分かる
    expect(check(store, undefined, before)).toEqual({ kind: "possible" });
  });

  it("アメの個数を指定した行がアメブ枠で削られて到達点に届かなくても、アメを配り終えていれば届いた行とみなす（配分方針 §6.5）。その行の到達Lvだけが上がる配り方は採らない", async () => {
    // ピカチュウがアメブ枠 300 を全部使い、イーブイ（アメ 200 個・アメブ 200 を指定）には枠が回らない。
    // ヒトカゲは種族アメが無く（万能アメも無い）、アメを1つも使えないので、アメブを増やしても伸びない
    const store = build({
      boostLimit: 300,
      shards: 100_000_000,
      species: [[25, 5000], [133, 5000], [4, 0]],
      rows: [
        { boxId: "p", pokedexId: 25, dst: 50, boost: 300 },
        { boxId: "e", pokedexId: 133, dst: 50, boost: 200 },
        { boxId: "h", pokedexId: 4, dst: 50, boost: 0 },
      ],
    });
    store.setItemCompareMode("surplusGateFirst");
    const [, e, h] = store.rows.value.map((r) => r.id) as [string, string, string];
    store.onRowCandyTarget(e, "200");
    const rows = store.rows.value;
    expect(rows[1]!.candyTarget).toBe(200);
    const result = solveOf(store, rows);
    expect(lineOf(result, e)).toMatchObject({ candyDemandMet: true, effectiveTargetReached: false });
    expect(result.pokemonResults.find((r) => r.pokemonId === e)!.constraintDiagnosis.limitingFactor).toBe("boost");
    expect(lineOf(result, h).candyDemandMet).toBe(false);
    expect(result.pokemonResults.find((r) => r.pokemonId === h)!.constraintDiagnosis.limitingFactor).toBe("candy");
    // ヒトカゲのためにピカチュウのアメブを減らすと、空いた枠でイーブイの到達Lvだけが上がる（ヒトカゲは伸びない）。
    // イーブイは前後とも届いた行なので同じとみなし、伸びたことにしない。止めているのはヒトカゲのアメ
    const run = input(store, 300, { initialResult: result });
    expect(await raiseLevels(run)).toEqual({ kind: "unchanged", limitingFactor: "candy" });
  });

  it("届かない行が無く、アメブ枠で削られた個数指定の行だけが表で届いていないときは、全員届いたではなく止めているもの（アメブ枠）を添えて伸ばせないとする", async () => {
    const store = build({
      boostLimit: 300,
      shards: 100_000_000,
      species: [[25, 5000], [133, 5000]],
      rows: [
        { boxId: "p", pokedexId: 25, dst: 50, boost: 300 },
        { boxId: "e", pokedexId: 133, dst: 50, boost: 200 },
      ],
    });
    store.setItemCompareMode("surplusGateFirst");
    const [, e] = store.rows.value.map((r) => r.id) as [string, string];
    store.onRowCandyTarget(e, "200");
    const rows = store.rows.value;
    const result = solveOf(store, rows);
    expect(lineOf(result, e)).toMatchObject({ candyDemandMet: true, effectiveTargetReached: false });
    expect(check(store, undefined, result)).toEqual({ kind: "unchanged", limitingFactor: "boost" });
    const run = input(store, 300, { initialResult: result });
    expect(await raiseLevels(run)).toEqual({ kind: "unchanged", limitingFactor: "boost" });
    expect(run.solves()).toBe(0);
  });

  it("上にアメが足りず動かせない届かない行があっても、アメで止まっている下の行は自分のアメブを増やして伸びる", async () => {
    // p（ピカチュウ）は全アメブ点まで入れてもアメが足りない。e（イーブイ）はアメブを 0 にしてあり、アメが足りない。
    // 残り枠とかけらは余っているので、e が自分のアメブを増やせば、同じアメで先へ進む
    const store = build({
      boostLimit: 3000,
      shards: 100_000_000,
      species: [[25, 20], [133, 150]],
      rows: [
        { boxId: "p", pokedexId: 25, dst: 30 },
        { boxId: "e", pokedexId: 133, dst: 40, boost: 0 },
      ],
    });
    const [p, e] = store.rows.value.map((r) => r.id) as [string, string];
    store.onRowBoostCandy(p, String(store.evaluateRows(store.rows.value).byId.get(p)!.fullBoost));
    const evaluated = store.evaluateRows(store.rows.value);
    expect(evaluated.byId.get(p)!.effectiveBoost).toBe(evaluated.byId.get(p)!.fullBoost);
    const before = solveOf(store, store.rows.value);
    const byId = new Map(before.pokemonResults.map((r) => [r.pokemonId, r]));
    expect(byId.get(p)!.constraintDiagnosis.limitingFactor).toBe("candy");
    expect(byId.get(e)!.constraintDiagnosis.limitingFactor).toBe("candy");
    const run = input(store, 3000, { initialResult: before });
    expect(check(store, undefined, before)).toEqual({ kind: "possible" });
    const out = firstOf(await raiseLevels(run));
    expectRaised(store, 3000, before, out.rows, out.result);
    expect(store.evaluateRows(out.rows).byId.get(e)!.effectiveBoost).toBeGreaterThan(0);
    // e を固定すると、動かせるのは全アメブ点の p だけ（減らすとアメが増えて足りない）で、伸びない（押すと解かずに分かる。
    // 見込みはモデルで判断しないので possible）
    const locked = input(store, 3000, { initialResult: before, boostLocks: { [e]: true } });
    expect(check(store, { [e]: true }, before)).toEqual({ kind: "possible" });
    expect(await raiseLevels(locked)).toEqual({ kind: "unchanged", limitingFactor: "candy" });
    expect(locked.solves()).toBeLessThanOrEqual(evaluated.byId.get(p)!.fullBoost);
  });

  describe("アメ在庫の睡眠目標の行（S75）", () => {
    /** 行一覧を評価した、その行の実効アメブ・T' までに要る数・プランナーへ渡す使うアメの数 */
    const stockRowOf = (store: CalcStore, rows: readonly CalcRow[], id: string) => {
      const evaluated = store.evaluateRows(rows);
      return {
        boost: evaluated.byId.get(id)!.effectiveBoost,
        reaches: stockReachesTarget(evaluated, id),
        candy: evaluated.plannerInput!.pokemonList.find((p) => p.pokemonId === id)!.candyTarget!.totalCandyUnits,
      };
    };

    it("在庫が足りて T' に届く行は動く。到達は T' のまま、アメブを増やして浮いた在庫を下の同じ進化系の行へ回す", async () => {
      // ピカチュウ2匹（同じ進化系）。上はアメ在庫の睡眠目標でアメブ 0（T' までに 273 個、在庫 373 個で届く）。
      // 下はふつうの行で、残りの在庫 100 個では 137 個に足りない。上がアメブを増やすと要る数が減り、下が届く
      const store = build({
        boostLimit: 3000,
        shards: 100_000_000,
        species: [[25, 373]],
        rows: [{ boxId: "s", pokedexId: 25, dst: 30, boost: 0 }, { boxId: "b", pokedexId: 25, dst: 30 }],
      });
      const [s, b] = store.rows.value.map((r) => r.id) as [string, string];
      store.setRowSleepTarget(s, "stock");
      store.onRowBoostCandy(s, "0");
      const rows = store.rows.value;
      const before = solveOf(store, rows);
      const was = stockRowOf(store, rows, s);
      expect(was).toMatchObject({ boost: 0, reaches: true });
      expect(lineOf(before, b).candyDemandMet).toBe(false);
      expect(check(store, undefined, before)).toEqual({ kind: "possible" });

      const out = firstOf(await raiseLevels(input(store, 3000, { initialResult: before, savings: ["candy"] })));
      expectRaised(store, 3000, before, out.rows, out.result);
      expect(lineOf(out.result, b).candyDemandMet).toBe(true);
      const now = stockRowOf(store, out.rows, s);
      expect(now.boost).toBeGreaterThan(was.boost);
      expect(now.reaches).toBe(true);
      expect(now.candy).toBeLessThan(was.candy);
      // 到達は T' のまま
      expect({ level: lineOf(out.result, s).level, exp: lineOf(out.result, s).expInLevel })
        .toEqual({ level: lineOf(before, s).level, exp: lineOf(before, s).expInLevel });
    });

    it("在庫が足りず T' に届かない行は動かさない（在庫の取り分を全部使うので、アメブを変えると到達Lvが上下する）", async () => {
      // SLOT_SHARED のピカチュウをアメ在庫の睡眠目標にし、在庫を 200 個にする（Lv40 の T' には足りない）
      const store = build({ ...SLOT_SHARED, species: [[25, 200], [4, 600]] });
      const [p] = store.rows.value.map((r) => r.id) as [string, string];
      store.setRowSleepTarget(p, "stock");
      const rows = store.rows.value;
      expect(stockRowOf(store, rows, p).reaches).toBe(false);
      expect(canAutoAdjustBoost(store.evaluateRows(rows), rows[0]!)).toBe(false);
      const before = solveOf(store, rows);
      const out = await raiseLevels(input(store, 450, { initialResult: before }));
      if (out.kind === "raised") {
        for (const option of out.options) expect(stockRowOf(store, option.rows, p).boost).toBe(stockRowOf(store, rows, p).boost);
      } else {
        expect(out.kind).toBe("unchanged");
      }
    });

    it("上の行のアメブを動かすと下のアメ在庫の行の取り分が減って到達が下がるなら、解かずに上の行を動かさないことにする", async () => {
      // ピカチュウ（ふつう、Lv30）・ピカチュウ（アメ在庫の睡眠目標、Lv40。在庫の残り 263 個では T' に足りない）・
      // ヒトカゲ（アメブ 0。かけらが足りない）。上のピカチュウがアメブを減らせばかけらが浮くが、要る種族アメが増え、計算機は在庫を
      // 上の行から取り分けるので、下のピカチュウの取り分が減る（モデルは上のピカチュウが万能アメを使えるとみなす）
      const store = build({
        boostLimit: 3000,
        shards: 200_000,
        species: [[25, 400], [4, 9999]],
        universal: { s: 0, m: 0, l: 50 },
        rows: [{ boxId: "u", pokedexId: 25, dst: 30 }, { boxId: "c", pokedexId: 25, dst: 40 }, { boxId: "d", pokedexId: 4, dst: 30, boost: 0 }],
      });
      store.setItemCompareMode("surplusGateFirst");
      const [u, c, d] = store.rows.value.map((r) => r.id) as [string, string, string];
      store.setRowSleepTarget(c, "stock");
      const rows = store.rows.value;
      const evaluated = store.evaluateRows(rows);
      const before = solveOf(store, rows);
      expect(stockRowOf(store, rows, c).reaches).toBe(false);
      expect(lineOf(before, d).candyDemandMet).toBe(false);
      // モデルだけで決めると、下のピカチュウの使うアメの数が減る（そのまま解くと、届いていなかった行が少ない数で「届いた」になり、
      // 比べ方では良くなったと見える）
      const plan = planBoosts({ plannerInput: evaluated.plannerInput!, current: before, variableIds: new Set([u, d]) }, "candy");
      if (plan.kind !== "plan") throw new Error("モデルで伸びない");
      const planned = rows.map((row) => {
        const boost = plan.boosts.get(row.id);
        return boost === undefined || boost === evaluated.byId.get(row.id)!.effectiveBoost ? row : store.withExplicitBoost(row, boost, { preserveTargetForExplicitBoost: true });
      });
      expect(stockRowOf(store, planned, c).candy).toBeLessThan(stockRowOf(store, rows, c).candy);
      // 最適化は、上のピカチュウを動かさないことにして求め直し、ほかに伸ばせないので解かずに終える
      const run = input(store, 3000, { initialResult: before });
      expect((await raiseLevels(run)).kind).toBe("unchanged");
      expect(run.solves()).toBe(0);
    });
  });

  it("checkRaise: 解かず・モデルも使わずに、全員届いていても possible、アメブなしは unavailable、動かす行が無ければ unchanged、あれば possible", () => {
    const all = build({ boostLimit: 3000, shards: 100_000_000, species: [[25, 99_999]], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }] });
    expect(check(all)).toEqual({ kind: "possible" });
    const none = build({ boostKind: "none", boostLimit: 0, shards: 100, species: [], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }] });
    expect(check(none, undefined, { pokemonResults: [] } as unknown as LevelPlannerResult)).toEqual({ kind: "unavailable" });
    // アメブ枠が足りず、届いている上の行から枠を空けられる
    candyStore.resetInventory();
    expect(check(build(SLOT_SHARED))).toEqual({ kind: "possible" });
    // アメもかけらも無い: モデルでは伸びないが、見込みはモデルで判断しないので possible。全員固定すると動かす行が無く
    // unchanged（先頭の届かない行の律速を添える）
    candyStore.resetInventory();
    const nothing = build({ boostLimit: 3000, shards: 0, species: [], rows: [{ boxId: "a", pokedexId: 25, dst: 30 }, { boxId: "b", pokedexId: 133, dst: 30 }] });
    expect(check(nothing)).toEqual({ kind: "possible" });
    const allLocked: BoostLocks = Object.fromEntries(nothing.rows.value.map((r) => [r.id, true] as const));
    expect(check(nothing, allLocked)).toEqual({ kind: "unchanged", limitingFactor: "candy" });
  });

  it("途中で止めると cancelled。時間の上限を超えたら現状と時間切れを表示する", async () => {
    const store = build(SLOT_SHARED);
    expect(await raiseLevels(input(store, 450, { isCancelled: () => false, savings: ["candy"] }))).toMatchObject({ kind: "raised" });
    // 最初に解いた直後は止めない。その次（描画へ譲ったあと・モデルを求めたあと・解いたあと）で止める
    for (const stopAt of [2, 3, 4]) {
      let calls = 0;
      const out = await raiseLevels(input(store, 450, { isCancelled: () => (calls += 1) >= stopAt }));
      expect(out).toEqual({ kind: "cancelled" });
    }
    // 最初に解いた直後から時間切れ: 候補を解かずに終わる
    let clock = 0;
    const timed = input(store, 450, { now: () => (clock += 10_000), timeBudgetMs: 1 });
    const partial = firstOf(await raiseLevels(timed));
    expect(partial.report.timedOut).toBe(true);
    expect(partial.rows).toBe(timed.rows);
    expect(timed.solves()).toBe(1);
  });
});

describe("compareResults: 上の行から到達点を比べる", () => {
  const line = (level: number, expInLevel: number) => ({ reachableLine: { level, expInLevel } });
  const result = (lines: Record<string, ReturnType<typeof line>>) => ({
    pokemonResults: Object.entries(lines).map(([pokemonId, l]) => ({ pokemonId, ...l })),
  }) as unknown as LevelPlannerResult;
  const rows = ["a", "b", "c"].map((id) => ({ id }) as CalcRow);

  it("最初に違う行で決まり、下の行の差は上の行の差に勝たない", () => {
    const base = result({ a: line(30, 0), b: line(20, 100), c: line(10, 0) });
    expect(compareResults(base, base, rows)).toBe(0);
    expect(compareResults(result({ a: line(30, 0), b: line(20, 101), c: line(10, 0) }), base, rows)).toBeGreaterThan(0);
    expect(compareResults(result({ a: line(30, 0), b: line(20, 99), c: line(50, 0) }), base, rows)).toBeLessThan(0);
    expect(compareResults(result({ a: line(30, 0), b: line(21, 0), c: line(10, 0) }), base, rows)).toBeGreaterThan(0);
  });

  it("両方で届いた行は、目標を越えた端数が違っても同じとみなす（下の行が下がる候補を採らない）", () => {
    const reached = (level: number, expInLevel: number) => ({ reachableLine: { level, expInLevel, effectiveTargetReached: true, candyDemandMet: true } });
    const base = result({ a: reached(45, 6), b: line(51, 158), c: line(10, 0) });
    // a の端数が増えても、b が下がれば悪い
    expect(compareResults(result({ a: reached(45, 21), b: line(50, 0), c: line(10, 0) }), base, rows)).toBeLessThan(0);
    expect(compareResults(result({ a: reached(45, 21), b: line(51, 158), c: line(10, 0) }), base, rows)).toBe(0);
    // 届いていた行が届かなくなれば、到達点で比べる
    expect(compareResults(result({ a: line(44, 900), b: line(55, 0), c: line(10, 0) }), base, rows)).toBeLessThan(0);
  });

  it("届いたかは配分器と同じく、要求したアメを配り終えたか（candyDemandMet）で見る。アメブ枠で削られて到達点に届かない行も、両方で配り終えていれば同じ", () => {
    // アメの個数を指定した行がアメブ枠で削られた形: アメは配り終えたが、到達点（effectiveTargetReached）には届かない
    const truncated = (level: number, expInLevel: number) => ({ reachableLine: { level, expInLevel, effectiveTargetReached: false, candyDemandMet: true } });
    const base = result({ a: truncated(40, 0), b: line(20, 0), c: line(10, 0) });
    // a の到達点が上がっても下がっても、b で決まる
    expect(compareResults(result({ a: truncated(38, 0), b: line(21, 0), c: line(10, 0) }), base, rows)).toBeGreaterThan(0);
    expect(compareResults(result({ a: truncated(42, 0), b: line(19, 0), c: line(10, 0) }), base, rows)).toBeLessThan(0);
    // 配り終えていない行は、到達点で比べる
    expect(compareResults(result({ a: line(39, 0), b: line(30, 0), c: line(10, 0) }), base, rows)).toBeLessThan(0);
    // 片方だけ配り終えた行は、到達Lvが低くても配り終えた方が良い（到達 prefix を先に比べる）
    expect(compareResults(result({ a: line(45, 0), b: line(30, 0), c: line(10, 0) }), base, rows)).toBeLessThan(0);
  });

  it("どちらかの結果に無い行は飛ばす", () => {
    const a = result({ a: line(30, 0), c: line(12, 0) });
    const b = result({ a: line(30, 0), b: line(99, 0), c: line(11, 0) });
    expect(compareResults(a, b, rows)).toBeGreaterThan(0);
  });
});

describe("raiseHeadline: 小窓の見出し", () => {
  const change = (title: string, level: [number, number]): RaiseRowChange => ({
    rowId: title,
    title,
    boost: { before: 0, after: 0 },
    candy: { before: 0, after: 0 },
    shards: { before: 0, after: 0 },
    level: { before: level[0], after: level[1] },
    expLeft: { before: 100, after: 100 },
    reach: level[1] > level[0] ? "better" : level[1] < level[0] ? "worse" : "same",
  });
  const report = (rows: RaiseRowChange[], lead: RaiseReport["lead"]): RaiseReport => ({
    allRows: rows,
    rows,
    lead,
    boostRemaining: { before: 0, after: 0 },
    shardsRemaining: { before: 0, after: 0 },
    universalRemaining: { before: { s: 0, m: 0, l: 0 }, after: { s: 0, m: 0, l: 0 } },
    candyUsed: { before: 0, after: 0 },
  });

  it("届くLvが上がった行があれば、いちばん上の行。ほかにも上がった行があれば others", () => {
    // ピカチュウはアメブを出しただけ（Lvはそのまま）。ヒトカゲだけが上がる
    expect(raiseHeadline(report([change("ピカチュウ", [40, 40]), change("ヒトカゲ", [44, 51])], { rowId: "ヒトカゲ", title: "ヒトカゲ" })))
      .toEqual({ kind: "levelUp", title: "ヒトカゲ", others: false });
    expect(raiseHeadline(report([change("フシギダネ", [30, 31]), change("ヒトカゲ", [44, 51])], { rowId: "フシギダネ", title: "フシギダネ" })))
      .toEqual({ kind: "levelUp", title: "フシギダネ", others: true });
  });

  it("下がった行は数えない。上がった行が無ければ、到達点が良くなったいちばん上の行（経験値が増えた）", () => {
    expect(raiseHeadline(report([change("ピカチュウ", [40, 40]), change("ヒトカゲ", [51, 50])], { rowId: "ピカチュウ", title: "ピカチュウ" })))
      .toEqual({ kind: "expGained", title: "ピカチュウ" });
    expect(raiseHeadline(report([change("ピカチュウ", [40, 40])], null))).toEqual({ kind: "none" });
  });
});
