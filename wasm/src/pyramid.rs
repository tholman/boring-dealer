// Pyramid, as ../../src/games/pyramid/bits.ts plays it: the masks are explained there.

use alloc::vec::Vec;
use crate::bits::{hash1, rank};
use crate::search::{Game, How, Weights};

const N: usize = 28;
const STOCK: usize = 24;
const PAIRS: usize = 6;
const KING: usize = 13;
const SIGN: u32 = 1 << 31;
const KINGLY: u64 = 1 << 63; // no partner needed

const DRAW: u32 = 0;
const PP: u32 = 1;
const PW: u32 = 2;
const KP: u32 = 3;
const KW: u32 = 4;
const fn mv(kind: u32, a: u32, b: u32) -> u32 {
    kind | a << 4 | b << 9
}

#[derive(Clone, Copy)]
pub struct Pos {
    left: u32,
    waste: u32,
    counts: u32, // stock cards dealt | per pair of ranks, how many of its lower rank are in play
    sorted: u32, // left again, sorted by pair of ranks
}

pub struct Pyramid {
    rank: [u8; N],
    slots_of: [u32; 14],
    sorted_bit: [u32; N],
    stock_rank: [u8; STOCK],
    stock_of: [u32; 14],
    partners: [u32; STOCK + 1],
    // For locked(), on a 7 by 7 grid: a card's partners among the slots, less those it can't go with;
    // those of each stock card, or KINGLY; and of all the stock cards still to come.
    frees: [u64; 49],
    mates: [u64; STOCK + 1],
    coming: [u64; 32],
    total: u32,
    dealt: u32,
    left: u32,
    weights: Weights,
    shift: [u32; PAIRS],
    size: [u32; PAIRS],
    need: [u8; PAIRS << 8],
    held: [[u64; 64]; 4],
}

/// An 8 for each rank but the King, in what dead() counts.
const EIGHTS: u64 = 0x8888_8888_8888;

/// Slots with a card on them: slot i of row r (from 0) lies under i + r + 1 and i + r + 2.
#[inline(always)]
const fn covered(x: u32) -> u32 {
    let (b, c, d, e, f) = (x >> 2, x >> 3, x >> 4, x >> 5, x >> 6);
    (x >> 1 | b) & 0x1 | (b | c) & 0x6 | (c | d) & 0x38 | (d | e) & 0x3c0 | (e | f) & 0x7c00 | (f | x >> 7) & 0x1f8000
}
/// The slots with each row on seven bits of its own, so all of them shift alike.
#[inline(always)]
const fn grid(x: u32) -> u64 {
    let x = x as u64;
    x & 1 | (x & 0x6) << 6 | (x & 0x38) << 11 | (x & 0x3c0) << 15 | (x & 0x7c00) << 18 | (x & 0x1f8000) << 20 | (x & 0xfe00000) << 21
}
/// The highest bit set. x must not be 0.
#[inline(always)]
const fn high_bit(x: u32) -> u32 {
    31 - x.leading_zeros()
}

/// The slots that can't be exposed at the same time as slot i: all it covers, and all that cover it.
const RELATED: [u32; N] = {
    let mut out = [0; N];
    let mut i = 0;
    while i < N {
        let mut over = covered(1 << i);
        while over | covered(over) != over {
            over |= covered(over);
        }
        out[i] |= over;
        let mut j = 0;
        while j < N {
            out[j] |= (over >> j & 1) << i;
            j += 1;
        }
        i += 1;
    }
    out
};

impl Pyramid {
    pub const fn new() -> Self {
        Pyramid {
            rank: [0; N],
            slots_of: [0; 14],
            sorted_bit: [0; N],
            stock_rank: [0; STOCK],
            stock_of: [0; 14],
            partners: [0; STOCK + 1],
            frees: [0; 49],
            mates: [0; STOCK + 1],
            coming: [0; 32],
            total: 0,
            dealt: 0,
            left: 0,
            weights: Weights::NONE,
            shift: [0; PAIRS],
            size: [0; PAIRS],
            need: [0; PAIRS << 8],
            held: [[0; 64]; 4],
        }
    }

    /// Stock card i goes to the waste.
    #[inline(always)]
    fn drop(&self, left: u32, waste: u32, i: u32) -> u32 {
        if (left | SIGN) & at!(self.partners, i) != 0 { waste | 1 << i } else { 0 }
    }

