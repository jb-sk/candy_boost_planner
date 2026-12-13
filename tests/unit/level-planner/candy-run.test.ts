import { describe, expect, it } from 'vitest';
import { simulateCandyRun } from '../../../src/domain/pokesleep/simulateCandyBudget';

describe('アメのレベル単位の一括消費', () => {
  it.each(['none', 'mini', 'full'] as const)('%sで1個ずつ消費したときと停止位置・消費・EXPが一致する', kind => {
    for (const expType of [600, 900, 1080, 1320] as const) {
      for (const nature of ['up', 'normal', 'down'] as const) {
        const subject = { currentLevel: 1, currentExpInLevel: 45, expType, nature };
        for (const [level, expInLevel, boostBudget, normalBudget, totalCap] of [
          [1, 45, 1, 1, 2],
          [25, 123, 7, Infinity, Infinity],
          [30, 0, 200, 30, 210],
          [60, 346, 1015, 1655, Infinity],
          [70, 0, 1559, Infinity, Infinity],
        ] as const) {
          const spec = { boostBudget, normalBudget, totalCap, kind };
          const target = { level, expInLevel };
          const oneByOne = (shardLimit: number) => simulateCandyRun(subject, {
            ...spec, shardLimit, shouldContinue: (lv, exp) => lv < level || (lv === level && exp < expInLevel),
          });
          const cost = oneByOne(Infinity).shards;
          for (const shardLimit of [0, Math.max(0, cost - 1), cost, Infinity]) {
            expect(simulateCandyRun(subject, { ...spec, target, shardLimit })).toEqual(oneByOne(shardLimit));
          }
        }
      }
    }
  });
});
