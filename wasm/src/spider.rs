// Spider, as ../../src/games/spider/bits.ts plays it. A column is its number in a
// dictionary; here a number is 16 bits, so a position is three 64-bit words.

use alloc::{vec, vec::Vec};
use crate::piles::{mix, slot, sorted};
use crate::search::{sort_moves, Game, How, Weights, RATE};

const COLS: usize = 10;
const DOWN: u32 = 1 << 10;
const LENGTH: u32 = 6;
const ONLY_RUN: u32 = 1 << 10;
const HIDES: u32 = 1 << 11;
const DEAL: u32 = 1 << 12;

/// Ranks 1 to 13.
const SUIT_WHOLE: u64 = 0x3ffe;

/// The ranks of a run, in its suit's 16 bits.
#[inline(always)]
const fn ranks(info: u32) -> u64 {
    ((1u64 << ((info >> 4) & 15)) - 1) << (info & 15) << (((info >> 8) & 3) * 16)
}

#[derive(Clone, Copy)]
#[repr(C, align(8))]
pub struct Pos {
    col: [u16; COLS],
    stock: u16,
    home: u16,
}

/// All that is asked of a column, side by side.
#[derive(Clone, Copy, Default)]
struct Pile {
    under: u32,
    code: u32,
    info: u32,
    left: u32, // of face-down cards, how many there are
    value: i32,
    mix: u64, // random bits of its own: a position's hash is their sum, so the columns' order is no matter
}

/// SpiderScore in rules.ts, which says what they are for.
#[derive(Clone, Copy)]
struct Score {
    run: i32,
    stock: i32,
    down: [i32; 5],
    desc: i32,
    over: i32,
    drop: i32,
    same: i32,
    empty: i32,
    fill: i32,
    king: i32,
    long: i32,
    hides: i32,
}

pub struct Spider {
    suits: u32,
    proofs: bool,
    weights: Weights,
    w: Score,
    stock: [u8; 104],
    piles: Vec<Pile>,
    slots: Vec<u32>,
}

#[inline(always)]
const fn rank(card: u32) -> u32 {
    card % 13 + 1
}
#[inline(always)]
const fn suit(card: u32) -> u32 {
    card / 13
}

impl Spider {
    pub const fn new() -> Self {
        Spider { suits: 4, proofs: false, weights: Weights::NONE, w: Score { run: 0, stock: 0, down: [0; 5], desc: 0, over: 0, drop: 0, same: 0, empty: 0, fill: 0, king: 0, long: 0, hides: 0 }, stock: [0; 104], piles: Vec::new(), slots: Vec::new() }
    }

    /// suits, 1 for proofs, stock cards, runs home, the weights' sixteen, the score's weights, then per column its cards, how many are face down, and them; then the stock.
    fn read(&mut self, input: &[i32]) -> Pos {
        if self.slots.is_empty() || self.slots.len() > 1 << 15 {
            self.slots = vec![0; 1 << 13];
        } else {
            self.slots.fill(0);
        }
        self.piles.clear();
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.suits = next() as u32;
        self.proofs = next() != 0;
        let mut p = Pos { col: [0; COLS], stock: next() as u16, home: next() as u16 };
        self.weights = Weights::read(&mut next);
        self.w = Score { run: next(), stock: next(), down: [next(), next(), next(), next(), next()], desc: next(), over: next(), drop: next(), same: next(), empty: next(), fill: next(), king: next(), long: next(), hides: next() };
        self.piles.push(Pile { value: -self.w.empty, ..Pile::default() });
        for c in 0..COLS {
            let (len, down) = (next(), next());
            let mut id = 0;
            for k in 0..len {
                let card = next() as u32;
                id = if k < down { self.find(id, card | DOWN) } else if k == down { self.find(id, card | 1 << LENGTH) } else { self.put(id, card, 1) };
            }
            p.col[c] = id as u16;
        }
        for card in &mut self.stock[..p.stock as usize] {
            *card = next() as u8;
        }
        p
    }

