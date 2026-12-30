// Forty Thieves, as ../../src/games/forty-thieves/bits.ts plays it: what is
// kept of a column is explained there. A set of cards is one 64-bit word here.

use alloc::vec::Vec;
use crate::piles::{mix, sorted, Piles};
use crate::search::{sort_moves, Game, How, Weights, RATE};

const COLS: usize = 10;
const DECK: u32 = 104;
const STOCK_MAX: usize = 64;
const NO_CARD: u32 = 63; // in no set of cards
const CARDS: u64 = (1 << 52) - 1;
const ACES: u64 = 1 | 1 << 13 | 1 << 26 | 1 << 39;
const KINGS: u64 = ACES << 12;

// The byte of a foundation that no numbered card goes to next.
const UNSTARTED: u8 = 0x7f; // takes any Ace
const FULL: u8 = 0x7e;

const T2F: u32 = 0;
const W2F: u32 = 1;
const T2T: u32 = 2;
const W2T: u32 = 3;
const S2F: u32 = 4;
const S2T: u32 = 5;
const FROM: u32 = 3;
const TO: u32 = 7;
const ONE: u32 = 1 << 11;

/// A pile's code: the highest card of its top run | its length << LENGTH.
const LENGTH: u32 = 6;

/// What is known of a column.
#[derive(Clone, Copy)]
struct Facts {
    top_set: u64,
    hosts_set: u64, // the cards that it, or part of it, would go onto
    wants: u64,     // stock places of the cards that would go onto it
    mix: u64,
    value: i32, // its part of the score
    low: u32,   // the lowest rank in the column
    top: u32,   // the top card, or NO_CARD
    run: u32,   // cards in its run
}
const EMPTY: Facts = Facts { top_set: 0, hosts_set: 0, wants: 0, mix: 0, value: 0, low: 14, top: NO_CARD, run: 0 };

#[derive(Clone, Copy)]
struct Waste {
    depth: i32,
    top: u32,
    then: (u32, u32), // the last card put on it, and the pile that made
}

#[derive(Clone, Copy)]
pub struct Pos {
    col: [u16; COLS],
    stock: u16,
    home: u16,
    waste: u32,
    heights: u32, // per suit, its two foundations' heights, the lower one first
    next: u64,    // the next card of each foundation, a byte each
}

#[derive(Default)]
struct Tuning {
    home: i32,
    blocked: i32,
    buried: i32,
    seam: i32,
    p_home: u32,
    p_waste: u32,
    p_stock_home: u32,
    p_stock_col: u32,
    p_whole: u32,
    p_run: u32,
    p_empty_waste: u32,
    p_empty: u32,
}

pub struct FortyThieves {
    brief: bool,
    w: Tuning,
    weights: Weights,
    stock: [u8; STOCK_MAX],
    stocked: [(u64, u64); STOCK_MAX + 1], // by the stock's length: its cards, and those it has two of
    places: [u64; 64], // stock places of a card
    piles: Piles<Facts>,
    wastes: Piles<Waste>,
}

#[inline(always)]
const fn set(card: u32) -> u64 {
    1 << card & CARDS
}
/// The card that `card` goes onto, or NO_CARD.
#[inline(always)]
const fn host(card: u32) -> u32 {
    if card < 52 && card % 13 != 12 { card + 1 } else { NO_CARD }
}
/// The cards that go to a foundation next. A full one's is past its suit.
#[inline(always)]
const fn fits(heights: u32) -> u64 {
    lowest(heights) | lowest(heights >> 4)
}
/// Of the lower foundation of each suit: no card can still want those.
#[inline(always)]
const fn lowest(h: u32) -> u64 {
    (1 << (h & 15) & 0x1fff) | (1 << (h >> 8 & 15) & 0x1fff) << 13 | (1 << (h >> 16 & 15) & 0x1fff) << 26 | (1 << (h >> 24 & 15) & 0x1fff) << 39
}
/// The cards that the lower foundation of each suit holds.
#[inline(always)]
const fn held(h: u32) -> u64 {
    ((1 << (h & 15)) - 1) | ((1 << (h >> 8 & 15)) - 1) << 13 | ((1 << (h >> 16 & 15)) - 1) << 26 | ((1 << (h >> 24 & 15)) - 1) << 39
}
/// `from`, and every card of `through` that follows one there up its suit without a gap.
#[inline(always)]
const fn upward(mut from: u64, mut through: u64) -> u64 {
    from |= through & from << 1;
    through &= through << 1;
    from |= through & from << 2;
    through &= through << 2;
    from |= through & from << 4;
    through &= through << 4;
    from | through & from << 8
}
/// The same, down the suit.
#[inline(always)]
const fn downward(mut from: u64, mut through: u64) -> u64 {
    from |= through & from >> 1;
    through &= through >> 1;
    from |= through & from >> 2;
    through &= through >> 2;
    from |= through & from >> 4;
    through &= through >> 4;
    from | through & from >> 8
}
/// The first foundation `card` could go to. There must be one.
#[inline(always)]
const fn foundation_for(p: &Pos, card: u32) -> u32 {
    const ONES: u64 = 0x0101010101010101;
    let next = if card % 13 == 0 { UNSTARTED as u64 } else { card as u64 };
    // The lowest byte that matches is the lowest that this turns to 0x80.
    let x = p.next ^ next * ONES;
    (x.wrapping_sub(ONES) & !x & ONES << 7).trailing_zeros() >> 3
}

