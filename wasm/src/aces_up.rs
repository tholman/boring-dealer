// Aces Up, as ../../src/games/aces-up/bits.ts plays it: a column is a set of
// cards, numbered as they are dealt. All 52 fit one 64-bit word here.

use alloc::{vec, vec::Vec};
use crate::bits::hash1;
use crate::search::{sort_moves, Game, MOVE, RATE};

const COLS: usize = 4;
const NONE: u32 = 52; // no card: neither above nor below any

const DISCARD: u32 = 0;
const RELOCATE: u32 = 1;
const DEAL: u32 = 2;
const IDENTITY: u32 = 0b11100100;

#[derive(Clone, Copy)]
pub struct Pos {
    col: [u64; COLS],
    stock: u32,
}

pub struct AcesUp {
    greedy: bool,
    /// The deals' moves, by k << 8 | two bits a column (0, 1 or 2 for more cards).
    deals: Vec<Vec<u32>>,
    /// Where the last empty column is about to be filled: the other arrangements first, as to << 5 | perm << 8.
    relocations: Vec<Vec<u32>>,
    lower: [u64; 53],
    higher: [u64; 53],
    cards: u32,
    aces: u64,
}

/// Every order of the free slots' contents, as perms, with what `see` makes of each.
fn arrange(depth: &[u32; COLS], alike: bool, see: &mut impl FnMut(u32, &[usize])) {
    fn place(slots: &[usize], depth: &[u32; COLS], alike: bool, perm: u32, got: &mut Vec<usize>, see: &mut impl FnMut(u32, &[usize])) {
        if got.len() == slots.len() {
            return see(perm, got);
        }
        let p = slots[got.len()];
        for &c in slots {
            // Empties are alike: keep their order.
            if got.contains(&c) || alike && depth[c] == 0 && got.iter().any(|&x| depth[x] == 0 && x > c) {
                continue;
            }
            got.push(c);
            place(slots, depth, alike, perm & !(3 << (2 * p)) | (c as u32) << (2 * p), got, see);
            got.pop();
        }
    }
    let slots: Vec<usize> = (0..COLS).filter(|&c| depth[c] < 2).collect();
    place(&slots, depth, alike, IDENTITY, &mut Vec::new(), see);
}

fn depths(i: usize) -> [u32; COLS] {
    core::array::from_fn(|c| (i >> (2 * c) & 3) as u32)
}

fn deals_for(i: usize) -> Vec<u32> {
    let (k, depth) = (i >> 8, depths(i));
    if k == 0 || depth.contains(&3) {
        return Vec::new();
    }
    let slots: Vec<usize> = (0..COLS).filter(|&c| depth[c] < 2).collect();
    if slots.len() < 2 || !depth.contains(&0) {
        return vec![DEAL | IDENTITY << 8];
    }
    let mut out: Vec<u32> = Vec::new();
    arrange(&depth, true, &mut |perm, got| {
        let on_empty = got.iter().zip(&slots).filter(|(&c, &p)| depth[c] == 0 && p < k).count();
        out.push((8 - on_empty as u32) << RATE | DEAL | perm << 8);
    });
    sort_moves(&mut out);
    out.iter_mut().for_each(|m| *m &= MOVE);
    out
}

fn relocations_for(i: usize) -> Vec<u32> {
    let depth = depths(i);
    if depth.contains(&3) || depth.iter().filter(|&&d| d == 0).count() != 1 {
        return Vec::new();
    }
    let slots: Vec<usize> = (0..COLS).filter(|&c| depth[c] < 2).collect();
    let mut out = Vec::new();
    arrange(&depth, false, &mut |perm, got| {
        let to = got.iter().zip(&slots).find(|(&c, _)| depth[c] == 0).map_or(0, |(_, &p)| p as u32);
        out.push(to << 5 | perm << 8);
    });
    out.remove(0); // the first is as it stands
    out
}

#[inline(always)]
const fn top(x: u64) -> u32 {
    if x == 0 { NONE } else { 63 - x.leading_zeros() }
}
/// A column of one card or none.
#[inline(always)]
const fn free(x: u64) -> bool {
    x & x.wrapping_sub(1) == 0
}