    #[inline(always)]
    fn find(&mut self, under: u32, code: u32) -> u32 {
        let mask = self.slots.len() - 1;
        let mut s = slot(under, code) & mask;
        loop {
            let x = at!(self.slots, s);
            if x == 0 {
                return self.describe(s, under, code);
            }
            let pile = &self.piles[x as usize];
            if pile.under == under && pile.code == code {
                return x;
            }
            s = (s + 1) & mask;
        }
    }

    #[cold]
    #[inline(never)]
    fn describe(&mut self, s: usize, under: u32, code: u32) -> u32 {
        let id = self.piles.len() as u32;
        self.slots[s] = id;
        self.piles.push(Pile { under, code, mix: mix(id as u64), ..Pile::default() });
        if self.piles.len() * 2 > self.slots.len() {
            let n = self.slots.len() * 2;
            self.slots = vec![0; n];
            for x in 1..self.piles.len() {
                let mut s = slot(self.piles[x].under, self.piles[x].code) & (n - 1);
                while self.slots[s] != 0 {
                    s = (s + 1) & (n - 1);
                }
                self.slots[s] = x as u32;
            }
        }
        let below = self.piles[under as usize];
        let on_down = below.code & DOWN != 0;
        let rest = if under == 0 { 0 } else { below.value };
        if code & DOWN != 0 {
            let n = if under == 0 { 0 } else { below.left };
            self.piles[id as usize].left = n + 1;
            self.piles[id as usize].value = rest + self.w.down[n.min(4) as usize];
            self.piles[id as usize].info = rank(code & 63) | 1 << 4 | suit(code & 63) << 8; // for dead(): a run of one, once it's turned up
            return id;
        }
        let (high, n) = (code & 63, code >> LENGTH);
        let flags = if on_down { ONLY_RUN | HIDES } else if under == 0 { ONLY_RUN } else { 0 };
        let w = &self.w;
        let on = below.info & 15;
        let meets = if on_down {
            w.hides
        } else if under == 0 {
            if rank(high) == 13 { -w.king } else { 0 }
        } else if rank(high) + 1 == on {
            w.desc
        } else if rank(high) > on {
            w.over
        } else {
            w.drop
        };
        let value = rest + meets - w.same * (n as i32 - 1) - if n >= 10 { w.long } else { 0 };
        self.piles[id as usize].info = (rank(high) + 1 - n) | n << 4 | suit(high) << 8 | flags;
        self.piles[id as usize].value = value;
        let left = if on_down { self.find(below.under, (below.code & 63) | 1 << LENGTH) } else { under };
        self.piles[id as usize].left = left;
        id
    }

    #[inline(always)]
    fn put(&mut self, on: u32, high: u32, n: u32) -> u32 {
        let pile = at!(self.piles, on);
        if on != 0 && pile.info & 15 == rank(high) + 1 && (pile.info >> 8) & 3 == suit(high) {
            return self.find(pile.under, pile.code + (n << LENGTH));
        }
        self.find(on, high | n << LENGTH)
    }

    /// Puts column `id` at c, taking a whole suit home.
    #[inline(always)]
    fn settle(&self, p: &mut Pos, c: usize, id: u32) {
        let pile = at!(self.piles, id);
        let whole = (pile.info >> 4) & 15 == 13;
        p.home += whole as u16;
        put!(p.col, c, if whole { pile.left } else { id } as u16);
        if whole && self.proofs {
            self.settle(p, c, pile.left); // in a hand-made layout, another may lie under it
        }
    }

