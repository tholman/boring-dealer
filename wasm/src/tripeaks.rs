// TriPeaks, as ../../src/games/tripeaks/bits.ts plays it: the words are explained there.

use alloc::vec::Vec;
use crate::bits::{hash1, neighbours, rank, short, COUNTS, EVEN, LEFT, ODD};
use crate::search::{sort_all, Game, How, Weights};

const PEAK: usize = 28;
const DRAW: u32 = 28;
const FREES: u32 = 10 << 8;
const MATCH: [u32; 14] = neighbours(true);

/// The two cards below each card, and the two each helps to cover, as masks of
/// what must be gone to free those. All ones where there is none.
const COVERS: [u32; PEAK] = covers();
const PARENTS: [[u32; 2]; PEAK] = parents();

const fn covers() -> [u32; PEAK] {
    let mut out = [0; PEAK];
    let mut i = 0;
    while i < 18 {
        // Peak rows of 1, 2 and 3 cards a peak, then the shared ten.
        out[i] = match i {
            0..=2 => 3 << (3 + 2 * i),
            3..=8 => 3 << (9 + (i - 3) + (i - 3) / 2),
            _ => 3 << (18 + (i - 9)),
        };
        i += 1;
    }
    out
}
const fn parents() -> [[u32; 2]; PEAK] {
    let mut out = [[!0; 2]; PEAK];
    let mut j = 0;
    while j < PEAK {
        let mut i = 0;
        while i < PEAK {
            if COVERS[j] >> i & 1 != 0 {
                let second = (out[i][0] != !0) as usize;
                out[i][second] = COVERS[j];
            }
            i += 1;
        }
        j += 1;
    }
    out
}

#[derive(Clone, Copy)]
pub struct Pos {
    left: u32,
    x: u32, // stock cards left | waste rank << 6
    odd: u32,
    even: u32,
}

pub struct TriPeaks {
    rank: [u8; PEAK],
    fits: [u32; 14],
    drawn: [u8; 64],
    stock_odd: [u32; 64],
    stock_even: [u32; 64],
    stock: u32,
}

impl TriPeaks {
    pub const fn new() -> Self {
        TriPeaks { rank: [0; PEAK], fits: [0; 14], drawn: [0; 64], stock_odd: [0; 64], stock_even: [0; 64], stock: 0 }
    }
}

impl Game for TriPeaks {
    type Pos = Pos;

    /// The waste's rank, stock cards left, stock cards at the start and them, then the peaks, -1 where a card is gone.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let (waste, stock_left) = (next() as u32, next() as u32);
        self.stock = next() as u32;
        for i in 0..self.stock as usize {
            let r = rank(next()) as usize;
            self.drawn[i + 1] = r as u8;
            self.stock_odd[i + 1] = self.stock_odd[i] + ODD[r];
            self.stock_even[i + 1] = self.stock_even[i] + EVEN[r];
        }
        let mut p = Pos { left: 0, x: stock_left | waste << 6, odd: 0, even: 0 };
        self.fits.fill(0);
        for i in 0..PEAK {
            let card = next();
            if card < 0 {
                continue;
            }
            let r = rank(card) as usize;
            self.rank[i] = r as u8;
            p.left |= 1 << i;
            p.odd += ODD[r];
            p.even += EVEN[r] + (1 << LEFT);
            for w in 1..14 {
                if MATCH[w] >> r & 1 != 0 {
                    self.fits[w] |= 1 << i;
                }
            }
        }
        Some(p)
    }

    fn how(&self) -> How {
        How::Best(Weights::NONE)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let waste = p.x >> 6;
        let mut f = p.left & at!(self.fits, waste);
        while f != 0 {
            let i = f.trailing_zeros();
            f &= f - 1;
            if p.left & at!(COVERS, i) != 0 {
                continue;
            }
            let after = p.left ^ 1 << i;
            let row = (i >= 3) as u32 + (i >= 9) as u32 + (i >= 18) as u32;
            let [a, b] = at!(PARENTS, i);
            out.push(((20 + row) << 8 | i) - FREES * ((after & a == 0) as u32 + (after & b == 0) as u32));
        }
        sort_all(out);
        for m in out.iter_mut() {
            *m = *m & 31 | waste << 8;
        }
        if p.x & 63 != 0 {
            out.push(DRAW | waste << 8);
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let i = m & 255;
        let stock = p.x & 63;
        if i == DRAW {
            p.x = (stock - 1) | (at!(self.drawn, stock) as u32) << 6;
            return true;
        }
        let r = at!(self.rank, i) as u32;
        p.left ^= 1 << i;
        p.x = stock | r << 6;
        p.odd -= at!(ODD, r);
        p.even -= at!(EVEN, r) + (1 << LEFT);
        true
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        let (stock, waste) = (p.x & 63, p.x >> 6);
        let even = p.even & COUNTS;
        let all_odd = p.odd + at!(self.stock_odd, stock) + at!(ODD, waste);
        let all_even = even + at!(self.stock_even, stock) + at!(EVEN, waste);
        // King and Ace are neighbours, and both in the odd word: its two ends.
        short(all_even + (all_even << 4) + (all_odd >> 24) + ((all_odd & 15) << 24), p.odd) || short(all_odd + (all_odd >> 4), even)
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.left == 0
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        ((p.even >> LEFT) + self.stock - (p.x & 63) + 5 * (p.left & 7).count_ones()) as i32
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash1(p.left as u64 | (p.x as u64) << 32)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.left == b.left && a.x == b.x
    }
}
