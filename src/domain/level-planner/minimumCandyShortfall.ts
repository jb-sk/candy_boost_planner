import { CANDY_VALUES } from './constants';
import type { CandyInventory, FeasibilityDemandRow } from './types';

type Demand = Pick<FeasibilityDemandRow, 'candyFamilyKey' | 'type' | 'totalCandy'>;

/**
 * 種族アメを使い切った後、タイプと万能で賄う行に必ず出る余りの下限。
 * 同系統の行は種族アメの取り分が変わるので除外する。タイプ在庫は各行で独占でき、
 * 万能は無制限と仮定する。万能LはMの倍数で、どのアイテムも3個ずつ万能Sに
 * 置き換えられるので、万能S以外は各0〜2個まで調べればよい。
 */
export function universalSurplusFloors(rows: readonly Demand[], inventory: CandyInventory): number[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.candyFamilyKey, (counts.get(row.candyFamilyKey) ?? 0) + 1);
  const { s, m } = CANDY_VALUES.universal;
  return rows.map(row => {
    const type = inventory.typeCandy[row.type];
    if (counts.get(row.candyFamilyKey) !== 1) return 0;
    const need = row.totalCandy - (inventory.species[row.candyFamilyKey] ?? 0);
    if (need <= 0) return 0;
    let best = s - 1;
    for (let ts = 0; ts <= Math.min(s - 1, type?.s ?? 0); ts++) {
      for (let tm = 0; tm <= Math.min(s - 1, type?.m ?? 0); tm++) {
        const rest = need - ts * CANDY_VALUES.type.s - tm * CANDY_VALUES.type.m;
        for (let n = 0; n < s; n++) {
          const small = Math.max(0, Math.ceil((rest - n * m) / s));
          best = Math.min(best, small * s + n * m - rest);
          if (!best) return 0;
        }
      }
    }
    return best;
  });
}

/**
 * 在庫を小分けにできると仮定しても足りないアメ数の下限。0 は配れる証明にはならない。
 * 行の系統とタイプを固定したまま需要を1減らすと、この値は最大1減る。
 */
export function minimumCandyShortfall(rows: readonly Demand[], inventory: CandyInventory): number {
  const demandByFamily = new Map<string, Map<string, number>>();
  for (const row of rows) {
    let demand = demandByFamily.get(row.candyFamilyKey);
    if (!demand) {
      demand = new Map();
      demandByFamily.set(row.candyFamilyKey, demand);
    }
    demand.set(row.type, (demand.get(row.type) ?? 0) + row.totalCandy);
  }
  function afterTypeCandy(demand: Map<string, number>): number {
    let remaining = 0;
    for (const [type, total] of demand) {
      const stock = inventory.typeCandy[type] ?? { s: 0, m: 0 };
      remaining += Math.max(0, total - stock.s * CANDY_VALUES.type.s - stock.m * CANDY_VALUES.type.m);
    }
    return remaining;
  }

  const residualByType = new Map<string, number>();
  let deficit = 0;
  for (const [family, demand] of demandByFamily) {
    const species = inventory.species[family] ?? 0;
    if (demand.size === 1) {
      // 単一タイプの系統は種族アメを先に引き、同タイプの全系統でタイプアメを分け合う。
      for (const [type, total] of demand) {
        residualByType.set(type, (residualByType.get(type) ?? 0) + Math.max(0, total - species));
      }
    } else {
      // ヌオーとドオーなどは、各タイプを先に埋めてから共有の種族アメを一度だけ引く。
      // 他系統も同じタイプアメを使えると仮定するので、万能アメの必要量を過大には見積もらない。
      deficit += Math.max(0, afterTypeCandy(demand) - species);
    }
  }
  deficit += afterTypeCandy(residualByType);
  const universalValue = inventory.universal.s * CANDY_VALUES.universal.s
    + inventory.universal.m * CANDY_VALUES.universal.m
    + inventory.universal.l * CANDY_VALUES.universal.l;
  return Math.max(0, deficit - universalValue);
}