impl FortyThieves {
    pub const fn new() -> Self {
        FortyThieves {
            brief: false,
            w: Tuning {
                home: 0,
                blocked: 0,
                buried: 0,
                seam: 0,
                p_home: 0,
                p_waste: 0,
                p_stock_home: 0,
                p_stock_col: 0,
                p_whole: 0,
                p_run: 0,
                p_empty_waste: 0,
                p_empty: 0,
            },
            weights: Weights::NONE,
            stock: [0; STOCK_MAX],
            stocked: [(0, 0); STOCK_MAX + 1],
            places: [0; 64],
            piles: Piles::new(),
            wastes: Piles::new(),
        }
    }

    #[inline(always)]
    fn find(&mut self, under: u32, code: u32) -> u32 {
        let (blocked, seam) = (self.w.blocked, self.w.seam);
        let places = &self.places;
        self.piles.find(under, code, |id, below| {
            let (high, run) = (code & 63, code >> LENGTH);
            let top = high + 1 - run;
            let (high_rank, top_rank) = (high % 13 + 1, top % 13 + 1);
            let host = host(high);
            // Of the new run, the cards above the lowest one under it are blocking it.
            let over = (high_rank as i32 - below.facts.low.max(top_rank - 1) as i32).max(0);
            Facts {
                top_set: set(top),
                hosts_set: (top + 1..=high).fold(set(host), |x, c| x | set(c)),
                wants: if top_rank == 1 { 0 } else { places[top as usize - 1] },
                mix: mix(id as u64),
                value: if under == 0 { 0 } else { below.facts.value + seam } + blocked * over,
                low: below.facts.low.min(top_rank),
                top,
                run,
            }
        })
    }

    /// Column `on` with `n` more cards, `high` and down from it in suit.
    #[inline(always)]
    fn put(&mut self, on: u16, high: u32, n: u32) -> u16 {
        let pile = self.piles.get(on as u32);
        if on != 0 && pile.facts.top == host(high) {
            let (under, code) = (pile.under, pile.code);
            return self.find(under, code + (n << LENGTH)) as u16;
        }
        self.find(on as u32, high | n << LENGTH) as u16
    }

    /// Column `id` without its top `n` cards, all of one run.
    #[inline(always)]
    fn take(&mut self, id: u16, n: u32) -> u16 {
        let pile = self.piles.get(id as u32);
        let (under, code) = (pile.under, pile.code);
        if code >> LENGTH == n { under as u16 } else { self.find(under, code - (n << LENGTH)) as u16 }
    }

    #[inline(always)]
    fn to_waste(&mut self, waste: u32, card: u32) -> u32 {
        // Mostly the same card as last time: the next of the stock.
        let then = self.wastes.get(waste).facts.then;
        if then.0 == card {
            return then.1;
        }
        let id = self.wastes.find(waste, card, |_, below| Waste { depth: below.facts.depth + 1, top: card, then: (NO_CARD, 0) });
        self.wastes.all[waste as usize].facts.then = (card, id);
        id
    }

    #[inline(always)]
    fn facts(&self, id: u16) -> &Facts {
        &self.piles.get(id as u32).facts
    }

