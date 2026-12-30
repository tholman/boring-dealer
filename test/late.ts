// Late positions to judge a game by: small enough to try everything.

import { mulberry32, shuffle } from '../src/cards/rng.ts';
import type { Game } from '../src/game.ts';
import { Solver } from '../src/search/solve.ts';
import { read, type Position, type Referee } from './referee.ts';

/** The tableau's cards trading places: lost far more often. */
function scrambled(p: Position, seed: number): Position {
  const cards = shuffle(p.tableau!.flat(), seed);
  return { ...p, tableau: p.tableau!.map((pile) => pile.map((c) => ({ ...cards.pop()!, up: c.up }))) };
}

/** Positions near the end: a winning line cut short, then a few steps of anyone's, every other one scrambled (where the game claims proofs, and takes any arrangement). Some can be won, some no longer. */
export function late(referee: Referee, game: Game, count: number, from = 1): Position[] {
  const solver = new Solver(game);
  const out: Position[] = [];
  for (let seed = from; out.length < count; seed++) {
    const { steps } = solver.solve(game.deal(seed));
    if (!steps) continue;
    const rng = mulberry32(seed);
    let p = read(game.deal(seed));
    const stop = steps.length - 4 - Math.floor(rng() * 14);
    for (const step of steps.slice(0, stop)) p = referee.play(p, step);
    for (let i = Math.floor(rng() * 9); i > 0; i--) {
      const nexts = referee.nexts(p);
      if (nexts.length > 0) p = nexts[Math.floor(rng() * nexts.length)]!;
    }
    out.push(out.length & 1 && game.complete !== false ? scrambled(p, seed) : p);
  }
  return out;
}

/** FreeCell: ten or so cards jammed into too little room, the rest at home: about as often lost as won. */
export function jammed(cells: number, columns: number, count: number, from = 0): Position[] {
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const int = (n: number) => Math.floor(rng() * n);
    const home = ['S', 'H', 'D', 'C'].map((s) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s));
    const out: string[] = [];
    for (const n = 9 + int(4); out.length < n; ) out.push(home[int(4)]!.pop()!);
    const tableau: string[][] = Array.from({ length: columns }, () => []);
    while (out.length > 0) tableau[int(columns)]!.push(out.splice(int(out.length), 1)[0]!);
    return read({ tableau, cell: Array.from({ length: cells }, () => []), foundation: home });
  });
}

/** Eight Off: the high cards in the cells and the low ones under the rest, all eight columns in use: lost about as often as won. Every other position is small and easy, mostly won. */
export function buried(count: number, from = 0): Position[] {
  const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const int = (n: number) => Math.floor(rng() * n);
    const home = ['S', 'H', 'D', 'C'].map((s) => names.map((r) => r + s));
    const out: string[] = [];
    for (const n = i & 1 ? 32 + int(9) : 12 + int(8); out.length < n; ) {
      const card = home[int(4)]!.pop();
      if (card !== undefined) out.push(card);
    }
    if (i & 1) out.sort((a, b) => names.indexOf(a.slice(0, -1)) - names.indexOf(b.slice(0, -1)));
    const cell = Array.from({ length: 8 }, () => [out.pop()!]);
    const tableau: string[][] = Array.from({ length: 8 }, () => []);
    out.forEach((card, at) => tableau[at % 8]!.push(card));
    return read({ tableau, cell, foundation: home });
  });
}

/** Yukon: the last eight to twenty cards in a few columns, mostly face down, low ones rather under high, the rest at home: about one in ten is lost. */
export function tangled(count: number, from = 0): Position[] {
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const int = (n: number) => Math.floor(rng() * n);
    const home = ['S', 'H', 'D', 'C'].map((s) => ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'].map((r) => r + s));
    const out: string[] = [];
    for (const n = 8 + int(13); out.length < n; ) {
      const card = home[int(4)]!.pop();
      if (card !== undefined) out.push(card);
    }
    // Low cards mostly under high ones, more or less so.
    const mess = 1 + int(12);
    const height = new Map(out.map((c) => [c, '234567891JQK'.indexOf(c[0]!) + int(mess)]));
    const cards = out.sort((a, b) => height.get(b)! - height.get(a)!);
    const tableau: string[][] = Array.from({ length: 7 }, () => []);
    for (const columns = 2 + int(3); cards.length > 0; ) tableau[int(columns)]!.push(cards.pop()!);
    for (const pile of tableau) for (let c = pile.length - 2 - int(3); c >= 0; c--) pile[c] = '~' + pile[c];
    return read({ tableau, foundation: home });
  });
}

