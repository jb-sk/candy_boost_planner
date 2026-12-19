import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { nextTick, ref, type Ref } from "vue";
import type { Composer } from "vue-i18n";
import type { CalcRow, CalcStore } from "./useCalcStore";
import { addBoxRow, createCalcStore, fakeIndividualsOf, setBoxIndividual } from "../../tests/helpers/fakeIndividuals";
import { useHistory } from "./useHistory";
import { buildGeneratedProjectedSleepExpEvents, buildPlannerEventSegments, buildRealEventOccurrences, buildSleepScheduleCacheKey } from "../domain/pokesleep/sleep-planning";
import { buildEventChipList } from "../utils/bonusPanelView";
import { useCandyStore } from "./useCandyStore";
import { useToast } from "./useToast";
import { solveLevelPlan } from "../domain/level-planner/core/solveLevelPlan";
import { targetFromCandy } from "../domain/level-planner/deriveTarget";
import { minCandyForTarget } from "../domain/pokesleep/minCandyForTarget";
import { calcExp, calcExpAndCandy, calcLevelByCandy } from "../domain/pokesleep/exp";
import { minBoostForTarget } from "../domain/pokesleep/minBoostForTarget";
import { minBoostWithinBudget } from "../domain/pokesleep/minBoostWithinBudget";
import { maxLevel as MAX_LEVEL } from "../domain/pokesleep/tables";
import { detectTimeZone, normalizeTimeZone, type GameDate } from "../domain/pokesleep/game-date";
import { projectPastYearEvents } from "../domain/pokesleep/projected-events";
import { sleepExpEventAnchors, sleepExpEventSegments, wikiKnownThrough } from "../domain/pokesleep/_generated/sleep-exp-events";
import { resolveEventMultiplier } from "../domain/pokesleep/sleep-schedule";
import type { LevelPlannerInput, LevelPlannerResult } from "../domain/level-planner/types";
import { buildPlannerInput as buildLevelPlannerInput } from "../domain/level-planner/buildPlannerInput";
import { sleepTargetTraits } from "../domain/sleep-target";
import { calcSleepLandingLevel, calcSleepReachLevel } from "../domain/level-planner/sleepReachLevel";
import { cancelPersist, flushPersist } from "../persistence/deferredPersist";
import { defaultSleepSettings } from "../persistence/calc";

function installLocalStorageMock() {
  const store = new Map<string, string>();
  const localStorageMock = {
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
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: localStorageMock,
    configurable: true,
    writable: true,
  });
}

describe("useCalcStore", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  it("自動取得と手入力のイベント区間を結合し、重複日は最大倍率を採る", () => {
    const segments = buildPlannerEventSegments([
      { from: "2026-08-20", to: "2026-08-20", multiplier: 3 },
      { from: "2026-09-01", to: "2026-09-07", multiplier: 1.5 },
    ]);

    expect(resolveEventMultiplier("2026-08-20", segments)).toBe(3);
    expect(resolveEventMultiplier("2026-08-21", segments)).toBe(1.25);
    expect(resolveEventMultiplier("2026-09-03", segments)).toBe(1.5);
    expect(resolveEventMultiplier("2026-09-08", segments)).toBe(1);
  });

  it("仮イベントは現在ゲーム日を窓の左端、wikiKnownThroughを右端に使う", () => {
    const currentGameDate = "2026-08-29" as const;
    const until = "2032-01-01" as const;
    expect(buildGeneratedProjectedSleepExpEvents(currentGameDate, until)).toEqual(projectPastYearEvents({
      segments: sleepExpEventSegments,
      currentGameDate,
      knownThrough: wikiKnownThrough as typeof currentGameDate,
      realEvents: sleepExpEventSegments,
      realSleepExpSegments: sleepExpEventSegments,
      anchors: sleepExpEventAnchors,
      until,
    }));
  });

  it("計算ストアはeventHistoryを計算依存へ取り込まない", () => {
    const source = readFileSync(new URL("./useCalcStore.ts", import.meta.url), "utf8");
    expect(source).not.toContain("eventHistory");
  });

  it("仮イベントの設定をオフにすると区間ゼロ、オンにすると生成区間が使われる", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    // 既定オン。オフへ倒したときだけ区間が消える。
    expect(store.projectedOccurrences.value.length).toBeGreaterThan(0);
    store.updateSleepSettings({ useProjectedEvents: false });
    expect(store.projectedOccurrences.value).toEqual([]);
    store.updateSleepSettings({ useProjectedEvents: true });
    expect(store.projectedOccurrences.value.length).toBeGreaterThan(0);
  });

  it("仮イベントのオン/オフで花区間の出自が実だけ→実と仮の両方になる", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    // 実の周年（2026-07-13〜07-19）の開催中。2週目の花は計画期間の内側に入る。
    const store = createCalcStore({ locale: ref("ja"), t, currentGameDate: "2026-07-13" });
    const sources = () => new Set(store.blueSeedSegments.value.map(segment => segment.source));

    // 花は仮イベント設定に連動しない。オフでも実の周年には生える。
    store.updateSleepSettings({ useProjectedEvents: false });
    expect(sources()).toEqual(new Set(["flower"]));

    // オンにすると、写した将来の周年から生えた花が `projectedFlower` として増える。
    // 内訳はこの出自で「イベント」と「仮イベント」へ振り分かれる（sleep-growth 側で固定）。
    store.updateSleepSettings({ useProjectedEvents: true });
    expect(sources()).toEqual(new Set(["flower", "projectedFlower"]));
  });

  it("固定イベント入力はneeded期間を共有し、GSDに負けても仮イベントをチップ対象に残す", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const projectedEvent = {
      name: "fixture projected anniversary",
      sourceFrom: "2026-07-18" as const,
      from: "2027-07-18" as const,
      to: "2027-07-18" as const,
      multiplier: 1.5,
      month: 7,
      weekOfMonth: 3,
    };
    const store = createCalcStore({
      locale: ref("ja"),
      t,
      currentGameDate: "2027-07-18",
      sleepEventFixture: {
        projectedOccurrences: [projectedEvent],
        blueSeedSegments: [],
        blueSeedShifts: [],
      },
    });
    addBoxRow(store, {
      boxId: "projected-fixture",
      pokedexId: 25,
      srcLevel: 10,
      dstLevelDefault: 40,
      expType: 600,
      nature: "normal",
    });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "all");
    await vi.waitFor(() => {
      expect(store.planResult.value?.pokemonResults).toHaveLength(1);
    }, { timeout: 10_000 });

    store.updateSleepSettings({ useProjectedEvents: false });
    expect(store.projectedOccurrences.value).toEqual([]);
    store.updateSleepSettings({ useProjectedEvents: true });

    // 一覧は内訳と同じ needed 期間で切る。GSDに負けて内訳へ出ない仮イベントも一覧には残す。
    const breakdown = store.rowSleepBonusBreakdownFor(id);
    expect(breakdown.neededFrom).toBe("2027-07-18");
    expect(breakdown.neededTo).toBeTruthy();
    expect(breakdown.contributions.some(contribution => contribution.kind === "gsd")).toBe(true);
    expect(breakdown.contributions.some(contribution => contribution.kind === "projectedEvent")).toBe(false);

    const list = buildEventChipList({
      realEvents: [],
      projectedEvents: store.projectedOccurrences.value,
      neededFrom: breakdown.neededFrom!,
      neededTo: breakdown.neededTo!,
      flowers: [],
      flowerSegments: [],
      t: (key: string) => key,
      locale: "ja",
    });
    expect(list.chips.map(chip => chip.name)).toEqual([projectedEvent.name]);
    expect(list.hasProjected).toBe(true);
  });

  it("一覧用の実イベントは自動取得と手入力を開始日順に並べ、手入力は名前を持たない", () => {
    const occurrences = buildRealEventOccurrences([
      { from: "2026-09-10", to: "2026-09-16", multiplier: 2 },
      { from: "1999-01-01", to: "1998-12-31", multiplier: 2 },
    ]);

    // 日付が読めない（from > to）区間は落とし、残りは開始日の昇順。
    expect(occurrences).toHaveLength(sleepExpEventSegments.length + 1);
    expect(occurrences.map(event => event.from)).toEqual([...occurrences.map(event => event.from)].sort());
    expect(occurrences.find(event => event.from === "2026-09-10")).toEqual({
      name: "",
      from: "2026-09-10",
      to: "2026-09-16",
      multiplier: 2,
      month: 9,
      weekOfMonth: 2,
    });
  });

  it("睡眠スケジュールのキャッシュキーに設定・仮区間・花区間の署名を含める", () => {
    const base: Parameters<typeof buildSleepScheduleCacheKey>[0] = {
      currentGameDate: "2026-01-01",
      timeZone: "UTC",
      includeGSD: true,
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: true, afterFullMoon: true },
      growthIncenseNormalPerWeek: 1,
      growthIncenseStock: null,
      manualEventBonuses: [],
      useProjectedEvents: false,
      blueSeedPlantWeekday: 1,
      blueSeedIncenseDays: "auto",
      projectedOccurrences: [],
      blueSeedSegments: [],
    };
    const key = buildSleepScheduleCacheKey(base);
    expect(buildSleepScheduleCacheKey({ ...base, useProjectedEvents: true })).not.toBe(key);
    expect(buildSleepScheduleCacheKey({ ...base, blueSeedPlantWeekday: 2 })).not.toBe(key);
    expect(buildSleepScheduleCacheKey({ ...base, blueSeedIncenseDays: 3 })).not.toBe(key);
    expect(buildSleepScheduleCacheKey({
      ...base,
      projectedOccurrences: [{ name: "projected", sourceFrom: "2026-07-13", from: "2027-07-12", to: "2027-07-18", multiplier: 1.5, month: 7, weekOfMonth: 2 }],
    })).not.toBe(key);
    expect(buildSleepScheduleCacheKey({
      ...base,
      blueSeedSegments: [{ from: "2027-07-19", to: "2027-07-25", multiplier: 3, source: "flower" }],
    })).not.toBe(key);
  });

  it("preserves sleepHours=0 when importing from box", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, {
      boxId: "box-1",
      srcLevel: 10,
      expType: 600,
      nature: "normal",
      sleepHours: 0,
    });

    expect(store.rows.value).toHaveLength(1);
    expect(store.rows.value[0]?.sleepHours).toBe(0);
  });

  it("updates the active slot immediately but defers slots persistence", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, {
      boxId: "deferred-calc",
      srcLevel: 10,
      expType: 600,
      nature: "normal",
    });
    await nextTick();

    expect(store.slots.value[0]?.rows).toHaveLength(1);
    expect(localStorage.getItem("candy-boost-planner:calc:slots:v1")).toBeNull();
    flushPersist("calcSlots");
    const saved = JSON.parse(localStorage.getItem("candy-boost-planner:calc:slots:v1") ?? "null");
    expect(saved.slots[0]?.rows[0]?.boxId).toBe("deferred-calc");
  });

  it("keeps field edits and row order in the active slot before persistence", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, { boxId: "calc-a", srcLevel: 10, expType: 600, nature: "normal" });
    addBoxRow(store, { boxId: "calc-b", srcLevel: 12, expType: 900, nature: "normal" });
    const firstId = store.rows.value[0]?.id;
    expect(firstId).toBeTruthy();

    store.setNature(firstId!, "up");
    store.moveRowDown(firstId!);
    await nextTick();

    expect(store.slots.value[0]?.rows.map(row => row.boxId)).toEqual(["calc-b", "calc-a"]);
    expect(store.slots.value[0]?.rows[1]?.nature).toBe("up");
    expect(localStorage.getItem("candy-boost-planner:calc:slots:v1")).toBeNull();
  });

  it("returns a read-only backup snapshot with unflushed active-slot settings", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "live-row", srcLevel: 10, expType: 600, nature: "normal" });
    store.onBoostCandyRemainingInput("321");
    store.setItemCompareMode("legacyImproved");
    await nextTick();

    const snapshot = store.getBackupSnapshot();
    expect(snapshot.activeSlotIndex).toBe(0);
    expect(snapshot.slots[0]?.rows[0]?.boxId).toBe("live-row");
    expect(snapshot.slots[0]?.activeRowId).toBe(store.activeRowId.value);
    expect(snapshot.slots[0]?.boostCandyRemaining).toBe(321);
    expect(snapshot.slots[0]?.itemCompareMode).toBe("legacyImproved");
    snapshot.slots[0]!.rows[0]!.title = "changed-copy";
    expect(store.rows.value[0]?.title).not.toBe("changed-copy");
  });

  it("preserves the synchronized slot across a switch before the deferred flush", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, { boxId: "slot-zero", srcLevel: 10, expType: 600, nature: "normal" });
    const rowId = store.rows.value[0]?.id;
    store.setNature(rowId!, "down");
    await nextTick();

    store.switchToSlot(1);
    expect(store.rows.value).toEqual([]);
    store.switchToSlot(0);

    expect(store.rows.value[0]?.boxId).toBe("slot-zero");
    expect(store.rows.value[0]?.nature).toBe("down");
  });

  it("同じ個体を2スロットに入れても値は1つで、裏のスロットは開いたときに揃う", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, { boxId: "shared", srcLevel: 10, expType: 600, nature: "normal" });
    await nextTick();
    store.switchToSlot(1);
    // 同じ個体の編集（ボックス側）と、このスロットへの追加
    addBoxRow(store, { boxId: "shared", srcLevel: 20, expType: 900, nature: "up" });
    await nextTick();

    // 表示中のスロットはすぐ揃う。裏のスロットは書き換えない
    expect(store.rows.value[0]).toMatchObject({ boxId: "shared", srcLevel: 20, expType: 900, nature: "up" });
    expect(store.slots.value[0]?.rows[0]).toMatchObject({ boxId: "shared", srcLevel: 10, expType: 600, nature: "normal" });

    store.switchToSlot(0);
    expect(store.rows.value[0]).toMatchObject({ boxId: "shared", srcLevel: 20, expType: 900, nature: "up" });
  });

  it("ボックス削除では開いていないスロットを含む連動行をUndoなしで削除する", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const history = useHistory();
    const record = vi.spyOn(history, "record");
    const store = createCalcStore({ locale: ref("ja"), t, history });

    addBoxRow(store, { boxId: "shared", srcLevel: 10, expType: 600, nature: "normal" });
    addBoxRow(store, { boxId: "slot-zero-only", srcLevel: 10, expType: 600, nature: "normal" });
    await nextTick();
    store.switchToSlot(1);
    // 同じ個体は全スロットで1つの値（別の値は持てない）
    addBoxRow(store, { boxId: "shared", srcLevel: 10, expType: 600, nature: "normal" });
    addBoxRow(store, { boxId: "slot-one-only", srcLevel: 20, expType: 900, nature: "up" });
    await nextTick();
    store.switchToSlot(0);

    expect(store.countRowsByBoxIds(["shared"])).toBe(2);
    record.mockClear();
    expect(store.removeRowsByBoxIds(["shared"])).toBe(2);
    expect(record).not.toHaveBeenCalled();
    expect(store.rows.value.map((row) => row.boxId)).toEqual(["slot-zero-only"]);

    store.switchToSlot(1);
    expect(store.rows.value.map((row) => row.boxId)).toEqual(["slot-one-only"]);
    expect(store.countRowsByBoxIds(["shared"])).toBe(0);
  });

  it("repairs an active row only when the row ID structure changes", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, { boxId: "active-a", srcLevel: 10, expType: 600, nature: "normal" });
    addBoxRow(store, { boxId: "active-b", srcLevel: 10, expType: 600, nature: "normal" });
    const removedId = store.activeRowId.value;
    store.rows.value = store.rows.value.filter(row => row.id !== removedId);
    await nextTick();

    expect(store.activeRowId.value).toBe(store.rows.value[0]?.id);
    expect(store.slots.value[0]?.activeRowId).toBe(store.rows.value[0]?.id);
  });

  it("builds debug TSV from the reactive candy inventory without DataCloneError", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    await expect(store.buildDebugExportTsv()).resolves.toMatch(/^index\tid\tname\t/);
  });

  /**
   * 睡眠目標が無い行は寝る予定が無いので、睡眠・島の時間と到達Lvは空。
   * 残EXPの睡眠換算（画面の「残EXP 約N日」）は別の列に出す
   */
  it("leaves rest columns empty for rows without a sleep target and puts the sleep conversion in its own column", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "table-plain", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    await vi.waitFor(() => {
      expect(store.exportTableRows.value).toHaveLength(1);
    }, { timeout: 10_000 });

    const row = store.exportTableRows.value[0]!;
    // アメ在庫が無いので目標まで届かず、残EXPがある
    expect(row.remainingExp).toBeGreaterThan(0);
    expect(row.remainingSleepTime).toContain("calc.sleep.dayUnit");
    expect(row.restTime).toBe("");
    expect(row.restReachLevel).toBe("");
    expect(store.exportRows.value[0]!.sleepTargetLevel).toBeUndefined();
  });

  /** 育成プランの表出力（CSV / TSV）の行は、計算画面の結果行と同じ経路の値を持つ */
  it("builds export table rows from the same values as the result row (nap island + ticket)", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "table-nap", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "up" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "napTicket");
    await vi.waitFor(() => {
      expect(store.exportTableRows.value).toHaveLength(1);
    }, { timeout: 10_000 });

    const row = store.exportTableRows.value[0]!;
    const plan = store.getPokemonResult(id)!;
    const remaining = store.rowRemainingTimeFor(id, plan.shortage.expToTarget);
    expect(remaining?.kind).toBe("napIsland");
    if (remaining?.kind !== "napIsland") return;

    expect(row.natureLabel).toBe("▲▲");
    expect(row.expRemaining).toBe(store.rows.value[0]!.expRemaining);
    // アメを配らないモードなので、アメで届くのは現在Lvのまま。残りは島で埋める
    expect(row.candyReachLevel).toBe(10);
    expect(row.targetLevel).toBe(40);
    expect(row.totalCandy).toBe(0);
    expect(row.remainingExp).toBe(plan.shortage.expToTarget);
    // 睡眠目標は「名前＋チェックの文字」（t はキーを返すだけ）
    expect(row.sleepTarget).toBe("calc.row.sleepTargetNapcalc.row.sleepTargetAriaOptions");
    expect(row.restTime).toContain("calc.sleep.dayUnit");
    // 残EXPの睡眠時間は島の行も睡眠に換算する（島の時間とは別の値）
    expect(row.remainingSleepTime).toContain("calc.sleep.approximatePrefix");
    expect(row.remainingSleepTime).not.toBe(row.restTime);
    expect(row.napTickets).toBe(remaining.result.ticketCount);
    expect(row.napTickets).toBeGreaterThan(0);
    // 島の着地点は目標Lvちょうど。画面は出さない（displayEqualsTargetLevel）が、表出力はデータなので埋める
    // Lv だけを出す（「約」も時間も付けない）
    expect(row.restReachLevel).toBe("40.0");

    // 数値の睡眠目標は、時間の列が「睡眠目標までの残り時間」になる（目標Lvまでの日数ではない）
    store.setRowSleepTarget(id, 2000);
    store.setDstLevel(id, 11);
    await vi.waitFor(() => {
      const hoursRow = store.exportTableRows.value[0]!;
      expect(hoursRow.restTime).toBe("2000calc.sleep.hourUnit");
      expect(hoursRow.restReachLevel).toMatch(/^\d+(\.\d)?$/);
    }, { timeout: 10_000 });
  });

  /**
   * 検算TSVのお香は、画面の必要アイテムと同じく実際に寝る期間で数える。
   * 数値の睡眠目標で、目標Lvまでの日数（needed*）から数えると、睡眠目標を超えた期間のお香まで入る
   */
  it("counts debug TSV growth incense within the sleep target hours, like the screen", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    store.updateSleepSettings({ includeGSD: false, growthIncenseNormalPerWeek: 4 });
    addBoxRow(store, { boxId: "incense-cap", pokedexId: 25, srcLevel: 10, dstLevelDefault: 60, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, 2000);
    // 睡眠目標まで残り 10 時間（1日 8.5 時間なので 2晩）
    store.setRowSleepHours(id, 1990);
    await vi.waitFor(() => {
      expect(store.planResult.value?.pokemonResults).toHaveLength(1);
    }, { timeout: 10_000 });

    const tsv = await store.buildDebugExportTsv();
    const lines = tsv.split("\n\n").find(section => section.startsWith("SLEEP_EXP"))!.split("\n");
    const headers = lines[3]!.split("\t");
    const cells = Object.fromEntries(lines[4]!.split("\t").map((value, index) => [headers[index], value]));

    // 目標Lvまで寝ると何日もかかる行（needed* は目標Lvまでの値のまま）
    expect(Number(cells.neededDays)).toBeGreaterThan(7);
    // お香は睡眠目標までの晩数（requiredDays = 2）ぶんだけ。画面の必要アイテムと同じ数
    expect(cells.growthIncenseCount).toBe(String(store.rowGrowthIncenseCountFor(id)));
    expect(Number(cells.requiredDays)).toBe(2);
    expect(Number(cells.growthIncenseCount)).toBeLessThanOrEqual(2);
  });

  /** 検算TSVのアメブ個数: 明示入力した個数（未入力なら空）と、計算に渡した個数を分けて出す */
  it("puts the explicit and effective boost candy counts into the debug TSV", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "boost-cols", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    const boostCells = async () => {
      const [header, row] = (await store.buildDebugExportTsv()).split("\n");
      const cells = Object.fromEntries(row!.split("\t").map((value, index) => [header!.split("\t")[index], value]));
      return [cells.boostCandyInput, cells.boostCandyEffective];
    };
    await vi.waitFor(() => {
      expect(store.planResult.value?.pokemonResults).toHaveLength(1);
    }, { timeout: 10_000 });

    const [derivedInput, derivedEffective] = await boostCells();
    expect(derivedInput).toBe("");
    expect(Number(derivedEffective)).toBeGreaterThan(20);

    store.onRowBoostCandy(id, "20");
    await vi.waitFor(async () => {
      expect(await boostCells()).toEqual(["20", "20"]);
    }, { timeout: 10_000 });
  });

  /**
   * 「すべて睡眠 / アメ在庫＋睡眠」は残EXPから必要日数を逆算する行で、計画睡眠EXPを持たない。
   * それでも日別スケジュールを検算できないと最終日が何の日かを追えないため、SLEEP_EXP 節へ出す。
   */
  it("puts sleep-target-mode rows into the SLEEP_EXP section with the reversed derivation source", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });
    // 月齢エンジンの読み込み状態に左右されないよう、GSDは外して日別スケジュールだけ見る。
    store.updateSleepSettings({ includeGSD: false });
    addBoxRow(store, { boxId: "sleep-mode", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "all");
    await vi.waitFor(() => {
      expect(store.planResult.value?.pokemonResults).toHaveLength(1);
    }, { timeout: 10_000 });

    const tsv = await store.buildDebugExportTsv();
    const sleepSection = tsv.split("\n\n").find(section => section.startsWith("SLEEP_EXP"))!;
    const lines = sleepSection.split("\n");
    const headers = lines[3]!.split("\t");
    const cells = Object.fromEntries(
      lines[4]!.split("\t").map((value, index) => [headers[index], value]),
    );

    expect(cells.sleepTargetMode).toBe("all");
    expect(cells.sleepSource).toBe("expToTarget");
    // 睡眠目標時間の無い経路なので空。0 と混ぜない。
    expect(cells.sleepTargetHours).toBe("");
    expect(Number(cells.requiredDays)).toBeGreaterThan(0);
    expect(cells.schedulePreview).not.toBe("");
    expect(tsv).not.toContain("ALL_SLEEP");
  });

  it("loads the exact planner only when the Worker fallback is required", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const previousWorker = globalThis.Worker;
    Object.defineProperty(globalThis, "Worker", { value: undefined, configurable: true, writable: true });
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      addBoxRow(store, { boxId: "fallback-1", pokedexId: 25, srcLevel: 10, dstLevelDefault: 11, expType: 600, nature: "normal" });

      await vi.waitFor(() => {
        expect(store.planResult.value?.pokemonResults).toHaveLength(1);
      }, { timeout: 10_000 });
      // exact の結果は performance（境界の探索・refine の記録）を持つ。近似の組み立ては持たなかった。
      expect(store.planResult.value?.performance).toBeDefined();
      expect(store.displayedPlanResult.value?.result).toBe(store.planResult.value);
    } finally {
      Object.defineProperty(globalThis, "Worker", { value: previousWorker, configurable: true, writable: true });
    }
  });

  it("累計睡眠時間を 0 にすると、行も個体（正本）も 0 になる", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, {
      boxId: "box-1",
      srcLevel: 10,
      expType: 600,
      nature: "normal",
      sleepHours: 12,
    });

    const rowId = store.rows.value[0]?.id;
    expect(rowId).toBeTruthy();

    store.setRowSleepHours(rowId!, 0);

    expect(fakeIndividualsOf(store).individualById.value.get("box-1")?.sleepHours).toBe(0);
    expect(store.rows.value[0]?.sleepHours).toBe(0);
  });

  it("clamps automatically assigned mini boost candy by current upper rows before planner result is available", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    addBoxRow(store, {
      boxId: "mini-1",
      pokedexId: 151,
      srcLevel: 10,
      dstLevelDefault: 70,
      expType: 1320,
      nature: "down",
    });
    addBoxRow(store, {
      boxId: "mini-2",
      pokedexId: 491,
      srcLevel: 10,
      dstLevelDefault: 70,
      expType: 1320,
      nature: "down",
    });

    const boostValues = store.rowsView.value.map(row => row.ui.boostCandyInput);
    expect(boostValues.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(350);
    expect(boostValues[0]).toBe(350);
    expect(boostValues[1]).toBe(0);
  });

  it("clamps automatically assigned full boost candy by user configured cap before planner result is available", () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t });

    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("500");
    addBoxRow(store, {
      boxId: "full-1",
      pokedexId: 151,
      srcLevel: 10,
      dstLevelDefault: 70,
      expType: 1320,
      nature: "down",
    });
    addBoxRow(store, {
      boxId: "full-2",
      pokedexId: 491,
      srcLevel: 10,
      dstLevelDefault: 70,
      expType: 1320,
      nature: "down",
    });

    const boostValues = store.rowsView.value.map(row => row.ui.boostCandyInput);
    expect(boostValues.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(500);
    expect(boostValues[0]).toBe(500);
    expect(boostValues[1]).toBe(0);
  });

  it("自動計算は Worker に入力だけを渡し、返ってきた exact の結果をそのまま表示する", async () => {
    const t = ((key: string) => key) as unknown as Composer["t"];
    const previousWorker = globalThis.Worker;
    const requests: Array<{ worker: FakeWorker; message: Record<string, unknown> }> = [];
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(message: unknown) {
        requests.push({ worker: this, message: message as Record<string, unknown> });
      }
      terminate() {}
    }

    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true });
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      addBoxRow(store, { boxId: "worker-1", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      addBoxRow(store, { boxId: "worker-2", pokedexId: 26, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      await new Promise(resolve => setTimeout(resolve, 20));

      // 前のテストで破棄待ちだったストアのtimerがFakeWorkerへ到達しても、このストアの入力だけを見る。
      const rowIds = new Set(store.rows.value.map(row => row.id));
      const ownRequests = requests.filter(({ message }) => {
        const input = message.input as LevelPlannerInput;
        return input.pokemonList.length === rowIds.size
          && input.pokemonList.every(row => rowIds.has(row.pokemonId));
      });
      expect(ownRequests).toHaveLength(1);
      const { message: request, worker } = ownRequests[0]!;
      // 締切・近似・計算方式の指定は要求に含まれない（計算は常に exact）。
      expect(Object.keys(request).sort()).toEqual(["input", "perfEnabled", "requestId"]);
      const result = solveLevelPlan(request.input as LevelPlannerInput);
      expect(result.performance).toBeDefined();

      worker.onmessage?.({ data: {
        kind: "result",
        requestId: request.requestId,
        result,
        durationMs: 1,
      } } as MessageEvent);
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(store.planResult.value).toEqual(result);
      expect(store.displayedPlanResult.value?.durationMs).toBe(1);
    } finally {
      Object.defineProperty(globalThis, "Worker", { value: previousWorker, configurable: true, writable: true });
    }
  });
});

/**
 * 個数指定と目標Lvの一本化（設計書 §4.3 / §5.3）の状態遷移。
 */
