/**
 * 最適化はアメブの要求を動かし、配分を選ぶときは交換内訳も保持する。モデル案を通常の計算機で検証し、
 * 余り最小では追加候補も両タブで共有する。他方針は節約方向別に計算できる。
 */
import { boostCandidates, refineBoostCandidates, SAMPLE_LIMIT } from "./boostCandidates";
import { boundedBoostCandidates, canBoundBoosts } from "./boundedBoostCandidates";
import { zeroSurplusBoosts } from "./zeroSurplusBoosts";
import { findShardMinimum } from "./shardMinimum";
import { candyAllocations, tradeoffFront, universalValue, type Tradeoff } from "./candyTradeoffs";
import { encodeSupply } from "../level-planner/selectedSupply";
import { checkReachCost, chooseSurplus, compareLines, keepsTargets, surplusScore } from "./surplusOptimization";
import type { CalcRow, EvaluatedRows, SpeciesCandyOverride } from "../../composables/useCalcStore";
import type { ItemCompareMode, LevelPlannerInput, LevelPlannerResult, PokemonPlanResult, ShortageType, UniversalCandyStock } from "../level-planner/types";
import { MAX_ACCEPTABLE_SURPLUS, PLANNER_DEADLINE_MS } from "../level-planner/constants";
import { pokemonResultsById } from "../level-planner/resultIndex";
import { maxLevel as MAX_LEVEL } from "../pokesleep/tables";
import { perfInfo } from "../../utils/perf";
import { candyRemainder } from "../../utils/resultRowDisplay";
import { boostSlotRemaining, canAutoAdjustBoost, stockReachesTarget, type BoostLocks, type FineTuneBase, type FineTuneDeps } from "./draft";
import { createBoostPlanner, type BoostPlanner, type RaiseSaving } from "./boostPlan";

export type { RaiseSaving };

export type SolvePlan = (input: LevelPlannerInput) => Promise<LevelPlannerResult>;

/** 行を入れ直すためにストアから受け取る関数 */
export type RaiseDeps = Pick<FineTuneDeps, "evaluateRows" | "withExplicitBoost">;

/** 求める順（はじめに選ばれているのはアメ節約。配分方針 §1: アメはかけらより貴重） */
export const RAISE_SAVINGS: readonly RaiseSaving[] = ["candy", "shards"];

/** 届いた行か。配分器（ソルバーの到達 prefix・境界）と同じく、要求したアメを配り終えたか（`candyDemandMet`）で見る（配分方針 §6.5） */
export const isDemandMet = (p: PokemonPlanResult): boolean => p.reachableLine.candyDemandMet;

export interface RaiseInput {
  /** シンプルの比較画面で、アメ節約の配分選択も用意する。 */
  includeTradeoffs?: boolean;
  deps: RaiseDeps;
  base: Pick<FineTuneBase, "boostLimit">;
  /** 今の下書きの行一覧 */
  rows: readonly CalcRow[];
  /** 下書きで変えた種族アメの在庫（評価のときに在庫の代わりに使う） */
  speciesCandy?: SpeciesCandyOverride;
  /** アメブを固定した行（動かさない） */
  boostLocks?: BoostLocks;
  /** `rows` を解いた結果がもうあれば渡す（はじめに解き直さない） */
  initialResult?: LevelPlannerResult;
  /** 押した時点の下書きを新たに解いたら、プレビューにも同じ結果を渡す */
  onInitialResult?: (result: LevelPlannerResult) => void;
  solve: SolvePlan;
  /** 求める節約するもの（`RAISE_SAVINGS` の順に並べる）。省くと全部 */
  savings?: readonly RaiseSaving[];
  /**
   * true なら、`savings` を順に求めて最初に伸びたところで止める（残りは後から求める）。伸びた通りは1つで、
   * それより前の節約するものは伸びなかった
   */
  untilRaised?: boolean;
  /**
   * 解いた結果とモデルの置き場（`createRaiseCache`）。同じ `rows` を節約するものを分けて呼ぶときに同じものを渡すと、
   * 前の呼び出しで解いた入力を解き直さず、到達の決め方・要るアメの表も求め直さない。省くと呼び出しの中だけで使い回す
   */
  cache?: RaiseCache;
  /** true を返すと途中で止める（閉じた・下書きが変わった） */
  isCancelled?: () => boolean;
  /**
   * 時間の上限（ms、この呼び出しの始めから。節約するものをまたぐ）。ソルバーを解き始める前に見て、超えていれば解かずに、
   * その節約するもの（と残り）は伸びなかったとする。解いている間に超えた結果は、採る条件を満たせば採る
   */
  timeBudgetMs?: number;
  now?: () => number;
}

/** 解いた結果とモデルの置き場（`RaiseInput.cache`） */
export interface RaiseCache {
  /** プランナーへの入力の `JSON.stringify` → 解いた結果 */
  readonly solved: Map<string, Promise<LevelPlannerResult>>;
  /** 動かす行とプランナーへの入力 → モデル */
  readonly planners: Map<string, BoostPlanner>;
}

export const createRaiseCache = (): RaiseCache => ({ solved: new Map(), planners: new Map() });

/** 伸ばした結果の1通り。`savings` はこの結果になった節約するもの（両方で同じ結果なら2つ） */
export interface RaiseOption {
  tradeoff?: {
    index: number;
    count: number;
    /** 各候補の残数。選択中の候補にかかわらず集計欄の幅をそろえる。 */
    balances: readonly { universal: UniversalCandyStock; shards: number }[];
    select: (index: number) => RaiseOption | undefined;
  };
  savings: readonly RaiseSaving[];
  /** 入れる行一覧 */
  rows: readonly CalcRow[];
  /** `rows` を解いた結果 */
  result: LevelPlannerResult;
  /** 伸ばす前からの増減 */
  report: RaiseReport;
}

export type RaiseOutcome =
  /** 到達が伸びた案、または到達を保つ節約案（変更なしを含む）。 */
  | { kind: "raised"; options: readonly RaiseOption[] }
  /**
   * どの節約するもので求めても伸びなかった。`limitingFactor` は先頭の届かない行を止めているもの。
   * `surplusGated` は、到達が伸びる結果があったのに余り最小の余りゲート（各行余り0〜2、S69）で捨てたとき
   * （配分方針をバランス・EXP最大にすると伸ばせることがある）
   */
  | { kind: "unchanged"; limitingFactor: ShortageType | null; surplusGated?: true; timedOut?: true }
  /** アメブなしのスロット・計算できる行が無い */
  | { kind: "unavailable" }
  | { kind: "cancelled" };

