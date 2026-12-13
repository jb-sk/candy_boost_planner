import { CANDY_VALUES } from "../level-planner/constants";
import type { PokemonPlanResult } from "../level-planner/types";

/** 小規模なら可変行の全要求を試す。固定行の消費は上位の要求によって変わるため、計算機に任せる。 */
const EXACT_LIMIT = 1100;
export const SAMPLE_LIMIT = 120;
const REFINE_LIMIT = 12;
// 全案を通常計算するには多くても、行ごとの消費量を表にして比較できる範囲。
const ESTIMATE_LIMIT = 4096;
const COST_TABLE_LIMIT = 256;

export interface BoostAxis {
  id: string;
  max: number;
  current: number;
  stockGap: number;
}

export function boostCandidates(axes: BoostAxis[], limit: number, plans: readonly ReadonlyMap<string, number>[]) {
  const entries = axes.reduce((sum, a) => sum + Math.min(a.max, limit) + 1, 0);
  const ceiling = entries <= COST_TABLE_LIMIT ? ESTIMATE_LIMIT : EXACT_LIMIT;
  const vectors: number[][] = [];
  const values: number[] = [];
  function visit(i: number, left: number): void {
    if (i === axes.length) {
      vectors.push(values.slice());
      return;
    }
    const max = Math.min(left, axes[i]!.max);
    for (let n = 0; n <= max && vectors.length <= ceiling; n++) {
      values[i] = n;
      visit(i + 1, left - n);
    }
  }
  if (!axes.length) return { vectors, sampled: false };
  visit(0, limit);
  if (vectors.length <= EXACT_LIMIT) return { vectors, sampled: false };
  const grid = vectors.length <= ceiling ? vectors : undefined;

  // 両方向のモデル案、現在案、全て通常アメの案を起点に、在庫の境目と枠の移動を調べる。
  const starts = [...plans.map(p => axes.map(a => p.get(a.id) ?? a.current)),
    axes.map(a => a.current), axes.map(() => 0)];
  const samples = new Map<string, number[]>();
  function add(v: number[]) {
    if (v.some((n, i) => n < 0 || n > axes[i]!.max) || v.reduce((s, n) => s + n, 0) > limit) return;
    samples.set(v.join(","), v);
  }
  for (const v of starts) add(v);
  const { universal, type } = CANDY_VALUES;
  const offsets = [0];
  for (const size of [1, 2, universal.s, type.s, universal.m, type.m, universal.l]) offsets.push(-size, size);
  for (const offset of offsets) {
    for (let i = 0; i < axes.length; i++) {
      const a = axes[i]!;
      for (const v of starts) {
        const n = v[i]!;
        const targets = offset === 0 ? [0, a.max, a.current + a.stockGap] : [n + offset];
        for (const t of targets) {
          const next = v.slice();
          next[i] = t;
          add(next);
          if (n > t) {
            for (let j = 0; j < axes.length; j++) {
              if (i === j) continue;
              const moved = next.slice();
              moved[j] = Math.min(axes[j]!.max, v[j]! + n - t);
              add(moved);
            }
          }
          if (samples.size >= SAMPLE_LIMIT) return { vectors: [...samples.values()].slice(0, SAMPLE_LIMIT), sampled: true, grid };
        }
      }
    }
  }
  return { vectors: [...samples.values()], sampled: true, grid };
}

/** 実際に配れた案から余りの解消と境界行への枠の移動を試す。採否は通常の計算結果で決める。 */
function nearbyBoosts(
  axes: BoostAxis[], limit: number, rows: readonly PokemonPlanResult[],
): number[][] {
  const lines = new Map(rows.map(r => [r.pokemonId, r.reachableLine]));
  const boundary = rows.find(r => !r.reachableLine.candyDemandMet);
  const pivot = axes.findIndex(a => a.id === boundary?.pokemonId);
  const used = axes.map(a => lines.get(a.id)!.boostedCandyUnits);
  const surplus = axes.map(a => lines.get(a.id)!.surplusCandyValue);
  const result: number[][] = [];
  function add(v: number[]) {
    if (v.every((n, i) => n >= 0 && n <= axes[i]!.max) && v.reduce((s, n) => s + n, 0) <= limit) result.push(v);
  }
  // アメブを減らすと通常アメの需要が増え、余っていた分を使える。逆にSを1個減らせる側も試す。
  if (surplus.some(n => n > 0)) {
    for (const size of [0, CANDY_VALUES.universal.s, CANDY_VALUES.type.s]) {
      add(used.map((n, i) => surplus[i] ? Math.max(0, n + size - surplus[i]!) : n));
    }
  }
  // まず上の行から未達行に移す。余裕があれば逆向きも試してかけらを節約する。
  const { universal, type } = CANDY_VALUES;
  for (const sign of [-1, 1]) {
    for (const size of [1, 2, universal.s, type.s, 2 * universal.s, 2 * type.s]) {
      const delta = sign * size;
      for (let i = 0; i < axes.length; i++) {
        const canTransfer = i < pivot;
        if (!surplus[i] && !canTransfer) continue;
        const v = used.slice();
        v[i] += delta;
        if (surplus[i]) add(v);
        if (canTransfer) {
          const moved = v.slice();
          moved[pivot] -= delta;
          add(moved);
        }
      }
    }
  }
  return result;
}

/** 未達なら到達点を伸ばせる従来の候補を確保し、空き枠にだけ見積もり案を入れる。 */
export function refineBoostCandidates(
  axes: BoostAxis[], limit: number, plans: readonly (readonly PokemonPlanResult[])[], vectors: number[][], reserved: number,
  estimates: number[][], complete: boolean,
): number[][] {
  const room = Math.min(REFINE_LIMIT, SAMPLE_LIMIT - reserved);
  if (room <= 0) return [];
  const tried = new Set(vectors.map(v => v.join(",")));
  const result: number[][] = [];
  function append(v: number[]) {
    const key = v.join(",");
    if (tried.has(key) || result.length >= room) return;
    tried.add(key);
    result.push(v);
  }
  if (complete) for (const v of estimates) append(v);
  const lists = plans.map(rows => nearbyBoosts(axes, limit, rows));
  for (let i = 0; lists.some(list => i < list.length); i++) {
    for (const list of lists) {
      const v = list[i];
      if (v) append(v);
      if (result.length === room) return result;
    }
  }
  if (!complete) for (const v of estimates) append(v);
  return result;
}
