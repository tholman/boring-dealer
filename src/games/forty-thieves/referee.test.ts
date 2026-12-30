import { describe } from 'vitest';
import { checkRules } from '../../../test/check-rules.ts';
import { crowded } from '../../../test/late.ts';
import { fortyThieves } from './rules.ts';

describe('forty-thieves, by the referee', () => {
  checkRules('forty-thieves', fortyThieves(), { lost: 0 });

  const positions = crowded(300);
  const left = (some: boolean) => () => positions.filter((p) => p.stock![0]!.length > 0 === some);
  describe('crowded, with a stock', () => checkRules('forty-thieves', fortyThieves(), { positions: left(true), lost: 15 }));
  describe('crowded, the stock gone', () => checkRules('forty-thieves', fortyThieves(), { positions: left(false), lost: 4 }));
});