/**
 * 解かずに確かに分かる「最適化」の見込み（`checkRaise`）。`possible` は、押してみないと分からない
 * （モデルでの判断は見込みに使わない。設計書 §5.2）。ほかは押しても `raiseLevels` が同じ結果を返す。
 */
export type RaiseCheck =
  | { kind: "possible" }
  | Extract<RaiseOutcome, { kind: "unchanged" | "unavailable" }>;

/** 伸ばす前 → 後 */
export interface BeforeAfter<T> {
  before: T;
  after: T;
}

/**
 * 「最適化」の前後の1行。値はどれも結果・評価そのもの（誰の分が誰へ回ったかは、ソルバーが上から順に
 * 配るので決まらない。減った行が出した側、増えた行が受け取った側）。
 */
export interface RaiseRowChange {
  rowId: string;
  /** 行の表示名（下書きの行の名前） */
  title: string;
  /** 実効アメブ（表のアメブの欄と同じ） */
  boost: BeforeAfter<number>;
  /** 使ったアメ（アメブを含む合計。表のアメの欄と同じ） */
  candy: BeforeAfter<number>;
  /** 使ったかけら */
  shards: BeforeAfter<number>;
  /** アメで届くLv */
  level: BeforeAfter<number>;
  /** 到達点から次のLvまでの EXP（あとEXP。操作パネルの「到達Lv 63（あとEXP 358）」と同じ）。Lv70・0 のときは null */
  expLeft: BeforeAfter<number | null>;
  /**
   * 到達点が良くなったか（`compareResults` の1行分 `compareLines`。両方で届いた行は same）。Lvが同じで経験値だけ増えた行も better
   */
  reach: "better" | "worse" | "same";
}

export interface RaiseReport {
  /** 配分を動かすときの表示用。変化のない行も元の順に残す。 */
  allRows: RaiseRowChange[];
  /** アメブ・使ったアメ・かけら・届くLv・あとEXPのどれかが変わった行（行の順） */
  rows: RaiseRowChange[];
  /**
   * 伸ばす前より到達点が良くなった（`reach` が better の）、いちばん上の行。Lvの上がった行が無く、Lv 内の EXP だけが
   * 増えたときの見出しに使う
   */
  lead: { rowId: string; title: string } | null;
  boostRemaining: BeforeAfter<number>;
  shardsRemaining: BeforeAfter<number>;
  /**
   * 万能アメの残り（S・M・L の個数）。万能アメは全員で分け合う在庫なので、行ごとの配り先ではなく残りの合計で見る
   * （配り先はソルバーが決め、誰から誰へ回ったかは決まらない。行ごとに使ったアメは `rows` の `candy`）
   */
  universalRemaining: BeforeAfter<UniversalCandyStock>;
  /** 全員の使ったアメ（アメ合計の和）。アメ節約・かけら節約を見比べるのに使う */
  candyUsed: BeforeAfter<number>;
  /** 表示用は全行の合計。候補の比較に使う範囲とは区別する。 */
  surplus?: BeforeAfter<number>;
  carryover?: BeforeAfter<number>;
  unchangedResource?: RaiseSaving;
  timedOut?: boolean;
  outsideGate?: boolean;
}

/**
 * 小窓の見出しに出すこと。
 * - `levelUp`: 届くLvが上がった行のうち、いちばん上の行（`others` はほかにも上がった行がある）
 * - `expGained`: Lvの上がった行が無いとき、到達点が良くなった（Lv 内の EXP が増えた）いちばん上の行
 * - `none`: どちらも無い（伸びたときには起きない。念のため）
 */
export type RaiseHeadline =
  | { kind: "levelUp"; title: string; others: boolean }
  | { kind: "expGained"; title: string }
  | { kind: "none" };

export function raiseHeadline(report: RaiseReport): RaiseHeadline {
  const ups = report.rows.filter((r) => r.level.after > r.level.before);
  const first = ups[0];
  if (first !== undefined) return { kind: "levelUp", title: first.title, others: ups.length > 1 };
  if (report.lead !== null) return { kind: "expGained", title: report.lead.title };
  return { kind: "none" };
}

/** 伸ばす前と後の点（行一覧・評価・結果）から、変わった行と残りの増減を出す */
function raiseReport(base: Pick<FineTuneBase, "boostLimit">, before: Point, after: Point, showSurplus = false): RaiseReport {
  const allRows: RaiseRowChange[] = [];
  const rows: RaiseRowChange[] = [];
  let lead: RaiseReport["lead"] = null;
  for (const row of after.rows) {
    const b = before.resultById.get(row.id)?.reachableLine;
    const a = after.resultById.get(row.id)?.reachableLine;
    if (b === undefined || a === undefined) continue;
    const diff = compareLines(a, b) || (isSleepLevelTarget(row)
      ? Number(a.effectiveTargetReached) - Number(b.effectiveTargetReached) : 0);
    if (lead === null && diff > 0) lead = { rowId: row.id, title: row.title };
    const change: RaiseRowChange = {
      rowId: row.id,
      title: row.title,
      boost: { before: before.evaluated.byId.get(row.id)?.effectiveBoost ?? 0, after: after.evaluated.byId.get(row.id)?.effectiveBoost ?? 0 },
      candy: { before: b.totalCandyUnitsUsed, after: a.totalCandyUnitsUsed },
      shards: { before: b.dreamShardsUsed, after: a.dreamShardsUsed },
      level: { before: b.level, after: a.level },
      expLeft: { before: expLeftOf(b), after: expLeftOf(a) },
      reach: diff > 0 ? "better" : diff < 0 ? "worse" : "same",
    };
    allRows.push(change);
    const changed = [change.boost, change.candy, change.shards, change.level, change.expLeft].some((v) => v.before !== v.after);
    if (changed) rows.push(change);
  }
  const from = totalRemainder(before.result);
  const to = totalRemainder(after.result);
  return {
    allRows,
    rows,
    lead,
    ...(showSurplus ? { surplus: { before: from.surplus, after: to.surplus } } : {}),
    ...(from.carryover || to.carryover ? { carryover: { before: from.carryover, after: to.carryover } } : {}),
    boostRemaining: { before: boostSlotRemaining(base, before.evaluated), after: boostSlotRemaining(base, after.evaluated) },
    shardsRemaining: { before: before.result.summary.dreamShardsRemaining, after: after.result.summary.dreamShardsRemaining },
    universalRemaining: { before: before.result.summary.universalCandyRemaining, after: after.result.summary.universalCandyRemaining },
    candyUsed: { before: candyUsedOf(before), after: candyUsedOf(after) },
  };
}

