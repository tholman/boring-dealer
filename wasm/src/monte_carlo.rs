// Monte Carlo, as ../../src/games/monte-carlo/bits.ts plays it: what a
// position says is explained there.
//
// One thing more is kept, which follows from the rest: the grid's ranks, as four
// planes, one for each bit of a rank. Shifting them by one place, or by a row,
// lines every card up with a neighbour, so a few XORs compare all 72 pairs at once.

use alloc::vec::Vec;
use crate::bits::{hash3, nth};
use crate::search::{Game, How, Weights};

const CELLS: usize = 25;
const ALL: u32 = (1 << CELLS) - 1;
const CLOSE: u32 = 1023;
/// From a place to each that touches it and comes after it.
const STEPS: [u32; 4] = [1, 4, 5, 6];
const NOT_LEFT: u32 = 0b11110_11110_11110_11110_11110;
const NOT_RIGHT: u32 = 0b01111_01111_01111_01111_01111;

#[derive(Clone, Copy)]
pub struct Pos {
    left: u64,       // cards, in the order they were dealt in
    full: u32,       // places of the grid
    any: u32,        // 1: pairs may start after a hole (any in rules.ts)
    rank: [u32; 4],  // the planes; nothing sure about the holes
}

pub struct MonteCarlo {
    weights: Weights,
    w: [i32; 3], // MonteCarloScore in rules.ts: left, pair, hole
    rank: [u32; 64],
}

/// The places full once the cards have closed up.
#[inline(always)]
fn closed(left: u64) -> u32 {
    let n = left.count_ones();
    if n < CELLS as u32 { (1 << n) - 1 } else { ALL }
}

/// For each step, the first places of the pairs that touch.
#[inline(always)]
fn pairs(p: &Pos) -> [u32; 4] {
    let [a, b, c, d] = p.rank;
    let mut out = [0; 4];
    for (i, from) in [NOT_RIGHT, NOT_LEFT, ALL, NOT_RIGHT].into_iter().enumerate() {
        let s = STEPS[i];
        let unlike = (a ^ a >> s) | (b ^ b >> s) | (c ^ c >> s) | (d ^ d >> s);
        out[i] = p.full & p.full >> s & from & !unlike;
    }
    out
}

/// The card at a place: as many cards are left before it as places are full.
#[inline(always)]
fn card(p: &Pos, place: u32) -> u64 {
    1 << nth(p.left, (p.full & ((1 << place) - 1)).count_ones())
}

impl MonteCarlo {
    pub const fn new() -> Self {
        MonteCarlo { weights: Weights::NONE, w: [0; 3], rank: [0; 64] }
    }

    /// Lays the cards left on the full places, as planes.
    #[inline(never)]
    fn lay(&self, p: &mut Pos) {
        let mut planes = [0u32; 4];
        let (mut x, mut cards) = (p.full, p.left);
        while x != 0 {
            let r = at!(self.rank, cards.trailing_zeros() & 63);
            let place = x.trailing_zeros();
            for (i, plane) in planes.iter_mut().enumerate() {
                *plane |= (r >> i & 1) << place;
            }
            x &= x - 1;
            cards &= cards.wrapping_sub(1);
        }
        p.rank = planes;
    }
}

impl Game for MonteCarlo {
    type Pos = Pos;

    /// The weights' eight, the score's three, the full places, any, how many cards are left and their ranks in order.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.weights = Weights::read(&mut next);
        self.w = [next(), next(), next()];
        let full = next() as u32;
        let any = next() as u32;
        let n = next() as usize;
        for i in 0..n {
            self.rank[i & 63] = next() as u32;
        }
        let mut p = Pos { left: (1 << n) - 1, full, any, rank: [0; 4] };
        self.lay(&mut p);
        Some(p)
    }

    fn how(&self) -> How {
        if self.weights.beam > 0 { How::Beam(self.weights) } else { How::Best(self.weights) }
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let pairs = pairs(p);
        // The places before the first hole.
        let first = if p.any != 0 { p.full } else { p.full & !(p.full + 1) };
        let mut x = first & (pairs[0] | pairs[1] | pairs[2] | pairs[3]);
        while x != 0 {
            let a = x.trailing_zeros();
            for i in 0..4 {
                if at!(pairs, i) >> a & 1 != 0 {
                    out.push(a | (a + STEPS[i]) << 5);
                }
            }
            x &= x - 1;
        }
        if p.full != closed(p.left) {
            out.push(CLOSE);
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        if m == CLOSE {
            p.full = closed(p.left);
            p.any = 0;
            self.lay(p);
            return true;
        }
        let (a, b) = (m & 31, m >> 5 & 31);
        p.left ^= card(p, a) | card(p, b);
        p.full ^= 1 << a | 1 << b;
        true
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.left == 0
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let pairs: u32 = pairs(p).iter().map(|x| x.count_ones()).sum();
        self.w[0] * p.left.count_ones() as i32 - self.w[1] * pairs as i32 + self.w[2] * (CELLS as i32 - p.full.count_ones() as i32)
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.left, (p.full | p.any << 31) as u64, 0)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.left == b.left && a.full == b.full && a.any == b.any
    }
}
