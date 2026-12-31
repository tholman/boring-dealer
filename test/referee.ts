// A second opinion on every game: the rules again, written the slow and
// obvious way and sharing no code with src, so the two can't be wrong
// together. play() takes one public step and throws if the rules forbid it;
// winnable() tries everything, for positions small enough to finish.

export interface Card {
  rank: number;
  suit: string;
  up: boolean;
}
export type Position = Record<string, Card[][]>;
interface Ref {
  group: string;
  index: number;
}
export type RefStep = { type: 'move'; from: Ref; to: Ref; count: number } | { type: 'deal' } | { type: 'redeal' } | { type: 'remove'; piles: Ref[] };

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['S', 'H', 'D', 'C'];
const KING = 13;

const red = (c: Card) => c.suit === 'H' || c.suit === 'D';
const top = (pile: Card[]) => pile[pile.length - 1];
const down = (low: Card, high: Card) => low.rank === high.rank - 1;
const alternate = (low: Card, high: Card) => down(low, high) && red(low) !== red(high);
const inSuit = (low: Card, high: Card) => down(low, high) && low.suit === high.suit;
const isRun = (cards: Card[], fits: (low: Card, high: Card) => boolean) => cards.every((c, i) => i === 0 || fits(c, cards[i - 1]!));
/** Cards are never changed, only replaced, so a copy can share them. */
const copy = (p: Position): Position => {
  const out: Position = {};
  for (const g in p) out[g] = p[g]!.map((pile) => pile.slice());
  return out;
};
const name = (c: Card) => (c.up ? '' : '~') + RANKS[c.rank - 1] + c.suit;
/** One letter a card. */
const letter = (c: Card) => String.fromCharCode(64 + c.rank + 16 * SUITS.indexOf(c.suit) + (c.up ? 64 : 0));
/** Piles of the `alike` groups may trade places. */
const key = (p: Position, alike: readonly string[] = []) => {
  let out = '';
  for (const g in p) {
    const piles = p[g]!.map((pile) => {
      let text = '';
      for (const c of pile) text += letter(c);
      return text;
    });
    out += (alike.includes(g) ? piles.sort() : piles).join('|') + '|';
  }
  return out;
};

export function read(layout: Readonly<Record<string, readonly (readonly string[])[]>>): Position {
  const card = (text: string): Card => {
    const name = text.replace('~', '');
    return { rank: RANKS.indexOf(name.slice(0, -1)) + 1, suit: name.slice(-1), up: !text.startsWith('~') };
  };
  return Object.fromEntries(Object.entries(layout).map(([g, piles]) => [g, piles.map((p) => p.map(card))]));
}

export const write = (p: Position): Record<string, string[][]> =>
  Object.fromEntries(Object.entries(p).map(([g, piles]) => [g, piles.map((pile) => pile.map(name))]));

/** What makes a game itself. Everything else is shared by all of them. */
interface Rules {
  /** May these cards (bottom first) go from one pile to another? The groups are already allowed. */
  move(p: Position, cards: Card[], from: Ref, to: Ref): boolean;
  /** Which groups cards may move between. */
  routes: readonly (readonly [string, string])[];
  /** Only the top card of a pile moves. */
  single?: boolean;
  /** Turns cards off the stock, or says it can't. */
  deal?(p: Position): boolean;
  redeal?(p: Position): boolean;
  remove?(p: Position, piles: Ref[]): boolean;
  /** Whole K..A runs go to a foundation by themselves. */
  graduates?: boolean;
  /** An empty column takes the reserve's top card before anything else happens. */
  refills?: boolean;
  /** Groups whose piles are all the same to the rules: which one a card is in makes no difference. */
  alike?: readonly string[];
  won(p: Position): boolean;
}

const allHome = (n: number) => (p: Position) => p.foundation!.reduce((sum, f) => sum + f.length, 0) === n;
const cleared = (p: Position) => p.tableau!.every((t) => t.length === 0);

/** A foundation that is one suit's, or (`any`) whichever suit starts it. */
function builds(p: Position, card: Card, to: Ref, any = false): boolean {
  const pile = p.foundation![to.index]!;
  const last = top(pile);
  if (!any && card.suit !== SUITS[to.index]) return false;
  return last ? card.suit === last.suit && card.rank === last.rank + 1 : card.rank === 1;
}

