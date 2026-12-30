// Eight Off, as ../../src/games/eight-off/bits.ts plays it: what each part of
// a position says is explained there. A set of cards is one 64-bit word here.

use alloc::vec::Vec;

use crate::bits::{bit, hash3, rank, NONE, NO_TOPS};
use crate::search::{sort_moves, Game, How, Weights, RATE};

const COLS: usize = 8;
const CELLS: usize = 8;
const ALL_HOME: u32 = 0xdddd;

// Card ids: suit << 4 | rank - 1, so the next card of the suit is one more.
const KING: u32 = 12;
const fn id_of(card: i32) -> u32 {
    (card as u32 / 13) << 4 | card as u32 % 13
}
#[inline(always)]
const fn fits(home: u32, id: u32) -> bool {
    home >> ((id >> 4) * 4) & 15 == id & 15
}

const T2F: u32 = 0;
const C2F: u32 = 1;
const T2T: u32 = 2;
const C2T: u32 = 3;
const T2C: u32 = 4;

#[derive(Clone, Copy)]
pub struct Pos {
    left: u32,
    home: u32,
    cells: u64,
    tops: [u8; COLS],
    at: [u8; CELLS],
}

/// Of a column's lowest n dealt cards: the top one; if that is unsettled, the n left without it;
/// the lowest rank, where it lies, and the cards above a lower one.
#[derive(Clone, Copy)]
struct Rest {
    last: u8,
    without: u8,
    low: u8,
    low_at: u8,
    buried: u8,
}
const NO_REST: Rest = Rest { last: NONE as u8, without: 0, low: 14, low_at: 0, buried: 0 };

pub struct EightOff {
    rest: [Rest; COLS * 16],
}

impl EightOff {
    pub const fn new() -> Self {
        EightOff { rest: [NO_REST; COLS * 16] }
    }

    /// Column c's cards up to its highest unsettled one, as a place in `rest`.
    #[inline(always)]
    fn place(p: &Pos, c: usize) -> usize {
        c * 16 + (p.left >> (4 * c) & 15) as usize
    }

    /// The bottom card of the run on column c, whose top is `top`.
    #[inline(always)]
    fn head(&self, j: usize, top: u32) -> u32 {
        if j & 15 > 0 { at!(self.rest, j).last as u32 } else { top & 48 | KING }
    }

    /// Column c loses its run.
    #[inline(always)]
    fn lift(&self, p: &mut Pos, c: usize) {
        let j = Self::place(p, c);
        let n = j as u32 & 15;
        put!(p.tops, c, if n > 1 { at!(self.rest, j - 1).last } else { NONE as u8 });
        if n > 0 {
            p.left -= (n - at!(self.rest, j).without as u32) << (4 * c);
        }
    }
}

impl Game for EightOff {
    type Pos = Pos;
    const NEWEST: bool = true;
    const FORCES: bool = true;

