// Golf, as ../../src/games/golf/bits.ts plays it: the words are explained there.

use alloc::vec::Vec;
use crate::bits::{hash1, neighbours, rank, short, short_group, no_start, COUNTS, EVEN, LEFT, ODD};
use crate::search::{sort_all, Game, How, Weights};

const COLS: usize = 7;
const LENGTHS: u32 = (1 << (3 * COLS)) - 1;
const STOCK: u32 = 3 * COLS as u32;
const TOP: u32 = STOCK + 6;
const BELOW_TOP: u32 = (1 << TOP) - 1;
const DRAW: u32 = 7;
const MATCH: [u32; 14] = neighbours(false);

#[derive(Clone, Copy)]
pub struct Pos {
    x: u32, // lengths | stock << 21 | foundation rank << 27
    odd: u32,
    even: u32,
}

/// A card with some it can't follow under it: which column, its place, and the supply it needs.
#[derive(Clone, Copy)]
struct Tight {
    col: u32,
    at: u32,
    odd: u32,
    even: u32,
}

pub struct Golf {
    rank: [u8; COLS << 3],
    bit: [u32; COLS << 3],
    entry: [u32; COLS << 3],
    drawn: [u8; 64],
    stock_odd: [u32; 64],
    stock_even: [u32; 64],
    stock: u32,
    most_odd: u32,
    most_even: u32,
    tight: Vec<Tight>,
    /// The ranks on top of the first three columns, the next two and the last two, by their lengths.
    tops: [u16; 512],
    tops_mid: [u16; 64],
    tops_last: [u16; 64],
}

impl Golf {
    pub const fn new() -> Self {
        Golf {
            rank: [0; COLS << 3],
            bit: [0; COLS << 3],
            entry: [0; COLS << 3],
            drawn: [0; 64],
            stock_odd: [0; 64],
            stock_even: [0; 64],
            stock: 0,
            most_odd: 0,
            most_even: 0,
            tight: Vec::new(),
            tops: [0; 512],
            tops_mid: [0; 64],
            tops_last: [0; 64],
        }
    }

    #[inline(always)]
    fn playable(&self, x: u32) -> bool {
        (at!(self.tops, x & 511) | at!(self.tops_mid, x >> 9 & 63) | at!(self.tops_last, x >> 15 & 63)) as u32 & at!(MATCH, x >> TOP) != 0
    }
}

impl Game for Golf {
    type Pos = Pos;
    const FORCES: bool = true;

    /// Nothing to play: draw.
    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        if (p.x >> STOCK) & 63 != 0 && !self.playable(p.x) { (DRAW | (p.x >> TOP) << 4) as i32 } else { -1 }
    }

    /// The foundation's rank, stock cards left, stock cards dealt out at the start and them, then per column its length and cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let (top, stock_left) = (next() as u32, next() as u32);
        self.stock = next() as u32;
        for i in 0..self.stock as usize {
            let r = rank(next()) as usize;
            self.drawn[i + 1] = r as u8;
            self.stock_odd[i + 1] = self.stock_odd[i] + ODD[r];
            self.stock_even[i + 1] = self.stock_even[i] + EVEN[r];
        }
        let mut p = Pos { x: stock_left << STOCK | top << TOP, odd: 0, even: 0 };
        let mut most = [0; 14];
        self.tight.clear();
        self.rank.fill(0);
        self.bit.fill(0);
        for c in 0..COLS {
            let len = next() as usize;
            p.x |= (len as u32) << (3 * c);
            for i in 0..len {
                let r = rank(next()) as usize;
                let k = c << 3 | (i + 1);
                self.rank[k] = r as u8;
                self.bit[k] = 1 << r;
                let run = (i > 0 && MATCH[r] & self.bit[k - 1] != 0) as usize;
                self.entry[k] = ((16 - 10 * run - (i + 1)) << 8 | c) as u32;
                p.odd += ODD[r];
                p.even += EVEN[r] + (1 << LEFT);
                let u = (1..=i).filter(|j| MATCH[r] & self.bit[c << 3 | j] != 0).count() as u32;
                if u > 0 {
                    most[r] = most[r].max(u + 1);
                    self.tight.push(Tight { col: 3 * c as u32, at: i as u32, odd: ODD[r] * (u + 1), even: EVEN[r] * (u + 1) });
                }
            }
        }
        let bit = &self.bit;
        let top = |c: usize, len: usize| bit[c << 3 | len & 7] as u16;
        for x in 0..64 {
            self.tops_mid[x] = top(3, x) | top(4, x >> 3);
            self.tops_last[x] = top(5, x) | top(6, x >> 3);
        }
        for x in 0..512 {
            self.tops[x] = top(0, x) | top(1, x >> 3) | top(2, x >> 6);
        }
        self.most_odd = (1..14).map(|r| ODD[r] * most[r]).sum();
        self.most_even = (1..14).map(|r| EVEN[r] * most[r]).sum();
        Some(p)
    }

    fn how(&self) -> How {
        How::Best(Weights::NONE)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let top = p.x >> TOP;
        let want = at!(MATCH, top);
        for c in 0..COLS as u32 {
            let i = c << 3 | (p.x >> (3 * c)) & 7;
            if at!(self.bit, i) & want != 0 {
                out.push(at!(self.entry, i));
            }
        }
        sort_all(out);
        for m in out.iter_mut() {
            *m = *m & 7 | top << 4;
        }
        if (p.x >> STOCK) & 63 != 0 {
            out.push(DRAW | top << 4);
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let c = m & 15;
        if c == DRAW {
            p.x = ((p.x & BELOW_TOP) - (1 << STOCK)) | (at!(self.drawn, (p.x >> STOCK) & 63) as u32) << TOP;
            return true;
        }
        let r = at!(self.rank, c << 3 | (p.x >> (3 * c)) & 7) as u32;
        p.x = ((p.x & BELOW_TOP) - (1 << (3 * c))) | r << TOP;
        p.odd -= at!(ODD, r);
        p.even -= at!(EVEN, r) + (1 << LEFT);
        true
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        let top = p.x >> TOP;
        let stock = (p.x >> STOCK) & 63;
        let even = p.even & COUNTS;
        let all_odd = p.odd + at!(self.stock_odd, stock) + at!(ODD, top);
        let all_even = even + at!(self.stock_even, stock) + at!(EVEN, top);
        let for_odd = all_even + (all_even << 4);
        let for_even = all_odd + (all_odd >> 4);
        if short(for_odd, p.odd) || short(for_even, even) {
            return true;
        }
        if no_start(p.odd, even, all_odd - p.odd, all_even - even) || short_group(p.odd, all_even, 0) || short_group(even, all_odd >> 4, (all_odd & 15) as i32) {
            return true;
        }
        if !short(for_odd, self.most_odd) && !short(for_even, self.most_even) {
            return false;
        }
        self.tight.iter().any(|t| (p.x >> t.col) & 7 > t.at && (short(for_odd, t.odd) || short(for_even, t.even)))
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.x & LENGTHS == 0
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        3 * (p.even >> LEFT) as i32 + 5 * (self.stock - ((p.x >> STOCK) & 63)) as i32
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash1(p.x as u64)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.x == b.x
    }
}
