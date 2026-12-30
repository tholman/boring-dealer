// FreeCell, as ../../src/games/freecell/bits.ts plays it: what each part of a
// position says is explained there.

use alloc::vec::Vec;
use crate::bits::*;
use crate::search::{sort_moves, Game, How, Weights, RATE};

const MOVED: u32 = 16;
const T2F: u32 = 0;
const C2F: u32 = 1;
const T2T: u32 = 2;
const C2T: u32 = 3;
const T2C: u32 = 4;
#[inline(always)]
const fn mv(kind: u32, from: usize, to: usize, count: u32) -> u32 {
    kind | (from as u32) << 4 | (to as u32) << 9 | count << 14
}

#[derive(Clone, Copy)]
pub struct Pos {
    home: u32,
    left: u32,
    foot: u64,
    on: Links,
    tops: Tops,
    cells: [u8; 4],
    cell_set: u64,
    stands: [u8; 8],
}

/// Of a dealt column's untouched cards: the lowest rank, where it lies, the cards above a lower one, the run on top, and the cards that go on the one below.
#[derive(Clone, Copy)]
struct Rest {
    low: u8,
    low_at: u8,
    buried: u8,
    run: u8,
    pairs: u8,
}

pub struct FreeCell {
    cells: usize,
    cols: usize,
    dealt: [u8; 8 * 16 + 1],
    col_of: [u8; 64],
    pos_of: [u8; 64],
    rest: [Rest; 8 * 16],
    w: Score,
    weights: Weights,
}

/// FreeCellScore in rules.ts, which says what they are for.
struct Score {
    home: i32,
    above: i32,
    over: i32,
    cell: i32,
    empty: i32,
    pair: i32,
    king: i32,
}

/// The run on a column's top: enough to say how a move of its top k cards leaves things.
struct Run {
    j: usize, // column * 16 + untouched
    untouched: i32,
    built: i32, // cards built here
    least: i32, // the lowest untouched rank
    low: i32,   // the top card's rank
}

/// The cards a run can go on that has `top` on top, when 1 to `most` of its cards go: colours take turns all the way down.
#[inline(always)]
const fn takers(top: u32, most: u32) -> u64 {
    const TURNS: [u64; 2] = [0xcccc_cccc_3333_3333, 0x3333_3333_cccc_cccc];
    let ranks = ((1u64 << 2 * most) - 1) << (top & 30) + 2 & 0x03ff_ffff;
    TURNS[((top >> 1 ^ top >> 5) & 1) as usize] & (ranks | ranks << 32)
}

impl FreeCell {
    pub const fn new() -> Self {
        FreeCell {
            cells: 4,
            cols: 8,
            dealt: [NONE as u8; 129],
            col_of: [0; 64],
            pos_of: [0; 64],
            rest: [Rest { low: 14, low_at: 0, buried: 0, run: 0, pairs: 0 }; 128],
            w: Score { home: 0, above: 0, over: 0, cell: 0, empty: 0, pair: 0, king: 0 },
            weights: Weights::NONE,
        }
    }

    #[inline(always)]
    fn untouched(p: &Pos, c: usize) -> u32 {
        p.left >> (4 * c) & 15
    }

    /// Takes the run footed by `id` off its column; returns what it sat on. Dealt cards above it gain links.
    #[inline(always)]
    fn lift(&self, p: &mut Pos, id: u32) -> u32 {
        let on = p.on.unlink(id);
        if on != NONE {
            return on;
        }
        if p.foot & bit(id) != 0 {
            p.foot ^= bit(id);
            return NONE;
        }
        let c = at!(self.col_of, id) as usize;
        let at = at!(self.pos_of, id) as u32;
        let n = Self::untouched(p, c);
        for i in at + 1..n {
            p.on.link(at!(self.dealt, c * 16 + i as usize) as u32, at!(self.dealt, c * 16 + i as usize - 1) as u32);
        }
        p.left -= (n - at) << (4 * c);
        if at > 0 { at!(self.dealt, c * 16 + at as usize - 1) as u32 } else { NONE }
    }