/// When a column is empty, those of one or none may trade places at the next deal: in order, they are one position.
#[inline(always)]
fn canonical(p: &Pos) -> [u64; COLS] {
    let mut v = p.col;
    if v.contains(&0) {
        for a in 1..COLS {
            if !free(v[a]) {
                continue;
            }
            let mut hole = a;
            for b in (0..a).rev() {
                if !free(v[b]) {
                    continue;
                }
                if v[b] <= v[hole] {
                    break;
                }
                v.swap(b, hole);
                hole = b;
            }
        }
    }
    v
}

impl AcesUp {
    pub const fn new() -> Self {
        AcesUp { greedy: true, deals: Vec::new(), relocations: Vec::new(), lower: [0; 53], higher: [0; 53], cards: 0, aces: 0 }
    }

    #[inline(always)]
    fn beaten(&self, tops: u64, t: u32) -> bool {
        tops & at!(self.higher, t) != 0
    }
}

#[inline(always)]
fn tops(p: &Pos) -> ([u32; COLS], u64) {
    let at = p.col.map(top);
    (at, at.iter().fold(0, |x, &t| x | 1 << t) & !(1 << NONE))
}

/// Column c takes what column (perm >> 2c) & 3 held.
#[inline(always)]
fn rearrange(p: &mut Pos, perm: u32) {
    if perm != IDENTITY {
        let was = p.col;
        for c in 0..COLS {
            p.col[c] = was[(perm >> (2 * c) & 3) as usize];
        }
    }
}

impl Game for AcesUp {
    type Pos = Pos;
    const FORCES: bool = true;

