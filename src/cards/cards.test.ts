import { describe, expect, it } from 'vitest';
import { NO_CARD, RANK, RED, SUIT, SUITS, card, formatCard, isRed, parseCard, rankOf, suitOf } from './cards.ts';
import { Dealer, dealer, empty, pack } from './deck.ts';
import { checkPack, readCard, readGroup } from './layout.ts';
import { mulberry32, shuffle } from './rng.ts';
import { moveStep, pile } from './step.ts';

const CARDS = Array.from({ length: 52 }, (_, c) => c);

describe('cards', () => {
  it('codes, tables and names agree for all 52', () => {
    for (const c of CARDS) {
      expect(card(RANK[c]!, SUIT[c]!)).toBe(c);
      expect([rankOf(c), suitOf(c), isRed(c)]).toEqual([RANK[c], SUIT[c], RED[c] === 1]);
      expect(isRed(c)).toBe(['hearts', 'diamonds'].includes(SUITS[SUIT[c]!]!));
      for (const faceUp of [true, false]) expect(parseCard(formatCard(c, faceUp))).toEqual({ card: c, faceUp });
    }
    expect(CARDS).not.toContain(NO_CARD);
  });

  it('reads loose text and refuses nonsense', () => {
    expect(parseCard(' td ')).toEqual({ card: card(10, 2), faceUp: true });
    expect(parseCard('~as')).toEqual({ card: 0, faceUp: false });
    for (const bad of ['', 'S', '1S', '11H', 'AX', '~', 'AS KS']) expect(() => parseCard(bad), bad).toThrow("can't read card");
  });
});

describe('rng', () => {
  it('mulberry32 stays the same generator', () => {
    const rng = mulberry32(1);
    expect([rng(), rng(), rng()].map((x) => Math.floor(x * 2 ** 32))).toMatchInlineSnapshot(`
      [
        2693262067,
        11749833,
        2265367787,
      ]
    `);
  });

  it('shuffle is seeded, keeps every card, and leaves its input alone', () => {
    const before = [...CARDS];
    expect(shuffle(CARDS, 7)).toEqual(shuffle(CARDS, 7));
    expect(shuffle(CARDS, 7)).not.toEqual(shuffle(CARDS, 8));
    expect([...shuffle(CARDS, 7)].sort((a, b) => a - b)).toEqual(before);
    expect(CARDS).toEqual(before);
  });

  it('shuffle is even: each card lands in each place about as often', () => {
    const n = 26_000;
    const count = Array.from({ length: 13 }, () => new Int32Array(13));
    for (let seed = 0; seed < n; seed++) shuffle(CARDS.slice(0, 13), seed).forEach((c, i) => count[c]![i]!++);
    // Chi-squared over 144 degrees of freedom: 144 on average, over 210 about once in 4,000 tries.
    let chi = 0;
    for (const row of count) for (const x of row) chi += (x - n / 13) ** 2 / (n / 13);
    expect(chi).toBeLessThan(210);
  });
});

describe('deck', () => {
  it('packs hold what they say, in order', () => {
    expect(pack()).toEqual(CARDS);
    expect(pack(2)).toEqual([...CARDS, ...CARDS]);
    expect(pack(8, [0])).toHaveLength(104);
    expect(pack(1, [2, 0]).slice(0, 14).map((c) => formatCard(c))).toEqual(['AD', '2D', '3D', '4D', '5D', '6D', '7D', '8D', '9D', '10D', 'JD', 'QD', 'KD', 'AS']);
  });

  it('a dealer deals each card once, from the front', () => {
    const d = new Dealer([0, 1, 2, 3]);
    expect([d.next(false), d.take(2, true), d.left, d.rest(false), d.left]).toEqual(['~AS', ['2S', '3S'], 1, ['~4S'], 0]);
    expect(() => d.next(true)).toThrow('past the end');
    expect(dealer(CARDS, 5).rest(true)).toEqual(shuffle(CARDS, 5).map((c) => formatCard(c)));
  });

  it('empty piles are separate piles', () => {
    const piles = empty(2);
    piles[0]!.push('AS');
    expect(piles).toEqual([['AS'], []]);
  });
});

describe('layout', () => {
  it('reads codes, text and card objects alike', () => {
    expect(readCard(9)).toEqual({ card: 9, faceUp: true });
    expect(readCard('~10S')).toEqual({ card: 9, faceUp: false });
    expect(readCard({ rank: 10, suit: 'spades' })).toEqual({ card: 9, faceUp: true });
    expect(readCard({ rank: 10, suit: 'spades', faceUp: false })).toEqual({ card: 9, faceUp: false });
    for (const bad of [52, -1, 1.5, NaN, { rank: 0, suit: 'spades' as const }, { rank: 14, suit: 'clubs' as const }]) expect(() => readCard(bad)).toThrow('bad card');
  });

  it('readGroup fills in a missing group and refuses the wrong number of piles', () => {
    expect(readGroup({}, 'cell', 2)).toEqual([{ cards: [], up: [] }, { cards: [], up: [] }]);
    expect(readGroup({ cell: [['AS', '~KC']] }, 'cell', 1)).toEqual([{ cards: [0, 51], up: [true, false] }]);
    expect(() => readGroup({ cell: [[]] }, 'cell', 2)).toThrow('expected 2 cell piles, got 1');
  });

  it('checkPack wants every card, exactly', () => {
    const of = (cards: number[]) => [{ cards, up: cards.map(() => true) }];
    expect(() => checkPack(of(CARDS), 1)).not.toThrow();
    expect(() => checkPack(of(CARDS), 2)).toThrow();
    expect(() => checkPack(of(CARDS.slice(1)), 1)).toThrow('holds 0 of card 0');
    expect(() => checkPack(of([...CARDS, 5]), 1)).toThrow('holds 2 of card 5');
  });
});

it('steps have the shape callers replay', () => {
  expect(moveStep(pile('tableau', 3), pile('waste'))).toEqual({ type: 'move', from: { group: 'tableau', index: 3 }, to: { group: 'waste', index: 0 }, count: 1 });
});