    /// Pyramid card i goes.
    #[inline(always)]
    fn take(&self, p: &mut Pos, i: u32) {
        p.left ^= 1 << i;
        let r = at!(self.rank, i) as usize;
        p.sorted ^= at!(self.sorted_bit, i);
        if r != KING && p.left & at!(self.slots_of, r) == 0 {
            // The waste cards that wanted it are stuck, and all under them.
            let stuck = p.waste & at!(self.stock_of, KING - r);
            if stuck != 0 {
                p.waste &= !(u32::MAX >> stuck.leading_zeros());
            }
        }
    }

    #[inline(always)]
    fn paired(&self, p: &mut Pos, i: u32) {
        let r = at!(self.rank, i) as u32;
        p.counts -= 1 << (4 + 4 * r.min(KING as u32 - r));
    }

    #[inline(always)]
    fn top(&self, p: &Pos) -> usize {
        if p.waste == 0 { 0 } else { at!(self.stock_rank, high_bit(p.waste)) as usize }
    }

    #[inline(always)]
    fn locked(&self, p: &Pos) -> bool {
        let mut mates = at!(self.coming, p.counts & 31);
        let (mut left, mut waste, mut seen) = (grid(p.left), p.waste, KINGLY);
        loop {
            let mut open = left & !(left >> 7 | left >> 8) & !seen; // not covered
            if open == 0 {
                return left != 0;
            }
            seen |= open;
            while open != 0 {
                mates |= at!(self.frees, open.trailing_zeros());
                open &= open - 1;
            }
            while waste != 0 {
                let top = high_bit(waste);
                let its = at!(self.mates, top);
                mates |= its;
                if its & seen == 0 {
                    break;
                }
                waste ^= 1 << top;
            }
            left &= !(seen & mates);
            if left == 0 {
                return false;
            }
        }
    }

    fn fill_need(&mut self, g: usize, slots: &[u32], low: usize) {
        let mut most = [0u8; 256];
        let lower = (1usize << low) - 1;
        for x in 0..1usize << slots.len() {
            let a = x & lower;
            let mut best = 0;
            if a != 0 && a != x {
                let i = a.trailing_zeros() as usize;
                let rest = x ^ 1 << i;
                best = most[rest];
                for j in low..slots.len() {
                    if x >> j & 1 != 0 && RELATED[slots[i] as usize] >> slots[j] & 1 == 0 {
                        best = best.max(1 + most[rest ^ 1 << j]);
                    }
                }
            }
            most[x] = best;
            self.need[g << 8 | x] = (a.count_ones() as u8 - best) | ((x ^ a).count_ones() as u8 - best) << 4;
        }
    }
}

impl Game for Pyramid {
    type Pos = Pos;
    const FORCES: bool = true;