describe("useCalcStore: 個数指定と目標Lvの連動", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  function makeStore() {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "box-1", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    return { store, id };
  }

  function makeCandyTargetClearStore(boostCandy: number, candyTarget = 400) {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("5000");
    addBoxRow(store, {
      boxId: "candy-target-clear",
      pokedexId: 25,
      srcLevel: 10,
      dstLevelDefault: 40,
      expType: 600,
      nature: "normal",
    });
    const id = store.rows.value[0]!.id;
    store.onRowBoostCandy(id, String(boostCandy));
    store.onRowCandyTarget(id, String(candyTarget));
    return { store, id };
  }

  const rowOf = (store: CalcStore, id: string) => store.rows.value.find((r) => r.id === id)!;

  /** ストアと独立に (m, n) の到達点Lvを求める（保存された目標Lvがそれと一致することの検証用）。 */
  const expectedTargetLevel = (store: CalcStore, r: CalcRow) => {
    const toNext = calcExp(r.srcLevel, r.srcLevel + 1, r.expType);
    return targetFromCandy({
      srcLevel: r.srcLevel,
      expGot: r.expRemaining > 0 ? Math.max(0, toNext - r.expRemaining) : 0,
      candyTarget: r.candyTarget ?? 0,
      boostCandy: store.rowsView.value.find((row) => row.id === r.id)?.ui.boostCandyInput ?? 0,
      expType: r.expType,
      nature: r.nature,
      boostKind: store.boostKind.value,
    }).level;
  };

  it("個数指定から目標Lvへ届く最小アメブを適用する", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const before = rowOf(store, id);
    const targetLevel = 45;
    const budget = calcExpAndCandy({
      srcLevel: before.srcLevel,
      dstLevel: targetLevel,
      expType: before.expType,
      nature: before.nature,
      boost: "full",
    }).candy;
    store.onRowCandyTarget(id, String(budget));

    expect(store.applyMinBoostForCandyTarget(id, targetLevel)).toEqual({ kind: "applied" });

    const applied = rowOf(store, id);
    const n = applied.boostOrExpAdjustment!;
    expect(n).toBe(minBoostWithinBudget({
      srcLevel: applied.srcLevel,
      targetLevel,
      targetExpInLevel: 0,
      expType: applied.expType,
      nature: applied.nature,
      boostKind: "full",
      budget,
      expGot: 0,
    }));
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(applied.candyTarget!);

    const reached = targetFromCandy({
      srcLevel: applied.srcLevel,
      expGot: 0,
      candyTarget: applied.candyTarget!,
      boostCandy: n,
      expType: applied.expType,
      nature: applied.nature,
      boostKind: "full",
    });
    const oneLess = targetFromCandy({
      srcLevel: applied.srcLevel,
      expGot: 0,
      candyTarget: applied.candyTarget!,
      boostCandy: n - 1,
      expType: applied.expType,
      nature: applied.nature,
      boostKind: "full",
    });
    expect(applied.dstLevel).toBe(reached.level);
    expect(applied.dstExpInLevel).toBe(reached.expInLevel);
    expect(reached.level).toBeGreaterThanOrEqual(targetLevel);
    expect(oneLess.level).toBeLessThan(targetLevel);
  });

  it("個数指定の逆算結果を適用すると行単位の最小化フラグを解除する", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    expect(store.setRowMinimizeBoost(id, true)).toBe("applied");
    store.onRowCandyTarget(id, "1000");
    expect(rowOf(store, id).boostMinimizeRow).toBe(true);

    expect(store.applyMinBoostForCandyTarget(id, 40)).toEqual({ kind: "applied" });

    expect(rowOf(store, id).boostOrExpAdjustment).toBeDefined();
    expect(rowOf(store, id).boostMinimizeRow).toBeUndefined();
  });

  it("指定Lvにすでに届いていればアメブ0を適用する", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.onRowCandyTarget(id, "100");

    expect(store.applyMinBoostForCandyTarget(id, rowOf(store, id).srcLevel)).toEqual({ kind: "applied" });
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(0);
    expect(rowOf(store, id).candyTarget).toBe(100);
  });

  it("個数指定で届かないときは行を変えず unreachable を返す", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.onRowCandyTarget(id, "1");
    const before = { ...rowOf(store, id) };

    // 届くのに必要な数は、全部アメブで上げたときの総アメ数
    const neededCandy = calcExpAndCandy({
      srcLevel: before.srcLevel,
      dstLevel: MAX_LEVEL,
      expType: before.expType,
      nature: before.nature,
      boost: "full",
    }).candy;
    expect(neededCandy).toBeGreaterThan(1);
    expect(store.applyMinBoostForCandyTarget(id, MAX_LEVEL)).toEqual({ kind: "unreachable", neededCandy });
    expect(rowOf(store, id)).toEqual(before);

    // 必要な数ちょうどを指定すれば届く（1つ少ないと届かない）
    store.onRowCandyTarget(id, String(neededCandy - 1));
    expect(store.applyMinBoostForCandyTarget(id, MAX_LEVEL)).toEqual({ kind: "unreachable", neededCandy });
    store.onRowCandyTarget(id, String(neededCandy));
    expect(store.applyMinBoostForCandyTarget(id, MAX_LEVEL)).toEqual({ kind: "applied" });
  });

  describe("睡眠目標がある行では、指定Lvを睡眠込みの最終Lvとして扱う", () => {
    // 睡眠目標を先に入れる（後から入れると個数指定がリセットされる）
    function makeSleepStore(candyTarget: number) {
      const { store, id } = makeStore();
      store.setSlotBoostKind("full");
      store.setRowSleepTargetHours(id, 1000);
      store.onRowCandyTarget(id, String(candyTarget));
      expect(store.rowSleepExpFor(id)).toBeGreaterThan(0);
      return { store, id };
    }

    it("睡眠EXPで賄える分のアメブは使わない（最小のアメブで、最終Lvが指定Lvに届く）", () => {
      const targetLevel = 60;
      // 必要数を少しだけ超える個数にして、アメブが要る状態にする
      const { store, id } = makeSleepStore(1);
      const probe = store.applyMinBoostForCandyTarget(id, targetLevel);
      if (probe.kind !== "unreachable") throw new Error(`unexpected: ${probe.kind}`);
      store.onRowCandyTarget(id, String(probe.neededCandy + 20));

      expect(store.applyMinBoostForCandyTarget(id, targetLevel)).toEqual({ kind: "applied" });
      const n = rowOf(store, id).boostOrExpAdjustment!;
      expect(n).toBeGreaterThan(0);
      expect(rowOf(store, id).dstLevel).toBeGreaterThanOrEqual(targetLevel);

      // 1個少ないと、睡眠込みでも届かない
      store.onRowBoostCandy(id, String(n - 1));
      expect(rowOf(store, id).dstLevel).toBeLessThan(targetLevel);
    });

    it("届かないときの必要数は睡眠EXPを引いた数で、その数ちょうどなら届く", () => {
      const { store, id } = makeSleepStore(1);
      const result = store.applyMinBoostForCandyTarget(id, MAX_LEVEL);
      if (result.kind !== "unreachable") throw new Error(`unexpected: ${result.kind}`);
      const r = rowOf(store, id);
      const withoutSleep = calcExpAndCandy({
        srcLevel: r.srcLevel,
        dstLevel: MAX_LEVEL,
        expType: r.expType,
        nature: r.nature,
        boost: "full",
      }).candy;
      expect(result.neededCandy).toBeLessThan(withoutSleep);

      store.onRowCandyTarget(id, String(result.neededCandy - 1));
      expect(store.applyMinBoostForCandyTarget(id, MAX_LEVEL)).toEqual(result);
      store.onRowCandyTarget(id, String(result.neededCandy));
      expect(store.applyMinBoostForCandyTarget(id, MAX_LEVEL)).toEqual({ kind: "applied" });
      expect(rowOf(store, id).dstLevel).toBe(MAX_LEVEL);
    });

    it("睡眠だけで指定Lvに届くならアメブ0を適用する", () => {
      // アメ1個では睡眠なしだと次のLvにも届かない
      const { store, id } = makeSleepStore(1);
      const r = rowOf(store, id);
      expect(store.applyMinBoostForCandyTarget(id, r.srcLevel + 1)).toEqual({ kind: "applied" });
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(0);
      expect(rowOf(store, id).candyTarget).toBe(1);
    });
  });

  it("個数指定が空または0なら逆算ツールは変更しない", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const emptyBefore = { ...rowOf(store, id) };
    expect(store.applyMinBoostForCandyTarget(id, 40)).toEqual({ kind: "disabled" });
    expect(rowOf(store, id)).toEqual(emptyBefore);

    store.onRowCandyTarget(id, "0");
    const zeroBefore = { ...rowOf(store, id) };
    expect(store.applyMinBoostForCandyTarget(id, 40)).toEqual({ kind: "disabled" });
    expect(rowOf(store, id)).toEqual(zeroBefore);
  });

  it("逆算ツールの適用はundo 1回で元の行へ戻る", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.onRowCandyTarget(id, "1000");
    const before = { ...rowOf(store, id) };

    expect(store.applyMinBoostForCandyTarget(id, 40)).toEqual({ kind: "applied" });
    expect(rowOf(store, id)).not.toEqual(before);
    store.undo();
    expect(rowOf(store, id)).toEqual(before);
  });

  it("個数指定を入力すると dstLevel が実効目標のLvへ同期される", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const r = rowOf(store, id);
    expect(r.candyTarget).toBe(40);
    // dstLevel は「40個を使い切った到達点のLv」と一致する（保存値と表示値が乖離しない）
    expect(r.dstLevel).toBeLessThanOrEqual(30);
    expect(r.dstLevel).toBeGreaterThanOrEqual(r.srcLevel);
  });

  it("個数指定を空欄にすると個数指定なしへ戻り、dstLevel は据え置かれる", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const dstAfterTarget = rowOf(store, id).dstLevel;

    store.onRowCandyTarget(id, "");
    const r = rowOf(store, id);
    expect(r.candyTarget).toBeUndefined();
    expect(r.sleepTargetHours).toBeUndefined();
    expect(r.dstLevel).toBe(dstAfterTarget);
  });

  it("個数指定を下げるとアメブ個数がクランプされる（個数指定が駆動側）", () => {
    const { store, id } = makeStore();
    store.onRowBoostCandy(id, "300");
    store.onRowCandyTarget(id, "10");
    const r = rowOf(store, id);
    expect(r.candyTarget).toBe(10);
    expect(r.boostOrExpAdjustment).toBe(10);
  });

  it("アメブ個数を上げると個数指定が引き上がる（アメブが駆動側）", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "10");
    store.onRowBoostCandy(id, "300");
    const r = rowOf(store, id);
    expect(r.boostOrExpAdjustment).toBe(300);
    expect(r.candyTarget).toBe(300);
  });

  it("アメブ個数を目標Lv超えまで増やすと、目標Lvが連動して上がる", () => {
    const { store, id } = makeStore();
    const before = rowOf(store, id);
    const beforeReach = before.boostReachLevel;
    const beyond = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput + 300;

    store.onRowBoostCandy(id, String(beyond));
    const after = rowOf(store, id);
    expect(after.boostOrExpAdjustment).toBe(beyond);
    expect(after.candyTarget).toBeUndefined();
    expect(after.dstLevel).toBeGreaterThan(before.dstLevel);
    expect(after.boostReachLevel).toBe(beforeReach);
  });

  it("アメブ目標Lvは置換が効くLvでも1段ずつ上がる（表示をアメブ個数から逆算しない）", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 51);
    store.setBoostLevel(id, 51);

    const uiReach = () => store.rowsView.value.find((x) => x.id === id)!.ui.boostReachLevel;

    // 置換が効いていても、表示は「アメブでどこまで賄うか」の指定値のまま
    for (let lv = 52; lv <= 58; lv++) {
      store.setBoostLevel(id, uiReach() + 1);
      expect(uiReach(), `boostReachLevel after stepping to Lv${lv}`).toBe(lv);
      expect(rowOf(store, id).dstLevel, `dstLevel after stepping to Lv${lv}`).toBe(lv);
    }
  });

  it("アメブ目標Lvが目標Lvより下なら置換せず、アメブだけでそのLvへ実際に到達する", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);

    const reachedByBoost = (r: CalcRow) => {
      const toNext = calcExp(r.srcLevel, r.srcLevel + 1, r.expType);
      return calcLevelByCandy({
        srcLevel: r.srcLevel, dstLevel: 70, expType: r.expType, nature: r.nature,
        boost: store.boostKind.value,
        candy: store.rowsView.value.find((row) => row.id === r.id)?.ui.boostCandyInput ?? 0,
        expGot: r.expRemaining > 0 ? Math.max(0, toNext - r.expRemaining) : 0,
      }).level;
    };

    // 目標Lv60 に対しアメブ目標Lv55（その先は通常アメ）→ 置換なしで 55 へ届く
    store.setDstLevel(id, 60);
    store.setBoostLevel(id, 55);
    const partial = rowOf(store, id);
    expect(partial.boostReachLevel).toBe(55);
    expect(reachedByBoost(partial)).toBe(55);
    const partialBoost = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;

    // 目標Lvを 55 まで下げるとアメブが目標全体を賄うので、置換が効いて1個減る
    store.setDstLevel(id, 55);
    const wholeBoost = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    expect(wholeBoost).toBeLessThanOrEqual(partialBoost);

    // 目標Lvを再び上げたら、削った1個を戻してアメブ目標Lvへ届く状態に復元する
    store.setDstLevel(id, 60);
    const restored = rowOf(store, id);
    expect(restored.boostReachLevel).toBe(55);
    expect(reachedByBoost(restored)).toBe(55);
  });

  it("目標Lvを行き来しても置換の当否が入れ替わり、状態が残らない", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 51);
    store.setBoostLevel(id, 51);

    const boostAt = (dst: number) => {
      store.setDstLevel(id, dst);
      return store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    };

    // アメブが目標全体を賄う目標Lv51 では置換が効き、上の目標Lvでは戻る
    const patched = boostAt(51);
    const unpatched = boostAt(52);
    expect(unpatched).toBe(patched + 1);

    // 何度行き来しても同じ値に落ち着く（前の状態が残らない）
    expect(boostAt(51)).toBe(patched);
    expect(boostAt(55)).toBe(unpatched);
    expect(boostAt(51)).toBe(patched);
    expect(rowOf(store, id).boostReachLevel).toBe(51);
  });

  it("アメブが目標の一部しか賄わない行では、目標Lvを変えても手入力したアメブ個数を保つ", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 28);
    store.setDstLevel(id, 60);
    // 目標全体は賄えない量。この行では「アメブ1個→通常アメ1個」置換は関与しない
    store.onRowBoostCandy(id, "400");
    const entered = rowOf(store, id);
    expect(entered.boostOrExpAdjustment).toBe(400);
    expect(entered.boostReachLevel!).toBeLessThan(60);
    const reach = entered.boostReachLevel!;

    // 目標Lvを上げ下げしても、引き直しで「そのLvへの最小数」へ丸められない
    store.setDstLevel(id, 61);
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(400);
    expect(rowOf(store, id).boostReachLevel).toBe(reach);

    store.setDstLevel(id, 60);
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(400);
  });

  it("アメブ目標Lvの指定では「アメブ1個→通常アメ1個」置換を効かせてかけらを節約する", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 51);
    store.setBoostLevel(id, 55);

    const r = rowOf(store, id);
    const toNext = calcExp(r.srcLevel, r.srcLevel + 1, r.expType);
    const shared = {
      srcLevel: r.srcLevel, expType: r.expType, nature: r.nature,
      expGot: r.expRemaining > 0 ? Math.max(0, toNext - r.expRemaining) : 0,
    };
    const expected = minBoostForTarget({
      ...shared, targetLevel: 55, targetExpInLevel: 0,
      boostKind: store.boostKind.value, maxBoost: Number.MAX_SAFE_INTEGER,
    });
    const full = calcExpAndCandy({ ...shared, dstLevel: 55, dstExpInLevel: 0, boost: store.boostKind.value }).candy;

    expect(r.boostReachLevel).toBe(55);
    expect(r.boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(expected);
    expect(expected).toBeLessThanOrEqual(full);
  });

  it("アメブ目標Lvはグローバル上限に頭打ちされず、指定したLvまで上がりきる", () => {
    const { store, id } = makeStore();
    // ミニブのグローバル上限(350)を大きく超えるアメブ数が要るLvを指定する
    for (const lv of [58, 62, 66, 70]) {
      store.setBoostLevel(id, lv);
      const r = rowOf(store, id);
      expect(r.boostReachLevel, `boostReachLevel at Lv${lv}`).toBe(lv);
      expect(r.dstLevel, `dstLevel at Lv${lv}`).toBe(lv);
    }
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();

    // **表示個数もグローバル上限で切り詰めない。** 黙って残枠へ収めると、合計が上限を
    // 超えていても警告が出ず、アメブ目標Lvの表示と実際の投入数が食い違う（§11.8-b）。
    // 超過はそのまま出して赤枠で知らせる。
    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(ui.boostCandyInput).toBeGreaterThan(350);
    expect(ui.boostQuotaViolation).not.toBeNull();
  });

  it("アメブ目標Lvを目標Lv超へ上げると、目標Lvが上がりアメブ個数・個数指定がリセットされる", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const before = rowOf(store, id);
    const beyond = before.dstLevel + 5;

    store.setBoostLevel(id, beyond);
    const after = rowOf(store, id);
    expect(after.dstLevel).toBe(beyond);
    // 個数指定はリセット（新しい目標に対する自動最大化からやり直す）
    expect(after.candyTarget).toBeUndefined();
    expect(after.boostOrExpAdjustment).toBeUndefined();
  });

  it("アメブを導出値より積むと個数指定を立てず、目標をラチェットで押し上げる", () => {
    const { store, id } = makeStore();
    const before = rowOf(store, id);

    // 自動最大化値そのままなら「個数指定なし・Lvちょうど」（ceilの余剰を目標へ混ぜない。§3.8-d）
    expect(before.candyTarget).toBeUndefined();
    expect(before.dstExpInLevel ?? 0).toBe(0);

    // 1個積むと個数指定あり（＝アメブ個数そのもの）へ遷移し、その到達点まで目標が伸びる
    const raised = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput + 1;
    store.onRowBoostCandy(id, String(raised));
    const after = rowOf(store, id);
    expect(after.candyTarget).toBeUndefined();
    expect(after.dstLevel > before.dstLevel
      || (after.dstLevel === before.dstLevel && (after.dstExpInLevel ?? 0) > (before.dstExpInLevel ?? 0))).toBe(true);
    expect(after.dstExpInLevel ?? 0).toBeGreaterThan(0);
  });

  it("個数指定なしの行では、アメブ個数を下げても目標Lvが動かない", () => {
    const { store, id } = makeStore();
    const before = rowOf(store, id).dstLevel;
    store.onRowBoostCandy(id, "1");
    const r = rowOf(store, id);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(before);
  });

  it("個数指定ありの行でアメブを下げると、個数指定は据え置きで目標Lvが下がる", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const before = rowOf(store, id);
    const beforeDst = before.dstLevel;

    store.onRowBoostCandy(id, "0");
    const after = rowOf(store, id);
    expect(after.candyTarget).toBe(40);
    expect(after.dstLevel).toBeLessThanOrEqual(beforeDst);
  });

  it("目標Lvピッカー操作で個数指定がクリアされる（睡眠目標なしの場合）", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    expect(rowOf(store, id).candyTarget).toBe(40);

    store.setDstLevel(id, 35);
    const r = rowOf(store, id);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(35);
  });

  it("睡眠目標を設定しても candyTarget は空のまま、目標Lvは不変でLv内EXPは0になる", () => {
    const { store, id } = makeStore();
    const before = { ...rowOf(store, id) };
    store.setRowSleepTargetHours(id, 1000);
    const r = rowOf(store, id);
    expect(r.sleepTargetHours).toBe(1000);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(before.dstLevel);
    expect(r.dstExpInLevel ?? 0).toBe(0);
  });

  it("個数指定ありの行に睡眠目標を設定すると個数指定をリセットし、Lv内EXPを0へ戻す", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const before = { ...rowOf(store, id) };
    expect(before.dstExpInLevel ?? 0).toBeGreaterThan(0);

    store.setRowSleepTargetHours(id, 1000);
    const r = rowOf(store, id);
    expect(r.sleepTargetHours).toBe(1000);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(before.dstLevel);
    expect(r.dstExpInLevel ?? 0).toBe(0);
  });

  it("睡眠目標時間を変更しても candyTarget は空のまま目標Lvを維持する", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    const first = { ...rowOf(store, id) };
    store.setRowSleepTargetHours(id, 2000);
    const second = rowOf(store, id);
    expect(second.sleepTargetHours).toBe(2000);
    expect(second.candyTarget).toBeUndefined();
    expect(second.dstLevel).toBe(first.dstLevel);
    expect(second.dstExpInLevel ?? 0).toBe(0);
  });

  it("睡眠目標時間があっても目標Lvピッカーは個数指定を空にし、睡眠設定を維持する", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "40");

    store.setDstLevel(id, 40);
    const r = rowOf(store, id);
    expect(r.sleepTargetHours).toBe(1000);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(40);
    expect(r.dstExpInLevel ?? 0).toBe(0);
  });

  it("睡眠目標時間を解除すると candyTarget は残り、目標はアメだけの到達点へ戻る", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "40");
    const withSleep = { ...rowOf(store, id) };

    store.setRowSleepTargetHours(id, undefined);
    const r = rowOf(store, id);
    expect(r.sleepTargetHours).toBeUndefined();
    // 「そのアメ数を使う」という意図は生きているので個数指定は残す
    expect(r.candyTarget).toBe(withSleep.candyTarget);
    // 睡眠EXPが乗らなくなったぶん、到達点＝目標は手前へ戻る
    expect(r.dstLevel).toBeLessThan(withSleep.dstLevel);
    expect(r.dstLevel).toBe(expectedTargetLevel(store, r));
  });

  it("あとEXPの出どころ: 個数指定も睡眠目標もない行だけ実到達点、それ以外は保存目標", () => {
    const { store, id } = makeStore();
    const view = () => store.rowsView.value.find((r) => r.id === id)!;
    const fullLevelExp = (lv: number) => calcExp(lv, lv + 1, view().expType);

    // ① 目標Lvのみ → 最小アメ投入時の実到達点。ceil の余剰EXPぶん満EXPより小さい（§4.5）
    const plain = view();
    const plainExp = plain.targetExpToNextLevel;
    expect(plainExp).toBeGreaterThan(0);
    expect(plainExp).toBeLessThan(fullLevelExp(plain.dstLevel));

    // ③ 睡眠目標あり（個数指定なし）→ 保存目標から。Lv ちょうどなので満EXP
    store.setRowSleepTargetHours(id, 1000);
    const withSleep = view();
    expect(withSleep.candyTarget).toBeUndefined();
    expect(withSleep.targetExpToNextLevel).toBe(fullLevelExp(withSleep.dstLevel));

    // ④ すべて睡眠 → 保存目標から。Lv ちょうどなので満EXP
    store.setRowSleepTarget(id, "all");
    const allSleep = view();
    expect(allSleep.candyTarget).toBeUndefined();
    expect(allSleep.targetExpToNextLevel).toBe(fullLevelExp(allSleep.dstLevel));

    // ⑤ アメ在庫＋睡眠 → 保存目標から。Lv ちょうどなので満EXP
    store.setRowSleepTarget(id, "stock");
    const stockSleep = view();
    expect(stockSleep.candyTarget).toBeUndefined();
    expect(stockSleep.targetExpToNextLevel).toBe(fullLevelExp(stockSleep.dstLevel));

    // 解除すると①へ戻り、出どころも値も戻る（睡眠操作はアメブ個数に触れない）
    store.setRowSleepTarget(id, undefined);
    expect(view().targetExpToNextLevel).toBe(plainExp);

    // ② 個数指定あり → 保存目標から。Lv内EXPが付くので満EXPより小さい
    store.onRowCandyTarget(id, "40");
    const withTarget = view();
    expect(withTarget.targetExpToNextLevel)
      .toBe(fullLevelExp(withTarget.dstLevel) - (withTarget.dstExpInLevel ?? 0));
  });

  it("あとEXPは planner の結果を待たずに確定する（表示が2段階にならない）", () => {
    const { store, id } = makeStore();
    const view = () => store.rowsView.value.find((r) => r.id === id)!;
    // planResult は debounce + Worker で後から入る。この時点では null
    expect(store.planResult.value).toBeNull();
    expect(view().targetExpToNextLevel).toBeGreaterThan(0);

    store.setRowSleepTargetHours(id, 1000);
    expect(view().targetExpToNextLevel).toBeGreaterThan(0);
    store.setRowSleepTargetHours(id, undefined);
    expect(view().targetExpToNextLevel).toBeGreaterThan(0);
  });

  it("個数指定なしの行では睡眠目標を解除しても目標Lvが動かない", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    const withSleep = { ...rowOf(store, id) };
    expect(withSleep.candyTarget).toBeUndefined();

    store.setRowSleepTargetHours(id, undefined);
    const r = rowOf(store, id);
    expect(r.candyTarget).toBeUndefined();
    expect(r.dstLevel).toBe(withSleep.dstLevel);
    expect(r.dstExpInLevel ?? 0).toBe(0);
  });

  it("累計睡眠時間を変更すると個数指定を保ったまま保存目標が追従する", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "40");
    const before = { ...rowOf(store, id) };

    store.setRowSleepHours(id, 900);
    const after = rowOf(store, id);
    expect(after.sleepHours).toBe(900);
    expect(after.candyTarget).toBe(before.candyTarget);
    expect(after.dstLevel < before.dstLevel
      || (after.dstLevel === before.dstLevel && (after.dstExpInLevel ?? 0) < (before.dstExpInLevel ?? 0))).toBe(true);
  });

  it("現在Lvを変更すると個数指定は解除されるが、睡眠目標は維持される（§10.11）", () => {
    const { store, id } = makeStore();
    // 睡眠目標を先に設定する。逆順だと setRowSleepTargetHours が candyTarget を消すため、
    // 「setSrcLevel が個数指定を消した」ことを確かめられない（素通りする）。
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "30");
    const before = rowOf(store, id);
    expect(before.candyTarget).toBe(30);
    expect(before.sleepTargetHours).toBe(1000);

    store.setSrcLevel(id, 15);
    const r = rowOf(store, id);
    expect(r.srcLevel).toBe(15);
    expect(r.candyTarget).toBeUndefined();
    // 睡眠EXPは元Lvに依存しないので、「累計1000h寝かせる」宣言は残る
    expect(r.sleepTargetHours).toBe(1000);
    // 個数指定なしの行は目標が Lv ちょうど
    expect(r.dstExpInLevel).toBeUndefined();
  });

  it("現在Lv変更は明示アメブ個数を保ち、睡眠上限を超えた分だけ縮める（§9.2）", () => {
    const makeExample = () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, {
        boxId: "src-level-explicit",
        pokedexId: 380,
        srcLevel: 64,
        dstLevelDefault: 70,
        expType: 1080,
        nature: "normal",
        sleepHours: 1000,
      });
      const id = store.rows.value[0]!.id;
      store.setBoostLevel(id, 64);
      expect(store.rowsView.value[0]!.ui.boostCandyInputMax).toBeGreaterThanOrEqual(350);
      store.onRowBoostCandy(id, "350");
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(350);
      // 睡眠目標の設定後も保存個数は残る。現在Lv変更時に新しい T' 上限を適用する。
      store.setRowSleepTargetHours(id, 2000);
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(350);
      expect(store.rowsView.value[0]!.ui.boostCandyInputMax).toBeGreaterThanOrEqual(350);
      return { store, id };
    };

    const lowered = makeExample();
    lowered.store.setSrcLevel(lowered.id, 63);
    const afterLower = rowOf(lowered.store, lowered.id);
    expect(afterLower.srcLevel).toBe(63);
    expect(afterLower.dstLevel).toBe(70);
    expect(afterLower.boostReachLevel).toBe(64);
    expect(afterLower.boostOrExpAdjustment).toBe(350);
    expect(afterLower.boostOrExpAdjustment).toBeGreaterThan(0);
    expect(afterLower.candyTarget).toBeUndefined();

    const raised = makeExample();
    raised.store.setSrcLevel(raised.id, 65);
    const after = rowOf(raised.store, raised.id);
    const inputMax = raised.store.rowsView.value[0]!.ui.boostCandyInputMax;
    expect(after.srcLevel).toBe(65);
    expect(after.dstLevel).toBe(70);
    expect(after.boostReachLevel).toBe(65);
    expect(after.boostOrExpAdjustment).toBe(Math.min(350, inputMax));
    expect(after.candyTarget).toBeUndefined();
  });

  it("アメブ目標Lvが現在Lvの行は、T' が現在Lvの中にあってもアメブを使わない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("mini");
    addBoxRow(store, {
      boxId: "boost-reach-at-src",
      pokedexId: 380,
      srcLevel: 69,
      dstLevelDefault: 70,
      expType: 1080,
      nature: "normal",
      // 2000h まで残り 100h。睡眠EXPが足りず、T' は Lv69 の途中に来る
      sleepHours: 1900,
    });
    const id = store.rows.value[0]!.id;
    const boost = () => store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    store.setBoostLevel(id, 69);
    expect(boost()).toBe(0);

    store.setRowSleepTargetHours(id, 2000);
    expect(rowOf(store, id).boostReachLevel).toBe(69);
    expect(boost()).toBe(0);

    // 個数指定の行（頭打ちの点は Lv70 から睡眠EXPを戻した T'max）も同じ
    store.onRowCandyTarget(id, "50");
    expect(rowOf(store, id).candyTarget).toBe(50);
    expect(boost()).toBe(0);
  });

  describe("アメブ目標Lvの上限より上へ上げようとすると、T' までのアメブ個数の最大を入れる", () => {
    it("T' が現在Lvの途中: 現在Lv（アメブ0本）から、T' の端数まで全部アメブへ一発で戻せる", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      // 2000h まで残り 10h。T' は Lv40 の途中に来る
      addBoxRow(store, { boxId: "fill-in-src", pokedexId: 25, srcLevel: 40, dstLevelDefault: 41, expType: 600, nature: "normal", sleepHours: 1990 });
      const id = store.rows.value[0]!.id;
      const ui = () => store.rowsView.value.find((row) => row.id === id)!.ui;
      store.setRowSleepTargetHours(id, 2000);
      // 既定のアメブ目標Lv（=目標Lv）では T' まで全部アメブ。これ以上は入らないので上へは押せない
      const allBoost = ui().boostCandyInput;
      expect(allBoost).toBeGreaterThan(0);
      expect(ui().boostReachLevelMax).toBe(40);
      expect(ui().boostFillToCapAvailable).toBe(false);

      store.setBoostLevel(id, 40);
      expect(ui().boostCandyInput).toBe(0);
      expect(ui().boostFillToCapAvailable).toBe(true);

      store.fillBoostCandyToCap(id);
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(allBoost);
      expect(ui().boostCandyInput).toBe(allBoost);
      expect(ui().boostReachLevel).toBe(40);
      expect(ui().boostFillToCapAvailable).toBe(false);

      // 元に戻すは1回で、アメブ0本へ戻る
      store.undo();
      expect(ui().boostCandyInput).toBe(0);
    });

    it("T' のLvを選ぶとそのLvちょうどまでアメブ、上限より上でもう一度押すと T' の端数までアメブ", () => {
      const measure = (sleepHours: number) => {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        addBoxRow(store, { boxId: `fill-two-step-${sleepHours}`, pokedexId: 380, srcLevel: 68, dstLevelDefault: 70, expType: 1080, nature: "normal", sleepHours });
        const id = store.rows.value[0]!.id;
        store.setRowSleepTargetHours(id, 2000);
        store.setBoostLevel(id, 69);
        return { store, id, ui: () => store.rowsView.value.find((row) => row.id === id)!.ui };
      };
      // 対照: 睡眠EXP 0（T' = Lv70）。アメブは Lv69 ちょうどまで、その先は通常アメ
      const noSleep = measure(2000);
      const boostToLv69 = noSleep.ui().boostCandyInput;
      expect(boostToLv69).toBeGreaterThan(0);

      // 睡眠1時間ぶんで T' が Lv69 の途中へ下がっても、Lv69 を丸ごとアメブにしない
      const { store, id, ui } = measure(1999);
      expect(ui().boostReachLevelMax).toBe(69);
      expect(ui().boostCandyInput).toBe(boostToLv69);
      expect(ui().boostFillToCapAvailable).toBe(true);

      store.fillBoostCandyToCap(id);
      expect(ui().boostCandyInput).toBe(ui().boostCandyInputMax);
      expect(ui().boostCandyInput).toBeGreaterThan(boostToLv69);
      expect(ui().boostFillToCapAvailable).toBe(false);
    });

    it("アメ在庫＋睡眠: 使うアメ数まで入れる", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("full");
        addBoxRow(store, { boxId: "fill-stock", pokedexId: 25, srcLevel: 10, dstLevelDefault: 11, expType: 600, nature: "normal" });
        const id = store.rows.value[0]!.id;
        const ui = () => store.rowsView.value.find((row) => row.id === id)!.ui;
        // 在庫1個では Lv10 の途中までしか届かない
        store.updateSpeciesCandy(25, 1);
        store.setRowSleepTarget(id, "stock");
        store.setBoostLevel(id, 10);
        expect(ui().boostCandyInput).toBe(0);
        expect(ui().boostFillToCapAvailable).toBe(true);

        store.fillBoostCandyToCap(id);
        expect(ui().boostCandyInput).toBe(1);
        expect(ui().boostFillToCapAvailable).toBe(false);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("個数指定の行は個数指定の内側まで。個数指定は書き換えない", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("mini");
      addBoxRow(store, { boxId: "fill-candy-target", pokedexId: 380, srcLevel: 69, dstLevelDefault: 70, expType: 1080, nature: "normal", sleepHours: 1900 });
      const id = store.rows.value[0]!.id;
      const ui = () => store.rowsView.value.find((row) => row.id === id)!.ui;
      store.setBoostLevel(id, 69);
      store.setRowSleepTargetHours(id, 2000);
      store.onRowCandyTarget(id, "50");
      expect(ui().boostCandyInput).toBe(0);
      // 前提: 個数欄の上限は個数指定より大きい（個数欄へ手で上限を打つと個数指定が引き上がる）
      expect(ui().boostCandyInputMax).toBeGreaterThan(50);

      store.fillBoostCandyToCap(id);
      expect(rowOf(store, id).candyTarget).toBe(50);
      expect(ui().boostCandyInput).toBe(50);
    });

    it("睡眠目標の無い行では何もしない（上限は Lv70 で、その先が無い）", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "fill-no-sleep", pokedexId: 25, srcLevel: 40, dstLevelDefault: 50, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      const ui = () => store.rowsView.value.find((row) => row.id === id)!.ui;
      store.setBoostLevel(id, 45);
      const before = JSON.stringify(rowOf(store, id));
      expect(ui().boostFillToCapAvailable).toBe(false);
      store.fillBoostCandyToCap(id);
      expect(JSON.stringify(rowOf(store, id))).toBe(before);
    });
  });

  it("ボックス同期は元Lvが変わらなければ個数指定・睡眠目標を維持し、dstLevel も戻さない", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 45);
    store.onRowCandyTarget(id, "30");
    const beforeDst = rowOf(store, id).dstLevel;

    // 同じ元Lvで再同期
    addBoxRow(store, { boxId: "box-1", pokedexId: 25, srcLevel: 10, dstLevelDefault: 60, expType: 600, nature: "normal" });
    const r = rowOf(store, id);
    expect(r.candyTarget).toBe(30);
    expect(r.dstLevel).toBe(beforeDst);
  });

  it("ボックス同期で元Lvが変わると個数指定は解除されるが、睡眠目標は維持される（§10.11）", () => {
    const { store, id } = makeStore();
    // 睡眠目標が先。逆順だと setRowSleepTargetHours が candyTarget を消してしまう
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "30");
    const before = rowOf(store, id);
    expect(before.candyTarget).toBe(30);
    expect(before.sleepTargetHours).toBe(1000);

    addBoxRow(store, { boxId: "box-1", pokedexId: 25, srcLevel: 20, dstLevelDefault: 60, expType: 600, nature: "normal" });
    const r = rowOf(store, id);
    expect(r.srcLevel).toBe(20);
    expect(r.candyTarget).toBeUndefined();
    expect(r.sleepTargetHours).toBe(1000);
  });

  it("ボックス同期で元Lvが変わっても明示アメブ個数を保つ（§9.2）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.onRowBoostCandy(id, "10");
    const before = rowOf(store, id);
    expect(before.boostOrExpAdjustment).toBe(10);

    addBoxRow(store, {
      boxId: "box-1",
      pokedexId: 25,
      srcLevel: 20,
      dstLevelDefault: 60,
      expType: 600,
      nature: "normal",
    });

    expect(rowOf(store, id)).toMatchObject({
      srcLevel: 20,
      dstLevel: 60,
      boostOrExpAdjustment: 10,
      candyTarget: undefined,
    });
  });

  it("個数指定 → アメブ変更を往復しても値が振動しない", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    store.onRowBoostCandy(id, "10");
    const first = { ...rowOf(store, id) };

    store.onRowBoostCandy(id, "10");
    store.onRowBoostCandy(id, "10");
    const stable = rowOf(store, id);
    expect(stable.dstLevel).toBe(first.dstLevel);
    expect(stable.candyTarget).toBe(first.candyTarget);
    expect(stable.boostOrExpAdjustment).toBe(first.boostOrExpAdjustment);
  });

  it("目標到達に必要な数をそのまま個数指定に入れて外しても、目標Lv・アメブ個数が変わらない", () => {
    const { store, id } = makeStore();
    const before = { ...rowOf(store, id) };
    // 「目標まで」行と同じ必要総アメ数
    const toNext = calcExp(before.srcLevel, before.srcLevel + 1, before.expType);
    const needed = minCandyForTarget({
      srcLevel: before.srcLevel,
      expGot: before.expRemaining > 0 ? Math.max(0, toNext - before.expRemaining) : 0,
      targetLevel: before.dstLevel,
      boostCandy: store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput,
      expType: before.expType,
      nature: before.nature,
      boostKind: store.boostKind.value,
    });

    store.onRowCandyTarget(id, String(needed));
    const withTarget = rowOf(store, id);
    expect(withTarget.candyTarget).toBe(needed);
    expect(withTarget.dstLevel).toBe(before.dstLevel);
    expect(withTarget.boostOrExpAdjustment).toBe(before.boostOrExpAdjustment);

    store.onRowCandyTarget(id, "");
    const cleared = rowOf(store, id);
    expect(cleared.candyTarget).toBeUndefined();
    expect(cleared.dstLevel).toBe(before.dstLevel);
    expect(cleared.boostOrExpAdjustment).toBe(before.boostOrExpAdjustment);
  });

  it("明示アメブ149で個数指定を消すとLvちょうどになり、undo 1回で戻る", () => {
    const { store, id } = makeCandyTargetClearStore(149);
    const beforeClear = { ...rowOf(store, id) };
    expect(beforeClear).toMatchObject({
      dstLevel: 38,
      dstExpInLevel: 575,
      boostOrExpAdjustment: 149,
      candyTarget: 400,
    });

    store.onRowCandyTarget(id, "");

    expect(rowOf(store, id)).toMatchObject({
      dstLevel: 38,
      dstExpInLevel: 0,
      boostOrExpAdjustment: 149,
      candyTarget: undefined,
    });
    store.undo();
    expect(rowOf(store, id)).toEqual(beforeClear);
  });

  it("明示アメブ0で個数指定を消しても目標Lvは保ち、Lv内EXPを0にする", () => {
    const { store, id } = makeCandyTargetClearStore(0);
    const beforeClear = { ...rowOf(store, id) };
    expect(beforeClear.candyTarget).toBe(400);
    expect(beforeClear.boostOrExpAdjustment).toBe(0);

    store.onRowCandyTarget(id, "");

    expect(rowOf(store, id)).toMatchObject({
      dstLevel: beforeClear.dstLevel,
      dstExpInLevel: 0,
      boostOrExpAdjustment: 0,
      candyTarget: undefined,
    });
  });

  it("明示アメブだけで保存目標を超える場合は到達点までラチェットする", () => {
    const { store, id } = makeCandyTargetClearStore(149, 149);
    const beforeClear = { ...rowOf(store, id) };
    expect(beforeClear.dstLevel).toBe(30);
    expect(beforeClear.dstExpInLevel).toBe(648);

    store.onRowCandyTarget(id, "");

    expect(rowOf(store, id)).toMatchObject({
      dstLevel: 30,
      // n = m = 149 reaches Lv30 + 648 EXP, so the ratchet restores that point.
      dstExpInLevel: 648,
      boostOrExpAdjustment: 149,
      candyTarget: undefined,
    });
  });

  it("個数指定の確定値だけを受け取る（入力途中の桁でアメブ個数を潰さない）", () => {
    const { store, id } = makeStore();
    const before = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    expect(before).toBeGreaterThan(1);

    // UI は Enter / フォーカスアウトで確定してから onRowCandyTarget を呼ぶ。
    // 仮に途中の桁が渡ってもアメブは内数クランプされるが、確定値で呼び直せば復元する。
    store.onRowCandyTarget(id, "1");
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBeLessThanOrEqual(1);

    store.onRowCandyTarget(id, "");
    store.onRowCandyTarget(id, String(before));
    expect(rowOf(store, id).candyTarget).toBe(before);
  });

  it("個数指定を下げると明示アメブ個数だけを内数へクランプし、目標Lv意図は保存する", () => {
    const { store, id } = makeStore();
    store.setBoostLevel(id, 25);
    store.onRowBoostCandy(id, "50");
    const before = rowOf(store, id);
    expect(before.boostReachLevel).toBe(25);

    store.onRowCandyTarget(id, "5");
    const after = rowOf(store, id);
    expect(after.candyTarget).toBe(5);
    expect(after.boostOrExpAdjustment).toBe(5);
    expect(after.boostReachLevel).toBe(25);
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostReachLevel).toBeLessThan(25);
  });

  it("睡眠行で個数指定を入力すると目標がアメ到達点＋睡眠EXPへ動く", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "40");
    const withSleep = { ...rowOf(store, id) };

    const { store: noSleepStore, id: noSleepId } = makeStore();
    noSleepStore.onRowCandyTarget(noSleepId, "40");
    const withoutSleep = rowOf(noSleepStore, noSleepId);

    expect(withSleep.candyTarget).toBe(40);
    expect(withSleep.dstLevel > withoutSleep.dstLevel
      || (withSleep.dstLevel === withoutSleep.dstLevel
        && (withSleep.dstExpInLevel ?? 0) > (withoutSleep.dstExpInLevel ?? 0))).toBe(true);
  });

  it("睡眠目標ありでも個数指定後のアメブ個数を反復せず直接入力できる", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("500");
    addBoxRow(store, {
      boxId: "latias-sleep-candy",
      title: "70ラティアス",
      pokedexId: 380,
      pokemonType: "Dragon",
      srcLevel: 61,
      dstLevelDefault: 70,
      expRemaining: 3164,
      sleepHours: 1387,
      expType: 1080,
      nature: "normal",
    });
    const id = store.rows.value[0]!.id;

    store.setRowSleepTargetHours(id, 2000);
    store.onRowCandyTarget(id, "50");
    expect(rowOf(store, id).candyTarget).toBe(50);
    expect(store.rowsView.value[0]!.ui.boostCandyInputMax).toBeGreaterThanOrEqual(50);

    store.onRowBoostCandy(id, "50");
    const afterBoost = rowOf(store, id);
    expect(afterBoost.boostOrExpAdjustment).toBe(50);
    expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(50);
  });

  it("個数指定ありで性格を変えると最終目標が追従する", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const before = { ...rowOf(store, id) };

    store.setNature(id, "up");
    const after = rowOf(store, id);
    // 同じ40個でも性格補正でEXPが増えるので、到達点＝目標が先へ進む
    expect(after.candyTarget).toBe(40);
    expect(after.dstLevel > before.dstLevel
      || (after.dstLevel === before.dstLevel && (after.dstExpInLevel ?? 0) > (before.dstExpInLevel ?? 0))).toBe(true);
  });

  const natureRelevantState = (row: CalcRow) => ({
    dstLevel: row.dstLevel,
    dstExpInLevel: row.dstExpInLevel,
    candyTarget: row.candyTarget,
    boostOrExpAdjustment: row.boostOrExpAdjustment,
    boostReachLevel: row.boostReachLevel,
    sleepTargetHours: row.sleepTargetHours,
  });

  function expectNatureRoundTrip(store: CalcStore, id: string) {
    const initial = natureRelevantState(rowOf(store, id));
    for (const sequence of [
      ["up", "down", "normal"],
      ["down", "up", "normal"],
    ] as const) {
      for (const nature of sequence) store.setNature(id, nature);
      expect(natureRelevantState(rowOf(store, id))).toEqual(initial);
    }
  }

  it("EXP性格補正を ▲▲ ⇄ ▼▼ ⇄ - と往復しても導出モードの保存値を完全に復元する", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setRowSleepTargetHours(id, 200);
    const before = rowOf(store, id);
    expect(before.candyTarget).toBeUndefined();
    expect(before.boostOrExpAdjustment).toBeUndefined();

    expectNatureRoundTrip(store, id);
  });

  it("EXP性格補正を ▲▲ ⇄ ▼▼ ⇄ - と往復しても個数指定があるときの保存値を完全に復元する", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setRowSleepTargetHours(id, 200);
    store.onRowCandyTarget(id, "200");
    expect(rowOf(store, id).candyTarget).toBe(200);

    expectNatureRoundTrip(store, id);
  });

  it("EXP性格補正を ▲▲ ⇄ ▼▼ ⇄ - と往復しても、目標全体を賄うアメブ個数行を完全に復元する", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 20);
    store.onRowBoostCandy(id, "100");
    const before = rowOf(store, id);
    expect(before.candyTarget).toBeUndefined();
    expect(before.boostOrExpAdjustment).toBe(100);
    // 明示アメブ100個の到達点が保存目標そのものになる構成。
    const reached = targetFromCandy({
      srcLevel: before.srcLevel,
      expGot: 0,
      candyTarget: 100,
      boostCandy: 100,
      expType: before.expType,
      nature: before.nature,
      boostKind: store.boostKind.value,
    });
    expect([before.dstLevel, before.dstExpInLevel ?? 0]).toEqual([reached.level, reached.expInLevel]);

    expectNatureRoundTrip(store, id);
  });

  it("アメブ個数が目標の一部しか賄わない行は、性格を変えても目標を動かさない", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 40);
    store.onRowBoostCandy(id, "100");
    const before = rowOf(store, id);
    expect(before.boostOrExpAdjustment).toBe(100);
    const targetBefore = [before.dstLevel, before.dstExpInLevel];

    store.setNature(id, "up");
    expect([rowOf(store, id).dstLevel, rowOf(store, id).dstExpInLevel]).toEqual(targetBefore);
  });

  it("性格を変えても個数指定・アメブ個数・睡眠目標・アメブ目標Lvを残す", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setRowSleepTargetHours(id, 200);
    store.setBoostLevel(id, 30);
    store.onRowBoostCandy(id, "50");
    store.onRowCandyTarget(id, "200");
    const before = rowOf(store, id);
    const preserved = {
      candyTarget: before.candyTarget,
      boostOrExpAdjustment: before.boostOrExpAdjustment,
      sleepTargetHours: before.sleepTargetHours,
      boostReachLevel: before.boostReachLevel,
    };
    expect(Object.values(preserved).every((value) => value !== undefined)).toBe(true);

    store.setNature(id, "down");
    expect(rowOf(store, id)).toMatchObject(preserved);
  });

  it("導出モードの性格変更は新しい必要数でアメブ枠を割り当て直す", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const normalNeed = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    expect(normalNeed).toBeGreaterThan(0);
    store.onBoostCandyRemainingInput(String(normalNeed));
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();

    store.setNature(id, "down");
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(normalNeed);
  });

  it("性格変更は連続2回なら undo も2回に分かれる", () => {
    const { store, id } = makeStore();
    store.setNature(id, "up");
    store.setNature(id, "down");
    expect(rowOf(store, id).nature).toBe("down");

    store.undo();
    expect(rowOf(store, id).nature).toBe("up");
    store.undo();
    expect(rowOf(store, id).nature).toBe("normal");
  });

  it("個数指定ありでアメブ種別を変えても目標と保存値が乖離しない", () => {
    const { store, id } = makeStore();
    // スロット未保存だと setSlotBoostKind が空スロット作成で早期 return するため、先に確定させる
    store.setSlotBoostKind("full");
    store.onRowCandyTarget(id, "40");

    store.setSlotBoostKind("none");
    const none = rowOf(store, id);
    expect(none.candyTarget).toBe(40);
    expect(none.dstLevel).toBe(expectedTargetLevel(store, none));

    store.setSlotBoostKind("full");
    const full = rowOf(store, id);
    expect(full.candyTarget).toBe(40);
    expect(full.dstLevel).toBe(expectedTargetLevel(store, full));
    // アメブが使えるぶん同じ40個でも先へ届く
    expect(full.dstLevel).toBeGreaterThanOrEqual(none.dstLevel);
  });

  it("個数指定ありでアメブ上限を変えても保存状態を書き換えない", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");

    const before = { ...rowOf(store, id) };
    const uiBefore = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    store.onBoostCandyRemainingInput("5");
    const limited = rowOf(store, id);
    expect(limited).toEqual(before);

    // 表示個数も動かない。上限を下げて変わるのは「超過しているか」だけ
    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(ui.boostCandyInput).toBe(uiBefore);
    expect(ui.boostQuotaViolation).not.toBeNull();
  });

  it("元Lvが同じボックス同期であとEXPが変わると目標が追従する", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "40");
    const before = { ...rowOf(store, id) };

    // あとEXPを小さくする＝現在Lv内で既に多く稼いでいる → 同じ40個でも先へ届く
    addBoxRow(store, { boxId: "box-1", pokedexId: 25, srcLevel: 10, expRemaining: 1, expType: 600, nature: "normal" });
    const after = rowOf(store, id);
    expect(after.candyTarget).toBe(40);
    expect(after.dstLevel).toBe(expectedTargetLevel(store, after));
    expect(after.dstLevel > before.dstLevel
      || (after.dstLevel === before.dstLevel && (after.dstExpInLevel ?? 0) > (before.dstExpInLevel ?? 0))).toBe(true);
  });

  it("睡眠設定中のボックス同期で累計睡眠時間が変わっても、個数指定なしの目標Lvは動かない", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    const before = { ...rowOf(store, id) };

    addBoxRow(store, { boxId: "box-1", pokedexId: 25, srcLevel: 10, sleepHours: 900, expType: 600, nature: "normal" });
    const after = rowOf(store, id);
    expect(after.sleepHours).toBe(900);
    expect(after.dstLevel).toBe(before.dstLevel);
    expect(after.dstExpInLevel ?? 0).toBe(before.dstExpInLevel ?? 0);
    expect(after.candyTarget).toBeUndefined();
  });

  it("グローバル睡眠設定を変えても行データは書き換わらない", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 60);
    store.setRowSleepTargetHours(id, 200);
    const before = { ...rowOf(store, id) };

    store.updateSleepSettings({ sleepExpBonusCount: 5 });
    const after = rowOf(store, id);
    expect(after).toEqual(before);
  });

  it("睡眠行で性格やあとEXPを変えても、個数指定が空なら目標Lvは動かない", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    const base = { ...rowOf(store, id) };

    store.setNature(id, "up");
    const afterNature = rowOf(store, id);
    expect(afterNature.candyTarget).toBeUndefined();
    expect(afterNature.dstLevel).toBe(base.dstLevel);

    store.onRowExpRemaining(id, "1");
    const afterExp = rowOf(store, id);
    expect(afterExp.candyTarget).toBeUndefined();
    expect(afterExp.dstLevel).toBe(base.dstLevel);
  });

  /**
   * §11.1 の再現条件を作る（元Lv50 / 目標Lv65 / full / 睡眠1000h）。
   *
   * **アメブ目標Lvを明示的に戻すのが要点。** `setSrcLevel` は boostReachLevel を元Lvまで
   * 切り下げるため、そのままだと導出アメブが 0 になり「同値を打ち直すと目標Lvが跳ぶ」という
   * 症状そのものを再現できない（0 を打ち直しているだけのテストになる）。
   * 目標Lv65 なら睡眠1000h でも T' が Lv60 に残るので、アメブ入力が頭打ちにならない。
   */
  function makeSleepRowWithBoostIntent() {
    const { store, id } = makeStore();
    store.updateSleepSettings({
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: false, afterFullMoon: false },
    });
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 65);
    store.setBoostLevel(id, 60);
    store.setRowSleepTargetHours(id, 1000);
    return { store, id };
  }

  it("睡眠1000hの行で導出値を同値入力しても個数指定を立てず、目標を動かさない（§11.1）", () => {
    const { store, id } = makeSleepRowWithBoostIntent();
    const before = { ...rowOf(store, id) };
    const effective = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    // 導出値が 0 だと同値入力が空打ちと変わらず、§11.1 を検出できない。
    expect(effective).toBeGreaterThan(0);

    store.onRowBoostCandy(id, String(effective));
    const after = rowOf(store, id);
    expect(after.candyTarget).toBeUndefined();
    expect(after.dstLevel).toBe(before.dstLevel);
    expect(after.dstExpInLevel ?? 0).toBe(before.dstExpInLevel ?? 0);
  });

  it("アメブ目標Lvを睡眠上限内で下げても最終目標を押し上げない（§11.1）", () => {
    const { store, id } = makeSleepRowWithBoostIntent();
    const before = { ...rowOf(store, id) };
    expect(before.boostReachLevel).toBe(60);

    store.setBoostLevel(id, 58);
    const after = rowOf(store, id);
    expect(after.boostReachLevel).toBe(58);
    expect(after.dstLevel).toBe(before.dstLevel);
    expect(after.dstExpInLevel ?? 0).toBe(before.dstExpInLevel ?? 0);
    expect(after.candyTarget).toBeUndefined();
  });

  it("睡眠EXPだけで目標に届く行はアメブ個数の入力を受け付けず、解除で導出値が戻る", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 55);
    store.setBoostLevel(id, 55);
    const derivedBefore = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    expect(derivedBefore).toBeGreaterThan(0);

    store.setRowSleepTargetHours(id, 2000);
    const capped = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(capped.boostSleepCapped).toBe(true);
    expect(capped.boostInputDisabled).toBe(true);
    expect(capped.boostCandyInputMax).toBe(0);

    // 上限0の欄で入力を受け取ると「明示的に0個」が確定し、睡眠を解除しても戻らなくなる。
    store.onRowBoostCandy(id, "500");
    store.onRowBoostCandy(id, "");
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();

    store.setRowSleepTargetHours(id, undefined);
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(derivedBefore);
  });

  it("アメブなしでは個数を入力しても明示的な0を保存しない", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("none");

    store.onRowBoostCandy(id, "500");
    store.onRowBoostCandy(id, "");

    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
  });

  it("Lv70では個数を入力しても明示的な0を保存しない", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, MAX_LEVEL);
    store.setSrcLevel(id, MAX_LEVEL);
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInputMax).toBe(0);

    store.onRowBoostCandy(id, "500");
    store.onRowBoostCandy(id, "");

    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
  });

  it("アメブ個数を空白で確定すると行のリセットと同じく自動計算へ戻り、undo 1回で入力値へ戻る（§9.3）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const derived = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    expect(derived).toBeGreaterThan(1);
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();

    addBoxRow(store, { boxId: "untouched-row", pokedexId: 26, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const untouchedId = store.rows.value[1]!.id;
    const untouchedInput = store.rowsView.value.find((row) => row.id === untouchedId)!.ui.boostCandyInput;
    expect(rowOf(store, untouchedId).boostOrExpAdjustment).toBeUndefined();

    store.onRowBoostCandy(id, "1", { standaloneUndo: true });
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(1);

    store.onRowBoostCandy(id, "");
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(derived);
    expect(rowOf(store, untouchedId).boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value.find((row) => row.id === untouchedId)!.ui.boostCandyInput).toBe(untouchedInput);

    store.undo();
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(1);
  });

  it("boostCandyAfterReset は空白確定（リセット）後の実効アメブ個数と一致する（枠に収まる行・足りない行）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const view = () => store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;
    const derived = view();
    expect(derived).toBeGreaterThan(2);

    // 枠に収まる: 自動計算の値
    store.onRowBoostCandy(id, "1");
    expect(store.boostCandyAfterReset(id)).toBe(derived);
    store.onRowBoostCandy(id, "");
    expect(view()).toBe(derived);

    // 枠が足りない: 残枠が確定する
    store.boostCandyRemaining.value = derived - 2;
    store.onRowBoostCandy(id, "1");
    expect(store.boostCandyAfterReset(id)).toBe(derived - 2);
    store.onRowBoostCandy(id, "");
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(derived - 2);
    expect(view()).toBe(derived - 2);
  });

  it("在庫0の stock 行も空白確定は行のリセットと同じ（§9.3）", () => {
    const make = () => {
      const { store, id } = makeStore();
      store.setSlotBoostKind("full");
      store.updateSpeciesCandy(25, 0);
      store.setRowSleepTarget(id, "stock");
      store.onRowBoostCandy(id, "0");
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(0);
      return { store, id };
    };
    const blank = make();
    blank.store.onRowBoostCandy(blank.id, "");
    const reset = make();
    reset.store.resetRowBoostCandy(reset.id);
    expect({ ...rowOf(blank.store, blank.id), id: "" }).toEqual({ ...rowOf(reset.store, reset.id), id: "" });
    expect(rowOf(blank.store, blank.id).boostOrExpAdjustment).not.toBe(0);
  });

  it("上限が1以上ならアメブ個数を保存し、超過分は上限へクランプする", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    const inputMax = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInputMax;
    expect(inputMax).toBeGreaterThan(0);

    store.onRowBoostCandy(id, "1");
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(1);

    store.onRowBoostCandy(id, String(inputMax + 100));
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(inputMax);
  });

  it("睡眠EXPだけで目標に届く行はアメブ目標Lvの操作を受け付けず、保存された意図が残る", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 55);
    store.setBoostLevel(id, 55);
    const derivedBefore = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput;

    store.setRowSleepTargetHours(id, 1000);
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostInputDisabled).toBe(true);

    // T' でクランプして保存すると、選んでいない Lv50 が意図として残る（§11.4-B と同型）。
    store.setBoostLevel(id, 54);
    expect(rowOf(store, id).boostReachLevel).toBe(55);
    // 頭打ちの案内は保存値を見て出すので、操作しても消えない。
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostSleepCapped).toBe(true);

    store.setRowSleepTargetHours(id, undefined);
    expect(rowOf(store, id).boostReachLevel).toBe(55);
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(derivedBefore);
  });

  it("押し下げられた範囲だけが動かせず、T' 以下のアメブ目標Lvは上げ下げできる", () => {
    const { store, id } = makeStore();
    store.updateSleepSettings({
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: false, afterFullMoon: false },
    });
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 65);
    store.setBoostLevel(id, 65);
    store.setRowSleepTargetHours(id, 1000);

    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    // アメブ区間は残っているので入力欄は生きている。押し下げの案内だけ出す。
    expect(ui.boostSleepCapped).toBe(true);
    expect(ui.boostInputDisabled).toBe(false);
    expect(ui.boostReachLevelMax).toBe(60);

    // 睡眠EXPが賄う範囲（T'=Lv60 超）は受け取らない。クランプすると 65 の意図が 60 に化ける。
    store.setBoostLevel(id, 63);
    expect(rowOf(store, id).boostReachLevel).toBe(65);

    // T' 以下は睡眠なしと同じく自由に動かせる。
    store.setBoostLevel(id, 58);
    expect(rowOf(store, id).boostReachLevel).toBe(58);
    store.setBoostLevel(id, 60);
    expect(rowOf(store, id).boostReachLevel).toBe(60);
  });

  it("押し下げられた行でも T' へ届く範囲ならアメブ個数を入力できる", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 65);
    store.setBoostLevel(id, 65);
    store.setRowSleepTargetHours(id, 1000);
    const inputMax = store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInputMax;
    expect(inputMax).toBeGreaterThan(0);

    // 上限超は上限へクランプする。
    // かつては捨てていた（§11.11）が、拒否された入力は導出値（多くは0）で再描画されるため、
    // ユーザーには「大きい数を入れたら0になった」としか見えなかった。
    store.onRowBoostCandy(id, String(inputMax + 100));
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(inputMax);

    store.onRowBoostCandy(id, String(inputMax));
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(inputMax);
  });

  it("睡眠があっても頭打ちでなければアメブ個数・目標Lvを操作できる（対照）", () => {
    const { store, id } = makeSleepRowWithBoostIntent();
    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(ui.boostSleepCapped).toBe(false);
    expect(ui.boostCandyInputMax).toBeGreaterThan(0);

    store.onRowBoostCandy(id, "120");
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(120);

    store.setBoostLevel(id, 57);
    expect(rowOf(store, id).boostReachLevel).toBe(57);
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
  });

  /** 睡眠2000h・元Lv28・目標Lv70 の行。アメブの上限（T'）が目標Lvより手前へ下がる。 */
  function makeSleepCappedRows(count: number) {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    for (let n = 1; n <= count; n++) {
      addBoxRow(store, { boxId: `cap-${n}`, pokedexId: 24 + n, srcLevel: 28, dstLevelDefault: 70, expType: 600, nature: "normal" });
    }
    for (const rowId of store.rows.value.map((row) => row.id)) {
      store.setRowSleepTargetHours(rowId, 2000);
    }
    return store;
  }

  it("上限に余裕があるアメブ目標Lvには睡眠の頭打ち案内を出さない（2026-07-29）", () => {
    const store = makeSleepCappedRows(3);
    // ミニブは枠が 350 しかないので、下位の行はアメブ目標Lvが元Lvまで下がる
    store.setSlotBoostKind("mini");

    const last = store.rowsView.value[2]!;
    expect(last.ui.boostReachLevel).toBe(28);
    // まだ 30Lv 以上ぶん上げられる。ここで「目標Lvを上げるか睡眠目標を解除してください」を
    // 出すと、操作できるのにできないと読ませることになる
    expect(last.ui.boostReachLevelMax).toBeGreaterThan(40);
    expect(last.ui.boostCapActive).toBe(false);
    expect(last.ui.boostSleepCapped).toBe(false);
    // 保存値も元Lvへ戻っている（案内が出るのは「古い目標Lvが残っているから」ではない）
    expect(store.rows.value[2]!.boostReachLevel).toBe(28);
  });

  it("アメブ目標Lvが睡眠の上限へ届いた時点で案内を出す（対照）", () => {
    const store = makeSleepCappedRows(1);
    const id = store.rows.value[0]!.id;
    const max = store.rowsView.value[0]!.ui.boostReachLevelMax;
    expect(max).toBeLessThan(MAX_LEVEL);

    store.setBoostLevel(id, max - 1);
    expect(store.rowsView.value[0]!.ui.boostCapActive).toBe(false);

    store.setBoostLevel(id, max);
    expect(store.rowsView.value[0]!.ui.boostCapActive).toBe(true);
    // 上限ちょうどは押し下げられていないので破線は出ない（案内だけ出す）
    expect(store.rowsView.value[0]!.ui.boostSleepCapped).toBe(false);
  });

  it("押し下げられている行は破線と案内が同時に出る（案内 ⊇ 破線）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 65);
    store.setBoostLevel(id, 65);
    store.setRowSleepTargetHours(id, 1000);

    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(ui.boostSleepCapped).toBe(true);
    // 表示値は上限へクランプされるので、押し下げ行は必ず案内側にも入る
    expect(ui.boostReachLevel).toBe(ui.boostReachLevelMax);
    expect(ui.boostCapActive).toBe(true);
  });

  it("睡眠EXPだけで目標に届く行も案内を出す（アメブ区間が消えた行）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 60);
    store.setSrcLevel(id, 50);
    store.setDstLevel(id, 55);
    store.setBoostLevel(id, 55);
    store.setRowSleepTargetHours(id, 2000);

    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    expect(ui.boostInputDisabled).toBe(true);
    expect(ui.boostCapActive).toBe(true);
  });

  it("睡眠目標がある行は、アメブ目標Lvが目標Lvのままなら T' の端数までアメブが賄う（2026-09-26。勝手に通常アメを増やさない）", async () => {
    const previousWorker = globalThis.Worker;
    const requests: Array<Record<string, unknown>> = [];
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(message: unknown) { requests.push(message as Record<string, unknown>); }
      terminate() {}
    }
    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true });
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "sleep-mix", pokedexId: 381, srcLevel: 50, dstLevelDefault: 70, expType: 1080, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.setRowSleepTargetHours(id, 2000);
      await new Promise((resolve) => setTimeout(resolve, 30));

      // アメが担当する終端 T' は Lv の途中（端数EXP付き）。アメブ目標Lv（意図）は目標Lvのままで T' を超えるので、
      // 端数までアメブが賄う（「目標までアメブ」が「T' までアメブ」になるだけ）。導出値は入力欄の上限（端数込み）と同じ。
      // **睡眠がある行では「アメブ1個 → 通常アメ1個」置換はしない**（2026-07-30）
      const ui = store.rowsView.value[0]!.ui;
      expect(ui.boostReachLevelMax).toBeLessThan(MAX_LEVEL);
      expect(ui.boostCandyInput).toBeGreaterThan(
        calcExpAndCandy({
          srcLevel: 50, dstLevel: ui.boostReachLevelMax, dstExpInLevel: 0,
          expType: 1080, nature: "normal", boost: "full", expGot: 0,
        }).candy,
      );
      expect(ui.boostCandyInput).toBe(ui.boostCandyInputMax);

      // 前のテストで破棄待ちだったストアのtimerがFakeWorkerへ到達しても、このストアの入力だけを見る。
      const ownRequests = requests.filter((message) => {
        const list = (message.input as LevelPlannerInput).pokemonList;
        return list.length === 1 && list[0]!.pokemonId === id;
      });
      const request = ownRequests[ownRequests.length - 1]!;
      const result = solveLevelPlan(request.input as LevelPlannerInput);
      // 実配分の内訳は UI の導出値と一致する。通常アメは混ざらない
      const line = result.pokemonResults[0]!.targetLine;
      expect(line.boostedCandyUnits).toBe(ui.boostCandyInput);
      expect(line.nonBoostCandyUnits).toBe(0);
    } finally {
      Object.defineProperty(globalThis, "Worker", { value: previousWorker, configurable: true, writable: true });
    }
  });

  it("アメブ目標Lvを担当範囲より下げた行は、その先を通常アメで続ける（対照）", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    addBoxRow(store, { boxId: "sleep-partial", pokedexId: 381, srcLevel: 50, dstLevelDefault: 70, expType: 1080, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTargetHours(id, 2000);
    const capLevel = store.rowsView.value[0]!.ui.boostReachLevelMax;

    // 上限より下を選んだのはユーザーの意図なので、端数まで賄わせてはいけない
    store.setBoostLevel(id, capLevel - 3);
    const ui = store.rowsView.value[0]!.ui;
    expect(ui.boostReachLevel).toBe(capLevel - 3);
    expect(ui.boostCandyInput).toBe(
      calcExpAndCandy({
        srcLevel: 50, dstLevel: capLevel - 3, dstExpInLevel: 0,
        expType: 1080, nature: "normal", boost: "full", expGot: 0,
      }).candy,
    );
    expect(ui.boostCandyInput).toBeLessThan(ui.boostCandyInputMax);
  });

  describe("勝手に通常アメを増やさない・減らすときは通常アメから", () => {
    /** アメが担当する終端 T'（目標から睡眠EXPを戻した点）。 */
    const candyEnd = (store: CalcStore, row: CalcRow) => {
      const sleepExp = row.sleepTargetHours === undefined ? 0 : store.rowSleepExpFor(row.id);
      let level = row.srcLevel;
      let carry = Math.max(0, calcExp(row.srcLevel, row.dstLevel, row.expType) - sleepExp);
      while (level < MAX_LEVEL) {
        const toNext = calcExp(level, level + 1, row.expType);
        if (carry < toNext) break;
        carry -= toNext;
        level++;
      }
      return { level, expInLevel: level >= MAX_LEVEL ? 0 : carry };
    };
    /** アメブ n 個のとき T' へ届く総アメ数（通常アメ = 総数 - n）。 */
    const totalCandy = (store: CalcStore, n: number) => {
      const row = store.rows.value[0]!;
      const end = candyEnd(store, row);
      return minCandyForTarget({
        srcLevel: row.srcLevel, targetLevel: end.level, targetExpInLevel: end.expInLevel,
        expType: row.expType, nature: row.nature, boostKind: "full", boostCandy: n, expGot: 0,
      });
    };
    const makeRow = () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "no-auto-normal", pokedexId: 381, srcLevel: 50, dstLevelDefault: 70, expType: 1080, nature: "normal" });
      return { store, id: store.rows.value[0]!.id };
    };

    it("睡眠目標のある行でリセットしても、アメブ目標Lvを T' へ切り下げない（睡眠を外しても通常アメが出ない）", () => {
      const { store, id } = makeRow();
      const withoutSleep = store.rowsView.value[0]!.ui.boostCandyInput;

      store.setRowSleepTargetHours(id, 2000);
      store.resetRowBoostCandy(id);
      expect(store.rows.value[0]!.boostReachLevel).toBe(70);
      const n = store.rowsView.value[0]!.ui.boostCandyInput;
      expect(totalCandy(store, n)).toBe(n);

      store.setRowSleepTarget(id, undefined);
      expect(store.rows.value[0]!.boostReachLevel).toBe(70);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(withoutSleep);
    });

    it("睡眠EXPが増えて必要なアメが減るときは、通常アメから減らす（アメブ目標Lvを下げた行）", () => {
      const { store, id } = makeRow();
      store.setRowSleepTargetHours(id, 2000);
      const capLevel = store.rowsView.value[0]!.ui.boostReachLevelMax;
      // T' より下を選んだ行（ユーザーが通常アメを混ぜると決めた行）
      store.setBoostLevel(id, capLevel - 3);

      store.setRowSleepTargetHours(id, 1000);
      const n1000 = store.rowsView.value[0]!.ui.boostCandyInput;
      const total1000 = totalCandy(store, n1000);
      store.setRowSleepTargetHours(id, 2000);
      const n2000 = store.rowsView.value[0]!.ui.boostCandyInput;
      const total2000 = totalCandy(store, n2000);

      expect(total2000).toBeLessThan(total1000);
      expect(n2000).toBe(n1000);
      expect(total2000 - n2000).toBeGreaterThan(0);
    });

    it("アメブ目標Lvを目標Lvより下げた行は、置換で通常アメを増やさない（そのLvちょうどまで全部アメブ）", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "no-swap-below", pokedexId: 381, srcLevel: 30, dstLevelDefault: 70, expType: 1080, nature: "normal" });
      const id = store.rows.value[0]!.id;
      let swapWouldApply = 0;
      for (let level = 35; level <= 65; level++) {
        store.setBoostLevel(id, level);
        const exact = calcExpAndCandy({ srcLevel: 30, dstLevel: level, expType: 1080, nature: "normal", boost: "full" }).candy;
        const swapped = minBoostForTarget({ srcLevel: 30, targetLevel: level, expType: 1080, nature: "normal", boostKind: "full", maxBoost: Number.MAX_SAFE_INTEGER });
        if (swapped < exact) swapWouldApply++;
        expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(exact);
      }
      // 置換が効くLvを含んでいること（含まないとこのテストは何も確かめていない）
      expect(swapWouldApply).toBeGreaterThan(0);
    });

    it("個数指定のある行でも、アメブ目標Lvを下げたときは置換しない。Lv70 へ届くときだけ置換する", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "no-swap-candy-target", pokedexId: 381, srcLevel: 30, dstLevelDefault: 70, expType: 1080, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.onRowCandyTarget(id, "20000");
      let swapWouldApply = 0;
      for (let level = 35; level <= 65; level++) {
        store.setBoostLevel(id, level);
        const exact = calcExpAndCandy({ srcLevel: 30, dstLevel: level, expType: 1080, nature: "normal", boost: "full" }).candy;
        const swapped = minBoostForTarget({ srcLevel: 30, targetLevel: level, expType: 1080, nature: "normal", boostKind: "full", maxBoost: Number.MAX_SAFE_INTEGER });
        if (swapped < exact) swapWouldApply++;
        // その先を通常アメで続けるので、最後のアメブのはみ出しEXPは捨てられない
        expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(exact);
      }
      expect(swapWouldApply).toBeGreaterThan(0);

      // Lv70 ではみ出しEXPが捨てられるので置換が成り立つ（睡眠なし）
      store.setBoostLevel(id, MAX_LEVEL);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(
        minBoostForTarget({ srcLevel: 30, targetLevel: MAX_LEVEL, expType: 1080, nature: "normal", boostKind: "full", maxBoost: Number.MAX_SAFE_INTEGER }),
      );
    });

    it("個数指定のある行は、アメがアメブ目標Lvでちょうど尽きても置換しない（ゴールが動くので）", () => {
      let swapWouldApply = 0;
      for (let level = 35; level <= 65; level++) {
        const exact = calcExpAndCandy({ srcLevel: 30, dstLevel: level, expType: 1080, nature: "normal", boost: "full" }).candy;
        const swapped = minBoostForTarget({ srcLevel: 30, targetLevel: level, expType: 1080, nature: "normal", boostKind: "full", maxBoost: Number.MAX_SAFE_INTEGER });
        if (swapped >= exact) continue;
        swapWouldApply++;
        for (const candyTarget of [exact, exact + 1]) {
          const store = createCalcStore({ locale: ref("ja"), t });
          store.setSlotBoostKind("full");
          store.onBoostCandyRemainingInput("9999");
          addBoxRow(store, { boxId: "no-swap-exact-candy", pokedexId: 381, srcLevel: 30, dstLevelDefault: 70, expType: 1080, nature: "normal" });
          const id = store.rows.value[0]!.id;
          store.onRowCandyTarget(id, String(candyTarget));
          store.setBoostLevel(id, level);
          expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(exact);
        }
      }
      expect(swapWouldApply).toBeGreaterThan(0);
    });

    it("明示アメブで押し上げた行に睡眠目標を入れると Lv内EXP が 0 になり、睡眠の間は保存したアメブ個数で押し上げ直さない（spec §4.7）", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "explicit-boost-sleep", pokedexId: 381, srcLevel: 30, dstLevelDefault: 36, expType: 1080, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.onRowBoostCandy(id, "200");
      const pushed = { dstLevel: store.rows.value[0]!.dstLevel, dstExpInLevel: store.rows.value[0]!.dstExpInLevel };
      expect(pushed.dstExpInLevel).toBeGreaterThan(0);

      store.updateSleepSettings({ dailySleepHours: 8.5 });
      store.setRowSleepTargetHours(id, 200);
      expect(store.rowSleepExpFor(id)).toBeGreaterThan(0);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(200);
      expect(store.rows.value[0]!).toMatchObject({ dstLevel: pushed.dstLevel, dstExpInLevel: 0 });

      // 睡眠の条件を変えても押し上げ直さない
      store.updateSleepSettings({ sleepExpBonusCount: 5 });
      store.setNature(id, "up");
      expect(store.rows.value[0]!.dstExpInLevel ?? 0).toBe(0);

      // 睡眠目標を外すと、残したアメブ個数で押し上げる（spec §4.5）
      store.setNature(id, "normal");
      store.setRowSleepTarget(id, undefined);
      expect(store.rows.value[0]!).toMatchObject(pushed);
    });

    it("明示アメブで押し上げた目標をソルバーも使う。アメブを減らすと目標は据え置きで通常アメが補う（spec §4.5）", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "explicit-boost-planner", pokedexId: 381, srcLevel: 30, dstLevelDefault: 36, expType: 1080, nature: "normal" });
      const id = store.rows.value[0]!.id;
      const solve = () => {
        const input = buildLevelPlannerInput(store.rowsView.value.map((row) => ({
          id: row.id,
          pokedexId: row.pokedexId,
          title: row.title,
          pokemonType: row.pokemonType,
          srcLevel: row.srcLevel,
          dstLevel: row.dstLevel,
          dstExpInLevel: row.dstExpInLevel,
          expRemaining: row.expRemaining,
          expType: row.expType,
          nature: row.nature,
          boostReachLevel: row.boostReachLevel,
          candyTarget: row.candyTarget,
          boostOrExpAdjustment: row.boostOrExpAdjustment,
          boostCandyInput: row.ui.boostCandyInput,
          sleepExp: store.rowSleepExpFor(row.id),
          candyPolicy: sleepTargetTraits(row).candy,
        })), {
          candyInventory: { species: {}, typeCandy: {}, universal: { s: 0, m: 0, l: 0 } },
          dreamShards: 0,
          boost: { kind: "full", limit: 9999 },
          itemCompareMode: "surplusFirst",
        })!;
        return solveLevelPlan(input).pokemonResults[0]!.targetLine;
      };
      const calcTotal = () => {
        const row = store.rows.value[0]!;
        return minCandyForTarget({
          srcLevel: 30, targetLevel: row.dstLevel, targetExpInLevel: row.dstExpInLevel,
          expType: 1080, nature: "normal", boostKind: "full",
          boostCandy: store.rowsView.value[0]!.ui.boostCandyInput, expGot: 0,
        });
      };

      store.onRowBoostCandy(id, "200");
      const pushed = { level: store.rows.value[0]!.dstLevel, exp: store.rows.value[0]!.dstExpInLevel ?? 0 };
      expect(pushed.exp).toBeGreaterThan(0);
      // 押し上げた目標は 200 個ちょうどの到達点なので、ソルバーも 200 個を削らない
      expect(solve()).toMatchObject({ boostedCandyUnits: 200, nonBoostCandyUnits: 0 });

      for (const n of [150, 0]) {
        store.onRowBoostCandy(id, String(n));
        expect(store.rows.value[0]!).toMatchObject({ dstLevel: pushed.level, dstExpInLevel: pushed.exp });
        expect(solve()).toMatchObject({ boostedCandyUnits: n, nonBoostCandyUnits: calcTotal() - n });
      }

      // 明示アメブのあとに睡眠目標を付けても、計算機の実効アメブ（T' で頭打ち）とソルバーが一致する
      store.onRowBoostCandy(id, "200");
      store.updateSleepSettings({ dailySleepHours: 8.5 });
      store.setRowSleepTargetHours(id, 200);
      const capped = store.rowsView.value[0]!.ui.boostCandyInput;
      expect(capped).toBeGreaterThan(0);
      expect(capped).toBeLessThan(200);
      expect(solve()).toMatchObject({ boostedCandyUnits: capped });
    });

    it("アメブ目標Lvが目標Lvのままの行は、睡眠EXPが増えても通常アメを混ぜない", () => {
      const { store, id } = makeRow();
      for (const hours of [500, 1000, 2000]) {
        store.setRowSleepTargetHours(id, hours);
        const n = store.rowsView.value[0]!.ui.boostCandyInput;
        expect(n).toBeGreaterThan(0);
        expect(totalCandy(store, n)).toBe(n);
      }
    });
  });

  /**
   * §15.7 の「個数指定があるとき」。睡眠目標があると、必要数をそのまま個数指定へ入れたときに
   * 同じアメ数なのに内訳と到達点が変わっていた。
   *
   * **アメブ／通常アメの内訳は導出モードでも個数指定モードでも同じ規則で決まる**
   * （アメブ目標Lvが頭打ちの点以上なら、その点の端数までアメブ。2026-09-26）。
   * 個数指定モードの頭打ちの点（`T'max`）は `T` に依らないので、両モードで一致する。
   */
  it("睡眠目標があるとき、必要数をそのまま個数指定へ入れても内訳と到達点が一致する（2026-07-30）", async () => {
    const previousWorker = globalThis.Worker;
    const requests: Array<Record<string, unknown>> = [];
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      postMessage(message: unknown) { requests.push(message as Record<string, unknown>); }
      terminate() {}
    }
    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true });
    try {
      // 行ごとに別ストアで測る（同一ストアの連続操作では debounce の再計算待ちが読めない）
      const measure = async (candyTarget?: number) => {
        requests.length = 0;
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("full");
        addBoxRow(store, {
          boxId: `sleep-eq-${candyTarget ?? "auto"}`, pokedexId: 381,
          srcLevel: 50, dstLevelDefault: 70, expType: 1080, nature: "normal",
        });
        const id = store.rows.value[0]!.id;
        store.setRowSleepTargetHours(id, 2000);
        if (candyTarget !== undefined) store.onRowCandyTarget(id, String(candyTarget));
        let seen = -1;
        for (let i = 0; i < 40 && seen !== requests.length; i++) {
          seen = requests.length;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        // 前のテストで破棄待ちだったストアのtimerがFakeWorkerへ到達しても、このストアの入力だけを見る。
        const ownRequests = requests.filter((message) => {
          const list = (message.input as LevelPlannerInput).pokemonList;
          return list.length === 1 && list[0]!.pokemonId === id;
        });
        const request = ownRequests[ownRequests.length - 1]!;
        const p = solveLevelPlan(request.input as LevelPlannerInput).pokemonResults[0]!;
        return {
          boost: p.targetLine.boostedCandyUnits,
          normal: p.targetLine.nonBoostCandyUnits,
          shards: p.targetLine.dreamShardsUsed,
          targetLevel: p.targetLevel,
          dstLevel: store.rows.value[0]!.dstLevel,
        };
      };

      const auto = await measure();
      // アメブ目標Lvは目標Lvのままなので、T' の端数までアメブ。通常アメは混ざらない
      expect(auto.normal).toBe(0);
      expect(auto.targetLevel).toBe(MAX_LEVEL);
      // 同じ需要を個数指定で表現しただけなので、内訳・かけら・到達点まで完全に一致する
      expect(await measure(auto.boost + auto.normal)).toEqual(auto);
    } finally {
      Object.defineProperty(globalThis, "Worker", { value: previousWorker, configurable: true, writable: true });
    }
  }, 60_000);

  /**
   * 端数賄い（旧 `coverTargetExp`）の回帰。目標Lv = 現在Lv の行（アメブの担当範囲が幅ゼロ）に
   * 個数指定だけを入れると、m から作った目標の端数EXPを賄うアメブが勝手に湧いていた
   * （実測: バリヤード Lv60 / m=75 で アメブ37 + 通常38、到達点が目標を Lv1 ぶん超過）。
   */
  it("目標Lv = 現在Lv の行に個数指定だけを入れてもアメブは湧かない（2026-08-15）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("mini");
    store.setDstLevel(id, 10); // 目標Lv = 現在Lv。アメブの担当範囲は幅ゼロ
    store.onRowCandyTarget(id, "75");

    const r = rowOf(store, id);
    const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
    // アメブ目標Lvが現在Lvと同じ＝賄う範囲が無いので、導出値は 0 個
    expect(ui.boostCandyInput).toBe(0);
    // 保存された目標は「通常アメ75個の到達点」。表示値で引き直しても同じ地点になる
    const expected = targetFromCandy({
      srcLevel: r.srcLevel, expGot: 0, candyTarget: 75, boostCandy: ui.boostCandyInput,
      expType: r.expType, nature: r.nature, boostKind: store.boostKind.value,
    });
    expect(r.dstLevel).toBe(expected.level);
    expect(r.dstExpInLevel).toBe(expected.expInLevel);
  });

  /**
   * §15.11 の回帰。**`T` は `(m, n)` の出力**なので、`T` を作るときに使ったアメブ個数 `n` と、
   * 表示・ソルバーが使う `n` は必ず一致しなければならない。食い違うと、保存された目標へ
   * その `m` 個では届かなくなる（実測: Lv10→20 / expType 600 / full / m=50 で、
   * 保存 `Lv19+178` に対し実配分は アメブ48 + 通常2 の `Lv19+98`）。
   *
   * 表示経路が `reachLevel` を `T` 由来の値（`dstLevel` / `T'`）で抑えていたのが原因。
   * 端数賄い（旧 `coverTargetExp`）がその食い違いを覆い隠していたので §15.10 で表面化した。
   * 掃引で確認: 修正前は 2520 件中 1233 件、§15.10 以前でも 558 件がずれていた。
   */
  it("個数指定のある行は、保存された目標に個数指定ぶんで到達できる（2026-08-15）", () => {
    const mismatches: string[] = [];
    let cases = 0;
    for (const kind of ["full", "mini"] as const) {
      for (const expType of [600, 900, 1080] as const) {
        for (const src of [1, 10, 35, 60]) {
          for (const dstDelta of [0, 1, 5, 10, 20]) {
            for (const m of [1, 10, 40, 50, 100, 200, 999]) {
              // アメブ目標Lv: 既定のまま / 目標Lvちょうど / 目標Lvより下（その先は通常アメ）
              for (const reachDelta of [undefined, 0, -3]) {
                const dst = Math.min(MAX_LEVEL, src + dstDelta);
                const store = createCalcStore({ locale: ref("ja"), t });
                store.setSlotBoostKind(kind);
                addBoxRow(store, {
                  boxId: `probe-${cases}`, pokedexId: 25,
                  srcLevel: src, dstLevelDefault: dst, expType, nature: "normal",
                });
                const id = store.rows.value[0]!.id;
                store.setDstLevel(id, dst);
                if (reachDelta !== undefined) {
                  store.setBoostLevel(id, Math.max(src, Math.min(MAX_LEVEL, dst + reachDelta)));
                }
                store.onRowCandyTarget(id, String(m));

                const r = rowOf(store, id);
                const ui = store.rowsView.value.find((row) => row.id === id)!.ui;
                // 表示されているアメブ個数で「個数指定ぶんを使い切った到達点」を引き直す
                const redrawn = targetFromCandy({
                  srcLevel: r.srcLevel, expGot: 0, candyTarget: r.candyTarget ?? 0,
                  boostCandy: ui.boostCandyInput,
                  expType: r.expType, nature: r.nature, boostKind: store.boostKind.value,
                });
                cases++;
                if (r.dstLevel !== redrawn.level || r.dstExpInLevel !== redrawn.expInLevel) {
                  mismatches.push(
                    `${kind}/exp${expType}/src${src}/dst${dst}/reach${r.boostReachLevel}/m${r.candyTarget}`
                    + ` boost=${ui.boostCandyInput} 保存=${r.dstLevel}+${r.dstExpInLevel}`
                    + ` 引き直し=${redrawn.level}+${redrawn.expInLevel}`,
                  );
                }
              }
            }
          }
        }
      }
    }
    expect(cases).toBe(2520);
    expect(mismatches.slice(0, 10)).toEqual([]);
  });

  it("睡眠目標が無いときは「アメブ1個 → 通常アメ1個」置換を維持する（対照）", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    addBoxRow(store, { boxId: "no-sleep-swap", pokedexId: 381, srcLevel: 50, dstLevelDefault: 70, expType: 1080, nature: "normal" });
    // 置換が効く行では実効アメブが上限より1個少ない。睡眠ありと違って余剰EXPは捨てられる
    const ui = store.rowsView.value[0]!.ui;
    expect(ui.boostCandyInputMax - ui.boostCandyInput).toBe(1);
  });

  it("アメブ上限 3500→0→3500 で個数指定の有無にかかわらず状態・導出値が完全復元する（§11.4-A）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 40);
    store.onRowCandyTarget(id, "300");
    addBoxRow(store, { boxId: "box-control", pokedexId: 26, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    const controlId = store.rows.value[1]!.id;
    const stateBefore = store.rows.value.map((row) => ({ ...row }));
    const viewBefore = store.rowsView.value.map((row) => row.ui.boostCandyInput);

    store.onBoostCandyRemainingInput("0");
    expect(store.rows.value).toEqual(stateBefore);
    // **上限を下げても表示個数は動かない**（黙って残枠へ切り詰めない。§11.8-b）。
    // 変わるのは「超過しているか」だけで、そこは赤枠で伝える。
    expect(store.rowsView.value.map((row) => row.ui.boostCandyInput)).toEqual(viewBefore);
    expect(store.rowsView.value.map((row) => row.ui.boostQuotaViolation !== null)).toEqual([true, true]);

    store.onBoostCandyRemainingInput("3500");
    expect(store.rows.value).toEqual(stateBefore);
    expect(store.rowsView.value.map((row) => row.ui.boostCandyInput)).toEqual(viewBefore);
    expect(store.rowsView.value.map((row) => row.ui.boostQuotaViolation !== null)).toEqual([false, false]);
    expect(rowOf(store, id).candyTarget).toBe(300);
    expect(rowOf(store, controlId).candyTarget).toBeUndefined();
  });

  /** アメブ上限 500・元Lv10→目標Lv40 の3行。上から配ると2行目が「アメブ境界」になる。 */
  function makeQuotaStore(cap = "500") {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput(cap);
    for (const n of [1, 2, 3]) {
      addBoxRow(store, { boxId: `quota-${n}`, pokedexId: 24 + n, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    }
    return store;
  }

  it("アメブ枠は上から配り、足りなくなった行（アメブ境界）だけ個数を確定させる", () => {
    const store = makeQuotaStore();
    const [first, boundary, below] = store.rows.value;
    const need = store.rowsView.value[0]!.ui.boostCandyInput;

    // 前提: 1行ぶんの必要数が上限500の内側で、2行ぶんには足りないこと
    expect(need).toBeGreaterThan(0);
    expect(need).toBeLessThan(500);
    expect(500 - need).toBeLessThan(need);

    // 満額もらえる行は導出のまま（意図を保存しない）
    expect(first!.boostOrExpAdjustment).toBeUndefined();
    // 境界の行は残枠を個数として確定させる
    expect(boundary!.boostOrExpAdjustment).toBe(500 - need);
    // それ以降は 0。「アメブが回らない」が一目で分かる
    expect(below!.boostOrExpAdjustment).toBe(0);

    expect(store.rowsView.value.map((row) => row.ui.boostCandyInput)).toEqual([need, 500 - need, 0]);
    // 割り当て直後はどの行も超過していない
    expect(store.rowsView.value.map((row) => row.ui.boostQuotaViolation !== null)).toEqual([false, false, false]);
  });

  it("上位のアメブを減らしても下位は自動で増えない（保存された意図を保つ）", () => {
    const store = makeQuotaStore();
    const boundaryBefore = store.rows.value[1]!.boostOrExpAdjustment;

    store.onRowBoostCandy(store.rows.value[0]!.id, "0");

    // 枠が空いても、確定済みの意図は勝手に書き換わらない。増やしたいならリセットを押す
    expect(store.rows.value[1]!.boostOrExpAdjustment).toBe(boundaryBefore);
    expect(store.rows.value[2]!.boostOrExpAdjustment).toBe(0);

    // リセットすると空いた枠から配り直す
    store.resetRowBoostCandy(store.rows.value[1]!.id);
    expect(store.rows.value[1]!.boostOrExpAdjustment).toBeUndefined();
    expect(store.rowsView.value[1]!.ui.boostCandyInput).toBeGreaterThan(boundaryBefore!);
  });

  it("全体リセットは全行のアメブ個数を破棄して配り直す", () => {
    const store = makeQuotaStore();
    store.onRowBoostCandy(store.rows.value[0]!.id, "10");
    store.onRowBoostCandy(store.rows.value[2]!.id, "7");

    store.resetAllBoostCandy();

    const need = store.rowsView.value[0]!.ui.boostCandyInput;
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    expect(store.rows.value[1]!.boostOrExpAdjustment).toBe(500 - need);
    expect(store.rows.value[2]!.boostOrExpAdjustment).toBe(0);
  });

  it("上限を下げると導出モードの行が枠超過になる（保存値は触らない）", () => {
    // 枠が潤沢なうちは全行が導出モード
    const store = makeQuotaStore("5000");
    expect(store.rows.value.every((r) => r.boostOrExpAdjustment === undefined)).toBe(true);
    expect(store.rowsView.value.some((v) => v.ui.boostQuotaViolation !== null)).toBe(false);

    store.onBoostCandyRemainingInput("10");

    // 上限を戻せば復元できるよう、保存値は書き換えない（§11.4）。
    // 超過は表示側の同期判定で出す。個数が未入力なので、赤くするのはアメブ目標Lv側。
    expect(store.rows.value.every((r) => r.boostOrExpAdjustment === undefined)).toBe(true);
    expect(store.rowsView.value[0]!.ui.boostQuotaViolation).toBe("reach");
  });

  it("全体リセットは undo で元に戻せる", () => {
    const store = makeQuotaStore();
    store.onRowBoostCandy(store.rows.value[0]!.id, "10");
    store.onRowBoostCandy(store.rows.value[2]!.id, "7");
    const before = store.rows.value.map((r) => r.boostOrExpAdjustment);

    store.resetAllBoostCandy();
    expect(store.rows.value.map((r) => r.boostOrExpAdjustment)).not.toEqual(before);

    // 全行の手入力を捨てる操作なので、beginUndo を通っていないと戻せない
    store.undo();
    expect(store.rows.value.map((r) => r.boostOrExpAdjustment)).toEqual(before);
  });

  it("全体リセットの undo は、あとから変えたアメブ上限を巻き戻さない", () => {
    const store = makeQuotaStore();
    store.onRowBoostCandy(store.rows.value[0]!.id, "7");

    store.resetAllBoostCandy();
    // scope の回帰検証なので、別履歴を積まずに無関係な値だけを動かす。
    store.boostCandyRemaining.value = 1234;

    store.undo();

    // 行だけが戻り、上限は触られていない
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(7);
    expect(store.boostCandyRemaining.value).toBe(1234);
  });

  it("設定リセットは対象だけを既定値へ戻し、undo / redo できる", () => {
    const candyStore = useCandyStore();
    const originalInventory = candyStore.getInventory();
    candyStore.resetInventory();
    const store = createCalcStore({ locale: ref("ja"), t });

    try {
      addBoxRow(store, { boxId: "settings-reset", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const rowId = store.rows.value[0]!.id;
      store.onRowCandyTarget(rowId, "100");
      store.updateSleepSettings({
        dailySleepHours: 6,
        sleepExpBonusCount: 5,
        includeGSD: false,
        timeZone: "America/New_York",
        growthIncenseStock: 12,
        growthIncenseNormalPerWeek: 4,
        useProjectedEvents: false,
      });
      store.setDefaultBoostReachLevel(25);
      store.setItemCompareMode("legacyImproved");
      store.onTotalShardsInput("123456");
      store.onBoostCandyRemainingInput("321");
      store.updateUniversalCandy({ s: 11, m: 12, l: 13 });
      store.updateTypeCandy("Electric", { s: 21, m: 22 });
      store.updateSpeciesCandy(25, 31);

      const beforeSettings = JSON.parse(JSON.stringify(store.sleepSettings.value));
      const beforeRows = JSON.parse(JSON.stringify(store.rows.value));
      const beforeInventory = candyStore.getInventory();

      store.resetSettings();

      const expectedSettings = { ...defaultSleepSettings(), timeZone: detectTimeZone() };
      expect(store.sleepSettings.value).toEqual(expectedSettings);
      expect(store.sleepSettings.value.growthIncenseStock).toBeNull();
      expect(store.defaultBoostReachLevel.value).toBeNull();
      expect(store.itemCompareMode.value).toBe("surplusFirst");
      expect(store.totalShards.value).toBe(123456);
      expect(store.boostCandyRemaining.value).toBe(321);
      expect(candyStore.getInventory()).toEqual(beforeInventory);
      expect(store.rows.value).toHaveLength(1);

      const resetRows = JSON.parse(JSON.stringify(store.rows.value));
      store.undo();
      expect(store.sleepSettings.value).toEqual(beforeSettings);
      expect(store.defaultBoostReachLevel.value).toBe(25);
      expect(store.itemCompareMode.value).toBe("legacyImproved");
      expect(store.rows.value).toEqual(beforeRows);
      expect(store.totalShards.value).toBe(123456);
      expect(store.boostCandyRemaining.value).toBe(321);
      expect(candyStore.getInventory()).toEqual(beforeInventory);

      store.redo();
      expect(store.sleepSettings.value).toEqual(expectedSettings);
      expect(store.defaultBoostReachLevel.value).toBeNull();
      expect(store.itemCompareMode.value).toBe("surplusFirst");
      expect(store.rows.value).toEqual(resetRows);
      expect(store.totalShards.value).toBe(123456);
      expect(store.boostCandyRemaining.value).toBe(321);
      expect(candyStore.getInventory()).toEqual(beforeInventory);
    } finally {
      candyStore.restoreInventory(originalInventory);
    }
  });

  it("既定値での設定リセットは空の undo を積まず、既存の redo を消さない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setItemCompareMode("legacyImproved");
    store.undo();
    expect(store.isSettingsDefault.value).toBe(true);
    expect(store.canUndo.value).toBe(false);
    expect(store.canRedo.value).toBe(true);

    store.resetSettings();

    expect(store.canUndo.value).toBe(false);
    expect(store.canRedo.value).toBe(true);
    store.redo();
    expect(store.itemCompareMode.value).toBe("legacyImproved");
  });

  it("再割当後の目標Lv変更は最新の1操作として undo し、再割当結果まで巻き戻さない", () => {
    const store = makeQuotaStore();
    const rowId = store.rows.value[0]!.id;
    store.onRowBoostCandy(rowId, "7");

    store.resetAllBoostCandy();
    const boostAfterReset = store.rows.value.map((row) => row.boostOrExpAdjustment);
    const dstBeforeEdit = rowOf(store, rowId).dstLevel;
    store.setDstLevel(rowId, dstBeforeEdit + 1);

    store.undo();

    expect(rowOf(store, rowId).dstLevel).toBe(dstBeforeEdit);
    expect(store.rows.value.map((row) => row.boostOrExpAdjustment)).toEqual(boostAfterReset);
  });

  it("行が無いときの全体リセットは undo を積まない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });

    store.resetAllBoostCandy();

    expect(store.canUndo.value).toBe(false);
  });

  it("アメブ上限の連続打鍵 3500 は undo 1回で元の値へ戻る", () => {
    const store = createCalcStore({ locale: ref("ja"), t });

    store.onBoostCandyRemainingInput("3");
    store.onBoostCandyRemainingInput("35");
    store.onBoostCandyRemainingInput("350");
    store.onBoostCandyRemainingInput("3500");
    expect(store.boostCandyRemaining.value).toBe(3500);

    store.undo();

    expect(store.boostCandyRemaining.value).toBeNull();
    expect(store.canUndo.value).toBe(false);
  });

  it("行のアメブ個数の連続打鍵 3500 は undo 1回で元の値へ戻る", () => {
    const store = makeQuotaStore("5000");
    const row = store.rows.value[0]!;
    const before = row.boostOrExpAdjustment;

    store.onRowBoostCandy(row.id, "3");
    store.onRowBoostCandy(row.id, "35");
    store.onRowBoostCandy(row.id, "350");
    store.onRowBoostCandy(row.id, "3500");
    expect(rowOf(store, row.id).boostOrExpAdjustment).not.toBe(before);

    store.undo();

    expect(rowOf(store, row.id).boostOrExpAdjustment).toBe(before);
  });

  it("かけら在庫の undo は無関係な睡眠設定を動かさない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    const before = store.totalShards.value;

    store.onTotalShardsInput(String(before + 123));
    store.sleepSettings.value = { ...store.sleepSettings.value, dailySleepHours: 9 };
    store.undo();

    expect(store.totalShards.value).toBe(before);
    expect(store.sleepSettings.value.dailySleepHours).toBe(9);
  });

  it("睡眠設定の undo は行を戻し、無関係な配分方針を動かさない", () => {
    const { store, id } = makeStore();
    store.onRowCandyTarget(id, "20");
    const beforeSettings = { ...store.sleepSettings.value };
    const beforeRow = JSON.parse(JSON.stringify(rowOf(store, id))) as CalcRow;

    store.updateSleepSettings({ dailySleepHours: 10 });
    store.itemCompareMode.value = "legacyImproved";
    store.undo();

    expect(store.sleepSettings.value).toEqual(beforeSettings);
    expect(rowOf(store, id)).toEqual(beforeRow);
    expect(store.itemCompareMode.value).toBe("legacyImproved");
  });

  it("月齢・成長のお香設定を正規化して更新し、まとめて undo できる", () => {
    const { store } = makeStore();
    const before = { ...store.sleepSettings.value };

    store.updateSleepSettings({
      timeZone: "america/new_york",
      growthIncenseGsdDays: { beforeFullMoon: true, fullMoon: false, afterFullMoon: true },
      growthIncenseNormalPerWeek: 4,
    });
    expect(store.sleepSettings.value).toMatchObject({
      timeZone: "America/New_York",
      growthIncenseGsdDays: { beforeFullMoon: true, fullMoon: false, afterFullMoon: true },
      growthIncenseNormalPerWeek: 4,
    });
    expect(store.currentGameDate.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    store.undo();
    expect(store.sleepSettings.value).toEqual(before);
  });

  it("固定UTCオフセットをタイムゾーン設定として保存しない", () => {
    const { store } = makeStore();
    const before = { ...store.sleepSettings.value };
    store.updateSleepSettings({ timeZone: "UTC+09:00" });
    expect(store.sleepSettings.value).toEqual(before);
  });

  it("不正なタイムゾーンと同時に渡した他の睡眠設定は更新する", () => {
    const { store } = makeStore();
    const beforeTimeZone = store.sleepSettings.value.timeZone;

    store.updateSleepSettings({ timeZone: "UTC+09:00", dailySleepHours: 9 });

    expect(store.sleepSettings.value.dailySleepHours).toBe(9);
    expect(store.sleepSettings.value.timeZone).toBe(beforeTimeZone);
  });

  it("既存タイムゾーンだけが壊れていても他の睡眠設定を更新して自己修復する", () => {
    const { store } = makeStore();
    store.sleepSettings.value = { ...store.sleepSettings.value, timeZone: "Not/A_Zone" };

    store.updateSleepSettings({ dailySleepHours: 9 });

    expect(store.sleepSettings.value.dailySleepHours).toBe(9);
    expect(store.sleepSettings.value.timeZone).not.toBe("Not/A_Zone");
    expect(normalizeTimeZone(store.sleepSettings.value.timeZone)).not.toBeNull();
  });

  it("公開refへ不正なタイムゾーンを直接入れても日付更新時に自己修復する", async () => {
    const { store } = makeStore();
    store.sleepSettings.value = { ...store.sleepSettings.value, timeZone: "Not/A_Zone" };

    await nextTick();

    expect(normalizeTimeZone(store.sleepSettings.value.timeZone)).not.toBeNull();
    expect(store.currentGameDate.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(() => store.rowsView.value).not.toThrow();
  });

  it("月齢カレンダー状態はGSDを使う行があるときだけreadyになる", () => {
    const { store } = makeStore();
    expect(store.lunarCalendarStatus.value).toBe("ready");

    store.updateSleepSettings({ includeGSD: false });

    expect(store.lunarCalendarStatus.value).toBe("idle");
  });

  it("仮イベント既定オンで花が月齢範囲外でも未処理例外にせずエラー状態へ合流する", async () => {
    const store = createCalcStore({ locale: ref("ja"), t, currentGameDate: "2046-12-31" });
    expect(store.sleepSettings.value.useProjectedEvents).toBe(true);
    expect(() => store.blueSeedSegments.value).not.toThrow();

    addBoxRow(store, { boxId: "range-error", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTargetHours(id, 1000);

    // 範囲外を通常日扱いせず、睡眠計算自体を利用不可にする。
    expect(store.rowSleepExpFor(id)).toBe(0);
    await vi.waitFor(() => expect(store.lunarCalendarStatus.value).toBe("error"));
  });

  it("範囲外エラーの記録前に設定が変わったら古いmicrotaskを破棄する", async () => {
    const store = createCalcStore({ locale: ref("ja"), t, currentGameDate: "2046-12-31" });
    addBoxRow(store, { boxId: "stale-range-error", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTargetHours(id, 1000);

    expect(store.rowSleepExpFor(id)).toBe(0);
    // updateSleepSettingsのエラー消去へ依存せず、microtaskより先に入力スナップショットだけを変える。
    store.sleepSettings.value = { ...store.sleepSettings.value, includeGSD: false };
    await nextTick();
    store.sleepSettings.value = { ...store.sleepSettings.value, includeGSD: true };

    expect(store.lunarCalendarStatus.value).toBe("ready");
  });

  it("rowSleepExpFor は残る睡眠EXPだけを既存計算から公開する", () => {
    const { store, id } = makeStore();
    expect(store.rowSleepExpFor(id)).toBe(0);

    store.setRowSleepTargetHours(id, 1000);
    expect(store.rowSleepExpFor(id)).toBeGreaterThan(0);

    store.setRowSleepHours(id, 1000);
    expect(store.rowSleepExpFor(id)).toBe(0);
  });

  it("rowSleepRemainingHoursFor は睡眠目標から累計を引き、0で下限を固定する", () => {
    const { store, id } = makeStore();
    expect(store.rowSleepRemainingHoursFor(id)).toBe(0);

    store.setRowSleepTargetHours(id, 2000);
    store.setRowSleepHours(id, 500);
    expect(store.rowSleepRemainingHoursFor(id)).toBe(1500);

    store.setRowSleepHours(id, 2500);
    expect(store.rowSleepRemainingHoursFor(id)).toBe(0);
  });

  /**
   * 成長のお香は1回の睡眠につき1個なので、**使用日数がそのまま個数**。
   *
   * 数えるのは「**目標へ届くまでに寝る日数**」で、睡眠目標時間を寝きる日数ではない。
   * 実測したバグ（2026-08-20）: Lv69 → Lv70（あと98EXP）の行に睡眠目標2000h（残358h）を
   * 設定すると、358hぶんの28日を数えてお香2個と出ていた。Lv70 は硬上限なので8時間半で終わる。
   */
  it("rowRestCapacityOverflow は睡眠目標のある6匹目以降だけ sleep を返す", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      addBoxRow(store, { boxId: `team-${i}`, pokedexId: 25, srcLevel: 10, dstLevelDefault: 70, expType: 600, nature: "normal" });
      ids.push(store.rows.value[store.rows.value.length - 1]!.id);
    }

    // 睡眠目標が無いうちは何匹並べても対象外
    expect(ids.every(id => store.rowRestCapacityOverflow(id) === null)).toBe(true);

    // 睡眠目標を付けた順に数える。6匹目以降だけ sleep
    ids.forEach(id => store.setRowSleepTargetHours(id, 1000));
    expect(ids.map(id => store.rowRestCapacityOverflow(id)))
      .toEqual([null, null, null, null, null, "sleep", "sleep"]);

    // 睡眠目標を外した行は数えないので、後ろの行が枠に入る
    store.setRowSleepTargetHours(ids[0]!, undefined);
    expect(store.rowRestCapacityOverflow(ids[5]!)).toBeNull();
    expect(store.rowRestCapacityOverflow(ids[6]!)).toBe("sleep");
  });

  it("rowGrowthIncenseCountFor は目標へ届くまでの日数で数える（睡眠目標を寝きる日数ではない）", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "incense-cap", pokedexId: 25, srcLevel: 69, dstLevelDefault: 70, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.onRowExpRemaining(id, "1");
    // 毎日お香を使う設定にする。**寝る日数がそのまま個数になる**ので、日数の取り違えが必ず表に出る。
    store.updateSleepSettings({
      includeGSD: true,
      growthIncenseGsdDays: { beforeFullMoon: true, fullMoon: true, afterFullMoon: true },
      growthIncenseNormalPerWeek: 7,
    });

    // 睡眠目標が無い行は 0（そもそも睡眠を計画に入れない）
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);

    store.setRowSleepTargetHours(id, 2000);
    // plan が無いうちは 0（画面も plan が無ければ結果行ごと出さない）
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);

    applyPlanSynchronously(store);
    // 睡眠EXPは目標（あと1EXP）を桁違いに超える。**その差がバグの温床だった。**
    expect(store.rowSleepExpFor(id)).toBeGreaterThan(1_000);
    // 残り1EXPは1晩で終わる。2000hを寝きる日数を数えてはいけない。
    // **お香なしで届くので0個**（最終日のお香は使わずに済むなら使わない）。
    // 日数を取り違えていれば毎日お香の設定なので大きな数になり、必ず表に出る。
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);

    // 数値目標を寝きった後は、アメ不足が残っていても追加の睡眠を計画しない。
    store.setRowSleepHours(id, 2000);
    applyPlanSynchronously(store);
    expect(store.rowSleepExpFor(id)).toBe(0);
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);

    // 1個も使わない設定なら 0
    store.updateSleepSettings({
      growthIncenseGsdDays: { beforeFullMoon: false, fullMoon: false, afterFullMoon: false },
      growthIncenseNormalPerWeek: 0,
    });
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);
  });

  it("rowGrowthIncenseCountFor は数値目標の予定睡眠を超えてアメ不足分を数えない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "incense-shortage", pokedexId: 25, srcLevel: 10, dstLevelDefault: 70, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.updateSleepSettings({
      includeGSD: false,
      dailySleepHours: 8.5,
      growthIncenseNormalPerWeek: 7,
    });
    store.setRowSleepTargetHours(id, 200);

    applyPlanSynchronously(store);
    // 在庫0なので目標までの残EXPは予定睡眠EXPより大きいが、お香は200hぶんの24晩まで。
    expect(store.rowGrowthIncenseCountFor(id)).toBe(Math.ceil(200 / 8.5));
  });

  /** plan は debounce 越しに入るので、テストでは同じ入力から解いた結果を直接流し込む。 */
  function applyPlanSynchronously(store: CalcStore): void {
    const input = buildLevelPlannerInput(store.rowsView.value.map((row) => ({
      id: row.id,
      pokedexId: row.pokedexId,
      title: row.title,
      pokemonType: row.pokemonType,
      srcLevel: row.srcLevel,
      dstLevel: row.dstLevel,
      dstExpInLevel: row.dstExpInLevel,
      expRemaining: row.expRemaining,
      expType: row.expType,
      nature: row.nature,
      boostReachLevel: row.boostReachLevel,
      candyTarget: row.candyTarget,
      boostOrExpAdjustment: row.boostOrExpAdjustment,
      boostCandyInput: row.ui.boostCandyInput,
      sleepExp: store.rowSleepExpFor(row.id),
      candyPolicy: sleepTargetTraits(row).candy,
    })), {
      candyInventory: { species: {}, typeCandy: {}, universal: { s: 0, m: 0, l: 0 } },
      dreamShards: 0,
      boost: { kind: store.boostKind.value, limit: 0 },
      itemCompareMode: "surplusFirst",
    })!;
    (store.planResult as unknown as Ref<LevelPlannerResult | null>).value = solveLevelPlan(input);
  }

  /**
   * 「すべて睡眠」は睡眠EXPを導出しない（設計書§11）ので `markForSleep` を通らない。
   * 個数は「残EXPから逆算した必要日数」の経路（`calcSleepTimeForExp`）から取る。
   * その経路が個数を返すこと自体は `sleep-growth.test.ts` が固定している。
   * ここでは **plan が無いうちは 0** を固定する（画面も plan が無ければ結果行ごと出さない）。
   */
  it("rowGrowthIncenseCountFor は plan の無い「すべて睡眠」の行では 0 を返す", () => {
    const { store, id } = makeStore();
    store.setDstLevel(id, 30);
    store.setRowSleepTarget(id, "all");
    store.updateSleepSettings({
      includeGSD: true,
      growthIncenseGsdDays: { beforeFullMoon: true, fullMoon: true, afterFullMoon: true },
      growthIncenseNormalPerWeek: 7,
    });
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);
  });

  it("既定アメブ目標Lvの undo は無関係なかけら在庫を動かさない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    const before = store.defaultBoostReachLevel.value;

    store.setDefaultBoostReachLevel(25);
    store.totalShards.value = 9876;
    store.undo();

    expect(store.defaultBoostReachLevel.value).toBe(before);
    expect(store.totalShards.value).toBe(9876);
  });

  it("アメ在庫の各更新は undo でき、無関係な計算設定を動かさない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    const store = createCalcStore({ locale: ref("ja"), t });

    try {
      store.updateUniversalCandy({ s: 12 });
      store.itemCompareMode.value = "legacyImproved";
      store.undo();
      expect(candyStore.universalCandy.value.s).toBe(0);
      expect(store.itemCompareMode.value).toBe("legacyImproved");

      store.updateTypeCandy("electric", { m: 7 });
      store.undo();
      expect(candyStore.getTypeCandyFor("electric").m).toBe(0);

      store.updateSpeciesCandy(25, 44);
      store.undo();
      expect(candyStore.getSpeciesCandyFor(25)).toBe(0);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("activeRowId は行編集の undo で戻さない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "active-1", title: "一匹目", srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    addBoxRow(store, { boxId: "active-2", title: "二匹目", srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const [first, second] = store.rows.value;

    store.setDstLevel(first!.id, 31);
    store.activeRowId.value = second!.id;
    store.undo();

    expect(store.activeRowId.value).toBe(second!.id);
    expect(rowOf(store, first!.id).dstLevel).toBe(30);
  });

  it("undo/redo のトーストにポケモン名と操作名を出す", () => {
    const translated = ((key: string, params?: Record<string, unknown>) => {
      if (key === "calc.row.dstLevel") return "目標Lv";
      if (key === "calc.undoLabel.rowField") return `${params?.name}の${params?.field}`;
      if (key === "status.undoWithLabel") return `${params?.label}を元に戻しました`;
      if (key === "status.redoWithLabel") return `${params?.label}をやり直しました`;
      return key;
    }) as unknown as Composer["t"];
    const store = createCalcStore({ locale: ref("ja"), t: translated });
    addBoxRow(store, { boxId: "toast-row", title: "ピカチュウ", srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setDstLevel(id, 31);

    // 通知は積み上がるので、最新は末尾
    store.undo();
    expect(useToast().toasts.value.at(-1)?.message).toBe("ピカチュウの目標Lvを元に戻しました");

    store.redo();
    expect(useToast().toasts.value.at(-1)?.message).toBe("ピカチュウの目標Lvをやり直しました");
  });

  it("睡眠目標: 同じ coalesceKey の変更は時間が空いても undo 1回にまとまり、別のキーは別の履歴になる", () => {
    vi.useFakeTimers();
    try {
      const { store, id } = makeStore();
      const initial = JSON.parse(JSON.stringify(rowOf(store, id))) as CalcRow;
      const session = { coalesceKey: "sleepTarget:1", coalesceWindowMs: Number.POSITIVE_INFINITY };

      store.setRowSleepTarget(id, "all", session);
      vi.advanceTimersByTime(60_000);
      store.setRowSleepTarget(id, "stock", session);
      expect(rowOf(store, id).sleepTargetMode).toBe("stock");

      store.setRowSleepTarget(id, 1000, { coalesceKey: "sleepTarget:2", coalesceWindowMs: Number.POSITIVE_INFINITY });
      store.undo();
      expect(rowOf(store, id).sleepTargetMode).toBe("stock");
      store.undo();
      expect(rowOf(store, id)).toEqual(initial);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Lvピッカーのスライダーの1回のドラッグ（同じ coalesceKey・間隔 Infinity）は、目標Lv・現在Lv・アメブ目標Lvとも undo 1回で戻る", () => {
    vi.useFakeTimers();
    try {
      const { store, id } = makeStore();
      const drag = (n: number) => ({ coalesceKey: `levelPicker:slider:${n}`, coalesceWindowMs: Number.POSITIVE_INFINITY });
      const expectDragUndo = (steps: Array<() => void>) => {
        const before = JSON.parse(JSON.stringify(rowOf(store, id))) as CalcRow;
        for (const step of steps) {
          step();
          // ドラッグの途中で1秒より長く止めても割れない
          vi.advanceTimersByTime(1500);
        }
        expect(rowOf(store, id)).not.toEqual(before);
        store.undo();
        expect(rowOf(store, id)).toEqual(before);
      };
      expectDragUndo([31, 32, 33, 34].map((lv) => () => store.setDstLevel(id, lv, drag(1))));
      expectDragUndo([11, 12, 13].map((lv) => () => store.setSrcLevel(id, lv, drag(2))));
      expectDragUndo([20, 21, 22].map((lv) => () => store.setBoostLevel(id, lv, drag(3))));

      // 目印が無ければ（チップ・◀ ▶・直接入力）1歩ずつ
      store.setDstLevel(id, 31);
      store.setDstLevel(id, 32);
      store.undo();
      expect(rowOf(store, id).dstLevel).toBe(31);
      // 別のドラッグは別の履歴
      store.setDstLevel(id, 40, drag(4));
      store.setDstLevel(id, 45, drag(5));
      store.undo();
      expect(rowOf(store, id).dstLevel).toBe(40);
    } finally {
      vi.useRealTimers();
    }
  });

  it("行の各確定 API は1操作ずつ undo できる", () => {
    const { store, id } = makeStore();
    const expectRowUndo = (edit: () => void) => {
      const before = JSON.parse(JSON.stringify(rowOf(store, id))) as CalcRow;
      edit();
      expect(rowOf(store, id)).not.toEqual(before);
      store.undo();
      expect(rowOf(store, id)).toEqual(before);
    };

    expectRowUndo(() => store.nudgeDstLevel(id, 1));
    expectRowUndo(() => store.setSrcLevel(id, 11));
    expectRowUndo(() => store.setBoostLevel(id, 20));
    expectRowUndo(() => store.onRowExpRemaining(id, "1"));
    expectRowUndo(() => store.setNature(id, "up"));
    expectRowUndo(() => store.onRowCandyTarget(id, "5"));
    expectRowUndo(() => store.onRowBoostCandy(id, "5"));
    expectRowUndo(() => store.setRowSleepTargetHours(id, 200));
    expectRowUndo(() => store.setRowSleepHours(id, 50));

    store.onRowBoostCandy(id, "5");
    const beforeReset = JSON.parse(JSON.stringify(rowOf(store, id))) as CalcRow;
    store.resetRowBoostCandy(id);
    expect(rowOf(store, id)).not.toEqual(beforeReset);
    store.undo();
    expect(rowOf(store, id)).toEqual(beforeReset);
  });

  it("行追加・ボックス再反映・並べ替えはそれぞれ undo できる", () => {
    const { store, id } = makeStore();

    addBoxRow(store, { boxId: "box-2", title: "二匹目", pokedexId: 26, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    store.undo();
    expect(store.rows.value.map((row) => row.id)).toEqual([id]);

    addBoxRow(store, { boxId: "box-2", title: "二匹目", pokedexId: 26, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    const readdedSecondId = store.rows.value[1]!.id;
    store.moveRowDown(id);
    expect(store.rows.value.map((row) => row.id)).toEqual([readdedSecondId, id]);
    store.undo();
    expect(store.rows.value.map((row) => row.id)).toEqual([id, readdedSecondId]);

    addBoxRow(store, { boxId: "box-1", title: "一匹目更新", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "down" });
    expect(rowOf(store, id).nature).toBe("down");
    store.undo();
    expect(rowOf(store, id).nature).toBe("normal");
  });

  /** 3行のストアと、並べ替え対象（先頭行）を返す。 */
  function makeOrderStore() {
    const store = createCalcStore({ locale: ref("ja"), t });
    for (const n of [1, 2, 3]) {
      addBoxRow(store, { boxId: `order-${n}`, pokedexId: 24 + n, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
    }
    const ids = store.rows.value.map((row) => row.id);
    return { store, ids, target: ids[0]! };
  }

  it("並べ替えドラッグ中の連続入れ替えは、間が空いても1本の履歴にまとめる", () => {
    const { store, ids, target } = makeOrderStore();

    // CalcPanel の onRowPointerDown / onRowDocPointerMove と同じ順序。
    // PC では 25px ごとに moveRow が走るため、1回のドラッグで複数回入れ替わる。
    vi.useFakeTimers();
    try {
      store.dragRowId.value = target;
      store.moveRowDown(target);
      // ゆっくり動かしても割れないこと（時間ではなくドラッグで区切る）
      vi.advanceTimersByTime(5_000);
      store.moveRowDown(target);
      store.dragRowId.value = null;
    } finally {
      vi.useRealTimers();
    }
    expect(store.rows.value.map((row) => row.id)).toEqual([ids[1], ids[2], target]);

    store.undo();

    expect(store.rows.value.map((row) => row.id)).toEqual(ids);
    // 次の undo が行追加まで戻る＝ドラッグぶんの履歴はちょうど1本だった
    store.undo();
    expect(store.rows.value.map((row) => row.id)).toEqual(ids.slice(0, 2));
  });

  it("ドラッグを2回続けたら履歴も2本になる", () => {
    const { store, ids, target } = makeOrderStore();

    store.dragRowId.value = target;
    store.moveRowDown(target);
    store.dragRowId.value = null;
    store.dragRowId.value = target;
    store.moveRowDown(target);
    store.dragRowId.value = null;

    store.undo();

    expect(store.rows.value.map((row) => row.id)).toEqual([ids[1], target, ids[2]]);
  });

  it("↑↓ボタンの並べ替えは1クリックずつ undo できる", () => {
    const { store, ids, target } = makeOrderStore();

    // ドラッグ中ではないので、連続クリックでもまとめない
    store.moveRowDown(target);
    store.moveRowDown(target);

    store.undo();

    expect(store.rows.value.map((row) => row.id)).toEqual([ids[1], target, ids[2]]);
  });

  it("undo/redo の直後に同じ欄を触っても、その編集だけを undo できる", () => {
    const store = createCalcStore({ locale: ref("ja"), t });

    store.onBoostCandyRemainingInput("100");
    store.undo();
    store.redo();
    expect(store.boostCandyRemaining.value).toBe(100);

    // redo で積み直したエントリへ吸われると、この undo が 100 ではなく null まで戻る
    store.onBoostCandyRemainingInput("200");
    store.undo();

    expect(store.boostCandyRemaining.value).toBe(100);
  });

  it("アメブ種別の undo は種別・上限・再計算行をまとめて戻す", () => {
    const { store } = makeStore();
    store.boostCandyRemaining.value = 321;
    const beforeKind = store.boostKind.value;
    const beforeRows = JSON.parse(JSON.stringify(store.rows.value)) as CalcRow[];
    const nextKind = beforeKind === "mini" ? "full" : "mini";

    store.setSlotBoostKind(nextKind);
    expect(store.boostKind.value).toBe(nextKind);
    store.undo();

    expect(store.boostKind.value).toBe(beforeKind);
    expect(store.boostCandyRemaining.value).toBe(321);
    expect(store.rows.value).toEqual(beforeRows);
  });

  it("配分方針の undo は無関係なかけら在庫を動かさない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    const before = store.itemCompareMode.value;
    const next = before === "legacyImproved" ? "surplusFirst" : "legacyImproved";

    store.setItemCompareMode(next);
    store.totalShards.value = 4567;
    store.undo();

    expect(store.itemCompareMode.value).toBe(before);
    expect(store.totalShards.value).toBe(4567);
  });

  it("スロット並べ替えは選択中スロットと一緒に undo できる", async () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "slot-a", srcLevel: 10, expType: 600, nature: "normal" });
    store.switchToSlot(1);
    addBoxRow(store, { boxId: "slot-b", srcLevel: 10, expType: 600, nature: "normal" });
    await nextTick();
    const beforeSlots = store.slots.value.map((slot) => slot?.rows[0]?.boxId);
    const beforeActive = store.activeSlotTab.value;

    store.swapSlots(1, 0);
    store.undo();

    expect(store.slots.value.map((slot) => slot?.rows[0]?.boxId)).toEqual(beforeSlots);
    expect(store.activeSlotTab.value).toBe(beforeActive);
    expect(store.rows.value[0]?.boxId).toBe("slot-b");
  });

  it("undo は3回より多く遡れる", () => {
    const store = makeQuotaStore("5000");
    for (const n of [4, 5, 6]) {
      addBoxRow(store, { boxId: `quota-${n}`, pokedexId: 24 + n, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    }
    expect(store.rows.value.length).toBe(6);

    // 1行ずつ消す。削除は1回ごとに undo を積む
    while (store.rows.value.length > 0) store.removeRowById(store.rows.value[0]!.id);
    expect(store.rows.value.length).toBe(0);

    // 上限が3のままなら、古い3件が押し出されて3行しか戻らない
    for (let i = 0; i < 6; i++) store.undo();
    expect(store.rows.value.length).toBe(6);
  });

  it("addRows は計算機に無い個体だけを1匹ずつ追加したときと同じ割り当てで足し、undo 1回で戻る", async () => {
    const items = [4, 5, 6].map((n) => ({
      // addRows は目標Lvの既定値（60）で足す
      boxId: `quota-${n}`, pokedexId: 24 + n, srcLevel: 10, expType: 600 as const, nature: "normal" as const,
    }));
    // 枠が足りず、途中の行でアメブ境界ができる状態で比べる
    const sequential = makeQuotaStore("1200");
    for (const item of items) addBoxRow(sequential, item);
    const bulk = makeQuotaStore("1200");
    for (const item of items) setBoxIndividual(bulk, item);
    const before = JSON.parse(JSON.stringify(bulk.rows.value)) as CalcRow[];

    // 既存行（quota-1）と重複指定は飛ばす
    expect(bulk.addRows(["quota-1", ...items.map((item) => item.boxId), items[0]!.boxId])).toBe(3);

    const strip = (rows: readonly CalcRow[]) => rows.map(({ id: _id, ...rest }) => rest);
    expect(strip(bulk.rows.value)).toEqual(strip(sequential.rows.value));
    expect(bulk.rows.value.slice(3).some((row) => row.boostOrExpAdjustment !== undefined)).toBe(true);
    expect(bulk.rows.value.slice(0, 3)).toEqual(before);
    expect(bulk.activeRowId.value).toBe(bulk.rows.value[5]!.id);

    const added = JSON.parse(JSON.stringify(bulk.rows.value)) as CalcRow[];
    bulk.undo();
    expect(bulk.rows.value).toEqual(before);
    // 消えた行を選択中のまま残さない（行の並びを見る watcher が補正する）
    await nextTick();
    expect(bulk.activeRowId.value).toBe(before[0]!.id);
    bulk.redo();
    expect(bulk.rows.value).toEqual(added);
    expect(bulk.addRows(["quota-1"])).toBe(0);

    // 続けて行う別の追加は、別の履歴になる
    setBoxIndividual(bulk, { ...items[0]!, boxId: "quota-7", pokedexId: 31 });
    bulk.addRows(["quota-7"]);
    bulk.undo();
    expect(bulk.rows.value).toEqual(added);
  });

  it("既定アメブ目標Lvは行追加とリセットの初期値になり、目標Lvを超えない", () => {
    // 枠が潤沢な状態で見る（枠が足りない行は下の「境界」テストのとおり実投入数へ下がる）
    const store = makeQuotaStore("5000");
    store.setDefaultBoostReachLevel(35);

    addBoxRow(store, { boxId: "quota-4", pokedexId: 30, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    expect(store.rows.value[3]!.boostReachLevel).toBe(35);

    // 目標Lvが既定値より低い行では目標Lvへ収める
    addBoxRow(store, { boxId: "quota-5", pokedexId: 31, srcLevel: 10, dstLevelDefault: 20, expType: 600, nature: "normal" });
    expect(store.rows.value[4]!.boostReachLevel).toBe(20);

    // 既存行はリセットを通したときだけ効く
    store.resetRowBoostCandy(store.rows.value[0]!.id);
    expect(store.rows.value[0]!.boostReachLevel).toBe(35);
  });

  /**
   * 個数指定があると目標Lvは `(m, n)` の出力なので、**保存値は収めない**（§15.9）。
   * 過大に見えないのは表示側が `min(保存値, 目標Lv, T')` を通すからで、
   * そのクランプを外すと「目標Lv40 の行にアメブ目標Lv60」が出る（2026-07-31 に一度壊した）。
   */
  it("個数指定があってもリセットの既定アメブ目標Lvは目標Lvを超えて見えない", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("5000");
    store.setDefaultBoostReachLevel(60);
    addBoxRow(store, { boxId: "reset-with-target", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setBoostLevel(id, 30);
    store.onRowCandyTarget(id, "300");

    for (const reset of [() => store.resetRowBoostCandy(id), () => store.resetAllBoostCandy()]) {
      reset();
      const row = store.rows.value.find((r) => r.id === id)!;
      const view = store.rowsView.value.find((r) => r.id === id)!;
      expect(row.candyTarget).toBe(300);
      // **見るのは表示値。** 保存値は意図として収めない（§10.18 / §15.9）ので 60 のまま残る
      expect(view.ui.boostReachLevel).toBeLessThanOrEqual(row.dstLevel);
      expect(view.ui.boostReachLevel).toBeLessThan(60);
    }
  });

  it("アメブ種別を「なし」にした時点でもアメブ目標Lvは既定値へ戻る（§4.9）", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("5000");
    store.setDefaultBoostReachLevel(60);
    addBoxRow(store, { boxId: "none-reset", pokedexId: 25, srcLevel: 10, dstLevelDefault: 70, expType: 600, nature: "normal" });
    const id = store.rows.value[0]!.id;
    store.setBoostLevel(id, 30);
    expect(rowOf(store, id).boostReachLevel).toBe(30);

    // 「なし」でもアメブ目標Lvの欄が消えるだけで、保存値は既定値へ戻っている
    store.setSlotBoostKind("none");
    expect(rowOf(store, id).boostReachLevel).toBe(60);
    expect(rowOf(store, id).boostOrExpAdjustment).toBeUndefined();
  });

  it("既定アメブ目標Lvは MAX_LEVEL で頭打ちにし、Lvとして無効な入力は未設定へ倒す", () => {
    const store = makeQuotaStore("5000");

    store.setDefaultBoostReachLevel(999);
    expect(store.defaultBoostReachLevel.value).toBe(MAX_LEVEL);

    // Lv0 は Lv として意味を持たない。空欄と同じ「目標Lvと同じ」へ倒す
    store.setDefaultBoostReachLevel(0);
    expect(store.defaultBoostReachLevel.value).toBeNull();

    store.setDefaultBoostReachLevel(35);
    store.setDefaultBoostReachLevel(null);
    expect(store.defaultBoostReachLevel.value).toBeNull();
  });

  it("元Lvの変更ではアメブ目標Lvを既定値へ戻さない", () => {
    // 元Lv変更は「条件が変わったので個数だけ引き直す」場面。
    // アメブ目標Lvはユーザーの意図なので、リセット操作でないかぎり触らない。
    const store = makeQuotaStore("5000");
    const id = store.rows.value[0]!.id;
    store.setDefaultBoostReachLevel(35);
    store.setBoostLevel(id, 30);
    expect(store.rows.value[0]!.boostReachLevel).toBe(30);

    store.setSrcLevel(id, 12);

    expect(store.rows.value[0]!.boostReachLevel).toBe(30);
  });

  it("アメブ境界の行は個数だけでなくアメブ目標Lvも実投入数の到達点まで下げる", () => {
    // §9.2: 元Lv変更後も明示個数を保ち、新条件の上限を超える分だけ縮める。
    const store = makeQuotaStore();
    const [first, boundary, below] = store.rows.value;

    expect(first!.boostReachLevel).toBe(40);
    expect(boundary!.boostReachLevel).toBeGreaterThan(10);
    expect(boundary!.boostReachLevel).toBeLessThan(40);
    expect(below!.boostReachLevel).toBe(10);

    // 表示（個数から逆算）と保存値が一致する
    expect(store.rowsView.value.map((row) => row.ui.boostReachLevel))
      .toEqual(store.rows.value.map((row) => row.boostReachLevel));

    const countBefore = boundary!.boostOrExpAdjustment!;
    // §9.2: 明示個数は保持し、更新後の目標上限を超えた分だけ縮める。枠は配り直さない。
    store.setSrcLevel(boundary!.id, 12);
    const countAfter = store.rows.value[1]!.boostOrExpAdjustment;
    expect(countAfter).toBeDefined();
    expect(countAfter).toBeLessThanOrEqual(countBefore);
    expect(store.rowsView.value[1]!.ui.boostQuotaViolation).toBeNull();
  });

  it("睡眠目標の設定はアメブ個数をリセットせず、押し下げるだけ", () => {
    const store = makeQuotaStore();
    const id = store.rows.value[1]!.id;
    const before = store.rows.value[1]!.boostOrExpAdjustment;
    expect(before).toBeGreaterThan(0);

    store.setRowSleepTargetHours(id, 1000);

    // 保存値は残る（アメブ目標Lvと同じ扱い。押し下げは実効値で起きる）
    expect(store.rows.value[1]!.boostOrExpAdjustment).toBe(before);
    // 個数指定だけは外れる（前の目標の ceil 余剰EXPを持ち越さないため）
    expect(store.rows.value[1]!.candyTarget).toBeUndefined();
    // 操作していないのに超過扱いにならない
    expect(store.rowsView.value[1]!.ui.boostQuotaViolation).toBeNull();
    expect(store.rowsView.value[1]!.ui.boostCandyInput).toBeLessThanOrEqual(before!);
  });

  it("アメブなしの種別では明示的な0を焼き付けない", () => {
    const store = makeQuotaStore();
    expect(store.rows.value[2]!.boostOrExpAdjustment).toBe(0);

    store.setSlotBoostKind("none");
    expect(store.rows.value.map((row) => row.boostOrExpAdjustment)).toEqual([undefined, undefined, undefined]);

    // full へ戻すと配り直される。種別変更でアメブ上限も既定（3500）へ戻るため全行が満額もらえる
    store.setSlotBoostKind("full");
    expect(store.boostCandyRemaining.value).toBeNull();
    expect(store.rows.value.map((row) => row.boostOrExpAdjustment)).toEqual([undefined, undefined, undefined]);

    // 上限を絞って配り直せば、また境界より下に 0 が入る
    store.onBoostCandyRemainingInput("500");
    store.resetAllBoostCandy();
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    expect(store.rows.value[2]!.boostOrExpAdjustment).toBe(0);
  });

  /**
   * §11.4-B。元の不具合は「往復のたびに値が変わり続ける（収束しない）」ことだった。
   *
   * **アメブ種別が変われば 1個あたりのEXPが変わるので、アメブは既定値で計算し直す**
   * （§4.11）。持ち越すのは個数指定だけで、アメブ目標Lvと
   * アメブ個数は戻らない。**固定するのは「1往復で収束し、以後は動かない」こと。**
   */
  it("アメブ種別 full→none→full ではアメブを既定値で計算し直し、以後は動かない（§11.4-B）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 40);
    store.onRowCandyTarget(id, "300");

    store.setSlotBoostKind("none");
    store.setSlotBoostKind("full");
    const first = { ...rowOf(store, id) };

    // 個数指定は持ち越す。アメブ個数は導出へ戻る
    expect(first.candyTarget).toBe(300);
    expect(first.boostOrExpAdjustment).toBeUndefined();

    // 2往復目以降は1ミリも動かない（発散しない）
    for (let i = 0; i < 3; i++) {
      store.setSlotBoostKind("none");
      store.setSlotBoostKind("full");
      expect(rowOf(store, id)).toEqual(first);
    }
    // mini 経由でも同じ地点へ収束する（種別ごとに別の値が焼き付かない）
    store.setSlotBoostKind("mini");
    store.setSlotBoostKind("full");
    expect(rowOf(store, id)).toEqual(first);
  });

  describe("アメブ種別の変更・リセットで、個数指定の無い行は目標のLv内EXPを消す（D-4）", () => {
    // 行B（ラティアス Lv50→54）はアメブ個数300で Lv54＋3090 へ押し上がる。ミニブの枠350は上の行Aが使い切る
    const makeFractionRow = () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "kind-upper", pokedexId: 25, srcLevel: 10, dstLevelDefault: 70, expType: 600, nature: "normal" });
      addBoxRow(store, { boxId: "kind-fraction", pokedexId: 380, srcLevel: 50, dstLevelDefault: 54, expType: 1080, nature: "normal" });
      const id = store.rows.value[1]!.id;
      store.onRowBoostCandy(id, "300");
      // 前提: 目標が個数の届く点まで押し上がっている
      expect(pick(rowOf(store, id))).toEqual({ dst: 54, dstExp: 3090 });
      return { store, id };
    };
    const pick = (row: CalcRow) => ({ dst: row.dstLevel, dstExp: row.dstExpInLevel ?? 0 });

    it("フル→ミニブでも、フル→なし→ミニブと同じく端数が消える", () => {
      const direct = makeFractionRow();
      direct.store.setSlotBoostKind("mini");
      const viaNone = makeFractionRow();
      viaNone.store.setSlotBoostKind("none");
      viaNone.store.setSlotBoostKind("mini");

      expect(pick(rowOf(direct.store, direct.id))).toEqual({ dst: 54, dstExp: 0 });
      expect(pick(rowOf(viaNone.store, viaNone.id))).toEqual({ dst: 54, dstExp: 0 });
    });

    it("種別を戻しても端数は戻らない。戻すのは元に戻すボタン", () => {
      const { store, id } = makeFractionRow();
      store.setSlotBoostKind("mini");
      store.setSlotBoostKind("full");
      expect(pick(rowOf(store, id))).toEqual({ dst: 54, dstExp: 0 });

      store.undo();
      store.undo();
      expect(pick(rowOf(store, id))).toEqual({ dst: 54, dstExp: 3090 });
    });

    // リセットも同じ配り直しなので、枠が足りるかどうかで端数が割れないようにそろえる
    for (const kind of ["full", "mini"] as const) {
      it(`${kind}: 行のリセットでも全体リセットでも、枠の残りに関係なく端数が消える`, () => {
        for (const reset of ["row", "all"] as const) {
          const { store, id } = makeFractionRow();
          store.setSlotBoostKind(kind);
          store.onRowBoostCandy(id, "300");
          const pushed = pick(rowOf(store, id));
          if (reset === "row") store.resetRowBoostCandy(id);
          else store.resetAllBoostCandy();
          expect(pick(rowOf(store, id)), `${reset}（前 ${JSON.stringify(pushed)}）`).toEqual({ dst: 54, dstExp: 0 });
        }
      });
    }

    it("個数指定のある行は、個数指定から目標を引き直す（端数は消さない）", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "kind-candy-target", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.onRowCandyTarget(id, "300");
      store.setSlotBoostKind("mini");
      const row = rowOf(store, id);
      const expected = targetFromCandy({
        srcLevel: 10, expGot: 0, candyTarget: 300,
        boostCandy: store.rowsView.value[0]!.ui.boostCandyInput,
        expType: 600, nature: "normal", boostKind: "mini",
      });
      expect(row.candyTarget).toBe(300);
      expect(pick(row)).toEqual({ dst: expected.level, dstExp: expected.expInLevel });
      expect(expected.expInLevel).toBeGreaterThan(0);
    });
  });

  it("上位行の明示アメブ変更後に同じ上限を再確定しても下位行を壊さない（§11.4-C）", () => {
    const { store, id } = makeStore();
    store.onBoostCandyRemainingInput("400");
    addBoxRow(store, { boxId: "box-lower", pokedexId: 26, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    const lowerId = store.rows.value[1]!.id;
    store.onRowCandyTarget(lowerId, "300");
    store.onRowBoostCandy(id, "390");
    const lowerBefore = { ...rowOf(store, lowerId) };

    store.onBoostCandyRemainingInput("400");

    expect(rowOf(store, lowerId)).toEqual(lowerBefore);
  });

  it("アメブ上限を途中桁で渡しても最終700の状態は直接入力と一致する（§11.5）", () => {
    const direct = makeStore();
    direct.store.onBoostCandyRemainingInput("700");

    const typed = makeStore();
    typed.store.onBoostCandyRemainingInput("7");
    typed.store.onBoostCandyRemainingInput("70");
    typed.store.onBoostCandyRemainingInput("700");

    expect(typed.store.rows.value.map(({ id: _id, ...row }) => row))
      .toEqual(direct.store.rows.value.map(({ id: _id, ...row }) => row));
    expect(typed.store.rowsView.value.map((row) => row.ui.boostCandyInput))
      .toEqual(direct.store.rowsView.value.map((row) => row.ui.boostCandyInput));
  });

  it("目標Lv 59→60→59 の往復で明示アメブ400を削らない（§11.8-d）", () => {
    const { store, id } = makeStore();
    store.setSlotBoostKind("full");
    store.setDstLevel(id, 59);
    store.onRowBoostCandy(id, "400");
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(400);

    store.setDstLevel(id, 60);
    store.setDstLevel(id, 59);

    expect(rowOf(store, id).boostOrExpAdjustment).toBe(400);
  });

  it("目標Lvを下げて明示個数が上限を超えたら、目標到達数まで縮める（§9.2）", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    addBoxRow(store, {
      boxId: "lower-target-explicit",
      pokedexId: 25,
      srcLevel: 28,
      dstLevelDefault: 70,
      expType: 600,
      nature: "normal",
    });
    const id = store.rows.value[0]!.id;
    const initialMax = store.rowsView.value[0]!.ui.boostCandyInputMax;
    store.onRowBoostCandy(id, String(initialMax));
    expect(rowOf(store, id).boostOrExpAdjustment).toBe(initialMax);

    store.setDstLevel(id, 40);
    const row = rowOf(store, id);
    const targetMax = calcExpAndCandy({
      srcLevel: row.srcLevel,
      dstLevel: 40,
      dstExpInLevel: 0,
      expType: row.expType,
      nature: row.nature,
      boost: store.boostKind.value,
      expGot: 0,
    }).candy;
    expect(targetMax).toBeLessThan(initialMax);
    expect(row.dstLevel).toBe(40);
    expect(row.dstExpInLevel).toBe(0);
    expect(row.candyTarget).toBeUndefined();
    expect(row.boostOrExpAdjustment).toBe(targetMax);
  });

  it("グローバル睡眠設定の変更でも個数指定があるときの最終目標が追従する（§11.10）", () => {
    const { store, id } = makeStore();
    store.setRowSleepTargetHours(id, 1000);
    store.onRowCandyTarget(id, "300");
    const before = { ...rowOf(store, id) };

    store.updateSleepSettings({ sleepExpBonusCount: 5 });
    const after = rowOf(store, id);

    expect(after.candyTarget).toBe(300);
    expect(after.dstLevel > before.dstLevel
      || (after.dstLevel === before.dstLevel && (after.dstExpInLevel ?? 0) > (before.dstExpInLevel ?? 0))).toBe(true);
  });

  it("個数指定なし→必要数→空欄: 目標Lvとアメ合計は変わらず、個数指定の間は全部アメブ（Lv70 に届かないので置換しない）", () => {
    const { store, id } = makeStore();
    const beforeRow = { ...rowOf(store, id) };
    const beforeView = store.rowsView.value.find((row) => row.id === id)!;
    const needed = minCandyForTarget({
      srcLevel: beforeRow.srcLevel,
      targetLevel: beforeRow.dstLevel,
      targetExpInLevel: beforeRow.dstExpInLevel,
      expType: beforeRow.expType,
      nature: beforeRow.nature,
      boostKind: store.boostKind.value,
      boostCandy: beforeView.ui.boostCandyInput,
      expGot: 0,
    });
    const snap = () => {
      const row = rowOf(store, id);
      const view = store.rowsView.value.find((item) => item.id === id)!;
      return {
        dstLevel: row.dstLevel,
        targetExpToNextLevel: view.targetExpToNextLevel,
        totalCandy: minCandyForTarget({
          srcLevel: row.srcLevel,
          targetLevel: row.dstLevel,
          targetExpInLevel: row.dstExpInLevel,
          expType: row.expType,
          nature: row.nature,
          boostKind: store.boostKind.value,
          boostCandy: view.ui.boostCandyInput,
          expGot: 0,
        }),
      };
    };
    const baseline = snap();
    // 個数指定なしの行はアメブ100%で目標Lvへ届くので、最後の1個を通常アメへ置換している（前提）
    expect(beforeView.ui.boostCandyInput).toBe(needed - 1);

    // 個数指定のある行はアメ数で目標が動くので置換しない（Lv70 へ届くときだけ）。
    // 全部アメブになり、同じアメ数・同じLvのまま到達点がLv内で少し先へ進む
    store.onRowCandyTarget(id, String(needed));
    const withCandyTarget = snap();
    expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(needed);
    expect(withCandyTarget.dstLevel).toBe(baseline.dstLevel);
    expect(withCandyTarget.totalCandy).toBe(baseline.totalCandy);
    expect(withCandyTarget.targetExpToNextLevel).toBeLessThan(baseline.targetExpToNextLevel);

    // 空欄に戻すと Lv内EXP は 0 に戻り、元の内訳・目標に戻る
    store.onRowCandyTarget(id, "");
    expect(snap()).toEqual(baseline);
  });

});

describe("useCalcStore: すべて睡眠", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  function addRows(count = 3) {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("500");
    for (let index = 0; index < count; index++) {
      addBoxRow(store, {
        boxId: `all-sleep-${index}`,
        pokedexId: [25, 133, 152][index]!,
        srcLevel: 10,
        dstLevelDefault: 40,
        expType: 600,
        nature: "normal",
      });
    }
    return store;
  }

  function plannerInputFor(store: CalcStore, plentiful: boolean) {
    return buildLevelPlannerInput(store.rowsView.value.map((row) => ({
      id: row.id,
      pokedexId: row.pokedexId,
      title: row.title,
      pokemonType: row.pokemonType,
      srcLevel: row.srcLevel,
      dstLevel: row.dstLevel,
      dstExpInLevel: row.dstExpInLevel,
      expRemaining: row.expRemaining,
      expType: row.expType,
      nature: row.nature,
      boostReachLevel: row.boostReachLevel,
      candyTarget: row.candyTarget,
      boostOrExpAdjustment: row.boostOrExpAdjustment,
      boostCandyInput: row.ui.boostCandyInput,
      sleepExp: 0,
      candyPolicy: sleepTargetTraits(row).candy,
    })), {
      candyInventory: {
        species: plentiful ? { "25": 10_000, "133": 10_000, "152": 10_000 } : {},
        typeCandy: {},
        universal: { s: 0, m: 0, l: 0 },
      },
      dreamShards: plentiful ? 10_000_000 : 0,
      boost: { kind: store.boostKind.value, limit: 500 },
      itemCompareMode: "surplusFirst",
    })!;
  }

  it.each([
    { modeIndex: 0, plentiful: true },
    { modeIndex: 1, plentiful: true },
    { modeIndex: 0, plentiful: false },
    { modeIndex: 1, plentiful: false },
  ])("§13-1A: 休眠アメブ値が planner 結果と下位行の枠を変えない ($modeIndex, plentiful=$plentiful)", ({ modeIndex, plentiful }) => {
    const store = addRows();
    const modeId = store.rows.value[modeIndex]!.id;
    store.setRowSleepTarget(modeId, "all");
    store.resetAllBoostCandy();
    const stableRows = JSON.parse(JSON.stringify(store.rows.value)) as CalcRow[];
    const results = [undefined, 0, 10_000].map((dormant) => {
      store.rows.value = stableRows.map((row) => row.id === modeId
        ? { ...row, boostOrExpAdjustment: dormant }
        : { ...row });
      const views = store.rowsView.value;
      expect(views[modeIndex]!.ui.boostCandyInput).toBe(0);
      const input = plannerInputFor(store, plentiful);
      expect(input.pokemonList[modeIndex]).toMatchObject({
        requestedBoostCandy: 0,
        candyTarget: { totalCandyUnits: 0, boostedCandyUnits: 0 },
      });
      const result = solveLevelPlan(input);
      return {
        lowerBoost: views.slice(modeIndex + 1).map(row => row.ui.boostCandyInput),
        result: { ...result, performance: undefined },
      };
    });
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  function makeAllocationPair() {
    const withMode = addRows(3);
    const modeId = withMode.rows.value[0]!.id;
    withMode.setRowSleepTarget(modeId, "all");
    withMode.resetAllBoostCandy();

    const control = createCalcStore({ locale: ref("ja"), t });
    control.setSlotBoostKind("full");
    control.onBoostCandyRemainingInput("500");
    for (let index = 1; index < 3; index++) {
      addBoxRow(control, {
        boxId: `control-${index}`,
        pokedexId: [25, 133, 152][index]!,
        srcLevel: 10,
        dstLevelDefault: 40,
        expType: 600,
        nature: "normal",
      });
    }
    control.resetAllBoostCandy();
    return { withMode, control, modeId };
  }

  function expectModeConsumesNoQuota(
    withMode: CalcStore,
    control: CalcStore,
    modeId: string,
  ) {
    expect(withMode.rows.value[0]!.sleepTargetMode).toBe("all");
    expect(withMode.rowsView.value[0]!.ui.boostCandyInput).toBe(0);
    expect(withMode.rowsView.value.slice(1).map(row => row.ui.boostCandyInput))
      .toEqual(control.rowsView.value.map(row => row.ui.boostCandyInput));
    expect(plannerInputFor(withMode, true).pokemonList.find(row => row.pokemonId === modeId)?.requestedBoostCandy).toBe(0);
  }

  it("§13-1c: 全体リセットとアメブ種別変更でモード行へ付与せず、下段へ対照と同数を配る", () => {
    const { withMode, control, modeId } = makeAllocationPair();
    withMode.rows.value[0] = {
      ...withMode.rows.value[0]!,
      boostOrExpAdjustment: 347,
      boostReachLevel: 20,
    };
    withMode.resetAllBoostCandy();
    control.resetAllBoostCandy();
    expect(withMode.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    expect(withMode.rows.value[0]!.boostReachLevel).toBe(40);
    expectModeConsumesNoQuota(withMode, control, modeId);

    for (const kind of ["mini", "none", "full"] as const) {
      withMode.setSlotBoostKind(kind);
      control.setSlotBoostKind(kind);
      expect(withMode.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
      expect(withMode.rows.value[0]!.boostReachLevel).toBe(40);
      expectModeConsumesNoQuota(withMode, control, modeId);
    }
  });

  it("§13-1c: 現在Lv変更とボックス同期ではモードを保ち、アメブ目標Lvを維持して下段枠を奪わない", () => {
    const currentLevelPair = makeAllocationPair();
    currentLevelPair.withMode.rows.value[0] = {
      ...currentLevelPair.withMode.rows.value[0]!,
      boostOrExpAdjustment: 347,
      boostReachLevel: 35,
    };
    currentLevelPair.withMode.setSrcLevel(currentLevelPair.modeId, 15);
    // §9.2: 明示個数は上限まで引いて保つが、上限0の行へは明示0を焼き付けず未入力へ戻す（§11.11）。
    expect(currentLevelPair.withMode.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    expect(currentLevelPair.withMode.rows.value[0]!.boostReachLevel).toBe(35);
    expectModeConsumesNoQuota(currentLevelPair.withMode, currentLevelPair.control, currentLevelPair.modeId);

    const syncPair = makeAllocationPair();
    syncPair.withMode.rows.value[0] = {
      ...syncPair.withMode.rows.value[0]!,
      boostOrExpAdjustment: 347,
      boostReachLevel: 35,
    };
    addBoxRow(syncPair.withMode, {
      boxId: "all-sleep-0",
      pokedexId: 25,
      srcLevel: 15,
      dstLevelDefault: 40,
      expType: 600,
      nature: "normal",
    });
    // §9.2: ボックス同期も現在Lvの変更と同じ扱い（上限0なので未入力へ戻る）。
    expect(syncPair.withMode.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    expect(syncPair.withMode.rows.value[0]!.boostReachLevel).toBe(35);
    expectModeConsumesNoQuota(syncPair.withMode, syncPair.control, syncPair.modeId);
  });

  it("§13-2: モード中は休眠値を保持し、OFF時の遅延リセットで目標Lvを再上昇させない", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setDstLevel(id, 60);
    store.setBoostLevel(id, 60);
    const row = store.rows.value[0]!;
    const boostCount = minBoostForTarget({
      srcLevel: row.srcLevel,
      targetLevel: 60,
      targetExpInLevel: 0,
      expType: row.expType,
      nature: row.nature,
      boostKind: store.boostKind.value,
      maxBoost: Number.MAX_SAFE_INTEGER,
      expGot: 0,
    });
    store.onRowBoostCandy(id, String(boostCount));
    const dormant = {
      boostReachLevel: store.rows.value[0]!.boostReachLevel,
      boostOrExpAdjustment: store.rows.value[0]!.boostOrExpAdjustment,
    };

    store.setRowSleepTarget(id, "all");
    store.setDstLevel(id, 55);
    expect(store.rows.value[0]).toMatchObject({
      sleepTargetMode: "all",
      dstLevel: 55,
      ...dormant,
    });

    store.setRowSleepTarget(id, undefined);
    expect(store.rows.value[0]!.sleepTargetMode).toBeUndefined();
    expect(store.rows.value[0]!.dstLevel).toBe(55);
    expect(store.rows.value[0]!.boostReachLevel).toBe(55);
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
  });

  describe("§5.2: 性格変更で保存アメブから目標Lvを引き直すのはアメを配る行だけ", () => {
    /** アメブ個数が目標Lv60の全体を賄う行（性格変更で引き直しの対象になる形）を作る。 */
    function makeCoveringBoostRow() {
      const store = addRows(1);
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 10_000);
      store.setDstLevel(id, 60);
      store.setBoostLevel(id, 60);
      const row = store.rows.value[0]!;
      const boostCount = minBoostForTarget({
        srcLevel: row.srcLevel,
        targetLevel: 60,
        targetExpInLevel: 0,
        expType: row.expType,
        nature: row.nature,
        boostKind: store.boostKind.value,
        maxBoost: Number.MAX_SAFE_INTEGER,
        expGot: 0,
      });
      store.onRowBoostCandy(id, String(boostCount));
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(boostCount);
      return { store, id };
    }

    const target = (row: CalcRow) => [row.dstLevel, row.dstExpInLevel ?? 0];

    it("睡眠目標なしの行は従来どおり引き直し、目標が先へ進む", () => {
      const { store, id } = makeCoveringBoostRow();
      const before = target(store.rows.value[0]!);
      store.setNature(id, "up");
      expect(target(store.rows.value[0]!)).not.toEqual(before);
    });

    it("すべて睡眠の行は、休眠中のアメブ個数で目標Lvを書き換えない", () => {
      const { store, id } = makeCoveringBoostRow();
      store.setRowSleepTarget(id, "all");
      store.setDstLevel(id, 55);
      const before = JSON.parse(JSON.stringify(store.rows.value[0])) as CalcRow;

      store.setNature(id, "up");
      expect(store.rows.value[0]).toEqual({ ...before, nature: "up" });
      store.setNature(id, "down");
      expect(store.rows.value[0]).toEqual({ ...before, nature: "down" });
    });
  });

  describe("アメを配らないモードを外すとき、アメブ個数を消すのは届くLvが目標Lvを超えたときだけ（2026-10-24）", () => {
    // アメブ個数40 で届く点（Lv17＋330EXP）まで目標が押し上がった行。モードに入ると目標のLv内EXPは 0 になる
    const makePushedRow = () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "leave-pushed", pokedexId: 25, srcLevel: 10, dstLevelDefault: 10, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.onRowBoostCandy(id, "40");
      return { store, id };
    };
    const pick = (row: CalcRow) => ({ n: row.boostOrExpAdjustment, dst: row.dstLevel, dstExp: row.dstExpInLevel });

    for (const mode of ["all", "nap", "napTicket"] as const) {
      it(`${mode} を入れて外しただけなら、アメブ個数と目標が元に戻る`, () => {
        const { store, id } = makePushedRow();
        const before = pick(store.rows.value[0]!);
        // 前提: 目標が個数の届く点まで押し上がっている
        expect(before).toEqual({ n: 40, dst: 17, dstExp: 330 });

        store.setRowSleepTarget(id, mode);
        expect(store.rows.value[0]!.dstExpInLevel).toBeFalsy();
        store.setRowSleepTarget(id, undefined);
        expect(pick(store.rows.value[0]!)).toEqual(before);
      });

      it(`${mode} の間も、アメブ目標Lvは個数の届くLvのまま見せる`, () => {
        const { store, id } = makePushedRow();
        expect(store.rowsView.value[0]!.ui.boostReachLevel).toBe(17);

        store.setRowSleepTarget(id, mode);
        expect(store.rowsView.value[0]!.ui.boostReachLevel).toBe(17);
        store.setRowSleepTarget(id, undefined);
        expect(store.rowsView.value[0]!.ui.boostReachLevel).toBe(17);
      });
    }

    it("モードの間に目標Lvを個数の届くLvより下げたら、アメブ目標Lvも目標Lvまでに収めて見せる", () => {
      const { store, id } = makePushedRow();
      store.setRowSleepTarget(id, "all");
      store.setDstLevel(id, 15);
      expect(store.rowsView.value[0]!.ui.boostReachLevel).toBe(15);
      store.setRowSleepTarget(id, undefined);
      expect(store.rowsView.value[0]!.ui.boostReachLevel).toBe(15);
    });

    it("モードの間に目標Lvを個数の届くLvより下げたら、外すときにアメブ個数を未入力へ戻す（対照）", () => {
      const { store, id } = makePushedRow();
      store.setRowSleepTarget(id, "all");
      store.setDstLevel(id, 15);
      store.setRowSleepTarget(id, undefined);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
      expect(store.rows.value[0]!.dstLevel).toBe(15);
    });
  });

  it("§2.10: モード中はストアAPIからアメ3入力と行リセットを変更できない", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.onRowBoostCandy(id, "25");
    store.setRowSleepTarget(id, "all");
    const before = JSON.parse(JSON.stringify(store.rows.value[0])) as CalcRow;

    store.onRowCandyTarget(id, "100");
    store.onRowBoostCandy(id, "50");
    store.setBoostLevel(id, 30);
    store.resetRowBoostCandy(id);

    expect(store.rows.value[0]).toEqual(before);
  });

  it("アメ在庫＋睡眠: 4状態として排他になり、個数指定だけが失効してアメブは残る", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.updateSpeciesCandy(25, 100);
    store.onRowBoostCandy(id, "25");
    const dormant = store.rows.value[0]!.boostOrExpAdjustment;
    store.onRowCandyTarget(id, "40");
    expect(store.rows.value[0]!.candyTarget).toBe(40);

    store.setRowSleepTarget(id, "stock");
    expect(store.rows.value[0]).toMatchObject({
      sleepTargetMode: "stock",
      sleepTargetHours: undefined,
      // 個数指定は在庫が決めるので失効する（操作仕様§4.7）
      candyTarget: undefined,
      // stock も Lv ちょうど宣言なので、Lv内EXPは正規形の未設定へ戻す
      dstExpInLevel: undefined,
      // アメブは使えるので保存値も残る
      boostOrExpAdjustment: dormant,
    });

    // 個数指定はストアAPIからも受け付けない
    store.onRowCandyTarget(id, "100");
    expect(store.rows.value[0]!.candyTarget).toBeUndefined();

    // アメブは操作できる（睡眠EXPが 0 なので睡眠側の上限はかからない）。
    // ただし使えるアメは在庫までなので、在庫を入れてから操作する（在庫0の行は下のテストを参照）。
    store.onRowBoostCandy(id, "30");
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(30);

    store.setRowSleepTarget(id, 1000);
    expect(store.rows.value[0]!.sleepTargetMode).toBeUndefined();
    expect(store.rows.value[0]!.sleepTargetHours).toBe(1000);
    store.setRowSleepTarget(id, "stock");
    expect(store.rows.value[0]!.sleepTargetHours).toBeUndefined();
    store.undo();
    expect(store.rows.value[0]!.sleepTargetHours).toBe(1000);
    store.redo();
    expect(store.rows.value[0]!.sleepTargetMode).toBe("stock");
  });

  it("アメ在庫＋睡眠: 正規化の防御層が個数指定とLv内EXPを破棄する", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "stock");

    // 永続化データや将来の呼び出しから不正なanchorが入った状態を再現する。
    Object.assign(store.rows.value[0]!, { candyTarget: 40, dstExpInLevel: 123 });
    store.setNature(id, "up");

    expect(store.rows.value[0]!.candyTarget).toBeUndefined();
    expect(store.rows.value[0]!.dstExpInLevel).toBeUndefined();
  });

  it("アメ在庫＋睡眠: 使うアメ数は min(在庫, 目標に要る数) で、同系統は上の行から順に取る", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("none");
      // 26 は 25 と同じ系統なので、種族アメ在庫を取り合う。
      addBoxRow(store, { boxId: "upper", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      addBoxRow(store, { boxId: "lower", pokedexId: 26, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      const [upper, lower] = store.rows.value.map((row) => row.id);
      store.setRowSleepTarget(upper!, "stock");
      store.setRowSleepTarget(lower!, "stock");

      // 在庫が足りないときは上の行が取り切り、下の行へは回らない
      store.updateSpeciesCandy(25, 20);
      expect(store.rowStockCandyTargetFor(upper!)).toBe(20);
      expect(store.rowStockCandyTargetFor(lower!)).toBe(0);

      // 在庫が余るときは使い切らない。上が必要ぶんだけ取るので、下にも同じだけ回る
      store.updateSpeciesCandy(25, 100_000);
      const need = store.rowStockCandyTargetFor(upper!)!;
      expect(need).toBeGreaterThan(0);
      expect(need).toBeLessThan(100_000);
      expect(store.rowStockCandyTargetFor(lower!)).toBe(need);

      // 「アメ在庫＋睡眠」でない行は対象外
      store.setRowSleepTarget(lower!, undefined);
      expect(store.rowStockCandyTargetFor(lower!)).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  /**
   * 「アメ在庫＋睡眠」の行が使えるアメは在庫まで。アメブはその内数（`n ≤ m`）なので、
   * **入力欄の上限も在庫で止める**。
   *
   * 以前は MAX_LEVEL 基準の上限しか見ていなかったため、在庫256の行に400と入力でき、
   * 欄は400のまま結果だけ256になった（`resolveEffectiveBoostCandy` が実効値だけを絞るため）。
   */
  it("アメ在庫＋睡眠: 在庫減少は保存値を変えず、実効値・max だけを半ロックする（案内も破線も出さない）", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "stock-cap", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.setDstLevel(id, 70);
      store.updateSpeciesCandy(25, 350);
      store.setRowSleepTarget(id, "stock");
      const ui = () => store.rowsView.value.find((row) => row.id === id)!.ui;
      store.onRowBoostCandy(id, "300");
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(300);

      store.updateSpeciesCandy(25, 250);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(300);
      expect(ui().boostCandyInput).toBe(250);
      expect(ui().boostCandyInputMax).toBe(250);
      // 在庫で止まっても案内は出さない（アメを在庫の分だけ使い、残りは睡眠）。在庫をアメブにするか
      // 通常アメにするかはユーザーが決めるので、アメブ2欄に破線も出さない（2026-09-26）
      expect(ui().boostCapActive).toBe(false);
      expect(ui().boostSleepCapped).toBe(false);
      expect(ui().boostInputDisabled).toBe(false);

      // アメブ目標Lvは個数と同じ在庫上限を使うが、個数と違って超過値をクランプせず拒否する。
      const savedReachLevel = store.rows.value[0]!.boostReachLevel;
      store.setBoostLevel(id, ui().boostReachLevelMax + 1);
      expect(store.rows.value[0]!.boostReachLevel).toBe(savedReachLevel);

      // 上限超過中の下方向スピン相当も、大きい直接入力も在庫上限へ収束する。
      store.onRowBoostCandy(id, "299");
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(250);
      store.onRowBoostCandy(id, "999");
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(250);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: 在庫が潤沢なら警告せず、アメブ目標Lvから目標Lvも上げられる", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "stock-plenty", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 100_000);
      store.setRowSleepTarget(id, "stock");

      expect(store.rowStockCandyTargetFor(id)).toBeLessThan(100_000);
      expect(store.rowStockCandyAvailableFor(id)).toBe(100_000);
      expect(store.rowsView.value[0]!.ui.boostReachLevelMax).toBe(MAX_LEVEL);
      expect(store.rowsView.value[0]!.ui.boostCapActive).toBe(false);

      store.setBoostLevel(id, 45);
      expect(store.rows.value[0]!.boostReachLevel).toBe(45);
      expect(store.rows.value[0]!.dstLevel).toBe(45);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: アメブのリセットで通常アメを混ぜない（在庫を全部アメブで使う。2026-09-26）", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("9999");
      addBoxRow(store, { boxId: "stock-reset", pokedexId: 25, srcLevel: 10, dstLevelDefault: 70, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      // 目標に届かない在庫。在庫で届くのは Lv の途中
      store.updateSpeciesCandy(25, 257);
      store.setRowSleepTarget(id, "stock");
      const used = store.rowStockCandyTargetFor(id)!;
      expect(used).toBe(257);

      store.resetRowBoostCandy(id);
      // 在庫で届くLvへ切り下げて保存しない（切り下げると、その先の端数が通常アメになる）
      expect(store.rows.value[0]!.boostReachLevel).toBe(70);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(used);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: 利用可能在庫が需要ちょうどなら上限が効く", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "stock-exact", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 100_000);
      store.setRowSleepTarget(id, "stock");
      const exactNeed = store.rowStockCandyTargetFor(id)!;

      store.updateSpeciesCandy(25, exactNeed);
      const ui = store.rowsView.value[0]!.ui;
      expect(store.rowStockCandyAvailableFor(id)).toBe(exactNeed);
      // 在庫ちょうどで上限に達しても案内は出さない（2026-09-26）
      expect(ui.boostCapActive).toBe(false);
      const before = { ...store.rows.value[0]! };
      store.setBoostLevel(id, ui.boostReachLevelMax + 1);
      expect(store.rows.value[0]!.boostReachLevel).toBe(before.boostReachLevel);
      expect(store.rows.value[0]!.dstLevel).toBe(before.dstLevel);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: 在庫0でも欄を無効化せず、入力は明示0へクランプする", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "stock-zero", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 0);
      store.setRowSleepTarget(id, "stock");
      expect(store.rowsView.value[0]!.ui.boostInputDisabled).toBe(false);
      expect(store.rowsView.value[0]!.ui.boostCandyInputMax).toBe(0);

      store.onRowBoostCandy(id, "10");
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(0);
      store.setRowSleepTarget(id, undefined);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(0);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: 種族不明の行は在庫0扱いせず（在庫が無限として目標まで届く数を使う）、上限も警告も付けない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "dangling-stock", srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.onRowBoostCandy(id, "10");
      store.setRowSleepTarget(id, "stock");

      // 種族不明の行は全体計画に入れず、その行だけの計算では種族アメが無限
      expect(store.rowStockCandyTargetFor(id)).toBe(minCandyForTarget({
        srcLevel: 10, targetLevel: 40, targetExpInLevel: 0, expType: 600, nature: "normal",
        boostKind: "full", boostCandy: 10, expGot: 0,
      }));
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(10);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(10);
      expect(store.rowsView.value[0]!.ui.boostCandyInputMax).toBeGreaterThan(0);
      expect(store.rowsView.value[0]!.ui.boostInputDisabled).toBe(false);
      expect(store.rowsView.value[0]!.ui.boostCapActive).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("アメ在庫＋睡眠: 在庫変更の undo は在庫だけを戻し、保存したアメブ個数には触れない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      store.onBoostCandyRemainingInput("500");
      addBoxRow(store, { boxId: "stock-undo", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const id = store.rows.value[0]!.id;
      store.setDstLevel(id, 70);
      store.updateSpeciesCandy(25, 350);
      store.setRowSleepTarget(id, "stock");
      store.onRowBoostCandy(id, "300");

      store.updateSpeciesCandy(25, 250);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(300);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(250);

      store.undo();
      expect(candyStore.getSpeciesCandyFor(25)).toBe(350);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(300);
    } finally {
      candyStore.restoreInventory(original);
    }

  });

  it("アメ在庫＋睡眠: 実効アメブ個数は在庫から回るアメ数を超えない", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    const pokedexId = store.rows.value[0]!.pokedexId!;
    store.updateSpeciesCandy(pokedexId, 12);

    // 睡眠目標なしの行では、目標Lv40 まで賄うぶんのアメブが導出される（在庫では抑えない）。
    const withoutMode = store.rowsView.value[0]!.ui.boostCandyInput;
    expect(withoutMode).toBeGreaterThan(12);

    store.setRowSleepTarget(id, "stock");
    // アメブは総アメ数の内数。使えるアメが12個なら、アメブも12個を超えない。
    expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(12);

    store.updateSpeciesCandy(pokedexId, 0);
    expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(0);
  });

  it("アメ在庫＋睡眠: すべて睡眠から切り替えるとアメブ目標Lvが目標Lv以下へ戻る", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setDstLevel(id, 60);
    store.setBoostLevel(id, 60);
    store.setRowSleepTarget(id, "all");
    store.setDstLevel(id, 40);
    // すべて睡眠の間はアメブ目標Lvを目標Lv変更で動かさない（操作仕様§4.7）
    expect(store.rows.value[0]!.boostReachLevel).toBe(60);

    store.setRowSleepTarget(id, "stock");
    expect(store.rows.value[0]!.sleepTargetMode).toBe("stock");
    expect(store.rows.value[0]!.boostReachLevel).toBe(40);
  });

  it("§13-2/3: 3状態の切替・undo/redo・スロットコピーで排他と休眠値を保つ", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.onRowBoostCandy(id, "25");
    const dormant = store.rows.value[0]!.boostOrExpAdjustment;
    expect(store.rows.value[0]!.boostMinimizeRow).toBeUndefined();

    store.setRowSleepTarget(id, "all");
    expect(store.rows.value[0]).toMatchObject({
      sleepTargetMode: "all",
      sleepTargetHours: undefined,
      candyTarget: undefined,
      boostOrExpAdjustment: dormant,
    });
    store.undo();
    expect(store.rows.value[0]!.sleepTargetMode).toBeUndefined();
    store.redo();
    expect(store.rows.value[0]!.sleepTargetMode).toBe("all");
    expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(dormant);

    store.setRowSleepTarget(id, 1000);
    expect(store.rows.value[0]!.sleepTargetMode).toBeUndefined();
    expect(store.rows.value[0]!.sleepTargetHours).toBe(1000);
    store.setRowSleepTarget(id, "all");
    expect(store.rows.value[0]!.sleepTargetHours).toBeUndefined();

    store.copySlot();
    store.switchToSlot(1);
    store.pasteSlot();
    expect(store.rows.value[0]).toMatchObject({
      sleepTargetMode: "all",
      boostOrExpAdjustment: dormant,
    });
    expect(store.rows.value[0]!.sleepTargetHours).toBeUndefined();
    expect(store.rows.value[0]!.boostMinimizeRow).toBeUndefined();
  });

  it("スロットのコピー: 貼り付けると入る体数は、コピーした時点の行の数（コピーしていなければ 0）", () => {
    const store = addRows(3);
    expect(store.slotClipboardRowCount.value).toBe(0);
    store.copySlot();
    expect(store.slotClipboardRowCount.value).toBe(3);
    // コピーの後で行を消しても、貼り付ける体数は変わらない（メニューの「ペースト（3体）」と貼り付けた結果が合う）
    store.clear();
    expect(store.slotClipboardRowCount.value).toBe(3);
    store.pasteSlot();
    expect(store.rows.value).toHaveLength(3);
  });


});

describe("useCalcStore: ボーナス内訳の日数・睡眠スコア", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  // planResult は debounce + Worker で後から入る。入るまでは内訳も空なので待つ。
  async function makeSleepRow(opts: {
    dstLevelDefault: number;
    expRemaining?: number;
    currentGameDate?: GameDate;
  }) {
    const store = createCalcStore({
      locale: ref("ja"),
      t,
      currentGameDate: opts.currentGameDate,
    });
    addBoxRow(store, {
      boxId: "bonus-days",
      pokedexId: 25,
      srcLevel: 10,
      dstLevelDefault: opts.dstLevelDefault,
      expType: 600,
      nature: "normal",
      expRemaining: opts.expRemaining,
    });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "all");
    await vi.waitFor(() => {
      expect(store.planResult.value?.pokemonResults).toHaveLength(1);
    }, { timeout: 10_000 });
    return { store, id };
  }

  it("1回の睡眠は日別だけを返す（種類別は作らない）", async () => {
    const { store, id } = await makeSleepRow({ dstLevelDefault: 11, expRemaining: 50 });
    const breakdown = store.rowSleepBonusBreakdownFor(id);

    expect(breakdown.contributions).toEqual([]);
    expect(breakdown.nights).toHaveLength(1);
    expect(breakdown.nights[0]!.minutes).toBeGreaterThan(0);
    // 素EXPと総額の両方を持つ（画面では「114＋28EXP」と分けて出す）。
    expect(breakdown.nights[0]!.baseExp).toBeGreaterThan(0);
    expect(breakdown.nights[0]!.exp).toBeGreaterThanOrEqual(breakdown.nights[0]!.baseExp);
  });

  it("4晩以上かかる長期計画は種類別だけを返す", async () => {
    const { store, id } = await makeSleepRow({ dstLevelDefault: 40 });
    const breakdown = store.rowSleepBonusBreakdownFor(id);

    expect(breakdown.contributions.length).toBeGreaterThan(0);
    // 先頭は素EXPの行。全睡眠日が対象なので必ず2日以上になる
    expect(breakdown.contributions[0]!.days).toBeGreaterThan(1);
    expect(breakdown.nights).toEqual([]);
  });

  it("2～3晩の正確計画は日付順の日別だけを返す", async () => {
    const { store, id } = await makeSleepRow({
      dstLevelDefault: 11,
      expRemaining: 250,
      // GSD・イベントの無い平常日に固定し、実時刻の満月×3で1晩へ縮まないようにする。
      currentGameDate: "2026-09-29" as GameDate,
    });
    const breakdown = store.rowSleepBonusBreakdownFor(id);

    expect(breakdown.contributions).toEqual([]);
    expect(breakdown.nights).toHaveLength(3);
    expect(breakdown.nights.map((night) => night.date)).toEqual([
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
    ]);
    expect(breakdown.nights.reduce((sum, night) => sum + night.score, 0)).toBe(250);
    // 先行の晩は設定どおりの睡眠時間、最後の晩だけ短い。
    expect(breakdown.nights.map((night) => night.minutes)).toEqual([510, 510, 253]);
  });

  it("睡眠計画の無い行は空で返す", () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, {
      boxId: "bonus-days-none",
      pokedexId: 25,
      srcLevel: 10,
      dstLevelDefault: 40,
      expType: 600,
      nature: "normal",
    });
    const id = store.rows.value[0]!.id;

    expect(store.rowSleepBonusBreakdownFor(id)).toEqual({
      contributions: [],
      nights: [],
    });
  });

});

describe("useCalcStore: アメブ最小化", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  function addRow(store: CalcStore, boxId: string, pokedexId = 25, dstLevelDefault = 40) {
    addBoxRow(store, { boxId, pokedexId, srcLevel: 10, dstLevelDefault, expType: 600, nature: "normal" });
    return store.rows.value.find((row) => row.boxId === boxId)!;
  }

  function targetBeforeSleep(store: CalcStore, row: CalcRow) {
    const expGot = row.expRemaining > 0
      ? Math.max(0, calcExp(row.srcLevel, row.srcLevel + 1, row.expType) - row.expRemaining)
      : 0;
    const toTarget = Math.max(0,
      calcExp(row.srcLevel, row.dstLevel, row.expType) + (row.dstExpInLevel ?? 0) - expGot,
    );
    const forCandy = Math.max(0, toTarget - (row.sleepTargetHours === undefined ? 0 : store.rowSleepExpFor(row.id)));
    let level = row.srcLevel;
    let carry = expGot + forCandy;
    while (level < MAX_LEVEL) {
      const toNext = calcExp(level, level + 1, row.expType);
      if (carry < toNext) break;
      carry -= toNext;
      level++;
    }
    return { level, expInLevel: level >= MAX_LEVEL ? 0 : carry };
  }

  function expectedMinimum(store: CalcStore, row: CalcRow): number | undefined {
    const target = row.sleepTargetHours === undefined
      ? { level: row.dstLevel, expInLevel: row.dstExpInLevel ?? 0 }
      : targetBeforeSleep(store, row);
    return minBoostWithinBudget({
      srcLevel: row.srcLevel,
      targetLevel: target.level,
      targetExpInLevel: target.expInLevel,
      expType: row.expType,
      nature: row.nature,
      boostKind: store.boostKind.value as "full" | "mini",
      budget: store.rowStockCandyAvailableFor(row.id)!,
      expGot: row.expRemaining > 0
        ? Math.max(0, calcExp(row.srcLevel, row.srcLevel + 1, row.expType) - row.expRemaining)
        : 0,
    });
  }

  function newBoostStore() {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("5000");
    return store;
  }

  it("設定OFFは従来値を保ち、ONは保存値を変えず在庫で届く最小値を表示する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      store.setDefaultBoostReachLevel(15);
      const row = addRow(store, "min-live");
      const fullNeed = calcExpAndCandy({
        srcLevel: row.srcLevel, dstLevel: row.dstLevel, expType: row.expType,
        nature: row.nature, boost: "full",
      }).candy;
      store.updateSpeciesCandy(row.pokedexId!, fullNeed);
      const before = { ...store.rows.value[0]! };
      const offValue = store.rowsView.value[0]!.ui.boostCandyInput;
      expect(store.minimizeBoost.value).toBe(false);
      expect(store.rows.value[0]!.boostReachAuto).toBe(true);

      store.setMinimizeBoost(true);

      const expected = expectedMinimum(store, store.rows.value[0]!);
      expect(expected).toBeGreaterThan(0);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expected);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(false);
      expect(store.rows.value[0]).toEqual(before);
      expect(store.rowsView.value[0]!.ui.boostReachLevel).toBeGreaterThan(15);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).not.toBe(offValue);

      store.undo();
      expect(store.minimizeBoost.value).toBe(false);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(offValue);
      store.redo();
      expect(store.minimizeBoost.value).toBe(true);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expected);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("在庫不足で目標に届かない場合は既定アメブ目標Lvから導出する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      store.setDefaultBoostReachLevel(25);
      const row = addRow(store, "min-infeasible");
      store.updateSpeciesCandy(row.pokedexId!, 1);
      const fallback = store.rowsView.value[0]!.ui.boostCandyInput;
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(false);

      store.setMinimizeBoost(true);

      expect(expectedMinimum(store, store.rows.value[0]!)).toBeUndefined();
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(fallback);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(true);
      // 警告文の「{n}個以上のアメが必要です」: 目標まで全部アメブで上げたときの総アメ数（逆算ツールと同じ数え方）
      const r = store.rows.value[0]!;
      const toNext = calcExp(r.srcLevel, r.srcLevel + 1, r.expType);
      const expGot = r.expRemaining ? toNext - r.expRemaining : 0;
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallbackNeededCandy).toBe(calcExpAndCandy({
        srcLevel: r.srcLevel, dstLevel: r.dstLevel, expType: r.expType, nature: r.nature, boost: "full", expGot,
      }).candy);
      expect(store.rows.value[0]!.boostReachLevel).toBe(25);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("ファミリー在庫が未登録なら最小化フォールバックを示さない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "min-no-stock");
      store.setMinimizeBoost(true);

      expect(store.rowStockCandyAvailableFor(row.id)).toBe(0);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("最小化フォールバック行より上に同じファミリーの行があれば共有在庫を示す", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "min-shared-upper", 25);
      const lower = addRow(store, "min-shared-lower", 26);
      store.updateSpeciesCandy(upper.pokedexId!, 1);
      store.setMinimizeBoost(true);

      const lowerView = store.rowsView.value.find((row) => row.id === lower.id)!;
      expect(lowerView.ui.boostMinimizeFallback).toBe(true);
      expect(lowerView.ui.boostMinimizeFallbackSharedStock).toBe(true);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("別ファミリーの上位行だけならフォールバックしても共有在庫を示さない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      addRow(store, "min-shared-different-upper", 25);
      const lower = addRow(store, "min-shared-different-lower", 133);
      store.updateSpeciesCandy(lower.pokedexId!, 1);
      store.setMinimizeBoost(true);

      const lowerView = store.rowsView.value.find((row) => row.id === lower.id)!;
      expect(lowerView.ui.boostMinimizeFallback).toBe(true);
      expect(lowerView.ui.boostMinimizeFallbackSharedStock).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("同じファミリーの行が下にだけある場合は上のフォールバック行に共有在庫を示さない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "min-shared-below-upper", 25);
      addRow(store, "min-shared-below-lower", 26);
      store.updateSpeciesCandy(upper.pokedexId!, 1);
      store.setMinimizeBoost(true);

      const upperView = store.rowsView.value.find((row) => row.id === upper.id)!;
      expect(upperView.ui.boostMinimizeFallback).toBe(true);
      expect(upperView.ui.boostMinimizeFallbackSharedStock).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("同じファミリーの上位行があってもフォールバックしない行には共有在庫を示さない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      addRow(store, "min-shared-nonfallback-upper", 25);
      const lower = addRow(store, "min-shared-nonfallback-lower", 26);
      store.updateSpeciesCandy(lower.pokedexId!, 5_000);
      store.setMinimizeBoost(true);

      const lowerView = store.rowsView.value.find((row) => row.id === lower.id)!;
      expect(lowerView.ui.boostMinimizeFallback).toBe(false);
      expect(lowerView.ui.boostMinimizeFallbackSharedStock).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("睡眠時間行は睡眠EXPを引いたT'を使う", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "min-sleep");
      store.setRowSleepTarget(row.id, 500);
      const current = store.rows.value[0]!;
      const target = targetBeforeSleep(store, current);
      expect(store.rowSleepExpFor(row.id)).toBeGreaterThan(0);
      expect(target.level).toBeLessThan(current.dstLevel);
      const budget = calcExpAndCandy({
        srcLevel: current.srcLevel,
        dstLevel: target.level,
        dstExpInLevel: target.expInLevel,
        expType: current.expType,
        nature: current.nature,
        boost: "full",
      }).candy;
      store.updateSpeciesCandy(current.pokedexId!, budget);
      store.setMinimizeBoost(true);

      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, store.rows.value[0]!));
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("再割当ではアメ在庫＋睡眠の行も、上の行を最小化したあとの在庫で必要数を数える", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "min-upper");
      const lower = addRow(store, "min-lower-stock");
      const fullNeed = calcExpAndCandy({ srcLevel: 10, dstLevel: 40, expType: 600, nature: "normal", boost: "full" }).candy;
      store.updateSpeciesCandy(upper.pokedexId!, fullNeed * 2);
      store.setRowSleepTarget(lower.id, "stock");
      // 再割当前: 上の行は全部アメブ（アメ消費が少ない）なので、下の行には在庫が残って見える
      store.onRowBoostCandy(upper.id, String(fullNeed));
      expect(store.rowStockCandyAvailableFor(lower.id)).toBeGreaterThan(50);
      // 下の行が枠不足（アメブ境界）になる上限にする
      store.onBoostCandyRemainingInput("50");
      store.setMinimizeBoost(true);

      store.resetAllBoostCandy();

      // 上の行は最小化で在庫をほぼ使い切る。下の行へ確定する個数は、確定後の在庫を超えない
      const lowerRow = store.rows.value.find((row) => row.id === lower.id)!;
      const available = store.rowStockCandyAvailableFor(lower.id)!;
      if (lowerRow.boostOrExpAdjustment !== undefined) {
        expect(lowerRow.boostOrExpAdjustment).toBeLessThanOrEqual(available);
      }
      expect(store.rowsView.value.find((row) => row.id === lower.id)!.ui.boostCandyInput).toBeLessThanOrEqual(available);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("在庫・睡眠時間・あとEXP・目標Lvの変更に導出値が追従する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "min-reactive");
      const fullNeed = calcExpAndCandy({ srcLevel: 10, dstLevel: 40, expType: 600, nature: "normal", boost: "full" }).candy;
      store.updateSpeciesCandy(row.pokedexId!, fullNeed);
      store.setMinimizeBoost(true);
      const check = () => {
        const current = store.rows.value[0]!;
        expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, current));
        expect(current.boostOrExpAdjustment).toBeUndefined();
      };
      check();

      store.updateSpeciesCandy(row.pokedexId!, fullNeed * 2);
      check();
      store.setRowSleepTarget(row.id, 500);
      check();
      store.onRowExpRemaining(row.id, "500");
      check();
      store.setDstLevel(row.id, 35);
      check();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("ピッカー・明示個数・個数指定・stock/all・種族不明は最小化しない", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const picked = addRow(store, "min-picked", 25);
      const explicit = addRow(store, "min-explicit", 133);
      const countTarget = addRow(store, "min-count-target", 152);
      const stock = addRow(store, "min-stock", 1);
      const all = addRow(store, "min-all", 4);
      const unknown = addRow(store, "min-unknown", 7);
      for (const id of [25, 133, 152, 1, 4, 7]) store.updateSpeciesCandy(id, 100_000);
      store.setBoostLevel(picked.id, 20);
      store.onRowBoostCandy(explicit.id, "7");
      store.onRowCandyTarget(countTarget.id, "200");
      store.setRowSleepTarget(stock.id, "stock");
      store.setRowSleepTarget(all.id, "all");
      Object.assign(store.rows.value.find((row) => row.id === unknown.id)!, { pokedexId: undefined, boxId: undefined });
      const before = new Map(store.rows.value.map((row) => [row.id, store.rowsView.value.find((view) => view.id === row.id)!.ui.boostCandyInput]));

      store.setMinimizeBoost(true);

      for (const row of store.rows.value) {
        expect(store.rowsView.value.find((view) => view.id === row.id)!.ui.boostCandyInput).toBe(before.get(row.id));
        expect(store.rowsView.value.find((view) => view.id === row.id)!.ui.boostMinimizeFallback).toBe(false);
      }
      expect(store.rows.value.find((row) => row.id === picked.id)!.boostReachAuto).toBe(false);
      expect(store.rows.value.find((row) => row.id === picked.id)!.boostOrExpAdjustment).toBeUndefined();
      expect(store.rows.value.find((row) => row.id === explicit.id)!.boostOrExpAdjustment).toBe(7);

      const noBoostStore = newBoostStore();
      const noBoostRow = addRow(noBoostStore, "min-none");
      noBoostStore.setSlotBoostKind("none");
      noBoostStore.setMinimizeBoost(true);
      expect(noBoostStore.rowsView.value.find((view) => view.id === noBoostRow.id)!.ui.boostCandyInput).toBe(0);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("設定OFFでも行スイッチで最小値を導出し、undo 1回で戻る", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-undo");
      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      const before = { ...store.rows.value[0]! };
      const normalValue = store.rowsView.value[0]!.ui.boostCandyInput;
      const minimum = expectedMinimum(store, before);

      expect(store.minimizeBoost.value).toBe(false);
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(true);
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(minimum);
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBeUndefined();
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);

      store.undo();

      expect(store.rows.value[0]).toEqual(before);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(normalValue);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行スイッチは現在Lv・目標Lv・在庫の変更を追いかける", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-live");
      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");

      const expectCurrentMinimum = () => {
        const current = store.rows.value[0]!;
        expect(current.boostMinimizeRow).toBe(true);
        expect(current.boostOrExpAdjustment).toBeUndefined();
        expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, current));
      };
      expectCurrentMinimum();

      store.setSrcLevel(row.id, row.srcLevel + 1);
      // 現在Lv変更の resetReachLevel:false 再割当ではフラグを維持する。
      expectCurrentMinimum();
      store.setDstLevel(row.id, row.dstLevel + 1);
      expectCurrentMinimum();

      store.updateSpeciesCandy(row.pokedexId!, 1);
      expect(expectedMinimum(store, store.rows.value[0]!)).toBeUndefined();
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(true);

      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      expectCurrentMinimum();
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行スイッチはON/OFFを切り替え、OFFで保存済み目標Lvからの導出へ戻る", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-toggle");
      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      const normalValue = store.rowsView.value[0]!.ui.boostCandyInput;

      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, store.rows.value[0]!));
      expect(store.setRowMinimizeBoost(row.id, false)).toBe("applied");

      expect(store.rows.value[0]!.boostMinimizeRow).toBeUndefined();
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(normalValue);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行スイッチは手で入れたアメブ個数・ピッカーで選んだアメブ目標Lvを消さず、在庫で届かない間はそれを使い、届けば最小値を使う", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-keeps-own");
      const view = () => store.rowsView.value[0]!;
      // 種族アメの在庫 0 では最小アメブにしても届かない
      store.updateSpeciesCandy(row.pokedexId!, 0);
      store.onRowBoostCandy(row.id, "50");
      expect(view().ui.boostCandyInput).toBe(50);

      // ON にしても手で入れた個数は残り、そのまま使う（以前は個数を消して 0 本になることがあった）
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rows.value[0]).toMatchObject({ boostOrExpAdjustment: 50, boostMinimizeRow: true });
      expect(view().ui.boostCandyInput).toBe(50);
      expect(view().ui.boostMinimizeFallback).toBe(true);
      expect(view().ui.boostMinimized).toBe(false);

      // 在庫で届くようになると最小値（手で入れた個数より優先）
      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      const minimum = expectedMinimum(store, { ...store.rows.value[0]!, boostOrExpAdjustment: undefined });
      expect(minimum).toBeDefined();
      expect(view().ui.boostCandyInput).toBe(minimum);
      expect(view().ui.boostMinimized).toBe(true);
      expect(view().ui.boostMinimizeFallback).toBe(false);

      // OFF で手で入れた個数へ戻る
      expect(store.setRowMinimizeBoost(row.id, false)).toBe("applied");
      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(50);
      expect(view().ui.boostCandyInput).toBe(50);

      // ピッカーで選んだアメブ目標Lvも残し、届かない間はそれを使う
      store.updateSpeciesCandy(row.pokedexId!, 0);
      store.setBoostLevel(row.id, 30);
      const picked = view().ui.boostCandyInput;
      expect(picked).toBeGreaterThan(0);
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rows.value[0]).toMatchObject({ boostReachLevel: 30, boostReachAuto: false, boostMinimizeRow: true });
      expect(view().ui.boostCandyInput).toBe(picked);
      expect(view().ui.boostReachLevel).toBe(30);

      // 個数を入れ直すと、いま入れた個数が勝ちスイッチは外れる
      store.onRowBoostCandy(row.id, "40");
      expect(store.rows.value[0]).toMatchObject({ boostOrExpAdjustment: 40, boostMinimizeRow: undefined });
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行スイッチはグローバル設定と併用できる", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const flagged = addRow(store, "row-minimize-global-flagged", 25);
      const globalOnly = addRow(store, "row-minimize-global-only", 133);
      store.updateSpeciesCandy(flagged.pokedexId!, 5_000);
      store.updateSpeciesCandy(globalOnly.pokedexId!, 5_000);
      const globalOnlyNormal = store.rowsView.value.find((row) => row.id === globalOnly.id)!.ui.boostCandyInput;

      expect(store.setRowMinimizeBoost(flagged.id, true)).toBe("applied");
      store.setMinimizeBoost(true);
      expect(store.rowsView.value.find((row) => row.id === flagged.id)!.ui.boostCandyInput)
        .toBe(expectedMinimum(store, store.rows.value.find((row) => row.id === flagged.id)!));
      expect(store.rowsView.value.find((row) => row.id === globalOnly.id)!.ui.boostCandyInput)
        .toBe(expectedMinimum(store, store.rows.value.find((row) => row.id === globalOnly.id)!));

      store.setMinimizeBoost(false);
      expect(store.rows.value.find((row) => row.id === flagged.id)!.boostMinimizeRow).toBe(true);
      expect(store.rowsView.value.find((row) => row.id === flagged.id)!.ui.boostCandyInput)
        .toBe(expectedMinimum(store, store.rows.value.find((row) => row.id === flagged.id)!));
      expect(store.rowsView.value.find((row) => row.id === globalOnly.id)!.ui.boostCandyInput).toBe(globalOnlyNormal);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行スイッチの有効条件を検査する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-guards");
      expect(store.canSetRowMinimizeBoost("missing-row")).toBe(false);
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(true);

      store.setMinimizeBoost(true);
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(false);
      store.setMinimizeBoost(false);

      store.onRowCandyTarget(row.id, "100");
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(false);
      store.onRowCandyTarget(row.id, "");
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(true);

      store.setRowSleepTarget(row.id, "all");
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(false);
      store.setRowSleepTarget(row.id, undefined);
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(true);

      store.setRowSleepTargetHours(row.id, 2_000);
      expect(store.rowsView.value.find((view) => view.id === row.id)!.ui.boostInputDisabled).toBe(true);
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(false);
      store.setRowSleepTargetHours(row.id, undefined);

      const unresolved = addRow(store, "row-minimize-unresolved", 133);
      Object.assign(store.rows.value.find((candidate) => candidate.id === unresolved.id)!, { pokedexId: undefined, boxId: undefined });
      expect(store.canSetRowMinimizeBoost(unresolved.id)).toBe(false);

      const noBoostStore = newBoostStore();
      const noBoost = addRow(noBoostStore, "row-minimize-no-boost");
      noBoostStore.setSlotBoostKind("none");
      expect(noBoostStore.canSetRowMinimizeBoost(noBoost.id)).toBe(false);
    } finally {
      candyStore.restoreInventory(original);
    }
  });
  it("在庫の歩きは同系統で上の行の使用分を引き、別種族では独立する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "min-family-upper", 25);
      const lower = addRow(store, "min-family-lower", 26);
      const independent = addRow(store, "min-family-independent", 133);
      store.updateSpeciesCandy(25, 5_000);
      store.updateSpeciesCandy(133, 5_000);
      store.setMinimizeBoost(true);

      const upperNeed = calcExpAndCandy({
        srcLevel: upper.srcLevel, dstLevel: upper.dstLevel, expType: upper.expType,
        nature: upper.nature, boost: "none",
      }).candy;
      expect(store.rowStockCandyTargetFor(upper.id)).toBeUndefined();
      expect(store.rowStockCandyAvailableFor(upper.id)).toBe(5_000);
      expect(store.rowStockCandyAvailableFor(lower.id)).toBe(5_000 - upperNeed);
      expect(store.rowStockCandyAvailableFor(independent.id)).toBe(5_000);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("すべて睡眠の行は同じファミリーの下位行へ在庫と再割当枠を渡す", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "all-sleep-family-upper", 25);
      const lower = addRow(store, "all-sleep-family-lower", 26);
      store.setRowSleepTarget(upper.id, "all");
      store.updateSpeciesCandy(25, 100_000);
      store.setMinimizeBoost(true);

      const lowerViewWithPlenty = store.rowsView.value.find((row) => row.id === lower.id)!;
      const lowerBoostWithPlenty = lowerViewWithPlenty.ui.boostCandyInput;
      const lowerCandyNeed = minCandyForTarget({
        srcLevel: lower.srcLevel,
        targetLevel: lower.dstLevel,
        targetExpInLevel: lower.dstExpInLevel ?? 0,
        expType: lower.expType,
        nature: lower.nature,
        boostKind: "full",
        boostCandy: lowerBoostWithPlenty,
      });
      expect(lowerCandyNeed).toBeGreaterThan(0);

      // この在庫は下位行の最小化需要を満たすちょうどの量。
      // 上位の「すべて睡眠」行がアメを取らなければ、全量が下位へ回る。
      store.updateSpeciesCandy(25, lowerCandyNeed);
      store.onBoostCandyRemainingInput("1");
      store.resetAllBoostCandy();

      const lowerView = store.rowsView.value.find((row) => row.id === lower.id)!;
      expect({
        available: store.rowStockCandyAvailableFor(lower.id),
        fallback: lowerView.ui.boostMinimizeFallback,
        boostCandy: lowerView.ui.boostCandyInput,
        explicitBoost: store.rows.value.find((row) => row.id === lower.id)!.boostOrExpAdjustment,
      }).toEqual({
        available: lowerCandyNeed,
        fallback: false,
        boostCandy: lowerBoostWithPlenty,
        explicitBoost: undefined,
      });
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("ファミリー在庫が上の行に使われた後の最小化失敗も示す", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "min-consumed-upper", 25);
      const lower = addRow(store, "min-consumed-lower", 26);
      const fullNeed = calcExpAndCandy({
        srcLevel: upper.srcLevel, dstLevel: upper.dstLevel, expType: upper.expType,
        nature: upper.nature, boost: "full",
      }).candy;
      const minimumBoost = minBoostForTarget({
        srcLevel: upper.srcLevel,
        targetLevel: upper.dstLevel,
        targetExpInLevel: upper.dstExpInLevel ?? 0,
        expType: upper.expType,
        nature: upper.nature,
        boostKind: "full",
        maxBoost: fullNeed,
      });
      const minimumTotalNeed = minCandyForTarget({
        srcLevel: upper.srcLevel,
        targetLevel: upper.dstLevel,
        targetExpInLevel: upper.dstExpInLevel ?? 0,
        expType: upper.expType,
        nature: upper.nature,
        boostKind: "full",
        boostCandy: minimumBoost,
      });
      store.updateSpeciesCandy(upper.pokedexId!, minimumTotalNeed);
      store.setMinimizeBoost(true);

      expect(store.rowStockCandyAvailableFor(upper.id)).toBe(minimumTotalNeed);
      expect(store.rowsView.value.find((row) => row.id === upper.id)!.ui.boostCandyInput).toBe(minimumBoost);
      expect(store.rowsView.value.find((row) => row.id === upper.id)!.ui.boostMinimizeFallback).toBe(false);
      expect(store.rowStockCandyAvailableFor(lower.id)).toBe(0);
      expect(store.rowsView.value.find((row) => row.id === lower.id)!.ui.boostMinimizeFallback).toBe(true);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグは在庫0でもフォールバック警告を出し、在庫変化で再計算する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-zero-stock");
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(true);

      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(true);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallbackSharedStock).toBe(false);

      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(false);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, store.rows.value[0]!));

      store.updateSpeciesCandy(row.pokedexId!, 0);
      expect(store.rowsView.value[0]!.ui.boostMinimizeFallback).toBe(true);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグのフォールバックは同じファミリーの上位行を共有在庫として示す", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const upper = addRow(store, "row-minimize-shared-upper", 25);
      const lower = addRow(store, "row-minimize-shared-lower", 26);
      store.updateSpeciesCandy(upper.pokedexId!, 1);

      expect(store.setRowMinimizeBoost(lower.id, true)).toBe("applied");

      const lowerUi = store.rowsView.value.find((row) => row.id === lower.id)!.ui;
      expect(store.rowStockCandyAvailableFor(lower.id)).toBe(0);
      expect(lowerUi.boostMinimizeFallback).toBe(true);
      expect(lowerUi.boostMinimizeFallbackSharedStock).toBe(true);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグは手入力・目標Lv選択で解除される", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const manual = addRow(store, "row-minimize-clear-manual", 25);
      const picker = addRow(store, "row-minimize-clear-picker", 133);
      for (const row of [manual, picker]) {
        store.updateSpeciesCandy(row.pokedexId!, 5_000);
        expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      }

      store.onRowBoostCandy(manual.id, "1");
      expect(store.rows.value.find((row) => row.id === manual.id)!.boostMinimizeRow).toBeUndefined();

      store.setBoostLevel(picker.id, store.rows.value.find((row) => row.id === picker.id)!.boostReachLevel);
      expect(store.rows.value.find((row) => row.id === picker.id)!.boostMinimizeRow).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグは行リセット・空白確定・全体再割当・種別変更では残り、戻った自動の値が最小化になる", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const reset = addRow(store, "row-minimize-keep-reset", 152);
      const blank = addRow(store, "row-minimize-keep-blank", 7);
      const kind = addRow(store, "row-minimize-keep-kind", 1);
      const reassign = addRow(store, "row-minimize-keep-reassign", 4);
      for (const row of [reset, blank, kind, reassign]) {
        store.updateSpeciesCandy(row.pokedexId!, 5_000);
        expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      }
      const rowById = (id: string) => store.rows.value.find((row) => row.id === id)!;
      const expectMinimized = (id: string) => {
        expect(rowById(id).boostMinimizeRow).toBe(true);
        expect(rowById(id).boostOrExpAdjustment).toBeUndefined();
        expect(store.rowsView.value.find((row) => row.id === id)!.ui.boostCandyInput).toBe(expectedMinimum(store, rowById(id)));
      };

      store.resetRowBoostCandy(reset.id);
      expectMinimized(reset.id);

      store.onRowBoostCandy(blank.id, "");
      expectMinimized(blank.id);

      store.setSlotBoostKind("mini");
      expectMinimized(kind.id);

      store.resetAllBoostCandy();
      for (const row of [reset, blank, kind, reassign]) expectMinimized(row.id);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグは個数指定と睡眠目標で休眠し、解除後に最小化を再開する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-dormant");
      store.updateSpeciesCandy(row.pokedexId!, 5_000);
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");

      store.onRowCandyTarget(row.id, "200");
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);
      store.onRowCandyTarget(row.id, "");
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, store.rows.value[0]!));

      store.setRowSleepTarget(row.id, "all");
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);
      store.setRowSleepTarget(row.id, undefined);
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(expectedMinimum(store, store.rows.value[0]!));

      store.setRowSleepTarget(row.id, "all");
      expect(store.canSetRowMinimizeBoost(row.id)).toBe(false);
      expect(store.setRowMinimizeBoost(row.id, false)).toBe("applied");
      expect(store.rows.value[0]!.boostMinimizeRow).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });
  it("アメブ再割当では最小値を枠へ配り、不足した最後の行だけ境界数を保存する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const rows = [25, 133, 152].map((id, index) => addRow(store, `min-quota-${index}`, id));
      const needs = rows.map((row) => calcExpAndCandy({
        srcLevel: row.srcLevel, dstLevel: row.dstLevel, expType: row.expType,
        nature: row.nature, boost: "full",
      }).candy);
      rows.forEach((row, index) => store.updateSpeciesCandy(row.pokedexId!, needs[index]!));
      store.setMinimizeBoost(true);
      const minima = rows.map((row) => store.rowsView.value.find((view) => view.id === row.id)!.ui.boostCandyInput);
      expect(minima.every((value) => value > 0)).toBe(true);
      store.onBoostCandyRemainingInput(String(minima.reduce((sum, value) => sum + value, 0) - 1));

      store.resetAllBoostCandy();

      expect(store.rows.value.slice(0, 2).map((row) => row.boostOrExpAdjustment)).toEqual([undefined, undefined]);
      expect(store.rows.value[2]!.boostOrExpAdjustment).toBe(minima[2]! - 1);
      expect(store.rowsView.value.map((row) => row.ui.boostCandyInput)).toEqual([minima[0], minima[1], minima[2]! - 1]);
      expect(store.rows.value.map((row) => row.boostReachAuto)).toEqual([true, true, true]);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("現在Lv変更の残枠再割当で境界個数が確定すると行フラグを解除する", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newBoostStore();
      const row = addRow(store, "row-minimize-boundary", 25, 70);
      const fullNeed = calcExpAndCandy({
        srcLevel: row.srcLevel, dstLevel: row.dstLevel, expType: row.expType,
        nature: row.nature, boost: "full",
      }).candy;
      store.updateSpeciesCandy(row.pokedexId!, fullNeed);
      expect(store.setRowMinimizeBoost(row.id, true)).toBe("applied");
      expect(store.rows.value[0]!.boostMinimizeRow).toBe(true);
      expect(expectedMinimum(store, store.rows.value[0]!)).toBeGreaterThan(1);

      store.onBoostCandyRemainingInput("1");
      store.setSrcLevel(row.id, row.srcLevel + 1);

      expect(store.rows.value[0]!.boostOrExpAdjustment).toBe(1);
      expect(store.rows.value[0]!.boostMinimizeRow).toBeUndefined();
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("行フラグはピッカーでfalse、再割当・種別変更・行追加でtrueになる", () => {
    const store = newBoostStore();
    const first = addRow(store, "min-flag-first");
    expect(first.boostReachAuto).toBe(true);

    store.setBoostLevel(first.id, first.boostReachLevel);
    expect(store.rows.value[0]!.boostReachAuto).toBe(false);
    store.resetRowBoostCandy(first.id);
    expect(store.rows.value[0]!.boostReachAuto).toBe(true);

    store.setBoostLevel(first.id, store.rows.value[0]!.boostReachLevel);
    store.setSlotBoostKind("mini");
    expect(store.rows.value[0]!.boostReachAuto).toBe(true);
    const second = addRow(store, "min-flag-second", 133);
    expect(second.boostReachAuto).toBe(true);
    store.setBoostLevel(second.id, second.boostReachLevel);
    store.resetAllBoostCandy();
    expect(store.rows.value.map((row) => row.boostReachAuto)).toEqual([true, true]);
  });

  it("設定リセットでOFFへ戻り、設定値はundo/redoできる", () => {
    const store = newBoostStore();
    store.setMinimizeBoost(true);
    expect(store.minimizeBoost.value).toBe(true);
    store.undo();
    expect(store.minimizeBoost.value).toBe(false);
    store.redo();
    expect(store.minimizeBoost.value).toBe(true);

    store.resetSettings();
    expect(store.minimizeBoost.value).toBe(false);
    expect(store.isSettingsDefault.value).toBe(true);
    store.undo();
    expect(store.minimizeBoost.value).toBe(true);
  });

  describe("最小化の行へ個数指定を入れると、最小化の値ではなく保存後の実効アメブで目標を出す", () => {
    function makeMinimizedStore() {
      const store = newBoostStore();
      const row = addRow(store, "min-then-count");
      store.updateSpeciesCandy(row.pokedexId!, 100_000);
      store.setMinimizeBoost(true);
      return { store, id: row.id };
    }

    const viewOf = (store: CalcStore, id: string) => store.rowsView.value.find((v) => v.id === id)!;
    const expGotOf = (r: CalcRow) => (r.expRemaining > 0
      ? Math.max(0, calcExp(r.srcLevel, r.srcLevel + 1, r.expType) - r.expRemaining)
      : 0);

    it("在庫が十分でアメブ0に最小化された行に個数を入れても、保存した目標が入力のアメブと食い違わない", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const { store, id } = makeMinimizedStore();
        expect(viewOf(store, id).ui.boostCandyInput).toBe(0);

        const m = 200;
        store.onRowCandyTarget(id, String(m));

        const saved = store.rows.value.find((r) => r.id === id)!;
        expect(saved.candyTarget).toBe(m);
        const boost = viewOf(store, id).ui.boostCandyInput;
        const expected = targetFromCandy({
          srcLevel: saved.srcLevel,
          expGot: expGotOf(saved),
          candyTarget: m,
          boostCandy: boost,
          expType: saved.expType,
          nature: saved.nature,
          boostKind: store.boostKind.value,
        });
        expect(saved.dstLevel).toBe(expected.level);
        expect(saved.dstExpInLevel ?? 0).toBe(expected.expInLevel);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("個数の上限は、保存後の実効アメブで MAX_LEVEL へ届く最小の個数になる", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const { store, id } = makeMinimizedStore();
        expect(viewOf(store, id).ui.boostCandyInput).toBe(0);

        store.onRowCandyTarget(id, "100000");

        const saved = store.rows.value.find((r) => r.id === id)!;
        const cap = saved.candyTarget!;
        const boost = viewOf(store, id).ui.boostCandyInput;
        const reach = (candyTarget: number) => targetFromCandy({
          srcLevel: saved.srcLevel,
          expGot: expGotOf(saved),
          candyTarget,
          boostCandy: Math.min(boost, candyTarget),
          expType: saved.expType,
          nature: saved.nature,
          boostKind: store.boostKind.value,
        });
        expect(reach(cap).level).toBe(MAX_LEVEL);
        expect(reach(cap - 1).level).toBeLessThan(MAX_LEVEL);
      } finally {
        candyStore.restoreInventory(original);
      }
    });
  });
});