/** Klondike: a few cards from the end, or many cards jammed into the columns, by turns, then a few steps of anyone's: small enough to judge, and lost about as often as won. */
export function dug(referee: Referee, count: number, from = 0): Position[] {
  const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const jammed = ((from + i) & 1) === 1;
    const int = (n: number) => Math.floor(rng() * n);
    const home = ['S', 'H', 'D', 'C'].map((s) => names.map((r) => r + s));
    const out: string[] = [];
    for (const n = jammed ? 24 + int(26) : 4 + int(14); out.length < n; ) {
      const card = home[int(4)]!.pop();
      if (card !== undefined) out.push(card);
    }
    const cards = shuffle(out, from + i);
    const stock = cards.splice(0, int(jammed ? 13 : 7)).map((c) => '~' + c);
    // Jammed: the low cards mostly lie lowest.
    const depth = new Map(cards.map((c) => [c, jammed ? names.indexOf(c.slice(0, -1)) + int(9) : 0]));
    cards.sort((a, b) => depth.get(a)! - depth.get(b)!);
    const columns = jammed ? 7 : 2 + int(6);
    const tableau: string[][] = Array.from({ length: 7 }, () => []);
    cards.forEach((c, at) => tableau[at % columns]!.push(cards.length - at > columns ? '~' + c : c));
    let p = read({ tableau, stock: [stock], waste: [[]], foundation: home });
    for (let n = int(9); n > 0; n--) {
      const nexts = referee.nexts(p);
      if (nexts.length > 0) p = nexts[int(nexts.length)]!;
    }
    return p;
  });
}

/** Forty Thieves: thirty to fifty cards out, some of them in the stock and the waste, and nearly every column with two or more, low cards at the bottom: about as often lost as won. */
export function crowded(count: number, from = 0): Position[] {
  const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  return Array.from({ length: count }, (_, i) => {
    const seed = from + i;
    const rng = mulberry32(seed);
    const roomy = seed % 3 === 0; // a longer stock, and an empty column
    const int = (n: number) => Math.floor(rng() * n);
    const home = ['S', 'H', 'D', 'C', 'S', 'H', 'D', 'C'].map((s) => names.map((r) => r + s));
    const out: string[] = [];
    // Mostly from two or three suits, so that the cards have to do with each other.
    const piles = shuffle([0, 1, 2, 3, 4, 5, 6, 7], seed).slice(0, 4 + int(5));
    for (const n = 30 + int(21); out.length < n; ) {
      const card = home[piles[int(piles.length)]!]!.pop();
      if (card !== undefined) out.push(card);
    }
    const mixed = shuffle(out, seed);
    const waste = mixed.splice(0, int(5));
    const stock = mixed.splice(0, roomy ? 6 + int(6) : int(6)).map((c) => `~${c}`);
    const low = 4 + int(7); // how many columns have their lowest card at the bottom
    const used = roomy ? 9 : 10;
    const tableau: string[][] = Array.from({ length: 10 }, () => []);
    mixed.forEach((card, at) => tableau[at % used]!.push(card));
    for (const pile of tableau.slice(0, low)) pile.sort((a, b) => names.indexOf(a.slice(0, -1)) - names.indexOf(b.slice(0, -1)));
    return read({ tableau, stock: [stock], waste: [waste], foundation: home });
  });
}

/** Canfield: the last dozen or so cards, one in each column and the rest in the reserve and the stock, the low ones often deepest, then a few steps of anyone's: some of them lost. */
export function thin(referee: Referee, count: number, from = 0): Position[] {
  const names = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(from + i);
    const int = (n: number) => Math.floor(rng() * n);
    const base = int(13);
    const home = ['S', 'H', 'D', 'C'].map((s) => names.map((_, r) => names[(base + r) % 13]! + s));
    const out: string[] = [];
    for (const n = 6 + int(14); out.length < n; ) {
      const pile = home[int(4)]!;
      if (pile.length > 1) out.push(pile.pop()!);
    }
    const cards = shuffle(out, from + i);
    const tableau = Array.from({ length: 4 }, () => [cards.pop()!]);
    const reserve = cards.splice(0, int(Math.min(12, cards.length + 1)));
    // Every other one: what is wanted first lies deepest.
    const place = (c: string) => (names.indexOf(c.slice(0, -1)) - base + 13) % 13;
    if ((from + i) & 1) reserve.sort((a, b) => place(a) - place(b));
    let p = read({ tableau, reserve: [reserve.map((c, at) => (at < reserve.length - 1 ? '~' : '') + c)], stock: [cards.map((c) => '~' + c)], waste: [[]], foundation: home });
    for (let n = int(9); n > 0; n--) {
      const nexts = referee.nexts(p);
      if (nexts.length > 0) p = nexts[int(nexts.length)]!;
    }
    return p;
  });
}