    /// For a proof: every run, whole or in part, to the first empty column, and whole columns to each.
    fn all_to_empty(look: &[u32; COLS], first: usize, dealable: bool, out: &mut Vec<u32>) {
        for a in 0..COLS {
            let x = look[a];
            let run = (x >> 4) & 15;
            for k in (1..run + 1).rev() {
                let m = a as u32 | k << 8;
                if k == run && x & (ONLY_RUN | HIDES) == ONLY_RUN {
                    for e in first..COLS {
                        if dealable && look[e] == 0 {
                            out.push(80 << RATE | m | (e as u32) << 4);
                        }
                    }
                } else {
                    let rate = if k < run { 58 } else if x & ONLY_RUN != 0 { 42 } else { 50 };
                    out.push(rate << RATE | m | (first as u32) << 4);
                }
            }
        }
    }
}

impl Game for Spider {
    type Pos = Pos;

    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        Some(self.read(input))
    }

    fn how(&self) -> How {
        if self.weights.beam > 0 { How::Beam(self.weights) } else { How::Best(self.weights) }
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let start = out.len();
        let mut look = [0u32; COLS];
        let mut by_rank = [0u32; 32];
        let mut by_suit = [0u32; 4];
        // The ranks on top of some column, in all and by suit.
        let mut shown = 0u32;
        let mut suit_ranks = [0u32; 4];
        let mut first_empty = COLS;
        for c in 0..COLS {
            let x = at!(self.piles, p.col[c]).info;
            look[c] = x;
            if x == 0 {
                if first_empty == COLS {
                    first_empty = c;
                }
                continue;
            }
            by_rank[(x & 15) as usize] |= 1 << c;
            by_suit[((x >> 8) & 3) as usize] |= 1 << c;
            shown |= 1 << (x & 15);
            suit_ranks[((x >> 8) & 3) as usize] |= 1 << (x & 15);
        }
        for a in 0..COLS {
            let x = look[a];
            if x == 0 {
                continue;
            }
            let (low, run, suit) = (x & 15, (x >> 4) & 15, (x >> 8) & 3);
            // The tops its cards could go on, but for the last: ranks low + 1 to low + run - 1.
            let mut ranks = (if self.proofs { shown } else { at!(suit_ranks, suit) }) & ((1 << run) - 2) << low;
            let mut to = 0;
            while ranks != 0 {
                to |= at!(by_rank, ranks.trailing_zeros());
                ranks &= ranks - 1;
            }
            to = (if self.proofs { to } else { to & by_suit[suit as usize] }) | by_rank[((low + run) & 31) as usize];
            while to != 0 {
                let b = to.trailing_zeros();
                to &= to - 1;
                let y = at!(look, b);
                let count = (y & 15) - low;
                if !self.proofs {
                    if count < run {
                        if by_rank[((y & 15) + 1 & 31) as usize] == 0 {
                            continue; // what it uncovers has nowhere to go
                        }
                    } else if x & ONLY_RUN == 0 && (y >> 8) & 3 != suit {
                        let under = at!(self.piles, at!(self.piles, p.col[a]).left).info;
                        let (on, more) = (under & 15, (under >> 4) & 15);
                        if on == y & 15 && (on + 1..=on + more).all(|r| by_rank[(r & 31) as usize] == 0) {
                            continue; // from one card to another just like it, for nothing
                        }
                    }
                }
                let mut rate = if (y >> 8) & 3 == suit { 10 } else { 20 };
                if count < run {
                    rate += 8;
                } else if x & ONLY_RUN != 0 {
                    rate -= if x & HIDES != 0 { 10 } else { 8 };
                }
                out.push(rate << RATE | a as u32 | b << 4 | count << 8);
            }
        }
        if first_empty < COLS && self.proofs {
            Self::all_to_empty(&look, first_empty, p.stock >= 10, out);
        } else if first_empty < COLS {
            let to = (first_empty as u32) << 4;
            for a in 0..COLS {
                let x = look[a];
                if x == 0 || x & (ONLY_RUN | HIDES) == ONLY_RUN {
                    continue;
                }
                let rate = if x & ONLY_RUN != 0 { 42 } else { 50 };
                out.push(rate << RATE | a as u32 | to | ((x >> 4) & 15) << 8);
            }
            if self.suits == 1 {
                for a in 0..COLS {
                    // k go, where the one after them could go on some top.
                    let mut ks = shown >> ((look[a] & 15) + 1) & ((1 << ((look[a] >> 4) & 15)) - 1) & !1;
                    while ks != 0 {
                        let k = 31 - ks.leading_zeros();
                        ks ^= 1 << k;
                        out.push(58 << RATE | a as u32 | to | k << 8);
                    }
                }
            }
        } else if p.stock >= 10 {
            out.push(80 << RATE | DEAL);
        }
        sort_moves(&mut out[start..]);
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        if m == DEAL {
            let top = p.stock as usize - 1;
            p.stock -= 10;
            for c in 0..COLS {
                let id = self.put(p.col[c] as u32, self.stock[top - c] as u32, 1);
                self.settle(p, c, id);
            }
        } else {
            let (from, to, n) = ((m & 15) as usize, ((m >> 4) & 15) as usize, m >> 8);
            let a = at!(self.piles, at!(p.col, from));
            let run = a.code >> LENGTH;
            let rest = if n == run { a.left } else { self.find(a.under, a.code - (n << LENGTH)) };
            put!(p.col, from, rest as u16);
            if self.proofs {
                self.settle(p, from, rest);
            }
            let id = self.put(at!(p.col, to) as u32, (a.code & 63) - (run - n), n);
            self.settle(p, to, id);
        }
        self.piles.len() <= 1 << 16
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.home >= 8
    }

    /// isStuck in rules.ts: with no deal to come, no column can ever empty.
    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        if p.stock >= 10 || p.col.contains(&0) {
            return false;
        }
        let mut at = p.col.map(|id| id as u32);
        let mut look = at.map(|id| at!(self.piles, id).info);
        let mut open = look.iter().fold(0u32, |x, y| x | 1 << (y & 15)); // ranks a run could go onto
        let mut reach = look.iter().fold(0u64, |x, &y| x | ranks(y));
        // Spelled out for each column, so that all of it stays in registers.
        macro_rules! columns {
            ($($c:literal)*) => {$(
                while open >> ((look[$c] & 15) + ((look[$c] >> 4) & 15)) & 1 != 0 {
                    at[$c] = at!(self.piles, at[$c]).under;
                    if at[$c] == 0 {
                        return false;
                    }
                    look[$c] = at!(self.piles, at[$c]).info;
                    open |= 1 << (look[$c] & 15);
                    reach |= ranks(look[$c]);
                }
            )*};
        }
        let mut before = 0;
        while before != open {
            before = open;
            columns!(0 1 2 3 4 5 6 7 8 9);
        }
        (0..4).all(|suit| reach >> (suit * 16) & SUIT_WHOLE != SUIT_WHOLE)
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let mut sum = self.w.run * (8 - p.home as i32) + self.w.stock * (p.stock as i32 / 10);
        for c in 0..COLS {
            sum += at!(self.piles, p.col[c]).value;
        }
        if self.proofs && p.stock >= 10 {
            sum += (self.w.empty + self.w.fill) * p.col.iter().filter(|&&id| id == 0).count() as i32; // empty columns are in the way of the deal
        }
        sum
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        let mut h = (p.stock as u64).wrapping_mul(0xd6e8feb86659fd93);
        if self.proofs && p.stock >= 10 {
            // A deal to come: every column in its place.
            for c in 0..COLS {
                h = h.rotate_left(5).wrapping_add(at!(self.piles, p.col[c]).mix);
            }
        } else {
            for c in 0..COLS {
                h = h.wrapping_add(at!(self.piles, p.col[c]).mix);
            }
        }
        (h ^ h >> 32) as u32
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.stock == b.stock && (a.col == b.col || !(self.proofs && a.stock >= 10) && sorted(&a.col) == sorted(&b.col))
    }
}