describe("useCalcStore: 時間の睡眠目標の行より下の同じ進化系の取り分", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  function addRow(store: CalcStore, boxId: string, pokedexId: number) {
    addBoxRow(store, { boxId, pokedexId, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    return store.rows.value.find((row) => row.boxId === boxId)!;
  }

  const expGotOf = (r: CalcRow) => (r.expRemaining > 0
    ? Math.max(0, calcExp(r.srcLevel, r.srcLevel + 1, r.expType) - r.expRemaining)
    : 0);

  /** 睡眠EXPを戻した目標（アメが担当する分）まで、アメブ n 個で届くのに要る総アメ数。 */
  function candyNeedBeforeSleep(store: CalcStore, row: CalcRow, boostCandy: number) {
    const expGot = expGotOf(row);
    const toTarget = Math.max(0, calcExp(row.srcLevel, row.dstLevel, row.expType) + (row.dstExpInLevel ?? 0) - expGot);
    const forCandy = Math.max(0, toTarget - store.rowSleepExpFor(row.id));
    let level = row.srcLevel;
    let carry = expGot + forCandy;
    while (level < MAX_LEVEL) {
      const toNext = calcExp(level, level + 1, row.expType);
      if (carry < toNext) break;
      carry -= toNext;
      level++;
    }
    return minCandyForTarget({
      srcLevel: row.srcLevel,
      targetLevel: level,
      targetExpInLevel: level >= MAX_LEVEL ? 0 : carry,
      expType: row.expType,
      nature: row.nature,
      boostKind: store.boostKind.value,
      boostCandy,
      expGot,
    });
  }

  function newStore() {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("5000");
    return store;
  }

  it("在庫のみの行が使える在庫は、時間の睡眠目標の行がアメで担当する分だけを引いた残りになる", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newStore();
      const upper = addRow(store, "tsleep-upper", 25);
      const lower = addRow(store, "tsleep-lower", 26);
      store.setRowSleepTarget(upper.id, 1000);
      store.setRowSleepTarget(lower.id, "stock");
      store.updateSpeciesCandy(25, 100_000);
      expect(store.rowSleepExpFor(upper.id)).toBeGreaterThan(0);

      const upperRow = store.rows.value.find((row) => row.id === upper.id)!;
      const upperBoost = store.rowsView.value.find((view) => view.id === upper.id)!.ui.boostCandyInput;
      const upperNeed = candyNeedBeforeSleep(store, upperRow, upperBoost);
      const withoutSleep = calcExpAndCandy({
        srcLevel: 10, dstLevel: 40, expType: 600, nature: "normal", boost: "full",
      }).candy;
      expect(upperNeed).toBeLessThan(withoutSleep);

      expect(store.rowStockCandyAvailableFor(lower.id)).toBe(100_000 - upperNeed);
    } finally {
      candyStore.restoreInventory(original);
    }
  });

  it("再割当でも、下の最小化の行へ回る在庫は時間の睡眠目標の行がアメで担当する分だけを引いた残りで数える", () => {
    const candyStore = useCandyStore();
    const original = candyStore.getInventory();
    candyStore.resetInventory();
    try {
      const store = newStore();
      const upper = addRow(store, "tsleep-re-upper", 25);
      const lower = addRow(store, "tsleep-re-lower", 26);
      store.setRowSleepTarget(upper.id, 1000);
      // 上の行はアメブ目標Lvを固定し、最小化の対象外にする
      store.setBoostLevel(upper.id, store.rows.value.find((row) => row.id === upper.id)!.boostReachLevel);
      expect(store.setRowMinimizeBoost(lower.id, true)).toBe("applied");

      const upperRow = store.rows.value.find((row) => row.id === upper.id)!;
      const upperBoost = store.rowsView.value.find((view) => view.id === upper.id)!.ui.boostCandyInput;
      const upperNeed = candyNeedBeforeSleep(store, upperRow, upperBoost);
      const lowerNeedWithoutBoost = calcExpAndCandy({
        srcLevel: 10, dstLevel: 40, expType: 600, nature: "normal", boost: "none",
      }).candy;
      // 下の行は、上の行の分を引いた残りでアメブなしで届く在庫ちょうど
      store.updateSpeciesCandy(25, upperNeed + lowerNeedWithoutBoost);
      // アメブの上限は上の行の分だけ。下の行がアメブを要すると枠が足りず個数が確定する
      store.onBoostCandyRemainingInput(String(upperBoost));
      expect(store.rowsView.value.find((view) => view.id === lower.id)!.ui.boostCandyInput).toBe(0);

      store.resetAllBoostCandy();

      const lowerRow = store.rows.value.find((row) => row.id === lower.id)!;
      expect(lowerRow.boostOrExpAdjustment).toBeUndefined();
      expect(store.rowsView.value.find((view) => view.id === lower.id)!.ui.boostCandyInput).toBe(0);
    } finally {
      candyStore.restoreInventory(original);
    }
  });
});

