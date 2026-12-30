import { describe, expect, it } from 'vitest';
import { GAMES } from '../test/games.ts';
import { read, Referee, write, type Position } from '../test/referee.ts';
import { dealerFor } from './dealer.ts';
import { freecell, golf, klondike, microsoft, pyramid, spider } from './index.ts';
import { Solver } from './search/solve.ts';

describe.each(Object.entries(GAMES))('%s moves', (name, make) => {
  it('name the very cards the referee sees move', () => {
    const game = make();
    const dealer = dealerFor(game);
    const solver = new Solver(game);
    const referee = new Referee(name);
    const bare = (cards: readonly unknown[]) => cards.map((c) => String(c).replace('~', ''));
    let played = 0;
    for (let seed = 1; played < 3; seed++) {
      const { table } = dealer.shuffle(seed);
      const won = dealer.solve(table, { limit: game.maxStates! }); // as the solver below: by the clock it may win another way
      if (!won.moves) continue;
      played++;
      const { steps } = solver.solve(table);
      let p: Position = read(table);
      won.moves.forEach((move, i) => {
        const before = write(p) as Record<string, string[][]>;
        const top = (ref: { group: string; index: number }, n: number) => bare(before[ref.group]![ref.index]!.slice(-n));
        if (move.type === 'move') expect(move.cards, move.text).toEqual(top(move.from, move.cards.length));
        if (move.type === 'remove') expect(move.cards, move.text).toEqual(move.piles.map((ref) => top(ref, 1)[0]));
        p = referee.play(p, steps![i]!);
      });
      expect(referee.won(p)).toBe(true);
    }
  });
});

describe('a dealer', () => {
  it('deals a game that can be won, the same one every time, and again by its number', () => {
    const dealer = klondike({ draw: 3 });
    const deal = dealer.deal('hello');
    expect(dealer.deal('hello')).toEqual(deal);
    expect(klondike({ draw: 3 }).deal(deal.seed)).toEqual(deal);
    expect(dealer.shuffle(deal.seed)).toEqual({ seed: deal.seed, table: deal.table });
    expect(dealer.solve(deal.table)).toMatchObject({ result: 'won', moves: deal.solution });
    expect('difficulty' in deal).toBe(false);
  });

  it('deals any game when given no seed, and still one that can be won', () => {
    const dealer = freecell();
    const [a, b] = [dealer.deal(), dealer.deal()];
    expect(a.seed).not.toBe(b.seed);
    expect(dealer.solve(a.table).result).toBe('won');
  });

  it('deals as hard as asked', () => {
    const dealer = klondike({ draw: 3 });
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      const deal = dealer.deal('hello', { difficulty });
      expect(deal.difficulty).toBe(difficulty);
      expect(dealer.difficulty(deal.table)).toBe(difficulty);
    }
  });

  it('takes a last check, and throws when nothing will do', () => {
    const dealer = golf();
    const first = dealer.deal(1);
    expect(dealer.deal(1, { accept: (d) => d.seed !== first.seed }).seed).not.toBe(first.seed);
    expect(() => dealer.deal(1, { tries: 2, accept: () => false })).toThrow(/none of 2 games of golf/);
  });

  it('says won, lost or unsure', () => {
    const dealer = freecell();
    const impossible = dealer.layOut(microsoft(11982));
    expect(dealer.solve(impossible, { limit: 100_000 }).result).toBe('lost');
    expect(dealer.solve(impossible, { limit: 100 })).toEqual({ result: 'unsure', searched: 100 });
    expect(dealer.difficulty(impossible)).toBeNull();
    expect(() => dealer.solve(impossible, { limit: 0 })).toThrow(/whole number/);
  });

  it('hints at a legal move without naming a hidden card', () => {
    const dealer = klondike({ draw: 3 });
    const { table } = dealer.deal('hello');
    const move = dealer.hint(table)!;
    expect(move.text).toBe('A♣ to the foundation');
    const upTops = table.tableau.map((p) => p[p.length - 1]);
    if (move.type === 'move') expect(upTops).toContain(move.cards[0]);
  });

  it('finds the last table that could still be won', () => {
    const dealer = pyramid();
    const { table } = dealer.deal(1);
    const lost = dealer.shuffle(Array.from({ length: 200 }, (_, i) => i).find((s) => dealer.solve(dealer.shuffle(s).table, { limit: dealer.game.maxStates! }).result === 'lost')!).table;
    expect(dealer.lastWinnable([table, lost])).toMatchObject({ index: 0, proven: true });
    expect(dealer.lastWinnable([lost])).toBeNull();
  });

  it('says moves in words', () => {
    const said = new Set<string>();
    for (const d of [klondike({ draw: 3 }), freecell(), spider({ suits: 1 }), pyramid(), golf()]) for (const m of d.deal(3).solution) said.add(m.text.replace(/(10|[A-KQJ0-9])[♠♥♦♣]/g, 'X'));
    expect([...said].sort()).toEqual([
      'X onto X',
      'X to X onto X',
      'X to X to an empty column',
      'X to X to the foundation',
      'X to an empty cell',
      'X to an empty column',
      'X to the foundation',
      'draw from the stock',
      'take away X',
      'take away X and X',
      'turn the waste over',
    ]);
  });

  it('odds: how often a player who can\'t peek wins, the same every time', () => {
    const dealer = klondike({ draw: 1 });
    const odds = [1, 2, 3, 4, 5, 6].map((seed) => dealer.odds(dealer.shuffle(seed).table));
    for (const o of odds) expect(o >= 0 && o <= 1).toBe(true);
    expect(new Set(odds).size).toBeGreaterThan(1);
    expect(klondike({ draw: 1 }).odds(dealer.shuffle(1).table)).toBe(odds[0]);
    expect(dealer.odds(dealer.shuffle(1).table, { plays: 1 }) % 1).toBe(0);
    expect(() => dealer.odds(dealer.shuffle(1).table, { plays: 0 })).toThrow(/plays/);
  });
});

describe('how long solve() goes on', () => {
  it('by the clock unless it is given a limit', () => {
    // Found with bench/stuck.ts: more than Pyramid's own limit, which deal() keeps to, and lost.
    const dealer = pyramid();
    const { table } = dealer.shuffle(3_000_017);
    expect(dealer.solve(table, { ms: 5_000 }).result).toBe('lost');
    expect(dealer.solve(table, { limit: 5_000 }).result).toBe('unsure');
    expect(dealer.solve(table, { limit: 10, ms: 5_000 })).toEqual({ result: 'unsure', searched: 10 });
  });
});
