// Black Hole, as ../../src/games/black-hole/bits.ts plays it: the position is
// explained there, and dead() at SIGN there.

use alloc::vec::Vec;
use crate::bits::{hash3, neighbours, rank};
use crate::search::{Game, How, Weights};

const FANS: usize = 17;
const LONE: u32 = FANS as u32 - 1;
const HOLE: u32 = 60;
const MATCH: [u32; 14] = neighbours(true);
/// The high bit of each fan of 2 or 3.
const TALL: u64 = 0x2_aaaa_aaaa;

const SIGN: [u32; 13] = {
    let mut out = [0; 13];
    let mut j = 0;
    while j < 13 {
        let mut z = 0;
        while z < 13 {
            if (z + 26 - j) % 13 & 1 == 1 {
                out[j] |= 1 << z;
            }
            z += 1;
        }
        j += 1;
    }
    out
};

#[derive(Clone, Copy)]
pub struct Pos {
    fans: u64, // 2 bits a fan: 3, 2, or 0 for a lone card or none
    lone: u64, // 3 bits a rank | the rank in the hole << 60
    left: u64, // 4 bits a rank
}

pub struct BlackHole {
    top: [u8; FANS << 2],
    bottom: [u32; FANS],
}

impl BlackHole {
    pub const fn new() -> Self {
        BlackHole { top: [0; FANS << 2], bottom: [0; FANS] }
    }
}

#[inline(always)]
const fn one(r: u32, bits: u32) -> u64 {
    1 << (bits * (r - 1))
}

impl Game for BlackHole {
    type Pos = Pos;
    const NEWEST: bool = true;

    /// The hole's rank, then per fan its length and cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let mut p = Pos { fans: 0, lone: (next() as u64) << HOLE, left: 0 };
        for c in 0..FANS {
            let len = next() as usize;
            if len > 3 {
                return None;
            }
            self.bottom[c] = 0;
            for i in 0..len {
                let r = rank(next());
                self.top[c << 2 | (i + 1)] = r as u8;
                p.left += one(r, 4);
                if i == 0 {
                    self.bottom[c] = 1 << (r - 1);
                }
                if len == 1 {
                    p.lone += one(r, 3);
                }
            }
            if len > 1 {
                p.fans |= (len as u64) << (2 * c);
            }
        }
        Some(p)
    }

    fn how(&self) -> How {
        How::Best(Weights::NONE)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let hole = (p.lone >> HOLE) as u32;
        let want = at!(MATCH, hole);
        let mut offered = 0;
        let three = p.fans & p.fans << 1 & TALL;
        for (mut set, size) in [(three, 3), (p.fans & TALL & !three, 2)] {
            while set != 0 {
                let c = set.trailing_zeros() >> 1;
                set &= set - 1;
                let r = 1 << at!(self.top, c << 2 | size);
                if want & r != 0 {
                    offered |= r;
                    out.push(c);
                }
            }
        }
        for r in [if hole == 13 { 1 } else { hole + 1 }, if hole == 1 { 13 } else { hole - 1 }] {
            if offered >> r & 1 == 0 && p.lone >> (3 * (r - 1)) & 7 != 0 {
                out.push(LONE + r);
            }
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let r;
        if m >= FANS as u32 {
            r = m - LONE;
            p.lone -= one(r, 3);
        } else {
            let size = (p.fans >> (2 * m) & 3) as u32;
            r = at!(self.top, m << 2 | size) as u32;
            if size == 3 {
                p.fans -= 1 << (2 * m);
            } else {
                p.fans -= 2 << (2 * m);
                p.lone += one(at!(self.top, m << 2 | 1) as u32, 3);
            }
        }
        p.left -= one(r, 4);
        p.lone = p.lone << 4 >> 4 | (r as u64) << HOLE;
        true
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        const EVERY: u32 = 0x1fff;
        const ODD: u64 = 0xf_0f0f_0f0f_0f0f; // ranks 1, 3 .. 13: a byte each
        const SUM: u64 = 0x0101_0101_0101_0101;
        if p.left == 0 {
            return false;
        }
        let from = (p.lone >> HOLE) as u32 - 1;
        let odd = (p.left & ODD).wrapping_mul(SUM) >> 56;
        let even = (p.left >> 4 & ODD).wrapping_mul(SUM) >> 56;
        let mut steps = odd as i32 - even as i32;
        let mut need = EVERY;
        for j in 0..13 {
            if j > 0 {
                steps = 2 * (p.left >> (4 * (j - 1)) & 15) as i32 - steps;
            }
            let sign = at!(SIGN, j);
            let twice = 2 * steps + 1 - 2 * (sign >> from & 1) as i32;
            if twice < -1 {
                return true;
            }
            if twice == -1 {
                need &= sign;
            }
        }
        if need == EVERY {
            return false;
        }
        let mut set = p.fans & TALL;
        while set != 0 {
            if at!(self.bottom, set.trailing_zeros() >> 1) & need != 0 {
                return false;
            }
            set &= set - 1;
        }
        !(0..13).any(|i| need >> i & 1 != 0 && p.lone >> (3 * i) & 7 != 0)
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.left == 0
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        // Each rank's cards less the next one's, plus 8: no nibble borrows.
        const EIGHTS: u64 = 0x8_8888_8888_8888;
        let next = p.left >> 4 | (p.left & 15) << 48;
        let d = (p.left | EIGHTS) - next;
        let mut uneven = 0;
        for i in 0..13 {
            uneven += ((d >> (4 * i) & 15) as i32 - 8).abs();
        }
        let three = (p.fans & p.fans << 1 & TALL).count_ones() as i32;
        8 * uneven + 2 * three + (p.fans & TALL).count_ones() as i32
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.fans, p.lone, 0)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.fans == b.fans && a.lone == b.lone
    }
}