/** Turns up to `n` stock cards face up onto a pile. */
function turn(p: Position, n: number, onto: Card[]): boolean {
  const stock = p.stock![0]!;
  if (stock.length === 0) return false;
  for (let i = 0; i < n && stock.length > 0; i++) onto.push({ ...stock.pop()!, up: true });
  return true;
}

const klondike = (draw: number, reverse: boolean): Rules => ({
  // Home comes last, which winnable() tries first.
  routes: [['foundation', 'tableau'], ['tableau', 'tableau'], ['waste', 'tableau'], ['waste', 'foundation'], ['tableau', 'foundation']],
  move(p, cards, from, to) {
    if (from.group !== 'tableau' && cards.length !== 1) return false;
    if (to.group === 'foundation') return cards.length === 1 && builds(p, cards[0]!, to);
    const on = top(p.tableau![to.index]!);
    return (on ? alternate(cards[0]!, on) : cards[0]!.rank === KING) && isRun(cards, alternate);
  },
  deal: (p) => turn(p, draw, p.waste![0]!),
  redeal(p) {
    if (p.stock![0]!.length > 0 || p.waste![0]!.length === 0) return false;
    const cards = p.waste![0]!.map((c) => ({ ...c, up: false }));
    p.stock = [reverse ? cards : cards.reverse()];
    p.waste = [[]];
    return true;
  },
  won: allHome(52),
});

/** A rank lower going round, a King on an Ace. */
const around = (low: Card, high: Card) => (low.rank === KING ? high.rank === 1 : down(low, high)) && red(low) !== red(high);

const canfield: Rules = {
  routes: [['tableau', 'tableau'], ['waste', 'tableau'], ['reserve', 'tableau'], ['waste', 'foundation'], ['reserve', 'foundation'], ['tableau', 'foundation']],
  move(p, cards, from, to) {
    if (from.group !== 'tableau' && cards.length !== 1) return false;
    if (to.group === 'foundation') {
      // They all start from the rank of the first card there, and go round.
      const first = p.foundation!.find((f) => f.length > 0)![0]!.rank;
      const due = ((first - 1 + p.foundation![to.index]!.length) % 13) + 1;
      return cards.length === 1 && cards[0]!.suit === SUITS[to.index] && cards[0]!.rank === due && p.foundation![to.index]!.length < 13;
    }
    const on = top(p.tableau![to.index]!);
    return (!on || around(cards[0]!, on)) && isRun(cards, around);
  },
  deal: (p) => turn(p, 3, p.waste![0]!),
  redeal: klondike(3, false).redeal!,
  refills: true,
  alike: ['tableau'],
  won: allHome(52),
};

const freecell: Rules = {
  routes: [['tableau', 'tableau'], ['tableau', 'foundation'], ['tableau', 'cell'], ['cell', 'tableau'], ['cell', 'foundation']],
  move(p, cards, _from, to) {
    if (to.group === 'cell') return cards.length === 1 && p.cell![to.index]!.length === 0;
    if (to.group === 'foundation') return cards.length === 1 && builds(p, cards[0]!, to);
    const on = top(p.tableau![to.index]!);
    const cells = p.cell!.filter((c) => c.length === 0).length;
    const columns = p.tableau!.filter((t, i) => t.length === 0 && i !== to.index).length;
    return (!on || alternate(cards[0]!, on)) && cards.length <= (cells + 1) * 2 ** columns && isRun(cards, alternate);
  },
  won: allHome(52),
};

const eightOff: Rules = {
  routes: freecell.routes,
  move(p, cards, _from, to) {
    if (to.group === 'cell') return cards.length === 1 && p.cell![to.index]!.length === 0;
    if (to.group === 'foundation') return cards.length === 1 && builds(p, cards[0]!, to);
    const on = top(p.tableau![to.index]!);
    const cells = p.cell!.filter((c) => c.length === 0).length;
    return isRun(cards, inSuit) && cards.length <= cells + 1 && (on ? inSuit(cards[0]!, on) : cards[0]!.rank === KING);
  },
  won: allHome(52),
};

const spider: Rules = {
  routes: [['tableau', 'tableau']],
  move(p, cards, _from, to) {
    const on = top(p.tableau![to.index]!);
    return (!on || down(cards[0]!, on)) && isRun(cards, inSuit);
  },
  deal: (p) => p.tableau!.every((t) => t.length > 0) && p.tableau!.map((t) => turn(p, 1, t)).some(Boolean),
  graduates: true,
  won: allHome(104),
};

