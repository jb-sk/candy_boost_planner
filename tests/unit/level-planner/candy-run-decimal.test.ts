import { expect, it, vi } from 'vitest';
import { simulateCandyBudget, simulateCandyRun } from '../../../src/domain/pokesleep/simulateCandyBudget';

vi.mock('../../../src/domain/pokesleep/boost-config', () => ({
  boostRules: {
    none: { expMultiplier: 1, shardMultiplier: 1 },
    mini: { expMultiplier: 2, shardMultiplier: 1.1 },
    full: { expMultiplier: 1.01, shardMultiplier: 5 },
  },
}));

const subject = { currentLevel: 1, currentExpInLevel: 0, expType: 600, nature: 'normal' } as const;

it('小数のかけら倍率でも残額で最後の1個を使える場合は停止せずに消費する', () => {
  const result = simulateCandyBudget(subject, 10, 10, 297, 'mini');
  expect(result).toMatchObject({ boostUsed: 10, normalUsed: 0, shards: 297, level: 7, expInLevel: 73 });
});

it('小数のEXP倍率で目標の直前に丸め誤差があっても1個ずつ加算した到達点と一致する', () => {
  const pokemon = { ...subject, currentLevel: 12 };
  const spec = { boostBudget: 11, normalBudget: 0, totalCap: 11, shardLimit: Infinity, kind: 'full' } as const;
  const result = simulateCandyRun(pokemon, { ...spec, target: { level: 12, expInLevel: 404 } });
  expect(result).toEqual(simulateCandyRun(pokemon, {
    ...spec, shouldContinue: (level, exp) => level === 12 && exp < 404,
  }));
  expect(result).toMatchObject({ boostUsed: 11, level: 13 });
});
