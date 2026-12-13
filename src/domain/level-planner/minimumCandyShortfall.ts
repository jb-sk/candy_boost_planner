import { CANDY_VALUES } from './constants';
import type { CandyInventory, FeasibilityDemandRow } from './types';

type Demand = Pick<FeasibilityDemandRow, 'candyFamilyKey' | 'type' | 'totalCandy'>;

/**
 * 種族アメを使い切った後、万能だけで賄う行に必ず出る余りの下限。
 * LはMの倍数。無制限に使えると仮定すると、Mを3個使うたびにS20個で
 * 置き換えられるので、Mが0〜2個の場合だけで足りる。例として37個には最低38個分必要。
 * 他の行と種族を分ける場合やタイプアメがある場合は、この下限を使わない。
 */
export function universalSurplusFloors(rows: readonly Demand[], inventory: CandyInventory): number[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.candyFamilyKey, (counts.get(row.candyFamilyKey) ?? 0) + 1);
  const { s, m } = CANDY_VALUES.universal;
  return rows.map(row => {
    const type = inventory.typeCandy[row.type];
    if (type?.s || type?.m || counts.get(row.candyFamilyKey) !== 1) return 0;
    const need = row.totalCandy - (inventory.species[row.candyFamilyKey] ?? 0);
    if (need <= 0) return 0;
    let best = s - 1;
    for (let n = 0; n < s && best > 0; n++) {
      const small = Math.max(0, Math.ceil((need - n * m) / s));
      best = Math.min(best, small * s + n * m - need);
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