const yukon: Rules = {
  routes: [['foundation', 'tableau'], ['tableau', 'tableau'], ['tableau', 'foundation']], // winnable() tries the last ones first
  move(p, cards, from, to) {
    if (from.group === 'foundation' && cards.length !== 1) return false;
    if (to.group === 'foundation') return cards.length === 1 && builds(p, cards[0]!, to);
    const on = top(p.tableau![to.index]!);
    return on ? alternate(cards[0]!, on) : cards[0]!.rank === KING;
  },
  won: allHome(52),
};

const scorpion: Rules = {
  routes: [['tableau', 'tableau']],
  move(p, cards, _from, to) {
    const on = top(p.tableau![to.index]!);
    return on ? inSuit(cards[0]!, on) : cards[0]!.rank === KING;
  },
  deal: (p) => p.tableau!.slice(0, 3).map((t) => turn(p, 1, t)).some(Boolean),
  graduates: true,
  won: allHome(52),
};

const fortyThieves: Rules = {
  routes: [['tableau', 'tableau'], ['tableau', 'foundation'], ['waste', 'tableau'], ['waste', 'foundation']],
  move(p, cards, from, to) {
    if (from.group === 'waste' && cards.length !== 1) return false;
    if (to.group === 'foundation') return cards.length === 1 && builds(p, cards[0]!, to, true);
    const on = top(p.tableau![to.index]!);
    if (on && !inSuit(cards[0]!, on)) return false;
    const columns = p.tableau!.filter((t, i) => t.length === 0 && i !== to.index).length;
    return cards.length <= 2 ** columns && isRun(cards, inSuit);
  },
  deal: (p) => turn(p, 1, p.waste![0]!),
  alike: ['tableau', 'foundation'],
  won: allHome(104),
};

/** The two cards that lie over card `i` of a pyramid's rows, when there are any. */
function over(i: number, rows: number): number[] {
  let row = 0;
  let start = 0;
  while (i >= start + row + 1) start += ++row;
  if (row === rows - 1) return [];
  const below = start + row + 1 + (i - start);
  return [below, below + 1];
}

/** TriPeaks: three peaks of 1, 2 and 3 cards side by side, over a row of ten. */
function overPeak(i: number): number[] {
  if (i < 3) return [3 + 2 * i, 4 + 2 * i];
  if (i < 9) return [9 + (i - 3) + Math.floor((i - 3) / 2), 10 + (i - 3) + Math.floor((i - 3) / 2)];
  if (i < 18) return [18 + i - 9, 19 + i - 9];
  return [];
}

const open = (p: Position, i: number, covers: (i: number) => number[]) => covers(i).every((c) => p.tableau![c]!.length === 0);

const tripeaks: Rules = {
  routes: [['tableau', 'foundation']],
  move(p, cards, from) {
    const gap = Math.abs(cards[0]!.rank - top(p.foundation![0]!)!.rank);
    return open(p, from.index, overPeak) && (gap === 1 || gap === 12);
  },
  deal: (p) => turn(p, 1, p.foundation![0]!),
  won: cleared,
};

const golf: Rules = {
  routes: [['tableau', 'foundation']],
  single: true,
  move: (p, cards) => Math.abs(cards[0]!.rank - top(p.foundation![0]!)!.rank) === 1,
  deal: (p) => turn(p, 1, p.foundation![0]!),
  won: cleared,
};

const pyramid: Rules = {
  routes: [],
  move: () => false,
  deal: (p) => turn(p, 1, p.waste![0]!),
  remove(p, piles) {
    const cards = piles.map((r) => (r.group === 'waste' || (r.group === 'tableau' && open(p, r.index, (i) => over(i, 7))) ? top(p[r.group]![r.index]!) : undefined));
    if (cards.some((c) => !c) || cards.reduce((n, c) => n + c!.rank, 0) !== 13) return false;
    if (new Set(piles.map((r) => `${r.group}${r.index}`)).size !== piles.length || piles.length > 2) return false;
    for (const r of piles) p.discard![0]!.push(p[r.group]![r.index]!.pop()!);
    return true;
  },
  won: cleared,
};

const blackHole: Rules = {
  routes: [['tableau', 'foundation']],
  single: true,
  move: (p, cards) => [1, 12].includes(Math.abs(cards[0]!.rank - top(p.foundation![0]!)!.rank)),
  won: cleared,
};