    /// The slots left as a mask, the 28 dealt cards (-1 for none), cards in play of ranks 0..13,
    /// then the waste's length, the undealt stock's, and both in the order they are dealt. Then the weights' fifteen.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let mask = next() as u32;
        let cards = [(); N].map(|_| next());
        let in_play = [(); KING + 1].map(|_| next());
        let waste_len = next() as u32;
        self.total = waste_len + next() as u32;
        if self.total > STOCK as u32 {
            return None;
        }
        (self.dealt, self.left) = (waste_len, mask);
        for i in 0..self.total as usize {
            self.stock_rank[i] = rank(next()) as u8;
        }
        self.weights = Weights::read(&mut next);
        self.slots_of.fill(0);
        self.stock_of.fill(0);
        for i in 0..N {
            self.rank[i] = if cards[i] < 0 { 0 } else { rank(cards[i]) as u8 };
            if mask >> i & 1 != 0 {
                self.slots_of[self.rank[i] as usize] |= 1 << i;
            }
        }
        let mut counts = 0;
        let mut at = 0;
        self.sorted_bit.fill(0);
        for g in 0..PAIRS {
            let r = g + 1;
            let of = |set: u32| (0..N as u32).filter(move |i| set >> i & 1 != 0);
            let mut slots: Vec<u32> = of(self.slots_of[r]).collect();
            let low = slots.len();
            slots.extend(of(self.slots_of[KING - r]));
            self.shift[g] = at;
            self.size[g] = (1 << slots.len()) - 1;
            self.fill_need(g, &slots, low);
            for &i in &slots {
                self.sorted_bit[i as usize] = 1 << at;
                at += 1;
            }
            // Unequal ranks are never both down to one: count from 8, so it never shows.
            let n = in_play[r] as u32 + if in_play[r] == in_play[KING - r] { 0 } else { 8 };
            counts |= n << (8 + 4 * g);
        }
        for i in 0..self.total as usize {
            let r = self.stock_rank[i] as usize;
            self.stock_of[r] |= 1 << i;
            self.partners[i] = if r == KING { !0 } else { self.slots_of[KING - r] };
        }
        for (part, held) in self.held.iter_mut().enumerate() {
            for set in 1..64usize {
                let r = match self.stock_rank.get(6 * part + set.trailing_zeros() as usize) {
                    Some(&r) if 6 * part + (set.trailing_zeros() as usize) < self.total as usize => r as usize,
                    _ => KING,
                };
                // Where dead() has a rank's need: g's lower four bits are for 12 - g, the upper for g + 1.
                let one = if r == KING { 0 } else if r > PAIRS { 1 << (8 * (KING - 1 - r)) } else { 16 << (8 * (r - 1)) };
                held[set] = held[set & (set - 1)] + one;
            }
        }
        for i in 0..N {
            self.frees[grid(1 << i).trailing_zeros() as usize] = match self.rank[i] as usize {
                0 => 0,
                KING => grid(1 << i),
                r => grid(self.slots_of[KING - r] & !RELATED[i]),
            };
        }
        self.coming.fill(0);
        for i in (0..self.total as usize).rev() {
            let its = self.partners[i];
            self.mates[i] = if its & SIGN != 0 { KINGLY } else { grid(its) };
            self.coming[i] = self.coming[i + 1] | self.mates[i];
        }
        let waste = (0..waste_len).fold(0, |waste, i| self.drop(mask, waste, i));
        Some(Pos { left: mask, waste, counts: waste_len | counts, sorted: ((1u64 << at) - 1) as u32 })
    }

    fn how(&self) -> How {
        How::Best(self.weights)
    }

    /// hopeless.ts, on the deal as it was loaded.
    fn hopeless(&mut self) -> bool {
        Pairs { rows: [[0; 3]; FACTS], when: [0; FACTS], now: 1 }.hopeless(self)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let open = p.left & !covered(p.left);
        let top = self.top(p);
        if top != 0 && top != KING {
            let mut x = open & at!(self.slots_of, KING - top);
            while x != 0 {
                out.push(mv(PW, x.trailing_zeros(), 0));
                x &= x - 1;
            }
        }
        let mut x = open;
        while x != 0 {
            let i = x.trailing_zeros();
            x &= x - 1; // the open slots after i
            let r = at!(self.rank, i) as usize;
            if r == KING {
                out.push(mv(KP, i, 0));
                continue;
            }
            let mut y = x & at!(self.slots_of, KING - r);
            while y != 0 {
                out.push(mv(PP, i, y.trailing_zeros()));
                y &= y - 1;
            }
        }
        if top == KING {
            out.push(mv(KW, 0, 0));
        }
        if p.counts & 31 < self.total {
            out.push(mv(DRAW, 0, 0));
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let a = (m >> 4) & 31;
        match m & 15 {
            DRAW => {
                p.waste = self.drop(p.left, p.waste, p.counts & 31);
                p.counts += 1;
            }
            PP => {
                self.take(p, a);
                self.take(p, (m >> 9) & 31);
                self.paired(p, a);
            }
            PW => {
                p.waste ^= 1 << high_bit(p.waste);
                self.take(p, a);
                self.paired(p, a);
            }
            KP => self.take(p, a),
            _ => p.waste ^= 1 << high_bit(p.waste),
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let top = self.top(p);
        if top == KING {
            return mv(KW, 0, 0) as i32;
        }
        let open = p.left & !covered(p.left);
        let kings = open & self.slots_of[KING];
        let mut first = if kings == 0 { N as u32 } else { kings.trailing_zeros() };
        let mut go = if kings == 0 { -1 } else { mv(KP, first, 0) as i32 };
        // Pairs of ranks down to one card each. (The test can mark a pair above
        // a true one too, so the loop looks again.)
        let counts = p.counts >> 8;
        let ones = counts ^ 0x111111;
        if ones.wrapping_sub(0x111111) & !ones & 0x888888 == 0 {
            return go;
        }
        let mut with_waste = -1;
        for r in 1..=PAIRS {
            if (counts >> (4 * r - 4)) & 15 != 1 {
                continue;
            }
            let two = p.left & (at!(self.slots_of, r) | at!(self.slots_of, KING - r));
            if two == 0 || open & two != two {
                continue;
            }
            let i = two.trailing_zeros();
            if two == 1 << i {
                if top == r || top == KING - r {
                    with_waste = mv(PW, i, 0) as i32;
                }
            } else if i < first {
                first = i;
                go = mv(PP, i, high_bit(two)) as i32;
            }
        }
        if go >= 0 { go } else { with_waste }
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.left == 0
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        let stock = p.waste | (1 << self.total) - (1 << (p.counts & 31));
        let mut need = 0u64;
        for g in 0..PAIRS {
            need |= (at!(self.need, g as u32 * 256 | (p.sorted >> at!(self.shift, g)) & at!(self.size, g)) as u64) << (8 * g);
        }
        // Four of a rank at most, so what borrows from its 8 falls short.
        let held = at!(self.held[0], stock & 63) + at!(self.held[1], stock >> 6 & 63) + at!(self.held[2], stock >> 12 & 63) + at!(self.held[3], stock >> 18 & 63);
        ((held | EIGHTS) - need) & EIGHTS != EIGHTS || self.locked(p)
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        (4 * p.left.count_ones() + 3 * p.waste.count_ones()) as i32
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash1(p.left as u64 | (p.waste as u64) << 28 | ((p.counts & 31) as u64) << 52)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.left == b.left && a.waste == b.waste && a.counts & 31 == b.counts & 31
    }
}

// The facts of hopeless.ts: a card is there, 0..52, the pyramid's first; it's gone, 52..104; so many of the stock are dealt.
const CARDS: usize = N + STOCK;
const DEALT: usize = 2 * CARDS;
const FACTS: usize = DEALT + STOCK + 1;

/// What can be true together with something: a bit for each fact.
type Row = [u64; 3];

#[inline(always)]
fn on(row: &mut Row, f: usize) {
    row[f >> 6] |= 1 << (f & 63);
}
#[inline(always)]
fn off(row: &mut Row, f: usize) {
    row[f >> 6] &= !(1 << (f & 63));
}
#[inline(always)]
fn both(a: &Row, b: &Row) -> Row {
    [a[0] & b[0], a[1] & b[1], a[2] & b[2]]
}
#[inline(always)]
fn within(a: &Row, b: &Row) -> bool {
    a[0] & !b[0] | a[1] & !b[1] | a[2] & !b[2] == 0
}

struct Pairs {
    rows: [Row; FACTS],
    when: [u32; FACTS], // a row last changed
    now: u32,           // goes up with every change
}

/// Of a pyramid card: what taking it needs, what can be true with all of that, and when that last changed.
#[derive(Clone, Copy)]
struct Open {
    needs: Row,
    with: Row,
    when: u32,
}

impl Pairs {
    /// These cards go, where `with` can be true.
    #[inline(never)]
    fn take(&mut self, with: &Row, cards: &[usize]) {
        let mut after = *with;
        for &x in cards {
            off(&mut after, x);
            on(&mut after, CARDS + x);
        }
        for &x in cards {
            self.true_with(CARDS + x, &after);
        }
    }

    fn true_with(&mut self, f: usize, with: &Row) {
        let mut changed = false;
        for w in 0..3 {
            let mut fresh = with[w] & !self.rows[f][w];
            if fresh == 0 {
                continue;
            }
            if !changed {
                changed = true;
                self.now += 1;
                self.when[f] = self.now;
            }
            self.rows[f][w] |= fresh;
            while fresh != 0 {
                let g = w << 6 | fresh.trailing_zeros() as usize;
                fresh &= fresh - 1;
                on(&mut self.rows[g], f);
                self.when[g] = self.now;
            }
        }
    }

    /// Looks at all the pyramid's cards. Those that can ever be open, as a mask.
    #[inline(never)]
    fn look(&self, open: &mut [Open; N], there: u32) -> u32 {
        let mut can = 0;
        for x in 0..N {
            let (mut with, mut when) = (self.rows[x], self.when[x]);
            let mut above = open[x].needs[0] >> CARDS | open[x].needs[1] << (64 - CARDS);
            while above != 0 {
                let f = CARDS + above.trailing_zeros() as usize;
                above &= above - 1;
                with = both(&with, &self.rows[f]);
                when = when.max(self.when[f]);
            }
            (open[x].with, open[x].when) = (with, when);
            can |= (within(&open[x].needs, &with) as u32) << x;
        }
        can & there
    }

    fn hopeless(&mut self, g: &Pyramid) -> bool {
        let total = g.total as usize;
        let mut start = [0; 3];
        for x in 0..CARDS {
            let there = if x < N { g.left >> x & 1 != 0 } else { x < N + total };
            on(&mut start, if there { x } else { CARDS + x });
        }
        on(&mut start, DEALT + g.dealt as usize);
        for f in 0..FACTS {
            if start[f >> 6] >> (f & 63) & 1 != 0 {
                self.rows[f] = start;
                self.when[f] = 1;
            }
        }
        let mut goal = [0; 3];
        (0..N).for_each(|x| on(&mut goal, CARDS + x));
        let mut open = [Open { needs: [0; 3], with: [0; 3], when: 0 }; N];
        for x in 0..N {
            on(&mut open[x].needs, x);
            (0..N).filter(|&y| covered(1 << y) >> x & 1 != 0).for_each(|y| on(&mut open[x].needs, CARDS + y));
        }
        let mut last = 0; // when the pairs in the pyramid were last gone through, and those with each number dealt
        let mut lasts = [0; STOCK + 1];
        loop {
            let before = self.now;
            let can = self.look(&mut open, g.left);
            let mut xs = can;
            while xs != 0 {
                let x = high_bit(xs) as usize;
                xs ^= 1 << x;
                let r = g.rank[x] as usize;
                if r == KING {
                    if open[x].when > last {
                        self.take(&open[x].with, &[x]);
                    }
                    continue;
                }
                let mut ys = can & g.slots_of[KING - r] & !((2 << x) - 1);
                while ys != 0 {
                    let y = ys.trailing_zeros() as usize;
                    ys &= ys - 1;
                    let with = both(&open[x].with, &open[y].with);
                    if open[x].when.max(open[y].when) > last && within(&open[x].needs, &with) && within(&open[y].needs, &with) {
                        self.take(&with, &[x, y]);
                    }
                }
            }
            last = before;

            let can = self.look(&mut open, g.left);
            let looked = self.now;
            for d in g.dealt as usize..=total {
                // The waste from its top down. A card of it needs all above it gone: a bit more each time.
                let mut with = self.rows[DEALT + d];
                let mut when = self.when[DEALT + d];
                let mut needs = [0; 3];
                on(&mut needs, DEALT + d);
                for k in (0..d).rev() {
                    if !within(&needs, &with) {
                        break;
                    }
                    let s = N + k;
                    let (here, its) = (both(&with, &self.rows[s]), when.max(self.when[s]));
                    let mut need = needs;
                    on(&mut need, s);
                    if within(&need, &here) {
                        let r = g.stock_rank[k] as usize;
                        if r == KING && its > lasts[d] {
                            self.take(&here, &[s]);
                        }
                        let mut xs = if r == KING { 0 } else { can & g.slots_of[KING - r] };
                        while xs != 0 {
                            let x = xs.trailing_zeros() as usize;
                            xs &= xs - 1;
                            let with = both(&here, &open[x].with);
                            if its.max(open[x].when) > lasts[d] && within(&need, &with) && within(&open[x].needs, &with) {
                                self.take(&with, &[x, s]);
                            }
                        }
                    }
                    with = both(&with, &self.rows[CARDS + s]);
                    when = when.max(self.when[CARDS + s]);
                    on(&mut needs, CARDS + s);
                }
                if d < total && self.when[DEALT + d] > lasts[d] {
                    let mut after = self.rows[DEALT + d];
                    off(&mut after, DEALT + d);
                    on(&mut after, DEALT + d + 1);
                    self.true_with(DEALT + d + 1, &after);
                }
                lasts[d] = looked;
            }
            if (0..N).all(|x| within(&goal, &self.rows[CARDS + x])) {
                return false;
            }
            if self.now == before {
                return true;
            }
        }
    }
}