    /// Greedy or not, then per column its length and cards, then the stock's length and cards in dealing order.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        if self.deals.is_empty() {
            self.deals = (0..5 << 8).map(deals_for).collect();
            self.relocations = (0..256).map(relocations_for).collect();
        }
        self.greedy = next() == 1;
        let mut p = Pos { col: [0; COLS], stock: 0 };
        let mut order: Vec<u32> = Vec::new();
        for c in 0..COLS {
            for _ in 0..next() {
                p.col[c] |= 1 << order.len();
                order.push(next() as u32);
            }
        }
        p.stock = next() as u32;
        order.extend((0..p.stock).map(|_| next() as u32));
        self.cards = order.len() as u32;
        self.aces = 0;
        self.lower.fill(0);
        self.higher.fill(0);
        for (i, card) in order.iter().enumerate() {
            let value = (card + 12) % 13; // aces high
            for (j, other) in order.iter().enumerate() {
                if other / 13 != card / 13 || i == j {
                    continue;
                }
                *(if (other + 12) % 13 < value { &mut self.lower[i] } else { &mut self.higher[i] }) |= 1 << j;
            }
            if value == 12 {
                self.aces |= 1 << i;
            }
        }
        Some(p)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let (at, set) = tops(p);
        let mut depths = 0;
        let mut empty = COLS;
        for c in (0..COLS).rev() {
            if !free(p.col[c]) {
                depths |= 2 << (2 * c);
            } else if p.col[c] != 0 {
                depths |= 1 << (2 * c);
            } else {
                empty = c;
            }
        }
        for c in 0..COLS {
            if self.beaten(set, at[c]) {
                out.push(DISCARD | (c as u32) << 2);
            }
        }
        if empty < COLS {
            let last = if self.greedy && p.stock != 0 { COLS - 1 } else { empty };
            for c in 0..COLS {
                if depths & 2 << (2 * c) == 0 {
                    continue;
                }
                for to in empty..=last {
                    if p.col[to] == 0 {
                        out.push(RELOCATE | (c as u32) << 2 | (to as u32) << 5 | IDENTITY << 8);
                    }
                }
            }
            if !self.greedy {
                for c in 0..COLS {
                    if depths & 2 << (2 * c) != 0 {
                        out.extend(self.relocations[depths].iter().map(|x| RELOCATE | (c as u32) << 2 | x));
                    }
                }
            }
        }
        if self.greedy {
            if p.stock != 0 {
                out.push(DEAL | IDENTITY << 8);
            }
            return;
        }
        out.extend_from_slice(&self.deals[(p.stock.min(COLS as u32) as usize) << 8 | depths]);
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        if m & 3 != DISCARD {
            rearrange(p, m >> 8);
        }
        if m & 3 == DEAL {
            let k = p.stock.min(COLS as u32);
            for c in 0..k {
                p.col[c as usize] |= 1 << (self.cards - p.stock + c);
            }
            p.stock -= k;
            return true;
        }
        let a = (m >> 2 & 3) as usize;
        let bit = 1u64 << top(p.col[a]);
        p.col[a] ^= bit;
        if m & 3 == RELOCATE {
            p.col[(m >> 5 & 3) as usize] = bit;
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let (at, set) = tops(p);
        let any = self.greedy || p.stock == 0;
        for c in 0..COLS {
            let t = at[c];
            if !self.beaten(set, t) {
                continue;
            }
            // Or every lower card of its suit is gone: not on the table, nor still to come.
            let around = p.col[0] | p.col[1] | p.col[2] | p.col[3] | !0 << (self.cards - p.stock);
            if any || around & self.lower[t as usize] == 0 {
                return (DISCARD | (c as u32) << 2) as i32;
            }
        }
        -1
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.stock == 0 && p.col[0] | p.col[1] | p.col[2] | p.col[3] == self.aces
    }

    /// isStuck in rules.ts: `all` is what a column was ever dealt, `kept` what can't be discarded.
    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        if self.greedy || p.col.contains(&0) {
            return false;
        }
        let (mut all, mut kept, mut tops) = (p.col, p.col, p.col.map(top));
        // What a column can show: all from its highest card left on.
        let mut show = tops.map(|t| 1u64 << t);
        let mut next = self.cards - p.stock;
        // Spelled out for each column, so that all of it stays in registers.
        macro_rules! column {
            ($c:literal, $a:literal, $b:literal, $d:literal, $more:ident) => {
                let others = show[$a] | show[$b] | show[$d];
                if self.beaten(others, tops[$c]) {
                    $more = true;
                    loop {
                        kept[$c] ^= 1 << tops[$c];
                        if kept[$c] == 0 {
                            return false;
                        }
                        tops[$c] = top(kept[$c]);
                        if !self.beaten(others, tops[$c]) {
                            break;
                        }
                    }
                    show[$c] = all[$c] & !0 << tops[$c];
                }
            };
        }
        loop {
            loop {
                let mut more = false;
                column!(0, 1, 2, 3, more);
                column!(1, 0, 2, 3, more);
                column!(2, 0, 1, 3, more);
                column!(3, 0, 1, 2, more);
                if !more {
                    break;
                }
            }
            if next == self.cards {
                return kept[0] | kept[1] | kept[2] | kept[3] != self.aces;
            }
            macro_rules! deal {
                ($($c:literal)*) => {$(
                    if next < self.cards {
                        tops[$c] = next;
                        show[$c] = 1 << next;
                        all[$c] |= show[$c];
                        kept[$c] |= show[$c];
                        next += 1;
                    }
                )*};
            }
            deal!(0 1 2 3);
        }
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        // The same cards are on the table, mostly: it is their places that differ.
        let v = if self.greedy { p.col } else { canonical(p) };
        let x = v[0].wrapping_mul(0xbf58476d1ce4e5b9) ^ v[1].wrapping_mul(0x94d049bb133111eb).rotate_left(17);
        let y = v[2].wrapping_mul(0xd6e8feb86659fd93).rotate_left(31) ^ v[3].wrapping_mul(0xa0761d6478bd642f).rotate_left(47);
        let z = x ^ y ^ p.stock as u64;
        hash1(z ^ z >> 29)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.stock == b.stock && (a.col == b.col || !self.greedy && canonical(a) == canonical(b))
    }
}