    #[inline(always)]
    fn send_home(p: &mut Pos, f: u32, card: u32) {
        let next = if card % 13 == 12 { FULL as u64 } else { card as u64 + 1 };
        p.next = p.next & !(255 << (8 * f)) | next << (8 * f);
        let shift = card / 13 * 8;
        // The higher of the two, when it fits there: the lower one stays the lower.
        p.heights += if p.heights >> (shift + 4) & 15 == card % 13 { 1 << (shift + 4) } else { 1 << shift };
        p.home += 1;
    }

    /// No column can ever be emptied. Frees cards one after another, never
    /// taking a card away from where it was, until no more come free.
    fn stuck(&self, p: &Pos) -> bool {
        let mut pile = p.col;
        let mut card = [0; COLS];
        let mut open = 0; // the cards that may lie on top of a column
        for c in 0..COLS {
            if p.col[c] == 0 {
                return false;
            }
            let x = self.facts(p.col[c]);
            card[c] = x.top;
            open |= x.top_set;
        }
        // Free, or home for `one` and `two`: any copy of a card, and both.
        let (mut free, doubled) = self.stocked[p.stock as usize];
        let home = held(p.heights >> 4);
        let mut one = home | free;
        let mut two = held(p.heights) | doubled | home & free;
        macro_rules! free {
            ($card:expr) => {{
                let x = set($card);
                two |= one & x;
                one |= x;
                free |= x;
            }};
        }
        for c in card {
            free!(c);
        }
        let mut waste = p.waste;
        free!(self.wastes.get(waste).facts.top);
        loop {
            let mut more = false;
            open = downward(open, free & !KINGS);
            // To a foundation: the second copy needs both of each card below it.
            let goes = open >> 1 & !KINGS | upward(ACES, one << 1 & !ACES) & !home | upward(ACES, two << 1 & !ACES);
            for c in 0..COLS {
                while set(card[c]) & goes != 0 {
                    more = true;
                    let x = self.piles.get(pile[c] as u32);
                    if card[c] < x.code & 63 {
                        card[c] += 1;
                    } else if x.under == 0 {
                        return false;
                    } else {
                        pile[c] = x.under as u16;
                        card[c] = self.facts(pile[c]).top;
                    }
                    free!(card[c]);
                    open |= set(card[c]);
                }
            }
            while waste != 0 && set(self.wastes.get(waste).facts.top) & goes != 0 {
                more = true;
                waste = self.wastes.get(waste).under;
                free!(self.wastes.get(waste).facts.top);
            }
            if !more {
                return true;
            }
        }
    }
}

impl Game for FortyThieves {
    type Pos = Pos;
    const FORCES: bool = true;

