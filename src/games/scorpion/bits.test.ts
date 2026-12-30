import { describe, expect, it } from 'vitest';
import { formatCard } from '../../cards/cards.ts';
import type { Layout } from '../../cards/layout.ts';
import { mulberry32 } from '../../cards/rng.ts';
import { scorpion, type ScorpionState } from './rules.ts';
import { Solver } from '../../search/solve.ts';
import { checkBits, plain } from '../../../test/check-bits.ts';

const game = scorpion();
const kingToAce = (suit: number) => Array.from({ length: 13 }, (_, i) => formatCard(suit * 13 + 12 - i));

/** The position itself as a layout, so it loads as if it had been dealt. */
function layoutOf(s: ScorpionState): Layout {
  const tableau = Array.from(s.cols.len, (len, c) => Array.from({ length: len }, (_, i) => formatCard(s.cols.at(c, i), i >= s.cols.down[c]!)));
  const stock = [Array.from(s.stock.subarray(0, s.stockLen), (c) => formatCard(c, false))];
  const all = [...tableau, ...stock].flat().join(' ');
  return { tableau, stock, foundation: [0, 1, 2, 3].map((suit) => (all.includes('SHDC'[suit]!) ? [] : kingToAce(suit))) };
}

/** Seeded moves from the deal, the stock early or late. */
function midGame(seed: number): Layout {
  const rng = mulberry32(seed + 77);
  const s = game.load(game.deal(seed));
  const out = new Int32Array(game.maxMoves);
  for (let i = 3 + Math.floor(rng() * 40); i > 0; i--) {
    const n = game.moves(s, out, 0);
    if (n === 0) break;
    game.play(s, out[Math.floor(rng() ** 2 * n)]!);
  }
  return layoutOf(s);
}

/**
 * Easy positions, where runs graduate, columns empty and kings travel: one to
 * three suits, cut from their runs into short pieces and piled up at random,
 * with 0 to 3 cards in the stock.
 */
function easy(seed: number): Layout {
  const rng = mulberry32(seed * 31 + 5);
  const suits = 1 + (seed % 3);
  const tableau: string[][] = Array.from({ length: 7 }, () => []);
  const pieces: string[][] = [];
  for (let suit = 0; suit < suits; suit++) {
    for (const c of kingToAce(suit)) {
      if (c[0] === 'K' || rng() < 0.45) pieces.push([]);
      pieces.at(-1)!.push(c);
    }
  }
  for (let i = pieces.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pieces[i], pieces[j]] = [pieces[j]!, pieces[i]!];
  }
  const stock: string[] = [];
  const want = seed % 4;
  for (const piece of pieces) {
    if (piece.length === 1 && stock.length < want) stock.push(...piece);
    else tableau[Math.floor(rng() * 7)]!.push(...piece);
  }
  for (const col of tableau) for (let i = 0, down = Math.floor(rng() * Math.min(3, col.length)); i < down; i++) col[i] = '~' + col[i];
  return { tableau, stock: [stock], foundation: [0, 1, 2, 3].map((suit) => (suit < suits ? [] : kingToAce(suit))) };
}

describe('scorpion bits', () => {
  checkBits(game, { walks: 600, solves: 400, maxStates: 10_000 });
});

describe('scorpion bits, from the middle of games', () => {
  checkBits(game, { deal: midGame, walks: 600, solves: 300 });
});

describe('scorpion bits, near the end', () => {
  checkBits(game, { deal: easy, walks: 1_500, solves: 1_500, maxStates: 1_000 });

  it('the positions cover wins, dead ends and stocks still to deal', () => {
    const solver = new Solver(plain(game));
    const seen = new Set<string>();
    for (let seed = 0; seed < 60; seed++) seen.add(solver.solve(easy(seed), { maxStates: 1_000 }).outcome);
    expect(seen).toContain('solved');
    expect(seen).toContain('unsolvable');
  });

  it('leaves a stock of more than one deal to the game itself', () => {
    const all = [0, 1, 2, 3].flatMap(kingToAce);
    const layout: Layout = { tableau: [all.slice(4), [], [], [], [], [], []], stock: [all.slice(0, 4)] };
    expect(game.bits!.load(game.load(layout), new Int32Array(64), 0)).toBe(false);
    expect(new Solver(game).solve(layout, { maxStates: 500 })).toEqual(new Solver(plain(game)).solve(layout, { maxStates: 500 }));
  });
});
