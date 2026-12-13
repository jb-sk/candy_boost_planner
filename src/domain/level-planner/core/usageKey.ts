import type { CandyInventory } from '../types';

/** 在庫数+1を各桁の基数にすると、在庫内の使用数の組を重複なく1つの整数にできる。 */
export function usageKeyFor(stock: CandyInventory['universal'], type = { s: 0, m: 0 }) {
  const m = stock.m + 1;
  const l = stock.l + 1;
  const ts = type.s + 1;
  const tm = type.m + 1;
  const size = (stock.s + 1) * m * l * ts * tm;
  if (!Number.isSafeInteger(size) || ![stock.s, stock.m, stock.l, type.s, type.m].every(n => Number.isInteger(n) && n >= 0)) {
    return (s: number, m: number, l: number, typeS = 0, typeM = 0) => `${s}|${m}|${l}|${typeS}|${typeM}`;
  }
  return (s: number, medium: number, large: number, typeS = 0, typeM = 0) =>
    (((s * m + medium) * l + large) * ts + typeS) * tm + typeM;
}