describe("useCalcStore: おひるね島", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
    useCandyStore().resetInventory();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];

  function addRows(count = 1, opts: { srcLevel?: number; dstLevelDefault?: number; expRemaining?: number } = {}) {
    const store = createCalcStore({ locale: ref("ja"), t });
    store.setSlotBoostKind("full");
    store.onBoostCandyRemainingInput("500");
    for (let index = 0; index < count; index++) {
      addBoxRow(store, {
        boxId: `nap-${index}`,
        pokedexId: [25, 133, 152, 1, 4, 7, 39][index % 7]!,
        srcLevel: opts.srcLevel ?? 10,
        dstLevelDefault: opts.dstLevelDefault ?? 40,
        expRemaining: opts.expRemaining,
        expType: 600,
        nature: "normal",
      });
    }
    return store;
  }

  /** plan は debounce 越しに入るので、同じ入力から解いた結果を直接流し込む。 */
  function applyPlanSynchronously(store: CalcStore): void {
    const input = buildLevelPlannerInput(store.rowsView.value.map((row) => ({
      id: row.id,
      pokedexId: row.pokedexId,
      title: row.title,
      pokemonType: row.pokemonType,
      srcLevel: row.srcLevel,
      dstLevel: row.dstLevel,
      dstExpInLevel: row.dstExpInLevel,
      expRemaining: row.expRemaining,
      expType: row.expType,
      nature: row.nature,
      boostReachLevel: row.boostReachLevel,
      candyTarget: row.candyTarget,
      boostOrExpAdjustment: row.boostOrExpAdjustment,
      boostCandyInput: row.ui.boostCandyInput,
      sleepExp: store.rowSleepExpFor(row.id),
      candyPolicy: sleepTargetTraits(row).candy,
      stockCandyTarget: store.rowStockCandyTargetFor(row.id),
    })), {
      candyInventory: useCandyStore().getInventory(),
      dreamShards: 10_000_000,
      boost: { kind: store.boostKind.value, limit: 500 },
      itemCompareMode: "surplusFirst",
    })!;
    (store.planResult as unknown as Ref<LevelPlannerResult | null>).value = solveLevelPlan(input);
  }

  it("島を選ぶと個数指定とLv内EXPが消え、アメブ欄は無効で実効アメブは0、理由は島のヒント", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.onRowCandyTarget(id, "40");
    expect(store.rows.value[0]!.candyTarget).toBe(40);

    store.setRowSleepTarget(id, "nap");
    expect(store.rows.value[0]).toMatchObject({
      sleepTargetMode: "nap",
      sleepTargetHours: undefined,
      candyTarget: undefined,
      dstExpInLevel: undefined,
    });
    expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(0);
    expect(store.rowsView.value[0]!.ui.noCandyHintKey).toBe("calc.row.sleepTargetNapHint");

    // 睡眠（アメ在庫なし）の理由は従来どおり。アメ在庫ありは無効にならないので理由を持たない
    store.setRowSleepTarget(id, "all");
    expect(store.rowsView.value[0]!.ui.noCandyHintKey).toBe("calc.row.sleepTargetAllHint");
    store.setRowSleepTarget(id, "napStockTicket");
    expect(store.rowsView.value[0]!.ui.noCandyHintKey).toBeNull();
  });

  it("睡眠 ⇔ 島 ⇔ 島＋チケットでは復帰処理が走らず、島から数値へ出ると走る", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setDstLevel(id, 60);
    store.setBoostLevel(id, 60);
    store.setRowSleepTarget(id, "all");
    store.setDstLevel(id, 40);
    expect(store.rows.value[0]!.boostReachLevel).toBe(60);

    store.setRowSleepTarget(id, "nap");
    expect(store.rows.value[0]!.boostReachLevel).toBe(60);
    store.setRowSleepTarget(id, "napTicket");
    expect(store.rows.value[0]!.boostReachLevel).toBe(60);
    store.setRowSleepTarget(id, "all");
    expect(store.rows.value[0]!.boostReachLevel).toBe(60);

    // 島 → 数値: アメを配る側へ戻るので、アメブ目標Lvを目標Lv以下へ戻す
    store.setRowSleepTarget(id, "nap");
    store.setRowSleepTarget(id, 1000);
    expect(store.rows.value[0]!.boostReachLevel).toBe(40);
  });

  it("島の行はお香0・睡眠ボーナスの内訳なし・睡眠EXP0で、島の時間を返す", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.updateSleepSettings({
      includeGSD: true,
      growthIncenseGsdDays: { beforeFullMoon: true, fullMoon: true, afterFullMoon: true },
      growthIncenseNormalPerWeek: 7,
    });
    store.setRowSleepTarget(id, "napTicket");
    applyPlanSynchronously(store);

    expect(store.rowSleepExpFor(id)).toBe(0);
    expect(store.rowGrowthIncenseCountFor(id)).toBe(0);
    expect(store.rowSleepBonusBreakdownFor(id)).toEqual({ contributions: [], nights: [] });
    const time = store.rowRemainingTimeFor(id, store.getPokemonResult(id)!.shortage.expToTarget);
    expect(time?.kind).toBe("napIsland");
  });

  it("rowRestCapacityOverflow: 島は1匹まで。島の行は睡眠チームの数に入らない", () => {
    const store = addRows(7);
    const ids = store.rows.value.map((row) => row.id);

    // 島を付けた順に数える。2匹目以降が napIsland
    store.setRowSleepTarget(ids[0]!, "nap");
    store.setRowSleepTarget(ids[1]!, "napTicket");
    store.setRowSleepTarget(ids[2]!, "napStock");
    expect(ids.slice(0, 4).map((id) => store.rowRestCapacityOverflow(id)))
      .toEqual([null, "napIsland", "napIsland", null]);

    // 睡眠の行は島の行に数を食われない。島3匹＋睡眠4匹なら、睡眠は誰もあふれない
    ids.slice(3).forEach((id) => store.setRowSleepTarget(id, 1000));
    expect(ids.map((id) => store.rowRestCapacityOverflow(id)))
      .toEqual([null, "napIsland", "napIsland", null, null, null, null]);

    // 全部を睡眠にすると6匹目以降が sleep（従来どおり）
    ids.slice(0, 3).forEach((id) => store.setRowSleepTarget(id, 1000));
    expect(store.rowRestCapacityOverflow(ids[4]!)).toBeNull();
    expect(store.rowRestCapacityOverflow(ids[5]!)).toBe("sleep");
    expect(store.rowRestCapacityOverflow(ids[6]!)).toBe("sleep");
  });

  describe("rowRestCapacityOverflow: 実際には寝ない・預けない行は定員に数えない（2026-10-24）", () => {
    it("累計睡眠時間が睡眠目標に届いた行（睡眠EXP 0）は睡眠チームに数えない", () => {
      const store = addRows(6);
      const ids = store.rows.value.map((row) => row.id);
      ids.forEach((id) => store.setRowSleepTargetHours(id, 2000));
      applyPlanSynchronously(store);
      // 対照: 全員がこれから寝るなら6匹目があふれる
      expect(store.rowRestCapacityOverflow(ids[5]!)).toBe("sleep");

      // 5匹は寝きった（睡眠EXP 0）。実際に寝るのは6匹目だけ
      ids.slice(0, 5).forEach((id) => store.setRowSleepHours(id, 2500));
      applyPlanSynchronously(store);
      expect(ids.slice(0, 5).map((id) => store.rowSleepExpFor(id))).toEqual([0, 0, 0, 0, 0]);
      expect(store.rowSleepExpFor(ids[5]!)).toBeGreaterThan(0);
      expect(ids.map((id) => store.rowRestCapacityOverflow(id))).toEqual([null, null, null, null, null, null]);
    });

    it("アメ在庫で目標まで届き、島に預けない行は島の定員に数えない", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = addRows(2);
        const [covered, napping] = store.rows.value.map((row) => row.id);
        store.setRowSleepTarget(covered!, "napStock");
        store.setRowSleepTarget(napping!, "napStock");
        applyPlanSynchronously(store);
        // 対照: どちらも在庫0で島に預けるなら2匹目があふれる
        expect(store.rowRestCapacityOverflow(napping!)).toBe("napIsland");

        // 1匹目は在庫だけで目標に届く（島の時間なし）
        store.updateSpeciesCandy(25, 100_000);
        applyPlanSynchronously(store);
        expect(store.getPokemonResult(covered!)!.shortage.expToTarget).toBe(0);
        expect(store.getPokemonResult(napping!)!.shortage.expToTarget).toBeGreaterThan(0);
        expect(store.rowRestCapacityOverflow(covered!)).toBeNull();
        expect(store.rowRestCapacityOverflow(napping!)).toBeNull();
      } finally {
        candyStore.restoreInventory(original);
      }
    });
  });

  it("rowRemainingTimeFor: 島の行は島の時間、それ以外は睡眠時間。残EXPが無ければ null", () => {
    const store = addRows(2);
    const [napId, plainId] = store.rows.value.map((row) => row.id) as [string, string];
    store.setRowSleepTarget(napId, "nap");

    expect(store.rowRemainingTimeFor(napId, 0)).toBeNull();
    expect(store.rowRemainingTimeFor("missing", 100)).toBeNull();

    const nap = store.rowRemainingTimeFor(napId, 600)!;
    expect(nap.kind).toBe("napIsland");
    expect(nap.kind === "napIsland" && nap.result).toEqual({ minutes: 10_080, napGainedExp: 1050, ticketCount: 0, lastTicketMinutes: 0 });

    expect(store.rowRemainingTimeFor(plainId, 600)?.kind).toBe("sleep");
    store.setRowSleepTarget(plainId, "all");
    expect(store.rowRemainingTimeFor(plainId, 600)?.kind).toBe("sleep");
  });

  it("rowRemainingTimeFor: 7日未満の注記はチケットありの島の行だけ", () => {
    const store = addRows(3);
    const [a, b, c] = store.rows.value.map((row) => row.id) as [string, string, string];
    store.setRowSleepTarget(a, "napTicket");
    store.setRowSleepTarget(b, "napStockTicket");
    store.setRowSleepTarget(c, "nap");

    const ticketHalf = (id: string, exp: number) => {
      const time = store.rowRemainingTimeFor(id, exp)!;
      return time.kind === "napIsland" ? time.ticketHalf : null;
    };
    // 残EXP 1,000（補正なし）: 半減のままチケットで 3日7時間58分 → 注記あり
    expect(ticketHalf(a, 1_000)).toBe(true);
    expect(ticketHalf(b, 1_000)).toBe(true);
    // 4,000 は 7日ちょうど（半減なし）→ 注記なし
    expect(ticketHalf(a, 4_000)).toBe(false);
    // チケットなしの島は常に false
    expect(ticketHalf(c, 1_000)).toBe(false);
    expect(ticketHalf(c, 100)).toBe(false);

    const over = store.rowRemainingTimeFor(a, 4_201)!;
    expect(over.kind === "napIsland" && over.result).toMatchObject({ minutes: 10_083, ticketCount: 2, lastTicketMinutes: 3 });
  });

  it("性格を変えると島の所要時間だけが変わり、目標Lvと保存アメブは動かない", () => {
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "nap");
    const minutesOf = () => {
      const time = store.rowRemainingTimeFor(id, 18_000)!;
      return time.kind === "napIsland" ? time.result.minutes : -1;
    };
    const normal = minutesOf();
    const before = JSON.parse(JSON.stringify(store.rows.value[0])) as CalcRow;

    store.setNature(id, "up");
    expect(minutesOf()).toBeLessThan(normal);
    expect(store.rows.value[0]).toEqual({ ...before, nature: "up" });

    // EXP↓は島では補正なし（睡眠用の 0.82 を使い回していない）
    store.setNature(id, "down");
    expect(minutesOf()).toBe(normal);
  });

  it("Lv69→70で7日待つ行は、島で余っても島到達Lvが出ない（Lv70で止まり目標と同じ）", () => {
    const store = addRows(1, { srcLevel: 69, dstLevelDefault: 70, expRemaining: 600 });
    const id = store.rows.value[0]!.id;
    store.setRowSleepTarget(id, "nap");
    applyPlanSynchronously(store);
    const plan = store.getPokemonResult(id)!;
    expect(plan.shortage.expToTarget).toBe(600);

    const reach = store.rowReachAfterRemainingFor(id);
    expect(reach).toEqual({ kind: "napIsland", napGainedExp: 1050 });
    const outcome = calcSleepReachLevel({
      reachedLevel: plan.reachableLine.level,
      reachedExpInLevel: plan.reachableLine.expInLevel,
      sleepExp: reach?.kind === "napIsland" ? reach.napGainedExp : 0,
      targetLevel: plan.targetLevel,
      targetExpInLevel: plan.targetExpInLevel,
      expType: 600,
    });
    expect(outcome).toEqual({ shown: false, reason: "notExceedingTarget" });
  });

  it("rowReachAfterRemainingFor: 睡眠の行は睡眠EXPと残り時間、島の行は島のEXP。計画が無ければ島は null", () => {
    const store = addRows(2);
    const [napId, sleepId] = store.rows.value.map((row) => row.id) as [string, string];
    store.setRowSleepTarget(napId, "nap");
    store.setRowSleepTargetHours(sleepId, 1000);

    expect(store.rowReachAfterRemainingFor(napId)).toBeNull();
    const sleep = store.rowReachAfterRemainingFor(sleepId);
    expect(sleep).toMatchObject({ kind: "sleep", hours: 1000 });
    expect(sleep?.kind === "sleep" && sleep.sleepExp).toBeGreaterThan(0);

    applyPlanSynchronously(store);
    const nap = store.rowReachAfterRemainingFor(napId)!;
    expect(nap.kind).toBe("napIsland");
    expect(nap.kind === "napIsland" && nap.napGainedExp).toBeGreaterThanOrEqual(store.getPokemonResult(napId)!.shortage.expToTarget);
  });


  it("島の行は画像用に預け時間と島後の到達Lvを持つ", () => {
    const store = addRows(2);
    const [napId, plainId] = store.rows.value.map((row) => row.id) as [string, string];
    store.setRowSleepTarget(napId, "napStock");
    store.updateSpeciesCandy(25, 50);
    applyPlanSynchronously(store);

    const byId = (id: string) => store.exportRows.value.find((row) => row.id === id)!;
    expect(byId(napId).restMinutes).toBeGreaterThan(0);
    expect(byId(napId).restOnIsland).toBe(true);
    expect(byId(plainId).restMinutes).toBeUndefined();
    expect(byId(napId).sleepTargetLevel).toBe(40);
    expect(byId(plainId).sleepTargetLevel).toBeUndefined();
  });

  it("「睡眠」「アメ在庫＋睡眠」は目標Lvに届くまで寝るので、zzZ と CSV の着地点は目標Lv", () => {
    // 時間を持たないモードは rowSleepExp が 0。残EXPを睡眠EXPとして着地点を求める
    const store = addRows(2);
    const [stockId, allId] = store.rows.value.map((row) => row.id) as [string, string];
    store.setRowSleepTarget(stockId, "stock");
    store.setRowSleepTarget(allId, "all");
    store.updateSpeciesCandy(25, 50);
    applyPlanSynchronously(store);

    for (const id of [stockId, allId]) {
      expect(store.getPokemonResult(id)!.shortage.expToTarget).toBeGreaterThan(0);
      expect(store.exportRows.value.find((row) => row.id === id)!.sleepTargetLevel).toBe(40);
    }
    const tableRow = store.exportTableRows.value[store.rows.value.findIndex((row) => row.id === stockId)]!;
    expect(tableRow.restReachLevel).toBe("40.0");
  });

  it("画像保存の最終Lvは目標Lvではなく実際の着地点。アメが足りず睡眠でも届かない行は目標Lvより下を出す", () => {
    // 睡眠目標 200h のうち残り 150h の睡眠EXPでは Lv10 → Lv40 に届かない。アメは在庫0で配れない（不足の行）
    const store = addRows(1);
    const id = store.rows.value[0]!.id;
    store.setRowSleepTargetHours(id, 200);
    store.setRowSleepHours(id, 50);
    applyPlanSynchronously(store);

    const plan = store.getPokemonResult(id)!;
    const after = store.rowReachAfterRemainingFor(id)!;
    expect(after.kind).toBe("sleep");
    const landing = calcSleepLandingLevel({
      reachedLevel: plan.reachableLine.level,
      reachedExpInLevel: plan.reachableLine.expInLevel,
      sleepExp: after.kind === "sleep" ? after.sleepExp : 0,
      expType: 600,
    });
    expect(landing.shown).toBe(true);
    const row = store.exportRows.value.find((r) => r.id === id)!;
    expect(row.sleepTargetLevel).toBe(landing.shown ? landing.level : undefined);
    expect(row.restMinutes).toBe(150 * 60);
    expect(row.sleepTargetLevel).toBeLessThan(40);
    expect(row.dstLevel).toBe(40);
  });

  describe("アメ在庫＋おひるね島（アメ在庫＋睡眠と同じ配り方で、残りだけが島）", () => {
    const planOf = (store: CalcStore, id: string) => {
      const plan = store.getPokemonResult(id)!;
      return {
        reachable: plan.reachableLine,
        shortage: plan.shortage,
        universal: store.planResult.value!.summary.universalCandyUsed,
        type: store.planResult.value!.summary.typeCandyUsed,
      };
    };

    it("在庫0: アメは1個も配られず、残EXPの全部を島で埋める", () => {
      const store = addRows(1);
      const id = store.rows.value[0]!.id;
      store.setRowSleepTarget(id, "napStock");
      applyPlanSynchronously(store);

      const plan = store.getPokemonResult(id)!;
      expect(plan.reachableLine.totalCandyUnitsUsed).toBe(0);
      expect(plan.shortage.expToTarget).toBeGreaterThan(0);
      expect(store.rowRemainingTimeFor(id, plan.shortage.expToTarget)?.kind).toBe("napIsland");
    });

    it("在庫が目標に足りる: 島の時間は出ず、在庫は目標に要る分しか使わない", () => {
      const store = addRows(1);
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 100_000);
      store.setRowSleepTarget(id, "napStock");
      applyPlanSynchronously(store);

      const plan = store.getPokemonResult(id)!;
      expect(plan.shortage.expToTarget).toBe(0);
      expect(store.rowRemainingTimeFor(id, plan.shortage.expToTarget)).toBeNull();
      expect(plan.reachableLine.totalCandyUnitsUsed).toBeLessThan(100_000);
    });

    it("睡眠（アメ在庫あり）と同じ計画になり、万能アメ・タイプアメは配られない", () => {
      const candyStore = useCandyStore();
      candyStore.restoreInventory({
        schemaVersion: 2,
        species: { "25": 300 },
        typeCandy: { electric: { s: 500, m: 500 } },
        universal: { s: 500, m: 500, l: 500 },
      });
      const store = addRows(1);
      const id = store.rows.value[0]!.id;

      store.setRowSleepTarget(id, "stock");
      applyPlanSynchronously(store);
      const asSleep = planOf(store, id);

      store.setRowSleepTarget(id, "napStock");
      applyPlanSynchronously(store);
      const asNap = planOf(store, id);

      expect(asNap).toEqual(asSleep);
      expect(asNap.reachable.candySupply.species).toBeGreaterThan(0);
      expect(asNap.reachable.candySupply.species).toBeLessThanOrEqual(300);
      expect(asNap.reachable.candySupply.universal).toEqual({ s: 0, m: 0, l: 0 });
      expect(asNap.reachable.candySupply.type).toEqual({ s: 0, m: 0 });
    });

    it("アメブ個数は在庫から回るアメ数を超えない（半ロック）", () => {
      const store = addRows(1);
      const id = store.rows.value[0]!.id;
      store.updateSpeciesCandy(25, 12);
      store.setRowSleepTarget(id, "napStock");
      expect(store.rowsView.value[0]!.ui.boostCandyInput).toBe(12);
    });

    it("同じ系統の複数行は上の行から在庫を取る", () => {
      const store = addRows(1);
      addBoxRow(store, { boxId: "nap-second", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
      const [first, second] = store.rows.value.map((row) => row.id) as [string, string];
      store.updateSpeciesCandy(25, 50);
      store.setRowSleepTarget(first, "napStock");
      store.setRowSleepTarget(second, "napStock");

      expect(store.rowStockCandyAvailableFor(first)).toBe(50);
      expect(store.rowStockCandyAvailableFor(second)).toBeLessThan(50);
    });
  });
});