    /// The weights' eight. The tuning: 5 of the score, 8 of the moves. Then the eight foundations, height and suit; the stock's
    /// length and cards, bottom first; the waste's; and per column its length and cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.brief = false;
        self.weights = Weights::read(&mut next);
        let [home, blocked, buried, seam, empty] = [(); 5].map(|_| next());
        let [p_home, p_waste, p_stock_home, p_stock_col, p_whole, p_run, p_empty_waste, p_empty] = [(); 8].map(|_| next() as u32);
        self.w = Tuning { home, blocked, buried, seam, p_home, p_waste, p_stock_home, p_stock_col, p_whole, p_run, p_empty_waste, p_empty };
        let mut p = Pos { col: [0; COLS], stock: 0, home: 0, waste: 0, heights: 0, next: 0 };
        for f in 0..8 {
            let (height, suit) = (next() as u32, next() as u32);
            let to = match height {
                0 => UNSTARTED,
                13 => FULL,
                _ => (suit * 13 + height) as u8,
            };
            p.next |= (to as u64) << (8 * f);
            p.home += height as u16;
            if height == 0 {
                continue;
            }
            let shift = suit * 8;
            let other = p.heights >> (shift + 4) & 15;
            p.heights = p.heights & !(255 << shift) | (height.min(other) | height.max(other) << 4) << shift;
        }
        p.stock = next() as u16;
        if p.stock as usize > STOCK_MAX {
            return None;
        }
        self.places.fill(0);
        for i in 0..p.stock as usize {
            let card = next();
            self.stock[i] = card as u8;
            self.places[card as usize] |= 1 << i;
            let (one, two) = self.stocked[i];
            self.stocked[i + 1] = (one | set(card as u32), two | one & set(card as u32));
        }
        self.wastes.clear(Waste { depth: 0, top: NO_CARD, then: (NO_CARD, 0) });
        for _ in 0..next() {
            p.waste = self.to_waste(p.waste, next() as u32);
        }
        self.piles.clear(Facts { value: -empty, ..EMPTY });
        for c in 0..COLS {
            for _ in 0..next() {
                p.col[c] = self.put(p.col[c], next() as u32, 1);
            }
        }
        Some(p)
    }

    fn how(&self) -> How {
        How::Beam(self.weights)
    }

    fn brief(&mut self, on: bool) {
        self.brief = on;
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let w = &self.w;
        let brief = self.brief;
        let fits = fits(p.heights);
        let known: [&Facts; COLS] = core::array::from_fn(|c| self.facts(p.col[c]));
        let mut tops = 0;
        let mut showing = [0u16; 64]; // the columns with this card on top
        let mut want = 0; // stock places of cards with somewhere to go
        let mut empties = 0;
        let mut first_empty = COLS as u32;
        for c in 0..COLS {
            let x = known[c];
            if p.col[c] == 0 {
                if first_empty == COLS as u32 {
                    first_empty = c as u32;
                }
                empties += 1;
                continue;
            }
            tops |= x.top_set;
            put!(showing, x.top, at!(showing, x.top) | 1 << c);
            want |= x.wants;
            if x.top_set & fits != 0 {
                out.push(w.p_home << RATE | T2F | (c as u32) << FROM | foundation_for(p, x.top) << TO | ONE);
            }
        }
        macro_rules! onto {
            ($card:expr, $move:expr) => {
                if set(host($card)) & tops != 0 {
                    let mut to = at!(showing, $card + 1);
                    while to != 0 {
                        out.push($move | to.trailing_zeros() << TO);
                        to &= to - 1;
                    }
                }
            };
        }

        // Has it somewhere to go?
        macro_rules! goes {
            ($card:expr) => {
                set($card) & fits | set(host($card)) & tops != 0
            };
        }

        let card = self.wastes.get(p.waste).facts.top;
        let waste = card;
        if card != NO_CARD {
            if set(card) & fits != 0 {
                out.push(w.p_home << RATE | W2F | foundation_for(p, card) << TO | ONE);
            }
            onto!(card, w.p_waste << RATE | W2T | ONE);
            if first_empty < COLS as u32 {
                out.push(w.p_empty_waste << RATE | W2T | first_empty << TO | ONE);
            }
        }

        let to_live = 1 << empties; // longest run onto a card
        let to_empty = to_live >> 1;
        for a in 0..COLS {
            if p.col[a] == 0 {
                continue;
            }
            let x = known[a];
            let under = self.piles.get(p.col[a] as u32).under;
            let alone = under == 0; // the run is the whole column
            if x.hosts_set & tops != 0 {
                // hosts_set has only cards that at most its whole run would go onto.
                let mut hosts = x.hosts_set & tops;
                let mut to = 0;
                while hosts != 0 {
                    let d = hosts.trailing_zeros();
                    hosts &= hosts - 1;
                    to |= if d - x.top <= to_live { at!(showing, d) } else { 0 };
                }
                while to != 0 {
                    let b = to.trailing_zeros();
                    to &= to - 1;
                    let k = at!(known, b).top - x.top;
                    if k < x.run && brief && !goes!(x.top + k) {
                        continue; // no use taking a run apart
                    }
                    let rate = if k == x.run && alone { w.p_whole } else { w.p_run };
                    out.push(rate << RATE | T2T | (a as u32) << FROM | b << TO | k * ONE);
                }
            }
            if first_empty < COLS as u32 {
                for k in (1..=(if alone { x.run - 1 } else { x.run }).min(to_empty)).rev() {
                    if brief {
                        // Only for the sake of the card under them.
                        let y = if k < x.run { x.top + k } else { self.facts(under as u16).top };
                        if !goes!(y) && !(k == x.run && y % 13 != 0 && y - 1 == waste) {
                            continue;
                        }
                    }
                    out.push((w.p_empty + 1) << RATE | T2T | (a as u32) << FROM | first_empty << TO | k * ONE);
                }
            }
        }

        // The stock, from its top down: only the places of cards that go somewhere.
        let stock = p.stock as u32;
        if stock > 0 {
            let mut next = fits;
            while next != 0 {
                want |= at!(self.places, next.trailing_zeros());
                next &= next - 1;
            }
            let anywhere = empties > 0;
            if anywhere {
                want = u64::MAX;
            }
            want &= u64::MAX >> (64 - stock);
            let safe = lowest(p.heights);
            while want != 0 {
                let i = 63 - want.leading_zeros();
                want ^= 1 << i;
                let card = at!(self.stock, i) as u32;
                let k = stock - i;
                if set(card) & fits != 0 {
                    out.push((w.p_stock_home + k) << RATE | S2F | foundation_for(p, card) << TO | k * ONE);
                    if set(card) & safe != 0 {
                        break; // no reason to draw past it
                    }
                }
                onto!(card, (w.p_stock_col + k) << RATE | S2T | k * ONE);
                if anywhere && (!brief || k == 1 || card % 13 == 12 || card % 13 != 0 && set(card - 1) & tops != 0) {
                    out.push((w.p_empty_waste + k) << RATE | S2T | first_empty << TO | k * ONE);
                }
            }
        }
        sort_moves(out);
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let from = (m >> FROM & 15) as usize;
        let f = m >> TO & 15;
        let to = f as usize;
        let n = m >> 11;
        match m & 7 {
            T2F => {
                let id = at!(p.col, from);
                put!(p.col, from, self.take(id, 1));
                Self::send_home(p, f, self.facts(id).top);
            }
            T2T => {
                let id = at!(p.col, from);
                let high = self.facts(id).top + n - 1;
                put!(p.col, from, self.take(id, n));
                put!(p.col, to, self.put(at!(p.col, to), high, n));
            }
            W2F | W2T => {
                let waste = self.wastes.get(p.waste);
                let card = waste.facts.top;
                p.waste = waste.under;
                if m & 7 == W2F {
                    Self::send_home(p, f, card);
                } else {
                    put!(p.col, to, self.put(at!(p.col, to), card, 1));
                }
            }
            _ => {
                for _ in 1..n {
                    p.stock -= 1;
                    p.waste = self.to_waste(p.waste, at!(self.stock, p.stock) as u32);
                }
                p.stock -= 1;
                let card = at!(self.stock, p.stock) as u32;
                if m & 7 == S2F {
                    Self::send_home(p, f, card);
                } else {
                    put!(p.col, to, self.put(at!(p.col, to), card, 1));
                }
            }
        }
        self.piles.all.len() <= 1 << 16
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let safe = lowest(p.heights);
        let mut tops = 0;
        for c in 0..COLS {
            tops |= self.facts(at!(p.col, c)).top_set;
        }
        let w = self.wastes.get(p.waste).facts.top;
        let x = if p.stock > 0 { at!(self.stock, p.stock - 1) as u32 } else { NO_CARD };
        // Safe plays home: a column's top card, the waste's, the stock's.
        if tops & safe != 0 {
            for c in 0..COLS {
                let known = self.facts(p.col[c]);
                if known.top_set & safe != 0 {
                    return (T2F | (c as u32) << FROM | foundation_for(p, known.top) << TO | ONE) as i32;
                }
            }
        }
        if set(w) & safe != 0 {
            return (W2F | foundation_for(p, w) << TO | ONE) as i32;
        }
        if set(x) & safe != 0 {
            return (S2F | foundation_for(p, x) << TO | ONE) as i32;
        }
        -1
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.home as u32 >= DECK
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        self.stuck(p)
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let mut sum = self.w.home * (DECK as i32 - p.home as i32) + self.w.buried * (self.wastes.get(p.waste).facts.depth - 1).max(0);
        for c in 0..COLS {
            sum += self.facts(at!(p.col, c)).value;
        }
        sum
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        let mut h = (p.stock as u64 | (p.waste as u64) << 8).wrapping_mul(0xd6e8feb86659fd93);
        h ^= h >> 31;
        for c in 0..COLS {
            h = h.wrapping_add(self.facts(at!(p.col, c)).mix);
        }
        (h ^ h >> 32) as u32
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.stock == b.stock && a.waste == b.waste && (a.col == b.col || sorted(&a.col) == sorted(&b.col))
    }
}