    /// Back where it was dealt, at place `at` of column c: untouched again, and so is all that still sits on it as dealt.
    fn settle_in(&self, p: &mut Pos, c: usize, at: usize) {
        let mut i = c * 16 + at;
        loop {
            p.left += 1 << (4 * c);
            let next = self.dealt[i + 1] as u32;
            if (i + 1) & 15 == 0 || next == NONE || p.on.of(next) != self.dealt[i] as u32 {
                return;
            }
            p.on.unlink(next);
            i += 1;
        }
    }

    /// The run footed by `foot`, `top` on top, lands on column c.
    #[inline(always)]
    fn land(&self, p: &mut Pos, c: usize, foot: u32, top: u32) {
        let on = p.tops.get(c);
        let (home_col, at) = (at!(self.col_of, foot) as usize, at!(self.pos_of, foot) as usize);
        if on == NONE {
            if at == 0 {
                self.settle_in(p, home_col, 0);
            } else {
                p.foot |= bit(foot);
            }
            put!(p.stands, c, if at == 0 { home_col as u8 } else { (MOVED | rank_of(foot)) as u8 });
        } else if at < 16 && at > 0 && at!(self.dealt, home_col * 16 + at - 1) as u32 == on && Self::untouched(p, home_col) == at as u32 {
            self.settle_in(p, home_col, at);
        } else {
            p.on.link(foot, on);
        }
        p.tops.put(c, top);
    }

    /// Cards above the lowest that stays, when the top k go.
    #[inline(always)]
    fn above(&self, r: &Run, k: i32) -> u32 {
        if k >= r.built {
            let gone = k - r.built;
            return (r.untouched - gone - 1 - at!(self.rest, r.j as i32 - gone).low_at as i32) as u32;
        }
        if r.untouched == 0 || r.low + k < r.least { 0 } else { (r.untouched - 1 - at!(self.rest, r.j).low_at as i32 + r.built - k) as u32 }
    }
}

impl Game for FreeCell {
    type Pos = Pos;
    const NEWEST: bool = true;
    const FORCES: bool = true;