    /// Four home counts, the cells (-1 when free), then per column its length and cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let mut p = Pos { left: 0, home: 0, cells: 0, tops: NO_TOPS, at: NO_TOPS };
        for suit in 0..4 {
            p.home |= (next() as u32) << (4 * suit);
        }
        for i in 0..CELLS {
            let card = next();
            if card >= 0 {
                let id = id_of(card);
                p.at[i] = id as u8;
                p.cells |= bit(id);
            }
        }
        self.rest.fill(NO_REST);
        for c in 0..COLS {
            let size = next() as usize;
            let mut n = 0;
            let mut rest = NO_REST;
            for i in 0..size {
                let card = next();
                let (id, r) = (id_of(card), rank(card) as u8);
                let settled = if id & 15 == KING { i == 0 } else { rest.last as u32 == id + 1 };
                rest.without = n as u8;
                if !settled {
                    if i >= 15 {
                        return None;
                    }
                    n = i + 1;
                }
                if r > rest.low {
                    rest.buried += 1;
                } else if r < rest.low {
                    rest.low = r;
                    rest.low_at = i as u8;
                }
                rest.last = id as u8;
                if i < 15 {
                    self.rest[c * 16 + i + 1] = rest;
                }
            }
            p.tops[c] = rest.last;
            p.left |= (n as u32) << (4 * c);
        }
        Some(p)
    }

    fn how(&self) -> How {
        How::Best(Weights::NONE)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let free = CELLS as u32 - p.cells.count_ones();
        let first_empty = p.tops.iter().position(|&t| t as u32 == NONE);
        for a in 0..COLS {
            let top = at!(p.tops, a) as u32;
            if top == NONE {
                continue;
            }
            let j = Self::place(p, a);
            let n = j as u32 & 15;
            let head = self.head(j, top);
            let king = head & 15 == KING;
            let run = head - top + 1;
            let to = if !king {
                p.tops.iter().position(|&t| t as u32 == head + 1)
            } else if n > 0 {
                first_empty
            } else {
                None
            };
            let from = (a as u32) << 3;
            if let Some(b) = to {
                if run <= free + 1 {
                    out.push((if king { 20 } else { 10 }) << RATE | T2T | from | (b as u32) << 6 | run << 9);
                }
            } else if run <= free && !(king && first_empty.is_some()) {
                let mut takes = 0;
                let mut k = run;
                for i in 0..CELLS {
                    if k > 0 && at!(p.at, i) as u32 == NONE {
                        takes |= 1 << i;
                        k -= 1;
                    }
                }
                let over = if n > 1 { n - 2 - at!(self.rest, j - 1).low_at as u32 } else { 20 };
                out.push((30 + 4 * run + over) << RATE | T2C | from | takes << 6);
            }
        }
        if let Some(e) = first_empty {
            for i in 0..CELLS {
                if at!(p.at, i) as u32 & 15 == KING {
                    out.push(25 << RATE | C2T | (i as u32) << 3 | (e as u32) << 6);
                }
            }
        }
        sort_moves(out);
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let kind = m & 7;
        let from = (m >> 3) as usize & 7;
        let to = (m >> 6) as usize & 7;
        if kind == C2F || kind == C2T {
            let id = at!(p.at, from) as u32;
            put!(p.at, from, NONE as u8);
            p.cells ^= bit(id);
            if kind == C2F {
                p.home += 1 << ((id >> 4) * 4);
            } else {
                put!(p.tops, to, id as u8);
            }
            return true;
        }
        let mut top = at!(p.tops, from) as u32;
        let head = self.head(Self::place(p, from), top);
        if kind == T2F {
            p.home += 1 << ((top >> 4) * 4);
            if top == head {
                self.lift(p, from);
            } else {
                put!(p.tops, from, top as u8 + 1);
            }
            return true;
        }
        self.lift(p, from);
        if kind == T2T {
            put!(p.tops, to, top as u8);
            return true;
        }
        p.cells |= ((2 << (head - top)) - 1) << top;
        let mut takes = m >> 6 & 255;
        while takes != 0 {
            put!(p.at, takes.trailing_zeros(), top as u8);
            takes &= takes - 1;
            top += 1;
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let home = p.home;
        let next: u64 = (0..4).fold(0, |x, suit| x | 1 << (16 * suit + (home >> (4 * suit) & 15)));
        let open = p.tops.iter().fold(0, |x, &t| x | bit(t as u32)) & !bit(NONE);
        if open & next != 0 {
            for c in 0..COLS {
                if fits(home, at!(p.tops, c) as u32) {
                    return (T2F | (c as u32) << 3) as i32;
                }
            }
        }
        if p.cells & next != 0 {
            for i in 0..CELLS {
                if fits(home, at!(p.at, i) as u32) {
                    return (C2F | (i as u32) << 3) as i32;
                }
            }
        }
        // Cards whose place is open.
        let go = open >> 1 & p.cells;
        if go != 0 {
            for i in 0..CELLS {
                let t = at!(p.at, i) as u32;
                if go >> t & 1 != 0 {
                    let c = p.tops.iter().position(|&x| x as u32 == t + 1).unwrap_or(0);
                    return (C2T | (i as u32) << 3 | (c as u32) << 6) as i32;
                }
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
        let mut above = 0; // cards above a lower one of their column, less empty columns
        for c in 0..COLS {
            let top = at!(p.tops, c) as u32;
            above -= (top == NONE) as i32;
            let j = Self::place(p, c);
            if j & 15 == 0 {
                continue; // built down from its King: nothing buried
            }
            let rest = at!(self.rest, j);
            above += rest.buried as i32 + ((rest.last & 15) as i32 - (top as i32 & 15).max(rest.low as i32)).max(0);
        }
        let h = p.home;
        let home = (h & 15) + (h >> 4 & 15) + (h >> 8 & 15) + (h >> 12);
        52 - home as i32 + 2 * (above + p.cells.count_ones() as i32)
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.cells, p.left as u64 | (p.home as u64) << 32, 0)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.left == b.left && a.home == b.home && a.cells == b.cells
    }
}