/**
 * 時間の上限（1回の呼び出しで、節約するものをまたいで）。計算機の待ち時間の上限（ソルバー1回の締切 `PLANNER_DEADLINE_MS`）に
 * 合わせる。上限は解き始める前に見るので、解いている途中の1回はソルバーの締切まで続くことがある（止めたいときは取り消す）
 */
export const RAISE_TIME_BUDGET_MS = PLANNER_DEADLINE_MS;
/** モデルの直しの上限（節約するものごと）。追加探索を除き最大 `RAISE_MAX_REPAIRS + 1` 回 */
export const RAISE_MAX_REPAIRS = 2;

interface Point {
  rows: readonly CalcRow[];
  evaluated: EvaluatedRows;
  result: LevelPlannerResult;
  /** `result` の行（行ID → 結果）。点ごとに1回だけ作る */
  resultById: ReadonlyMap<string, PokemonPlanResult>;
}

function pointOf(rows: readonly CalcRow[], evaluated: EvaluatedRows, result: LevelPlannerResult): Point {
  return { rows, evaluated, result, resultById: pokemonResultsById(result) };
}

function totalRemainder(result: LevelPlannerResult) {
  const total = { surplus: 0, carryover: 0 };
  for (const row of result.pokemonResults) {
    const { surplus, carryover } = candyRemainder(row);
    total.surplus += surplus;
    total.carryover += carryover;
  }
  return total;
}

/** 全員の使ったアメ（アメ合計の和） */
function candyUsedOf(point: Point): number {
  let sum = 0;
  for (const row of point.rows) sum += point.resultById.get(row.id)?.reachableLine.totalCandyUnitsUsed ?? 0;
  return sum;
}

/**
 * 各行余り0〜2（配分方針 §6 のハード制約）を破った行（行の順）。見るのは到達 prefix（上から続けて届いた行）と
 * 境界（その次の行）で、余り（`surplusCandyValue`）が `MAX_ACCEPTABLE_SURPLUS` を超えた行。結果に無い行は飛ばす
 */
function surplusGateBreakers(point: Point): string[] {
  const breakers: string[] = [];
  for (const row of point.rows) {
    const res = point.resultById.get(row.id);
    if (res === undefined) continue;
    if (res.reachableLine.surplusCandyValue > MAX_ACCEPTABLE_SURPLUS) breakers.push(row.id);
    if (!isDemandMet(res)) break;
  }
  return breakers;
}

/**
 * 上の行から到達点を比べ（`compareLines`）、最初に違う行で決める。a が良ければ正、悪ければ負、同じなら 0。
 * 到達 prefix の数 → 境界の Lv+EXP → 境界より下の行、の順に比べるのと同じ。どちらかの結果に無い行は飛ばす。
 */
export function compareResults(a: LevelPlannerResult, b: LevelPlannerResult, rows: readonly CalcRow[]): number {
  return compareReach(pokemonResultsById(a), pokemonResultsById(b), rows);
}

