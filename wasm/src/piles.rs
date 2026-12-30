// Columns as numbers, for the two-deck games: each different column a search
// meets is stored once, so a position is ten 16-bit numbers. Their order is no
// matter: a position's hash is the sum of its columns' own random bits.

use alloc::{vec, vec::Vec};

/// splitmix64: a pile's random bits, from its number.
pub fn mix(x: u64) -> u64 {
    let x = x.wrapping_mul(0x9e3779b97f4a7c15);
    let x = (x ^ x >> 30).wrapping_mul(0xbf58476d1ce4e5b9);
    let x = (x ^ x >> 27).wrapping_mul(0x94d049bb133111eb);
    x ^ x >> 31
}

/// Where to look first for a pile: a card's code on the pile under it.
#[inline(always)]
pub fn slot(under: u32, code: u32) -> usize {
    let h = (under ^ (code << 20)).wrapping_mul(0x5bd1e995) ^ code.wrapping_mul(0x9e3779b1);
    (h ^ (h >> 15)) as usize
}

/// Ten columns, lowest first.
#[inline(never)]
pub fn sorted(col: &[u16; 10]) -> [u16; 10] {
    let mut v = *col;
    macro_rules! order { ($($i:literal $j:literal),*) => { $( {
        let (x, y) = (v[$i], v[$j]);
        v[$i] = if y < x { y } else { x };
        v[$j] = if y < x { x } else { y };
    } )* } }
    order!(0 8, 1 9, 2 7, 3 5, 4 6, 0 2, 1 4, 5 8, 7 9, 0 3, 2 4, 5 7, 6 9, 0 1, 3 6, 8 9, 1 5, 2 3, 4 8, 6 7, 1 2, 3 5, 4 6, 7 8, 2 3, 4 5, 6 7, 3 4, 5 6);
    v
}

/// A dictionary of piles: the pile it lies on, a code for what is on top, and
/// whatever else is known of it. The same two always give the same number,
/// counting up from the empty pile, 0.
pub struct Piles<F> {
    pub all: Vec<Pile<F>>,
    slots: Vec<u32>,
}
#[derive(Clone, Copy)]
pub struct Pile<F> {
    pub under: u32,
    pub code: u32,
    pub facts: F,
}

impl<F: Copy> Piles<F> {
    pub const fn new() -> Self {
        Piles { all: Vec::new(), slots: Vec::new() }
    }

    pub fn clear(&mut self, empty: F) {
        if self.slots.is_empty() || self.slots.len() > 1 << 15 {
            self.slots = vec![0; 1 << 13];
        } else {
            self.slots.fill(0);
        }
        self.all.clear();
        self.all.push(Pile { under: 0, code: 0, facts: empty });
    }

    #[inline(always)]
    pub fn get(&self, id: u32) -> &Pile<F> {
        debug_assert!((id as usize) < self.all.len());
        unsafe { self.all.get_unchecked(id as usize) }
    }

    /// The number of the pile `code` on `under`; a new one is described first.
    #[inline(always)]
    pub fn find(&mut self, under: u32, code: u32, describe: impl FnOnce(u32, &Pile<F>) -> F) -> u32 {
        let mask = self.slots.len() - 1;
        let mut s = slot(under, code) & mask;
        loop {
            let x = at!(self.slots, s);
            if x == 0 {
                break;
            }
            let pile = self.get(x);
            if pile.under == under && pile.code == code {
                return x;
            }
            s = (s + 1) & mask;
        }
        let id = self.all.len() as u32;
        let facts = describe(id, self.get(under));
        self.add(s, Pile { under, code, facts });
        id
    }

    #[cold]
    #[inline(never)]
    fn add(&mut self, s: usize, pile: Pile<F>) {
        self.slots[s] = self.all.len() as u32;
        self.all.push(pile);
        if self.all.len() * 2 <= self.slots.len() {
            return;
        }
        let n = self.slots.len() * 2;
        self.slots = vec![0; n];
        for x in 1..self.all.len() {
            let mut s = slot(self.all[x].under, self.all[x].code) & (n - 1);
            while self.slots[s] != 0 {
                s = (s + 1) & (n - 1);
            }
            self.slots[s] = x as u32;
        }
    }
}