/** Five by five: next to each other along a row, a column or a corner. */
const touch = (a: number, b: number) => a !== b && Math.abs(Math.floor(a / 5) - Math.floor(b / 5)) <= 1 && Math.abs((a % 5) - (b % 5)) <= 1;
const monteCarlo: Rules = {
  routes: [],
  move: () => false,
  deal(p) {
    const before = key(p);
    const cards = p.tableau!.flat();
    while (cards.length < 25 && turn(p, 1, cards));
    p.tableau = Array.from({ length: 25 }, (_, i) => cards.slice(i, i + 1));
    return key(p) !== before;
  },
  remove(p, piles) {
    const [a, b] = piles;
    if (piles.length !== 2 || a!.group !== 'tableau' || b!.group !== 'tableau' || !touch(a!.index, b!.index)) return false;
    const [x, y] = [top(p.tableau![a!.index]!), top(p.tableau![b!.index]!)];
    if (!x || !y || x.rank !== y.rank) return false;
    p.discard![0]!.push(p.tableau![a!.index]!.pop()!, p.tableau![b!.index]!.pop()!);
    return true;
  },
  won: (p) => p.discard![0]!.length === 52,
};

const high = (c: Card) => (c.rank === 1 ? 14 : c.rank);
const acesUp: Rules = {
  routes: [['tableau', 'tableau']],
  single: true,
  move: (p, _cards, _from, to) => p.tableau![to.index]!.length === 0,
  deal: (p) => p.tableau!.map((t) => turn(p, 1, t)).some(Boolean),
  remove(p, piles) {
    const card = piles.length === 1 && piles[0]!.group === 'tableau' ? top(p.tableau![piles[0]!.index]!) : undefined;
    if (!card || !p.tableau!.some((t) => top(t) && top(t)!.suit === card.suit && high(top(t)!) > high(card))) return false;
    p.discard![0]!.push(p.tableau![piles[0]!.index]!.pop()!);
    return true;
  },
  won: (p) => p.discard![0]!.length === 48,
};

const RULES: Record<string, Rules> = {
  freecell,
  'eight-off': eightOff,
  'klondike-draw1': klondike(1, false),
  'klondike-draw3': klondike(3, false),
  'klondike-draw3-reverse': klondike(3, true),
  'spider-1': spider,
  'spider-2': spider,
  'spider-4': spider,
  canfield,
  yukon,
  scorpion,
  'forty-thieves': fortyThieves,
  tripeaks,
  pyramid,
  golf,
  'monte-carlo': monteCarlo,
  'aces-up': acesUp,
  'black-hole': blackHole,
};

export class Referee {
  private readonly rules: Rules;

  /** `name` as in test/games.ts. */
  constructor(name: string) {
    const rules = RULES[name];
    if (!rules) throw new Error(`the referee has no rules for ${name}`);
    this.rules = rules;
  }

  won(p: Position): boolean {
    return this.rules.won(p);
  }

  /** What has to happen before anything else: an empty column to fill from the reserve, or a column's whole run to take home. -1 when nothing does. */
  private first(p: Position): { hole: number; due: number } {
    const { rules } = this;
    return {
      hole: rules.refills && p.reserve![0]!.length > 0 ? p.tableau!.findIndex((t) => t.length === 0) : -1,
      due: rules.graduates ? p.tableau!.findIndex((t) => this.whole(t)) : -1,
    };
  }