/** `compareResults` を、点ごとに作ってある行ID → 結果の表で比べる */
function compareReach(am: ReadonlyMap<string, PokemonPlanResult>, bm: ReadonlyMap<string, PokemonPlanResult>, rows: readonly CalcRow[]): number {
  for (const row of rows) {
    const pa = am.get(row.id)?.reachableLine;
    const pb = bm.get(row.id)?.reachableLine;
    if (pa === undefined || pb === undefined) continue;
    const diff = compareLines(pa, pb);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 到達点のあとEXP（操作パネルと同じく、Lv70・0 のときは出さない） */
function expLeftOf(line: PokemonPlanResult["reachableLine"]): number | null {
  return line.level < MAX_LEVEL && line.expToNextLevel > 0 ? line.expToNextLevel : null;
}

/**
 * モデルで動かす行の pokemonId。プランナー入力にある行のうち、機械がアメブを動かしてよい（`canAutoAdjustBoost`。固定・個数指定・
 * 対象外・在庫が足りないアメ在庫の睡眠目標の行は外す）行
 */
function variableIdsOf(rows: readonly CalcRow[], evaluated: EvaluatedRows, boostLocks: BoostLocks): Set<string> {
  const inInput = new Set((evaluated.plannerInput?.pokemonList ?? []).map((p) => p.pokemonId));
  const ids = new Set<string>();
  for (const row of rows) {
    if (inInput.has(row.id) && canAutoAdjustBoost(evaluated, row, boostLocks)) ids.add(row.id);
  }
  return ids;
}

/**
 * アメ在庫の睡眠目標の行（プランナー入力で `itemsAllowed` が false）の到達が、決めたアメブで下がるかを、解く前に評価で確かめる（S75）。
 * - 動かす行: 在庫の取り分で、睡眠前のアメ担当分（T'）に届いたまま（`stockReachesTarget`）
 * - 動かさない行: 使うアメの数（`candyTarget.totalCandyUnits`）が減らない（アメブは同じなので、数が減ると到達が下がる）
 * 計算機は種族アメ在庫を上の行から取り分け（上の行がアイテムで賄う分も取り分に数える）、モデルはアイテムで賄える分を差し引くので、
 * モデルで届く行の取り分が計算機では足りないことがある。この行は在庫を配り終えれば届いた行（`candyDemandMet`）なので、
 * ソルバーの結果を比べても気づけない。
 * 下がった行があれば、いちばん上の下がった行について固定する行を返す（動かす行ならその行、動かさない行なら同じ進化系でそれより
 * 上の動かす行。無ければ空）。下がった行が無ければ null
 */
function loweredStockPins(before: EvaluatedRows, next: EvaluatedRows, variableIds: ReadonlySet<string>): string[] | null {
  const list = next.plannerInput?.pokemonList ?? [];
  const beforeTotal = new Map<string, number>();
  for (const p of before.plannerInput?.pokemonList ?? []) beforeTotal.set(p.pokemonId, p.candyTarget?.totalCandyUnits ?? 0);
  for (let i = 0; i < list.length; i++) {
    const p = list[i]!;
    if (p.itemsAllowed !== false) continue;
    if (variableIds.has(p.pokemonId)) {
      if (!stockReachesTarget(next, p.pokemonId)) return [p.pokemonId];
      continue;
    }
    const was = beforeTotal.get(p.pokemonId);
    if (was === undefined || (p.candyTarget?.totalCandyUnits ?? 0) >= was) continue;
    return list.slice(0, i).filter((u) => u.candyFamilyKey === p.candyFamilyKey && variableIds.has(u.pokemonId)).map((u) => u.pokemonId);
  }
  return null;
}

/** 先頭の届かない行を止めているもの */
function limitingFactorOf(point: Point): ShortageType | null {
  return firstOf(point, (res) => !isDemandMet(res))?.constraintDiagnosis.limitingFactor ?? null;
}

/** 行の順で、結果が `pred` を満たす最初の行の結果（結果に無い行は飛ばす） */
function firstOf(point: Point, pred: (res: PokemonPlanResult) => boolean): PokemonPlanResult | undefined {
  for (const row of point.rows) {
    const res = point.resultById.get(row.id);
    if (res !== undefined && pred(res)) return res;
  }
  return undefined;
}

/** 届かない行（`isDemandMet` でない行）が無いか */
const allDemandMet = (point: Point): boolean => firstOf(point, (res) => !isDemandMet(res)) === undefined;

/** アメブ枠が足りないと、個数を配り終えても到達点に届かない。 */
function unmetTarget(point: Point): PokemonPlanResult | undefined {
  return firstOf(point, (res) => !res.reachableLine.effectiveTargetReached);
}

/** 睡眠時間から逆算したアメの個数は、アメブを動かすと変わる。手入力の個数指定とは区別する。 */
function isSleepLevelTarget(row: CalcRow): boolean {
  return row.sleepTargetHours !== undefined && row.candyTarget === undefined;
}

function hasUnmetSleepTarget(point: Point): boolean {
  return point.rows.some(row => isSleepLevelTarget(row)
    && point.resultById.get(row.id)?.reachableLine.effectiveTargetReached === false);
}

/**
 * 今の行一覧とその結果から、ソルバーもモデルも使わずに「最適化」の見込みを出す（設計書 §5.2）。
 * 全員達成なら比較用に `possible`。未達で動かす行が無ければ `unchanged`（押しても伸びない）、あれば `possible`。モデルで伸びるかは見込みに使わない
 * （モデルはアイテムの粒度・動かさない行の予算の変化を見ないので、外れて「伸ばせるのに押せない見た目」になりうる。Q31）。
 * 余り最小ではモデル案がなくても追加の候補を調べる。
 */
export function checkRaise(input: {
  rows: readonly CalcRow[];
  boostLocks?: BoostLocks;
  evaluated: EvaluatedRows;
  result: LevelPlannerResult;
}): RaiseCheck {
  const { rows, evaluated, result } = input;
  const plannerInput = evaluated.plannerInput;
  if (plannerInput === null || plannerInput.boost.kind === "none") return { kind: "unavailable" };
  const point = pointOf(rows, evaluated, result);
  if (allDemandMet(point)) {
    const short = unmetTarget(point);
    if (short) {
      const size = variableIdsOf(rows, evaluated, input.boostLocks ?? {}).size;
      const mode = plannerInput.options?.itemCompareMode ?? "surplusFirst";
      if ((size > 0 && (mode === "surplusFirst" || hasUnmetSleepTarget(point)))
        || (size >= 2 && universalValue(plannerInput.candyInventory.universal) > 0)) return { kind: "possible" };
    }
    return short === undefined ? { kind: "possible" } : { kind: "unchanged", limitingFactor: short.constraintDiagnosis.limitingFactor };
  }
  if (variableIdsOf(rows, evaluated, input.boostLocks ?? {}).size > 0) return { kind: "possible" };
  return { kind: "unchanged", limitingFactor: limitingFactorOf(point) };
}

/** 描画へ処理を譲る（「最適化中止」を先に描くため） */
const yieldToUi = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export async function raiseLevels(input: RaiseInput): Promise<RaiseOutcome> {
  const { deps, base } = input;
  const now = input.now ?? (() => Date.now());
  const budget = input.timeBudgetMs ?? RAISE_TIME_BUDGET_MS;
  const startedAt = now();
  const cancelled = () => input.isCancelled?.() === true;

  const speciesCandy = input.speciesCandy ?? {};
  const boostLocks = input.boostLocks ?? {};
  const evaluated = deps.evaluateRows(input.rows, speciesCandy);
  const plannerInput = evaluated.plannerInput;
  if (plannerInput === null || plannerInput.boost.kind === "none") return { kind: "unavailable" };
  const mode: ItemCompareMode = plannerInput.options?.itemCompareMode ?? "surplusFirst";

  // 同じ入力は解き直さない（アメ節約とかけら節約は、決めたアメブが同じなら同じ入力を解く）
  const { solved, planners } = input.cache ?? createRaiseCache();
  const solve = (plan: LevelPlannerInput): Promise<LevelPlannerResult> => {
    const key = JSON.stringify(plan);
    let pending = solved.get(key);
    if (pending === undefined) {
      pending = input.solve(plan);
      solved.set(key, pending);
    }
    return pending;
  };

  const initialResult = input.initialResult ?? await solve(plannerInput);
  const initial = pointOf(input.rows, evaluated, initialResult);
  if (cancelled()) return { kind: "cancelled" };
  if (input.initialResult === undefined) input.onInitialResult?.(initialResult);
  const short = unmetTarget(initial);
  const demandMet = allDemandMet(initial);
  const optimize = demandMet && !short;
  const shortAfterAllocation = mode !== "surplusFirst" && demandMet ? short : undefined;
  const recoverSleep = !!shortAfterAllocation && hasUnmetSleepTarget(initial);
  // モデルは節約するもの・直し・呼び出しをまたいで使い回す（到達の決め方は同じ直しの個数なら1回だけ求める）。
  // 今の結果は同じプランナーへの入力を解いたものなので、キーは動かす行と入力で足りる
  const allVariableIds = variableIdsOf(input.rows, evaluated, boostLocks);
  const plannerInputKey = JSON.stringify(plannerInput);
  /** 固定する行（`pinned`）を外した動かす行で、モデルを取り出す */
  const plannerFor = (pinned: ReadonlySet<string>): { planner: BoostPlanner; variableIds: ReadonlySet<string> } => {
    const variableIds = pinned.size === 0 ? allVariableIds : new Set([...allVariableIds].filter((id) => !pinned.has(id)));
    const key = `${[...variableIds].join("\n")}\n${plannerInputKey}`;
    let planner = planners.get(key);
    if (planner === undefined) {
      planner = createBoostPlanner({ plannerInput, current: initialResult, variableIds });
      planners.set(key, planner);
    }
    return { planner, variableIds };
  };

  /** 決めたアメブが今の実効アメブと違う行だけ、下書きの行へ入れる */
  function withPlannedBoosts(boosts: ReadonlyMap<string, number>): CalcRow[] {
    return input.rows.map((row) => {
      const boost = boosts.get(row.id);
      if (boost === undefined || boost === (evaluated.byId.get(row.id)?.effectiveBoost ?? 0)) return row;
      return deps.withExplicitBoost(row, boost, { preserveTargetForExplicitBoost: true });
    });
  }

  /**
   * アメ在庫の睡眠目標の行の到達を下げないために、動かさないことにした行（`loweredStockPins`）。原因は計算機の在庫の取り分けと
   * モデルのずれで、節約するものによらないので、節約するものをまたいで使う
   */
  const pinned = new Set<string>();
  /** 到達が伸びる結果を余りゲートで捨てたか（節約するものをまたいで見る。伸びなかったときの理由に使う） */
  let surplusGated = false;
  let timedOut = false;
  const budgetExceeded = () => {
    if (now() - startedAt > budget) timedOut = true;
    return timedOut;
  };
  const seeds: ReadonlyMap<string, number>[] = [];
  const modelPoints: Point[] = [];

  /** 達成状況とアメ・余りを確定してから、アメ節約タブだけに選択肢を追加する。 */
  async function withTradeoffs(options: RaiseOption[], pool: Pick<Point, "rows" | "result">[],
    outcome: RaiseOutcome = { kind: "raised", options }): Promise<RaiseOutcome> {
    const index = options.findIndex(o => o.savings[0] === "candy");
    const target = options[index];
    if (!input.includeTradeoffs || !target || timedOut || target.report.outsideGate
      || allVariableIds.size < 2 || !universalValue(plannerInput!.candyInventory.universal)) return outcome;
    const selected = deps.evaluateRows(target.rows, speciesCandy);
    const plan = selected.plannerInput;
    if (!plan) return outcome;
    const baseline = target.result.pokemonResults;
    const movable = new Set(allVariableIds);
    let partial = false;
    for (const p of baseline) {
      if (p.candyDemandMet && p.reachableLine.effectiveTargetReached) continue;
      partial = true;
      movable.delete(p.pokemonId);
    }
    // 未達が残る場合、達成済みの行も含めて端数のEXPまで一致させる。
    const reach = partial ? baseline.map(({ reachableLine: l }): [number, number] => [l.level, l.expInLevel]) : undefined;
    let last = performance.now();
    const checkpoint = async () => {
      if (performance.now() - last >= 30) {
        await yieldToUi();
        last = performance.now();
      }
      return !cancelled() && !budgetExceeded();
    };
    const total = target.report.candyUsed.after;
    const surplus = (r: LevelPlannerResult) => r.pokemonResults.reduce((n, p) => n + p.reachableLine.surplusCandyValue, 0);
    const originalSurplus = surplus(target.result);
    const remaining = (r: LevelPlannerResult) => universalValue(r.summary.universalCandyRemaining);
    // 未達時に保存した残数を守ると、目標に届くために万能アメを使った案まで除外してしまう。
    const savedMinimum = plannerInput!.selectedSupply?.minimumRemaining ?? remaining(initialResult);
    const minimumRemaining = optimize ? savedMinimum : Math.min(savedMinimum, remaining(target.result));
    const carryover = totalRemainder(target.result).carryover;
    function matchesTarget(r: LevelPlannerResult, remainder: number) {
      if (r.summary.totalNeed.totalCandyUnits !== total || surplus(r) !== remainder
        || r.pokemonResults.length !== baseline.length) return false;
      if (partial && totalRemainder(r).carryover !== carryover) return false;
      let inPrefix = true;
      return r.pokemonResults.every((p, i) => {
        const line = p.reachableLine, ref = baseline[i].reachableLine;
        if (p.pokemonId !== baseline[i].pokemonId || line.candyDemandMet !== ref.candyDemandMet
          || line.effectiveTargetReached !== ref.effectiveTargetReached) return false;
        if (inPrefix && mode === "surplusFirst" && line.surplusCandyValue > MAX_ACCEPTABLE_SURPLUS) return false;
        if (!line.candyDemandMet) inPrefix = false;
        return !partial || (line.level === ref.level && line.expInLevel === ref.expInLevel);
      });
    }
    type Choice = Tradeoff & { resolve: () => Pick<Point, "rows" | "result"> | undefined };
    const frontFor = async (remainder: number) => {
      const allocations = await candyAllocations(plan, target.result, selected, movable, checkpoint, remainder === 0);
      if (cancelled() || timedOut) return [];
      const points: Choice[] = [];
      for (const point of [initial, target, ...pool]) {
        const r = point.result;
        if (!matchesTarget(r, remainder)) continue;
        points.push({ remaining: remaining(r), shards: r.summary.totalDreamShardsUsed, resolve: () => point });
      }
      if (allocations.length) {
        const { solveSelectedSupply } = await import("../level-planner/core/solveLevelPlan");
        if (cancelled()) return [];
        for (const allocation of allocations) {
          points.push({
            remaining: allocation.remaining, shards: allocation.shards,
            resolve() {
              const boosts = new Map<string, number>();
              plan.pokemonList.forEach((p, i) => {
                if (movable.has(p.pokemonId)) boosts.set(p.pokemonId, allocation.boosts[i]);
              });
              const rows = withPlannedBoosts(boosts).map((row, i) => movable.has(row.id) ? row : target.rows[i]);
              const next = deps.evaluateRows(rows, speciesCandy);
              const actual = next.plannerInput;
              if (!actual || loweredStockPins(evaluated, next, allVariableIds) !== null) return;
              const result = solveSelectedSupply({ ...actual, selectedSupply: { rows: allocation.supplies, minimumRemaining, reach } });
              if (!result || remaining(result) !== allocation.remaining || result.summary.totalDreamShardsUsed !== allocation.shards
                || !matchesTarget(result, remainder)
                || result.pokemonResults.some((p, i) => p.reachableLine.boostedCandyUnits !== allocation.boosts[i])) return;
              return { rows, result };
            },
          });
        }
      }
      // 選択後に再度開いたときも、選択前の方向へ戻せるようにする。
      return tradeoffFront(points, minimumRemaining, checkpoint);
    };
    // 追加探索で時間切れになっても、従来の選択肢を残す。
    const original = await frontFor(originalSurplus);
    if (cancelled()) return { kind: "cancelled" };
    if (timedOut) return outcome;
    // 全員達成時に、万能アメもかけらも増えずに余りを使い切れる場合だけ切り替える。
    const exact = !partial && originalSurplus > 0 ? await frontFor(0) : [];
    if (cancelled()) return { kind: "cancelled" };
    const useExact = exact.some(p => p.remaining >= remaining(target.result) && p.shards <= target.result.summary.totalDreamShardsUsed);
    const front = useExact ? exact : original;
    if (!front.length) return outcome;
    if (!useExact && front.length === 1 && front[0].remaining <= remaining(target.result)
      && front[0].shards >= target.result.summary.totalDreamShardsUsed) return outcome;
    const balances = front.map(({ choice: { result } }) => ({
      universal: result.summary.universalCandyRemaining,
      shards: result.summary.dreamShardsRemaining,
    }));
    function select(i: number, manual = true): RaiseOption | undefined {
      const choice = front[i]?.choice;
      if (!choice) return;
      const { result } = choice;
      const next = deps.evaluateRows(choice.rows, speciesCandy);
      if (!next.plannerInput) return;
      const rows = choice.rows.slice();
      // 元と同じ位置でもスライダーで明示的に選択した場合は、再度開いたときに復元する。
      if (choice !== initial || (manual && !plannerInput!.selectedSupply)) {
        const supplies = result.pokemonResults.map(p => p.reachableLine.candySupply);
        rows[0] = { ...rows[0], optimizedCandyPlan: encodeSupply(next.plannerInput, { rows: supplies, minimumRemaining, reach }) };
      }
      const point = pointOf(rows, next, result);
      const report = raiseReport(base, initial, point, mode === "surplusFirst");
      if (!report.lead && report.candyUsed.before === report.candyUsed.after) report.unchangedResource = "candy";
      const tradeoff = front.length > 1 ? { index: i, count: front.length, balances, select } : undefined;
      return { rows, result, savings: ["candy"], report, tradeoff };
    }
    const current = plannerInput!.selectedSupply
      ? front.findIndex(x => x.remaining === remaining(initialResult) && x.shards === initialResult.summary.totalDreamShardsUsed)
      : -1;
    // 保存した位置がなければ、万能アメが最も多く残る左端から始める。
    const opening = select(current >= 0 ? current : 0, false);
    if (!opening) return outcome;
    options[index] = opening;
    return { kind: "raised", options };
  }

  /** 節約するもの1つで、アメブを求めてソルバーで確かめる。伸びなければ null、時間切れはタブごとに区別する。 */
  const raiseWith = async (saving: RaiseSaving): Promise<Point | null | "cancelled" | "timeout"> => {
    await yieldToUi();
    const margins = new Map<string, number>();
    let modelMs = 0;
    let solves = 0;
    let repairs = 0;
    const finish = <T>(value: T, outcome: string): T => {
      perfInfo("raise", { saving, modelMs, solves, repairs, pinned: pinned.size, outcome });
      return value;
    };

    for (;;) {
      if (cancelled()) return "cancelled";

      const modelStart = now();
      const { planner, variableIds } = plannerFor(pinned);
      const plan = planner.plan(saving, margins);
      modelMs += now() - modelStart;
      if (plan.kind === "none") return finish(null, "none");

      if (mode === "surplusFirst") seeds.push(plan.boosts);
      const rows = withPlannedBoosts(plan.boosts);
      // どの行も今のアメブのまま（モデルの伸びが、今のアメブで出せる分だけ）なら、はじめと同じ入力なので解かない
      if (rows.every((row, i) => row === input.rows[i])) return finish(null, "unchanged");
      const next = deps.evaluateRows(rows, speciesCandy);
      if (next.plannerInput === null) return finish(null, "noInput");
      // アメ在庫の睡眠目標の行の到達が下がるなら、解かずに、その原因の行を動かさないことにして求め直す（固定する行が増えなければ打ち切る）
      const pins = loweredStockPins(evaluated, next, variableIds);
      if (pins !== null) {
        const added = pins.filter((id) => !pinned.has(id));
        if (added.length === 0) return finish(null, "stockLowered");
        for (const id of added) pinned.add(id);
        continue;
      }
      // 時間の上限は解き始める前に見る（モデルは軽いので、重いのはソルバーだけ）。解いている間に超えても、解き終えた結果は
      // 採る条件で見る（捨てても待ち時間は戻らない）。超えたあとは直しを始めない
      if (budgetExceeded()) return finish("timeout", "timeout");
      const result = await solve(next.plannerInput);
      solves += 1;
      if (cancelled()) return "cancelled";
      const candidate = pointOf(rows, next, result);
      if (mode === "surplusFirst") modelPoints.push(candidate);

      // 睡眠込みで未達なら、達成に追加のアメが必要でも全員が届く案を採る。
      let improved: boolean;
      if (optimize || recoverSleep) {
        const saved = saving === "candy"
          ? candyUsedOf(candidate) < candyUsedOf(initial)
          : candidate.result.summary.dreamShardsRemaining > initial.result.summary.dreamShardsRemaining;
        improved = (recoverSleep || saved) && allDemandMet(candidate) && !unmetTarget(candidate);
      } else {
        improved = compareReach(candidate.resultById, initial.resultById, initial.rows) > 0;
      }
      const keepsGate = mode !== "surplusFirst" || surplusGateBreakers(candidate).length === 0;
      if (improved && keepsGate) return finish(candidate, "raised");
      if (improved) surplusGated = true;
      if (repairs >= RAISE_MAX_REPAIRS) return finish(null, "repairLimit");

      // 直し（設計書 §5.5）: モデルで届くとした行のうち、ソルバーで届かなかったいちばん上の行に、足りなかったアメを足す。
      // それが無く余りゲートを破ったときは、破ったいちばん上の行に1を足す。どちらも無ければ打ち切る
      let target: { id: string; add: number } | null = null;
      for (const row of input.rows) {
        if (!plan.predictedMet.has(row.id)) continue;
        const res = candidate.resultById.get(row.id);
        if (res !== undefined && !isDemandMet(res)) {
          target = { id: row.id, add: Math.max(1, Math.floor(res.shortage.candyToTarget) || 0) };
          break;
        }
      }
      if (target === null && !keepsGate) {
        const breaker = surplusGateBreakers(candidate)[0];
        if (breaker !== undefined) target = { id: breaker, add: 1 };
      }
      if (target === null) return finish(null, "noRepair");
      margins.set(target.id, (margins.get(target.id) ?? 0) + target.add);
      repairs += 1;
    }
  };

  // これ以上到達を伸ばせない場合でも、今の到達を保ったまま配分を選び直せることがある。
  function currentTradeoffs(unchanged: Extract<RaiseOutcome, { kind: "unchanged" }>) {
    if (!input.includeTradeoffs || (input.savings && !input.savings.includes("candy"))) return unchanged;
    return withTradeoffs([{ savings: ["candy"], rows: initial.rows, result: initialResult, report: raiseReport(base, initial, initial) }], [], unchanged);
  }
  if (shortAfterAllocation && !recoverSleep) {
    return currentTradeoffs({ kind: "unchanged", limitingFactor: shortAfterAllocation.constraintDiagnosis.limitingFactor });
  }
  if (mode === "surplusFirst") {
    // 両方向のモデル案を先に検証し、残り時間でアイテムの粒度と固定行の影響を調べる。
    for (const saving of RAISE_SAVINGS) {
      if (await raiseWith(saving) === "cancelled" || cancelled()) return { kind: "cancelled" };
    }
    const seen = new Set([plannerInputKey]);
    const start = { rows: initial.rows, result: initialResult, score: surplusScore(plannerInput, initial.resultById) };
    const pool = start.score.valid ? [start] : [];
    function collect(point: Point, key: string) {
      const plan = point.evaluated.plannerInput!;
      if (seen.has(key)) return;
      seen.add(key);
      const score = surplusScore(plan, point.resultById);
      const diff = compareReach(point.resultById, initial.resultById, initial.rows);
      if (!score.valid && diff > 0) surplusGated = true;
      if (!score.valid || diff < 0 || !keepsTargets(start.score, score)) return;
      pool.push({ rows: point.rows, result: point.result, score });
    }
    for (const point of modelPoints) collect(point, JSON.stringify(point.evaluated.plannerInput));
    const axes = [...allVariableIds].map((id) => {
      const row = evaluated.byId.get(id)!;
      return {
        id,
        max: Math.min(row.fullBoost, plannerInput.boost.limit),
        current: row.effectiveBoost,
        stockGap: row.candyNeed - (row.stockCandyAvailable ?? 0),
      };
    });
    // かけらがゼロならアメブの再配分だけでは育成できない。
    const { vectors, sampled, grid } = boostCandidates(plannerInput.dreamShards === 0 ? [] : axes, plannerInput.boost.limit, seeds);
    const noSleep = !input.rows.some(r => r.sleepTargetMode !== undefined);
    const bounded = grid && noSleep && canBoundBoosts(plannerInput, axes)
      ? boundedBoostCandidates(plannerInput, axes, grid, start.score, pool) : undefined;
    // 全員達成済みで各タブの最少消費案が余り0なら、8割の許容範囲でもその案が勝つ。
    // 両方でそれより多く消費する案は、最少消費案が変わるまで配分を解かなくてよい。
    const zero = pool.filter(p => p.score.boundary < 0 && p.score.surplus === 0);
    const minCandy = Math.min(...zero.map(p => p.score.candy));
    const minShards = Math.min(...zero.map(p => p.score.shards));
    // 通常計算で確認した余り0の案があれば、同じ未達行でそれより低いLv・EXPの案は
    // 許容幅内でも勝てない。さらに進む案が後で見つかっても、低い案から先に許容幅を外れる。
    const reach = pool.reduce((best, { score }) => {
      if (score.surplus !== 0) return best;
      if (score.prefix !== best.prefix) return score.prefix > best.prefix ? score : best;
      if (score.prefix === score.lines.length) return best;
      return compareLines(score.lines[score.prefix]!, best.lines[best.prefix]!) > 0 ? score : best;
    }, start.score);
    const deferred: number[][] = [];
    const extra: number[][] = [];
    const estimates: number[][] = [];
    const provisional = () => RAISE_SAVINGS.map(saving => chooseSurplus(start, pool, saving) ?? start);
    let evaluatedCount = 0;
    let lastYield = performance.now();
    // 全要求の表を作れない規模でも、在庫と枠を使い切った場合は下限を試せる。
    const minimum = sampled && !grid && noSleep && !timedOut && axes.length === plannerInput.pokemonList.length
      ? await findShardMinimum(plannerInput, initialResult, async () => {
        if (performance.now() - lastYield >= 50) {
          await yieldToUi();
          lastYield = performance.now();
        }
        return !cancelled() && !budgetExceeded();
      }) : undefined;
    if (cancelled()) return { kind: "cancelled" };
    const proposal = minimum ? [axes.map(a => minimum.boosts.get(a.id)!)] : [];
    const atMinimum = () => minimum && pool.some(({ score, result }) =>
      score.prefix === start.score.prefix && score.level === start.score.level && score.exp === start.score.exp
      && score.surplus === 0 && score.candy === start.score.candy && score.shards === minimum.shards
      && result.pokemonResults.every(p => p.reachableLine.boostedCandyUnits === minimum.boosts.get(p.pokemonId)));
    // 初回の探索で再評価が必要になった保留案は、追加案が時間枠を使う前に調べる。
    // 追加案で初めて最少消費が更新された場合に限り、後の周で保留を解く。
    for (const batch of bounded ? [bounded] : [proposal, vectors, deferred, extra, deferred]) {
      if (timedOut || atMinimum()) break;
      if (batch === deferred && (!deferred.length ||
        !pool.some(p => p.score.candy < minCandy || p.score.shards < minShards))) continue;
      if (batch === extra) {
        const reserved = evaluatedCount + deferred.length;
        if (!sampled || reserved >= SAMPLE_LIMIT || budgetExceeded()) continue;
        const best = provisional();
        if (grid) estimates.push(...zeroSurplusBoosts(plannerInput, axes, grid, best[0].result.pokemonResults));
        if (cancelled()) return { kind: "cancelled" };
        let searchNearby = true;
        // 到達を伸ばすモデル案がなければ、未達行以降の設定を保ち、達成済みの行間で
        // かけらを節約する。局所的な枠移動では探せない大きな移動も1案で検証できる。
        if (!seeds.length && start.score.surplus === 0
          && start.score.prefix >= 2 && start.score.prefix < start.score.lines.length) {
          const fixed = new Set([...pinned, ...plannerInput.pokemonList.slice(start.score.prefix).map(p => p.pokemonId)]);
          const plan = plannerFor(fixed).planner.plan("currentShards");
          if (plan.kind === "plan") {
            estimates.unshift(axes.map(a => plan.boosts.get(a.id) ?? a.current));
            searchNearby = false;
          }
        }
        const nearby = searchNearby ? [...new Set(best.map(p => p.result.pokemonResults))] : [];
        const complete = best.every(p => p.score.boundary < 0);
        extra.push(...refineBoostCandidates(axes, plannerInput.boost.limit, nearby, vectors, reserved, estimates, complete));
      }
      for (const values of batch) {
        // 配分を解かずに候補を続けて除く間も、中止操作を受け付ける。
        if (performance.now() - lastYield >= 50) {
          await yieldToUi();
          lastYield = performance.now();
        }
        if (cancelled()) return { kind: "cancelled" };
        if (budgetExceeded()) break;
        if (!values) continue;
        if (sampled && evaluatedCount >= SAMPLE_LIMIT) break;
        // 全員達成・余り0になっても、消費や変更行数を減らせる見積もり案は検証する。
        if (batch === extra && !estimates.includes(values)
          && provisional().every(p => p.score.boundary < 0 && p.score.surplus === 0)) continue;
        const boosts = new Map(axes.map((axis, i) => [axis.id, values[i]!] as const));
        const rows = withPlannedBoosts(boosts);
        if (rows.every((r, i) => r === input.rows[i])) continue;
        const next = deps.evaluateRows(rows, speciesCandy);
        if (!next.plannerInput || loweredStockPins(evaluated, next, allVariableIds) !== null) continue;
        const key = JSON.stringify(next.plannerInput);
        if (seen.has(key)) continue;
        const cost = bounded || batch === proposal ? "unknown" : checkReachCost(next.plannerInput, reach);
        if (cost === "impossible") continue;
        // 全員達成・余り0の初期案に対し、どちらの資源も減らない案は両タブで勝てない。
        // 消費も同じなら、Lv上限で余り0の行数を増やせる場合だけ調べる。
        const baseScore = start.score;
        if (cost !== "unknown" && baseScore.boundary < 0 && baseScore.surplus === 0
          && cost.candy >= baseScore.candy && cost.shards >= baseScore.shards
          && (cost.candy > baseScore.candy || cost.shards > baseScore.shards || cost.maxLevelCount <= baseScore.maxZero)) continue;
        if (batch === vectors && cost !== "unknown" && cost.candy > minCandy && cost.shards > minShards) {
          deferred.push(values);
          continue;
        }
        // 行の再評価と在庫の確認中に期限を過ぎた場合も、新しい計算を始めない。
        if (budgetExceeded()) break;
        evaluatedCount++;
        const result = await solve(next.plannerInput);
        if (cancelled()) return { kind: "cancelled" };
        collect(pointOf(rows, next, result), key);
      }
      if (batch === deferred) deferred.length = 0;
    }
    const options = (input.savings ?? RAISE_SAVINGS).map((saving): RaiseOption => {
      const selected = chooseSurplus(start, pool, saving) ?? start;
      const { rows, result } = selected;
      const point = selected === start ? initial : pointOf(rows, deps.evaluateRows(rows, speciesCandy), result);
      const report = raiseReport(base, initial, point, true);
      if (optimize && selected !== start && selected.score[saving] === start.score[saving]) {
        report.unchangedResource = saving;
      }
      report.timedOut = timedOut;
      report.outsideGate = !selected.score.valid;
      return { savings: [saving], rows, result, report };
    });
    if (optimize || timedOut || options.some(o => o.rows !== initial.rows)) return withTradeoffs(options, pool);
    const limitingFactor = unmetTarget(initial)?.constraintDiagnosis.limitingFactor ?? limitingFactorOf(initial);
    return withTradeoffs(options, pool, surplusGated ? { kind: "unchanged", limitingFactor, surplusGated: true } : { kind: "unchanged", limitingFactor });
  }

  let options: RaiseOption[] = [];
  for (const saving of input.savings ?? RAISE_SAVINGS) {
    const raised = await raiseWith(saving);
    if (raised === "cancelled" || cancelled()) return { kind: "cancelled" };
    if (optimize) {
      // 節約できない側も現在の配分で比較できるよう、両タブを独立に残す。
      const point = raised === "timeout" ? initial : raised ?? initial;
      const report = raiseReport(base, initial, point);
      if (raised === "timeout") report.timedOut = true;
      options.push({ savings: [saving], rows: point.rows, result: point.result, report });
      continue;
    }
    if (raised === null || raised === "timeout") continue;
    options = mergeRaiseOptions(options, [
      { savings: [saving], rows: raised.rows, result: raised.result, report: raiseReport(base, initial, raised) },
    ]);
    if (input.untilRaised === true) break;
  }
  if (options.length > 0) return withTradeoffs(options, modelPoints);
  if (timedOut) return { kind: "unchanged", limitingFactor: null, timedOut: true };
  const limitingFactor = limitingFactorOf(initial) ?? short?.constraintDiagnosis.limitingFactor ?? null;
  const unchanged: RaiseOutcome = surplusGated ? { kind: "unchanged", limitingFactor, surplusGated: true } : { kind: "unchanged", limitingFactor };
  return currentTradeoffs(unchanged);
}

/**
 * 伸ばした結果の通りを1つの並びにまとめる（`RAISE_SAVINGS` の順に分けて求めた通りを、前の並びの後ろへ足す）。
 * 同じ行一覧になった通りは前の通りへ節約するものを足してまとめる（タブを出さない）。もとの並びは変えない
 */
export function mergeRaiseOptions(options: readonly RaiseOption[], added: readonly RaiseOption[]): RaiseOption[] {
  const merged = [...options];
  for (const option of added) {
    const index = merged.findIndex((o) => !o.tradeoff && !option.tradeoff && isSameBoosts(o.rows, option.rows));
    const same = merged[index];
    if (same === undefined) merged.push(option);
    else merged[index] = { ...same, savings: [...same.savings, ...option.savings] };
  }
  return merged;
}

/** 2つの行一覧が同じか（「最適化」はアメブだけを変えるので、行ごとの中身で比べる） */
function isSameBoosts(a: readonly CalcRow[], b: readonly CalcRow[]): boolean {
  return a.length === b.length && a.every((row, i) => row === b[i] || JSON.stringify(row) === JSON.stringify(b[i]));
}