    /// How many cells and columns, the score's weights, the search's fifteen, four home counts, the cells (-1 when free), then per column its length and cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.cells = next() as usize;
        self.cols = next() as usize;
        self.w = Score { home: next(), above: next(), over: next(), cell: next(), empty: next(), pair: next(), king: next() };
        self.weights = Weights::read(&mut next);
        let home = pack_home(&[next(), next(), next(), next()]);
        let mut p = Pos { home, left: 0, foot: 0, on: Links::default(), tops: Tops::EMPTY, cells: [NONE as u8; 4], cell_set: 0, stands: [0; 8] };
        for i in 0..self.cells {
            let card = next();
            if card >= 0 {
                let id = lane(card);
                p.cells[i] = id as u8;
                p.cell_set |= bit(id);
            }
        }
        self.dealt.fill(NONE as u8);
        self.pos_of.fill(255);
        for c in 0..self.cols {
            let n = next() as usize;
            if n > 15 {
                return None;
            }
            let mut rest = Rest { low: 14, low_at: 0, buried: 0, run: 0, pairs: 0 };
            for i in 0..n {
                let card = next();
                let (id, r) = (lane(card), rank(card) as u8);
                let j = c * 16 + i;
                self.dealt[j] = id as u8;
                self.col_of[id as usize] = c as u8;
                self.pos_of[id as usize] = i as u8;
                if r > rest.low {
                    rest.buried += 1;
                } else if r < rest.low {
                    rest.low = r;
                    rest.low_at = i as u8;
                }
                let fits = i > 0 && sits_on(id, self.dealt[j - 1] as u32);
                rest.run = if fits { rest.run + 1 } else { 1 };
                rest.pairs += fits as u8;
                self.rest[j + 1] = rest;
                p.tops.put(c, id);
            }
            p.stands[c] = c as u8;
            p.left |= (n as u32) << (4 * c);
        }
        Some(p)
    }

    fn how(&self) -> How {
        How::Best(self.weights)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let (cells, cols) = (self.cells.min(4), self.cols.min(8));
        let home = p.home;
        let free = p.cells[..cells].iter().filter(|&&x| x as u32 == NONE).count() as u32;
        let first_free = p.cells[..cells].iter().position(|&x| x as u32 == NONE);
        let mut empties = 0;
        let mut first_empty = None;
        for c in 0..cols {
            let t = p.tops.get(c);
            if t == NONE {
                empties += 1;
                first_empty = first_empty.or(Some(c));
            } else if fits_home(home, t) {
                out.push(mv(T2F, c, 0, 1));
            }
        }
        let most = ((1 + free) << empties) as i32;
        let most_to_empty = if empties > 0 { most >> 1 } else { 0 };

        for i in 0..cells {
            let id = p.cells[i] as u32;
            if id != NONE && fits_home(home, id) {
                out.push(mv(C2F, i, 0, 1));
            }
        }
        for i in 0..cells {
            let id = p.cells[i] as u32;
            if id == NONE {
                continue;
            }
            if has_parent(id, p.tops.set) {
                for c in 0..cols {
                    if sits_on(id, p.tops.get(c)) {
                        out.push(10 << RATE | mv(C2T, i, c, 1));
                    }
                }
            }
            if let Some(e) = first_empty {
                out.push((50 + rank_of(id)) << RATE | mv(C2T, i, e, 1));
            }
        }
        let mut to_cell = [0; 8];
        for a in 0..cols {
            let top = p.tops.get(a);
            if top == NONE {
                continue;
            }
            let low = rank_of(top) as i32;
            let stands = at!(p.stands, a) as u32;
            let mut r = Run { j: 0, untouched: 0, built: 0, least: 14, low };
            let n; // cards in the run on top: those built here, and the dealt run they continue
            if stands < MOVED {
                r.untouched = Self::untouched(p, stands as usize) as i32;
                r.j = stands as usize * 16 + r.untouched as usize;
                r.built = rank_of(at!(self.dealt, r.j.wrapping_sub(1)) as u32) as i32 - low;
                let rest = at!(self.rest, r.j);
                r.least = rest.low as i32;
                n = r.built + rest.run as i32;
            } else {
                r.built = (stands & 15) as i32 - low + 1;
                n = r.built;
            }
            let size = r.built + r.untouched;
            let takes = takers(top, n.min(most).min(13) as u32);
            // Is one of them on top at all? Mostly not.
            for b in 0..if takes & p.tops.set == 0 { 0 } else { cols } {
                let d = p.tops.get(b);
                if d == NONE || takes >> d & 1 == 0 {
                    continue;
                }
                let k = rank_of(d) as i32 - low; // cards that would go
                let rate = if k == size { 15 } else { 20 + self.above(&r, k) };
                out.push(rate << RATE | mv(T2T, a, b, k as u32));
            }
            if let Some(e) = first_empty {
                for k in (1..=most_to_empty.min(if n == size { n - 1 } else { n })).rev() {
                    out.push((60 + self.above(&r, k)) << RATE | mv(T2T, a, e, k as u32));
                }
            }
            if first_free.is_some() {
                to_cell[a] = 30 + if size == 1 { 40 } else { 4 * self.above(&r, 1) };
            }
        }
        if let Some(cell) = first_free {
            for c in 0..cols {
                if p.tops.get(c) != NONE {
                    out.push(to_cell[c] << RATE | mv(T2C, c, cell, 1));
                }
            }
        }
        sort_moves(out);
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let from = (m >> 4) as usize & 7;
        let to = (m >> 9) as usize & 7;
        let kind = m & 15;
        if kind == C2F || kind == C2T {
            let id = at!(p.cells, from & 3) as u32;
            put!(p.cells, from & 3, NONE as u8);
            p.cell_set ^= bit(id);
            if kind == C2F {
                p.home += 1 << home_shift(id);
            } else {
                self.land(p, to, id, id);
            }
            return true;
        }
        let top = p.tops.get(from);
        let mut foot = top;
        if kind == T2T {
            for _ in 1..m >> 14 {
                let on = p.on.of(foot);
                foot = if on != NONE { on } else { at!(self.dealt, at!(self.col_of, foot) as usize * 16 + at!(self.pos_of, foot) as usize - 1) as u32 };
            }
        }
        let on = self.lift(p, foot);
        p.tops.put(from, on);
        match kind {
            T2F => p.home += 1 << home_shift(top),
            T2C => {
                put!(p.cells, to & 3, top as u8);
                p.cell_set |= bit(top);
            }
            _ => self.land(p, to, foot, top),
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let home = p.home;
        // Is the next card of any suit in reach at all? Mostly not.
        if next_home(home) & (p.tops.set | p.cell_set) == 0 {
            return -1;
        }
        for c in 0..self.cols.min(8) {
            let t = p.tops.get(c);
            if t != NONE && fits_home(home, t) && safe_home(home, t) {
                return mv(T2F, c, 0, 1) as i32;
            }
        }
        for i in 0..self.cells.min(4) {
            let t = p.cells[i] as u32;
            if t != NONE && fits_home(home, t) && safe_home(home, t) {
                return mv(C2F, i, 0, 1) as i32;
            }
        }
        -1
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.home == ALL_HOME
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let w = &self.w;
        let mut sum = 0;
        let mut above = 0; // cards above a lower one of their column
        let mut pairs = (p.on.low | p.on.high).count_ones() as i32;
        let mut built = [0; 8]; // by dealt column, the cards built on what is untouched of it
        for c in 0..self.cols.min(8) {
            let top = p.tops.get(c);
            if top == NONE {
                sum -= w.empty;
                continue;
            }
            let stands = at!(p.stands, c) as usize;
            if stands >= MOVED as usize {
                if stands == MOVED as usize + 13 {
                    sum -= w.king;
                }
                continue; // built down from its foot: nothing buried
            }
            let j = stands * 16 + Self::untouched(p, stands) as usize;
            let rest = at!(self.rest, j);
            let under = rank_of(at!(self.dealt, j.wrapping_sub(1)) as u32) as i32;
            put!(built, stands, under - rank_of(top) as i32);
            above += rest.buried as i32 + (under - (rank_of(top) as i32).max(rest.low as i32 + 1)).max(0);
            pairs += rest.pairs as i32;
            if rank_of(at!(self.dealt, stands * 16) as u32) == 13 {
                sum -= w.king;
            }
        }
        let mut over = 0; // cards on top of the suits' next ones
        let mut next = next_home(p.home) & !p.cell_set;
        while next != 0 {
            let id = next.trailing_zeros();
            next &= next - 1;
            let c = at!(self.col_of, id) as usize & 7;
            let at = at!(self.pos_of, id) as i32;
            let n = Self::untouched(p, c) as i32;
            if at < n {
                over += n - 1 - at + at!(built, c);
                continue;
            }
            let mut x = id;
            while rank_of(x) > 1 {
                let kid = (x >> 5 ^ 1) << 5 | (x & 30) - 2;
                x = if p.on.of(kid) == x {
                    kid
                } else if p.on.of(kid | 1) == x {
                    kid | 1
                } else {
                    break;
                };
                over += 1;
            }
        }
        let h = p.home;
        let home = (h & 15) + (h >> 4 & 15) + (h >> 8 & 15) + (h >> 12);
        sum + w.home * (52 - home as i32) + w.above * above + w.over * over + w.cell * p.cell_set.count_ones() as i32 - w.pair * pairs
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        // Each lane leaves its top 6 bits free.
        hash3(p.foot | p.on.high, p.on.low | p.on.high, p.left as u64 | (p.home as u64) << 32)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.left == b.left && a.home == b.home && a.foot == b.foot && a.on == b.on
    }
}