  /** The position after one legal step, or undefined. Whole runs stay put until their own step takes them home. */
  private try(p: Position, step: RefStep, { hole, due } = this.first(p)): Position | undefined {
    const { rules } = this;
    if (hole >= 0 && !(step.type === 'move' && step.from.group === 'reserve' && step.to.group === 'tableau' && step.to.index === hole)) return undefined;
    if (step.type === 'move') {
      const from = p[step.from.group]?.[step.from.index];
      const to = p[step.to.group]?.[step.to.index];
      if (!from || !to || from === to || step.count < 1 || step.count > from.length) return undefined;
      if (rules.routes.length > 0 && step.to.group === 'tableau' && !from[from.length - step.count]!.up) return undefined;
      const cards = from.slice(-step.count);
      if (cards.some((c) => !c.up) && step.from.group !== 'tableau') return undefined;
      if (due >= 0 || (step.to.group === 'foundation' && rules.graduates)) {
        // A whole run goes home before anything else happens.
        if (step.to.group !== 'foundation' || step.count !== 13 || to.length > 0 || step.from.group !== 'tableau' || !this.whole(from)) return undefined;
      } else {
        if (!rules.routes.some(([a, b]) => a === step.from.group && b === step.to.group)) return undefined;
        if ((rules.single || rules === tripeaks) && step.count !== 1) return undefined;
        if (!rules.move(p, cards, step.from, step.to)) return undefined;
        // TriPeaks shows a card as face down until it is uncovered; its own rule says when.
        if (rules !== tripeaks && cards.some((c) => !c.up)) return undefined;
      }
      const next = copy(p);
      const left = next[step.from.group]![step.from.index]!;
      left.splice(-step.count);
      next[step.to.group]![step.to.index]!.push(...cards);
      if (left.length > 0 && (step.from.group === 'tableau' || step.from.group === 'reserve')) left.push({ ...left.pop()!, up: true });
      return next;
    }
    if (due >= 0) return undefined;
    const next = copy(p);
    const done = step.type === 'deal' ? rules.deal?.(next) : step.type === 'redeal' ? rules.redeal?.(next) : rules.remove?.(next, step.piles);
    return done ? next : undefined;
  }

  private whole(pile: Card[]): boolean {
    if (pile.length < 13 || top(pile)!.rank !== 1) return false; // mostly
    const run = pile.slice(-13);
    return run[0]!.rank === KING && run.every((c) => c.up) && isRun(run, inSuit);
  }

  play(p: Position, step: RefStep): Position {
    const next = this.try(p, step);
    if (!next) throw new Error(`illegal: ${JSON.stringify(step)}\n${JSON.stringify(write(p))}`);
    return next;
  }

  /** Takes home the runs that go by themselves, as a real game would before its next move. */
  settle(p: Position): Position {
    let now = p;
    for (let c: number; this.rules.graduates && (c = now.tableau!.findIndex((t) => this.whole(t))) >= 0; ) {
      now = this.play(now, { type: 'move', from: { group: 'tableau', index: c }, to: { group: 'foundation', index: now.foundation!.findIndex((f) => f.length === 0) }, count: 13 });
    }
    return now;
  }

  /** Every position one legal step away. */
  nexts(p: Position): Position[] {
    const out: Position[] = [];
    const first = this.first(p);
    const add = (step: RefStep) => {
      const next = this.try(p, step, first);
      if (next) out.push(next);
    };
    const refs = (group: string) => (p[group] ?? []).map((_, index) => ({ group, index }));
    const routes = this.rules.graduates ? [...this.rules.routes, ['tableau', 'foundation'] as const] : this.rules.routes;
    for (const [a, b] of routes) {
      for (const from of refs(a)) {
        const pile = p[a]![from.index]!;
        for (const to of refs(b)) {
          if (a === b && from.index === to.index) continue;
          add({ type: 'move', from, to, count: 1 });
          // More than one only goes from column to column, face up; or home, as a whole run.
          if (a !== 'tableau' || this.rules.single) continue;
          if (b === 'tableau') for (let count = 2; count <= pile.length && pile[pile.length - count]!.up; count++) add({ type: 'move', from, to, count });
          else if (this.rules.graduates) add({ type: 'move', from, to, count: 13 });
        }
      }
    }
    if (this.rules.remove) {
      const piles = [...refs('tableau'), ...refs('waste')].filter((r) => p[r.group]![r.index]!.length > 0);
      piles.forEach((a, i) => {
        add({ type: 'remove', piles: [a] });
        for (const b of piles.slice(i + 1)) add({ type: 'remove', piles: [a, b] });
      });
    }
    add({ type: 'deal' });
    add({ type: 'redeal' });
    return out;
  }

  /** Can it be won at all? Tries every line; undefined when there are more than `limit` positions. */
  winnable(start: Position, limit: number): boolean | undefined {
    const { alike } = this.rules;
    const seen = new Set([key(start, alike)]);
    const queue = [start];
    while (queue.length > 0) {
      const p = queue.pop()!;
      if (this.won(p)) return true;
      for (const next of this.nexts(p)) {
        const k = key(next, alike);
        if (seen.has(k)) continue;
        if (seen.size >= limit) return undefined;
        seen.add(k);
        queue.push(next);
      }
    }
    return false;
  }
}