describe("useCalcStore: 総点検の続き（2026-10-24）", () => {
  beforeEach(() => {
    cancelPersist();
    installLocalStorageMock();
  });

  afterEach(() => {
    cancelPersist();
  });

  const t = ((key: string) => key) as unknown as Composer["t"];
  const viewOf = (store: CalcStore, id: string) => store.rowsView.value.find((row) => row.id === id)!;
  const rowOf = (store: CalcStore, id: string) => store.rows.value.find((row) => row.id === id)!;

  /** ソルバーが行に使う種族アメ（届く点まで）。ストアがソルバーへ渡すのと同じ入力で解く。 */
  function solverSpeciesUsed(store: CalcStore, rowId: string): number {
    const input = buildLevelPlannerInput(store.rowsView.value.map((row) => ({
      id: row.id,
      pokedexId: row.pokedexId,
      title: row.title,
      pokemonType: row.pokemonType,
      srcLevel: row.srcLevel,
      dstLevel: row.dstLevel,
      dstExpInLevel: row.dstExpInLevel,
      expRemaining: row.expRemaining,
      expType: row.expType,
      nature: row.nature,
      boostReachLevel: row.boostReachLevel,
      candyTarget: row.candyTarget,
      boostOrExpAdjustment: row.boostOrExpAdjustment,
      boostCandyInput: row.ui.boostCandyInput,
      sleepExp: store.rowSleepExpFor(row.id),
      candyPolicy: sleepTargetTraits(row).candy,
      stockCandyTarget: store.rowStockCandyTargetFor(row.id),
    })), {
      candyInventory: useCandyStore().getInventory(),
      dreamShards: 100_000_000,
      boost: { kind: store.boostKind.value, limit: store.boostCandyRemaining.value ?? store.boostCandyDefaultCap.value },
      itemCompareMode: "surplusFirst",
    })!;
    return solveLevelPlan(input).pokemonResults.find((result) => result.pokemonId === rowId)!.reachableLine.candySupply.species;
  }

  describe("D-1: 個数指定より少ないアメで Lv70 へ届くようになったら、個数指定は Lv70 へ届く数で数える（保存値は残す）", () => {
    function setUp(sleep: boolean) {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("mini");
      store.updateSpeciesCandy(25, 232);
      addBoxRow(store, {
        boxId: "d1-pikachu", pokedexId: 25, srcLevel: 68, dstLevelDefault: 70, expType: 600, nature: "up",
        sleepHours: sleep ? 1990 : 0,
      });
      const upper = store.rows.value[0]!.id;
      if (sleep) store.setRowSleepTarget(upper, 2000);
      // アメブなし（アメブ目標Lv＝現在Lv）で入れられる最大の個数指定
      store.setBoostLevel(upper, 68);
      store.onRowCandyTarget(upper, "400");
      const saved = rowOf(store, upper).candyTarget!;
      addBoxRow(store, { boxId: "d1-raichu", pokedexId: 26, srcLevel: 30, dstLevelDefault: 60, expType: 600, nature: "normal" });
      const lower = store.rows.value[1]!.id;
      store.setRowSleepTarget(lower, "stock");
      return { store, upper, lower, saved };
    }

    for (const sleep of [false, true] as const) {
      it(`ピカチュウ Lv68→70・ミニブ・性格up・種族アメ232${sleep ? "・睡眠目標2000h（累計1990h）" : ""}`, () => {
        const candyStore = useCandyStore();
        const original = candyStore.getInventory();
        candyStore.resetInventory();
        try {
          const { store, upper, lower, saved } = setUp(sleep);
          if (!sleep) expect(saved).toBe(215);
          expect(store.rowStockCandyAvailableFor(lower)).toBe(232 - saved);

          store.setBoostLevel(upper, viewOf(store, upper).ui.boostReachLevelMax);
          const boost = viewOf(store, upper).ui.boostCandyInput;
          expect(boost).toBeGreaterThan(0);
          const shown = viewOf(store, upper).candyTarget!;
          expect(shown).toBeLessThan(saved);
          // 見せる数は、ソルバーが使う数と同じ
          expect(solverSpeciesUsed(store, upper)).toBe(shown);
          expect(rowOf(store, upper).dstLevel).toBe(MAX_LEVEL);
          // 下の行には、上の行が使わない分が回る
          expect(store.rowStockCandyAvailableFor(lower)).toBe(232 - shown);
          // 保存値は残る
          expect(rowOf(store, upper).candyTarget).toBe(saved);

          // アメブを戻すと元の数に戻る
          store.setBoostLevel(upper, 68);
          expect(viewOf(store, upper).candyTarget).toBe(saved);
          expect(store.rowStockCandyAvailableFor(lower)).toBe(232 - saved);
          expect(rowOf(store, upper).dstLevel).toBe(MAX_LEVEL);
        } finally {
          candyStore.restoreInventory(original);
        }
      });
    }
  });

  it("D-2: 行を編集したあとでアメブ上限だけを変えても、表示中スロットへ保存され、読み込み直しで古い値に戻らない", async () => {
    const store = createCalcStore({ locale: ref("ja"), t });
    addBoxRow(store, { boxId: "d2-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
    store.onBoostCandyRemainingInput("700");
    await nextTick();
    // 行を編集すると、そのときの上限（700）がスロットに入る
    store.setNature(store.rows.value[0]!.id, "up");
    await nextTick();
    expect(store.slots.value[0]?.boostCandyRemaining).toBe(700);

    store.onBoostCandyRemainingInput("200");
    await nextTick();
    expect(store.slots.value[0]?.boostCandyRemaining).toBe(200);
    flushPersist();

    const reloaded = createCalcStore({ locale: ref("ja"), t });
    expect(reloaded.boostCandyRemaining.value).toBe(200);
  });

  describe("E-2: 個数指定に上限より大きい数を入れると、1回目から本当の上限が入る", () => {
    for (const sleepTarget of [undefined, 500] as const) {
      it(`イーブイ（EXPタイプ600）Lv25・アメブ・性格up${sleepTarget === undefined ? "" : `・睡眠目標${sleepTarget}h（累計487h）`}`, () => {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("full");
        addBoxRow(store, { boxId: "e2-eevee", pokedexId: 133, srcLevel: 25, expType: 600, nature: "up", sleepHours: 487 });
        const id = store.rows.value[0]!.id;
        if (sleepTarget !== undefined) store.setRowSleepTarget(id, sleepTarget);
        store.onRowCandyTarget(id, "5");

        store.onRowCandyTarget(id, "99999");
        const first = rowOf(store, id).candyTarget;
        store.onRowCandyTarget(id, "99999");
        expect(rowOf(store, id).candyTarget).toBe(first);

        // 上限は、そのときのアメブ個数で Lv70（睡眠目標があれば睡眠EXPを戻した点）へ届く最小のアメ数
        const boost = viewOf(store, id).ui.boostCandyInput;
        const row = rowOf(store, id);
        const sleepExp = store.rowSleepExpFor(id);
        const expGot = Math.max(0, calcExp(row.srcLevel, row.srcLevel + 1, row.expType) - row.expRemaining);
        let level = row.srcLevel;
        let carry = expGot + Math.max(0, calcExp(row.srcLevel, MAX_LEVEL, row.expType) - expGot - sleepExp);
        while (level < MAX_LEVEL && carry >= calcExp(level, level + 1, row.expType)) {
          carry -= calcExp(level, level + 1, row.expType);
          level++;
        }
        expect(first).toBe(minCandyForTarget({
          srcLevel: row.srcLevel, targetLevel: level, targetExpInLevel: level >= MAX_LEVEL ? 0 : carry,
          expType: row.expType, nature: row.nature, boostKind: "full", boostCandy: boost, expGot,
        }));
        expect(row.dstLevel).toBe(MAX_LEVEL);
      });
    }
  });

  describe("D-3: アメブ枠を超えた赤枠の行の下でも、同じ進化系の行に見せる種族アメ在庫はソルバーと同じ", () => {
    function setUp() {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("mini");
      // ピカチュウ Lv10→45 はミニブで393個要り、既定の上限350を超える
      addBoxRow(store, { boxId: "d3-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 45, expType: 600, nature: "normal" });
      const upper = store.rows.value[0]!.id;
      store.setBoostLevel(upper, 45);
      expect(viewOf(store, upper).ui.boostCandyInput).toBe(393);
      expect(viewOf(store, upper).ui.boostQuotaViolation).toBe("reach");
      return { store, upper };
    }
    /** 上の行が実際に使うアメ数。ソルバーと同じく、アメブは枠の350個まで、残りは通常アメ。 */
    const upperUses = minCandyForTarget({
      srcLevel: 10, targetLevel: 45, targetExpInLevel: 0, expType: 600, nature: "normal",
      boostKind: "mini", boostCandy: 350, expGot: 0,
    });

    it("アメ在庫＋睡眠の行が使える在庫", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const { store } = setUp();
        store.updateSpeciesCandy(25, 725);
        addBoxRow(store, { boxId: "d3-raichu", pokedexId: 26, srcLevel: 30, dstLevelDefault: 60, expType: 600, nature: "normal" });
        const lower = store.rows.value[1]!.id;
        store.setRowSleepTarget(lower, "stock");

        expect(store.rowStockCandyAvailableFor(lower)).toBe(725 - upperUses);
        expect(store.rowStockCandyTargetFor(lower)).toBe(725 - upperUses);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("上に系統の無い行（ポケモン未選択）があっても、その行はソルバーへ渡らないので枠を使わない", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        addBoxRow(store, { boxId: "d3-unselected", srcLevel: 10, dstLevelDefault: 45, expType: 600, nature: "normal" });
        store.onRowBoostCandy(store.rows.value[0]!.id, "350");
        addBoxRow(store, { boxId: "d3-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 45, expType: 600, nature: "normal" });
        const upper = store.rows.value[1]!.id;
        store.setBoostLevel(upper, 45);
        store.updateSpeciesCandy(25, 725);
        addBoxRow(store, { boxId: "d3-raichu", pokedexId: 26, srcLevel: 30, dstLevelDefault: 60, expType: 600, nature: "normal" });
        const lower = store.rows.value[2]!.id;
        store.setRowSleepTarget(lower, "stock");

        expect(solverSpeciesUsed(store, upper)).toBe(upperUses);
        expect(store.rowStockCandyAvailableFor(lower)).toBe(725 - upperUses);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("上の行が時間の睡眠目標の行なら、ソルバーと同じく枠で抑える前のアメブで総アメ数を数える", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        addBoxRow(store, { boxId: "d3-pikachu-sleep", pokedexId: 25, srcLevel: 10, dstLevelDefault: 45, expType: 600, nature: "normal", sleepHours: 490 });
        const upper = store.rows.value[0]!.id;
        store.setRowSleepTarget(upper, 500);
        store.setBoostLevel(upper, store.rowsView.value[0]!.ui.boostReachLevelMax);
        expect(store.rowSleepExpFor(upper)).toBeGreaterThan(0);
        expect(viewOf(store, upper).ui.boostQuotaViolation).toBe("reach");
        store.updateSpeciesCandy(25, 725);
        addBoxRow(store, { boxId: "d3-raichu", pokedexId: 26, srcLevel: 30, dstLevelDefault: 60, expType: 600, nature: "normal" });
        const lower = store.rows.value[1]!.id;
        store.setRowSleepTarget(lower, "stock");

        expect(store.rowStockCandyAvailableFor(lower)).toBe(725 - solverSpeciesUsed(store, upper));
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("下の行だけを配り直すときも、上の行はアメブを枠までで数える", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const { store } = setUp();
        // ライチュウ Lv30→40 はアメブなしで325個。正しい残り（725 − 436 = 289）では届かず、
        // 上の行を393個で数えた残り（332）なら届く
        const lowerNeedWithoutBoost = calcExpAndCandy({ srcLevel: 30, dstLevel: 40, expType: 600, nature: "normal", boost: "none" }).candy;
        expect(725 - upperUses).toBeLessThan(lowerNeedWithoutBoost);
        expect(725 - 393).toBeGreaterThanOrEqual(lowerNeedWithoutBoost);
        store.updateSpeciesCandy(25, 725);
        addBoxRow(store, { boxId: "d3-raichu-min", pokedexId: 26, srcLevel: 30, dstLevelDefault: 40, expType: 600, nature: "normal" });
        const lower = store.rows.value[1]!.id;
        expect(store.setRowMinimizeBoost(lower, true)).toBe("applied");

        store.resetRowBoostCandy(lower);

        // 枠の残りは0なので、アメブが要る下の行は個数0で確定する
        expect(rowOf(store, lower).boostOrExpAdjustment).toBe(0);
      } finally {
        candyStore.restoreInventory(original);
      }
    });
  });

  describe("A-2: 累計睡眠時間を変えても、アメブ個数を入れた行の目標Lv＋EXPは動かない", () => {
    function setUp() {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      addBoxRow(store, { boxId: "a2-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 10, expType: 600, nature: "normal", sleepHours: 1900 });
      const id = store.rows.value[0]!.id;
      store.onRowBoostCandy(id, "40");
      store.setRowSleepTarget(id, 2000);
      const row = rowOf(store, id);
      return { store, id, target: { level: row.dstLevel, expInLevel: row.dstExpInLevel ?? 0 }, boost: viewOf(store, id).ui.boostCandyInput };
    }
    const targetOf = (store: CalcStore, id: string) => {
      const row = rowOf(store, id);
      return { level: row.dstLevel, expInLevel: row.dstExpInLevel ?? 0 };
    };

    it("累計が目標に届いてから戻しても、目標もアメブも元のまま", () => {
      const { store, id, target, boost } = setUp();
      expect(target).toEqual({ level: 17, expInLevel: 0 });

      store.setRowSleepHours(id, 2000);
      expect(targetOf(store, id)).toEqual(target);
      store.setRowSleepHours(id, 2100);
      expect(targetOf(store, id)).toEqual(target);
      store.setRowSleepHours(id, 1900);
      expect(targetOf(store, id)).toEqual(target);
      expect(viewOf(store, id).ui.boostCandyInput).toBe(boost);
      expect(rowOf(store, id).boostOrExpAdjustment).toBe(40);
    });

    it("累計を毎日増やすと、目標はそのままで、残りの睡眠時間が減る", () => {
      const { store, id, target } = setUp();
      const hoursLeft: number[] = [];
      for (const hours of [1900, 1950, 1990, 2000]) {
        store.setRowSleepHours(id, hours);
        expect(targetOf(store, id)).toEqual(target);
        hoursLeft.push(store.rowSleepRemainingHoursFor(id));
      }
      expect(hoursLeft).toEqual([100, 50, 10, 0]);
    });
  });

  describe("種族不明の行は全体計画に入れず、結果だけをその行で計算する", () => {
    /** 種族不明の個体。手入力で図鑑の名前と一致しないニックネームだけを入れたときのもの（EXPタイプは自分で設定）。 */
    function addSpeciesUnknownRow(store: CalcStore, boxId: string, srcLevel: number, dstLevel: number) {
      addBoxRow(store, { boxId, title: "ぴかちゃん", srcLevel, dstLevelDefault: dstLevel, expType: 600, nature: "normal" });
      const id = store.rows.value.find((row) => row.boxId === boxId)!.id;
      expect(store.rows.value.find((row) => row.id === id)!.pokedexId ?? 0).toBe(0);
      return id;
    }
    it("種族アメ・アメブ枠・ゆめのかけらが無限として、その行の結果を出す", async () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        const id = addSpeciesUnknownRow(store, "unknown-a", 10, 45);
        store.setBoostLevel(id, 45);
        // ミニブ Lv10→45 は393個で、既定の枠350を超えるが、この行は枠を使わない
        expect(viewOf(store, id).ui.boostCandyInput).toBe(393);
        expect(viewOf(store, id).ui.boostQuotaViolation).toBeNull();

        await vi.waitFor(() => expect(store.getPokemonResult(id)).not.toBeNull());
        const result = store.getPokemonResult(id);
        expect(result).not.toBeNull();
        expect(result!.reachableLine.level).toBe(45);
        expect(result!.reachableLine.boostedCandyUnits).toBe(393);
        expect(result!.reachableLine.candySupply.universal).toEqual({ s: 0, m: 0, l: 0 });
        expect(result!.shortage).toEqual({ expToTarget: 0, candyToTarget: 0, dreamShardShortage: 0, boostCandyUnavailable: 0 });
        expect(result!.pokedexId).toBe(0);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("アメブ枠を使わないので、下の行の割り当てと赤枠に影響しない", () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        store.updateSpeciesCandy(25, 10_000);
        // 種族不明 Lv10→40 はアメブ298個（枠350）
        addSpeciesUnknownRow(store, "unknown-b", 10, 40);
        addBoxRow(store, { boxId: "unknown-b-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
        const lower = store.rows.value[1]!.id;
        // ピカチュウ Lv10→30 は全部アメブで136個。枠の残りを298個減らさずに配る
        expect(rowOf(store, lower).boostOrExpAdjustment).toBeUndefined();
        expect(viewOf(store, lower).ui.boostCandyInput).toBe(136);
        expect(viewOf(store, lower).ui.boostQuotaViolation).toBeNull();

        store.resetAllBoostCandy();
        expect(rowOf(store, lower).boostOrExpAdjustment).toBeUndefined();
        expect(viewOf(store, lower).ui.boostCandyInput).toBe(136);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("全体の集計と育成プランに入らない", async () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        store.updateSpeciesCandy(25, 10_000);
        store.onTotalShardsInput("100000000");
        const unknown = addSpeciesUnknownRow(store, "unknown-c", 10, 40);
        addBoxRow(store, { boxId: "unknown-c-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
        const known = store.rows.value[1]!.id;

        // ストアの全体計画（テストでは Worker が無いのでメインスレッドで解く）を待つ
        await vi.waitFor(() => {
          expect(store.planResultPending.value).toBe(false);
          expect(store.getPokemonResult(known)).not.toBeNull();
          expect(store.getPokemonResult(unknown)).not.toBeNull();
        }, { timeout: 10_000 });
        expect(store.planResult.value!.pokemonResults.map((result) => result.pokemonId)).toEqual([known]);
        expect(store.totalBoostCandyUsed.value).toBe(136);
        expect(store.exportRows.value.map((row) => row.id)).toEqual([known]);
        expect(store.exportTableRows.value).toHaveLength(1);
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("検算TSVの全体検証（在庫の差し引き・最適の検証）に入れない", async () => {
      const candyStore = useCandyStore();
      const original = candyStore.getInventory();
      candyStore.resetInventory();
      try {
        const store = createCalcStore({ locale: ref("ja"), t });
        store.setSlotBoostKind("mini");
        store.updateSpeciesCandy(25, 10_000);
        store.onTotalShardsInput("100000000");
        const unknown = addSpeciesUnknownRow(store, "unknown-tsv", 10, 45);
        store.setBoostLevel(unknown, 45);
        addBoxRow(store, { boxId: "unknown-tsv-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
        const known = store.rows.value[1]!.id;
        await vi.waitFor(() => {
          expect(store.planResultPending.value).toBe(false);
          expect(store.getPokemonResult(known)).not.toBeNull();
          expect(store.getPokemonResult(unknown)).not.toBeNull();
        }, { timeout: 10_000 });

        const lines = (await store.buildDebugExportTsv()).replaceAll("\r\n", "\n").split("\n");
        const section = (name: string) => lines.slice(lines.indexOf(name), lines.indexOf(name) + 3);
        const feasibility = section("FBL01D_FEASIBILITY");
        expect(feasibility[1]).not.toBe("status\tplan_pending");
        const header = feasibility[1]!.split("\t");
        const values = feasibility[2]!.split("\t");
        expect(values[header.indexOf("selectedValid")]).toBe("true");
        expect(values[header.indexOf("rows")]).toBe("1");
        const remainingAt = lines.indexOf("remaining\tuniversalS\tuniversalM\tuniversalL\tboostCandy\tdreamShards");
        expect(lines[remainingAt + 1]!.split("\t")[4]).toBe(String(350 - 136));
        expect(section("EXACT_VERIFICATION")[1]).not.toBe("status\tplan_pending");
      } finally {
        candyStore.restoreInventory(original);
      }
    });

    it("種族不明の行だけのスロットでも、検算TSVに行の結果を出す", async () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      const id = addSpeciesUnknownRow(store, "unknown-only", 10, 40);
      await vi.waitFor(() => expect(store.getPokemonResult(id)).not.toBeNull());
      expect(store.planResult.value).toBeNull();

      const lines = (await store.buildDebugExportTsv()).replaceAll("\r\n", "\n").split("\n");
      const header = lines[0]!.split("\t");
      const row = lines[1]!.split("\t");
      expect(row[header.indexOf("id")]).toBe(id);
      expect(row[header.indexOf("candyFamilyKey")]).toBe("");
      expect(row[header.indexOf("reachedLv")]).toBe("40");
    });

    it("ほかの行を編集しても、入力が変わらない種族不明の行は解き直さない", async () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      const unknown = addSpeciesUnknownRow(store, "unknown-cache", 10, 40);
      addBoxRow(store, { boxId: "unknown-cache-pikachu", pokedexId: 25, srcLevel: 10, dstLevelDefault: 30, expType: 600, nature: "normal" });
      const known = store.rows.value[1]!.id;
      await vi.waitFor(() => expect(store.getPokemonResult(unknown)).not.toBeNull());
      const before = store.getPokemonResult(unknown);
      const map = store.pokemonResultByRowId.value;

      store.setDstLevel(known, 35);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(store.getPokemonResult(unknown)).toBe(before);
      // 全体計画の結果が届くまでは、行の結果の一覧も作り直さない（表示位置の補正を空振りさせない）
      if (store.planResultPending.value) expect(store.pokemonResultByRowId.value).toBe(map);
    });

    it("睡眠チームの定員に数えない", () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      const unknown = addSpeciesUnknownRow(store, "unknown-d", 10, 40);
      store.setRowSleepTarget(unknown, "all");
      const known = [25, 26, 133, 134, 135].map((pokedexId, i) => {
        addBoxRow(store, { boxId: `unknown-d-${i}`, pokedexId, srcLevel: 10, dstLevelDefault: 40, expType: 600, nature: "normal" });
        const id = store.rows.value[store.rows.value.length - 1]!.id;
        store.setRowSleepTarget(id, "all");
        return id;
      });

      expect(store.rowRestCapacityOverflow(unknown)).toBeNull();
      for (const id of known) expect(store.rowRestCapacityOverflow(id)).toBeNull();
    });

    it("アメ在庫＋睡眠では、在庫が無限として目標まで届く数を使う", async () => {
      const store = createCalcStore({ locale: ref("ja"), t });
      store.setSlotBoostKind("full");
      const id = addSpeciesUnknownRow(store, "unknown-e", 10, 40);
      store.setRowSleepTarget(id, "stock");
      const boost = viewOf(store, id).ui.boostCandyInput;
      const need = minCandyForTarget({
        srcLevel: 10, targetLevel: 40, targetExpInLevel: 0, expType: 600, nature: "normal",
        boostKind: "full", boostCandy: boost, expGot: 0,
      });
      expect(boost).toBeGreaterThan(0);
      expect(store.rowStockCandyTargetFor(id)).toBe(need);
      await vi.waitFor(() => expect(store.getPokemonResult(id)).not.toBeNull());
      const result = store.getPokemonResult(id)!;
      expect(result.reachableLine.level).toBe(40);
      expect(result.reachableLine.totalCandyUnitsUsed).toBe(need);
    });
  });
});
