// Scorpion, as ../../src/games/scorpion/bits.ts plays it: one "moved" bit a
// card and where the stock's cards landed, explained there.

use alloc::vec::Vec;
use core::mem::MaybeUninit;
use crate::bits::{bit, hash3, NONE, NO_TOPS};
use crate::search::{sort_all, Game};

const COLS: usize = 7;

// Ids: S and H in the low half, D and C in the high, 13 bits a suit. A card's parent is one more.
const fn id_of(card: i32) -> u32 {
    (if card < 26 { card } else { card + 6 }) as u32
}
const KINGS: u64 = (1 << 12 | 1 << 25) * BOTH;
const ACES: u64 = (1 | 1 << 13) * BOTH;
const BOTH: u64 = 1 << 32 | 1;
const SUIT: u64 = 0x1fff;
#[inline(always)]
const fn is_king(id: u32) -> bool {
    KINGS >> id & 1 != 0
}
#[inline(always)]
const fn is_ace(id: u32) -> bool {
    ACES >> id & 1 != 0
}
/// The first bit of its suit.
#[inline(always)]
const fn suit_shift(id: u32) -> u32 {
    id & 32 | if id & 31 >= 13 { 13 } else { 0 }
}
const fn gone_bit(shift: u32) -> u64 {
    1 << ((shift & 32) + 26 + (shift & 1))
}
const ALL_GONE: u64 = (3 << 26) * BOTH;
const STOCK: u64 = 1 << 60;
/// The card that can sit on `id`; an ace's is a bit that is never set.
#[inline(always)]
const fn child(id: u32) -> u32 {
    if is_ace(id) { id | 31 } else { id - 1 }
}
/// In `under`: a stock card, on the card its spot names.
const LANDED: u32 = 64;
const DEAL: u32 = 1;
const BIAS: u32 = 64;

#[derive(Clone, Copy)]
pub struct Pos {
    moved: u64,
    up: u64,
    spots: u32,
    tops: [u8; 8],
}

pub struct Scorpion {
    under: [u8; 64],
    above: [u8; 64],
    depth: [u8; 64],
    sat: u64,
    stock: [u8; 3],
    stock_len: usize,
}

/// Only for an entry that has been written.
#[inline(always)]
const fn written(x: MaybeUninit<u64>) -> u64 {
    unsafe { x.assume_init() }
}

impl Scorpion {
    pub const fn new() -> Self {
        Scorpion { under: [0; 64], above: [0; 64], depth: [0; 64], sat: 0, stock: [0; 3], stock_len: 0 }
    }

    #[inline(always)]
    fn spot(p: &Pos, k: usize) -> u32 {
        p.spots >> (6 * k) & 63
    }

    /// The card `id` sits on.
    #[inline(always)]
    fn below(&self, p: &Pos, id: u32) -> u32 {
        if p.moved >> id & 1 != 0 {
            return if is_king(id) { NONE } else { id + 1 };
        }
        let u = at!(self.under, id) as u32;
        if u < LANDED { u } else { Self::spot(p, (u - LANDED) as usize) }
    }

    /// The stock card that landed on `id`; there must be one.
    fn landed_on(&self, p: &Pos, id: u32) -> u32 {
        let k = (0..3).find(|&k| p.moved >> self.stock[k] & 1 == 0 && Self::spot(p, k) == id);
        self.stock[k.unwrap_or(0)] as u32
    }

    /// What `id` sat on, now that it leaves; a stock card forgets where it landed.
    #[inline(always)]
    fn lift(&self, p: &mut Pos, id: u32) -> u32 {
        let on = self.below(p, id);
        let u = at!(self.under, id) as u32;
        if u >= LANDED {
            p.spots &= !(63 << (6 * (u - LANDED)));
        }
        on
    }

    /// `id` is column c's top now; it turns over if it was face down.
    #[inline(always)]
    fn expose(p: &mut Pos, c: usize, id: u32) {
        put!(p.tops, c, id as u8);
        p.up |= bit(id) & !bit(NONE);
    }

    /// Graduates the complete K..A runs at the top of column c.
    fn graduate(&self, p: &mut Pos, c: usize) {
        loop {
            let ace = p.tops[c] as u32;
            if ace == NONE || !is_ace(ace) {
                return;
            }
            let shift = suit_shift(ace);
            // All but the king sit on their parents, and all are face up.
            if (p.moved | self.sat) >> shift & SUIT >> 1 != SUIT >> 1 || p.up >> shift & SUIT != SUIT {
                return;
            }
            let on = self.lift(p, ace + 12);
            p.moved |= SUIT << shift | gone_bit(shift);
            if c < 3 && p.moved & STOCK != 0 {
                p.spots &= !(63 << (6 * c));
            }
            Self::expose(p, c, on);
        }
    }

    /// rules.ts says what it asks. Here with sets of cards, as many at once as can go: the order is no matter.
    fn locked(&self, p: &Pos) -> bool {
        const EMPTY: u64 = 1 << 63; // in `goes`: a column can be empty
        let mut under = [NONE as u8; 64]; // the card it sits on
        let mut over = [const { MaybeUninit::<u64>::uninit() }; 64]; // all the cards over it, for those on the table
        let (mut table, mut covers, mut bottoms, mut goes) = (0, 0, EMPTY, 0);
        let mut clear = 0; // nothing on it, or what is can go
        let mut held = 0; // its parent is above it in its column, and would come along
        for c in 0..COLS {
            let mut x = at!(p.tops, c) as u32;
            if x == NONE {
                goes = EMPTY;
                continue;
            }
            clear |= bit(x);
            let mut above = 0;
            loop {
                held |= (above >> (x + 1) & 1) << x;
                put!(over, x, MaybeUninit::new(above));
                above |= bit(x);
                let on = self.below(p, x);
                put!(under, x, on as u8);
                if on == NONE {
                    break;
                }
                covers |= (!p.up >> on & 1) << x;
                x = on;
            }
            table |= above;
            bottoms |= bit(x);
        }
        let seated = (p.moved | self.sat) & table & !KINGS;
        let settled = seated | !table;
        let mut waiting = table & !seated;
        let mut must = waiting & !KINGS | covers;
        while must != 0 {
            let ready = waiting & (p.up | clear);
            let free = ready & (clear | !table) >> 1 & !KINGS;
            let mut xs = free & !held;
            let mut kings = ready & KINGS;
            while kings != 0 {
                let x = kings.trailing_zeros();
                kings &= kings - 1;
                if bottoms & goes != 0 || (settled | goes) >> suit_shift(x) & SUIT >> 1 == SUIT >> 1 {
                    xs |= bit(x);
                }
            }
            if xs == 0 {
                // One from its parent down to it may go first.
                let mut stay = free & held;
                while stay != 0 {
                    let x = stay.trailing_zeros();
                    stay &= stay - 1;
                    // Both are on the table, in one column: written above.
                    let between = written(at!(over, x)) & !written(at!(over, x + 1));
                    xs |= ((between & goes != 0) as u64) << x;
                }
                if xs == 0 {
                    return true;
                }
            }
            goes |= xs;
            waiting ^= xs;
            must &= !xs;
            while xs != 0 {
                clear |= bit(at!(under, xs.trailing_zeros()) as u32);
                xs &= xs - 1;
            }
        }
        false
    }

    fn deal(&self, p: &mut Pos) {
        p.moved ^= STOCK;
        p.spots = 0;
        for k in 0..self.stock_len {
            let id = self.stock[k] as u32;
            let on = p.tops[k] as u32;
            if on == (if is_king(id) { NONE } else { id + 1 }) {
                p.moved |= bit(id);
            } else {
                p.spots |= on << (6 * k);
            }
            Self::expose(p, k, id);
        }
        for k in 0..self.stock_len {
            self.graduate(p, k);
        }
    }
}

impl Game for Scorpion {
    type Pos = Pos;

    /// The stock's length and cards in dealing order, then per column its length, face-down cards, and all its cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let mut p = Pos { moved: 0, up: 0, spots: 0, tops: NO_TOPS };
        self.under.fill(NONE as u8);
        self.above.fill(NONE as u8);
        self.depth.fill(0);
        self.sat = 0;
        self.stock_len = next() as usize;
        if self.stock_len > 3 {
            return None; // more than one deal to come
        }
        let mut seen = 0u64;
        for k in 0..self.stock_len {
            let id = id_of(next());
            self.stock[k] = id as u8;
            self.under[id as usize] = (LANDED + k as u32) as u8;
            seen |= bit(id);
        }
        let mut table = 0u64;
        for c in 0..COLS {
            let (len, down) = (next(), next());
            let mut on = NONE;
            for i in 0..len {
                let id = id_of(next());
                table |= bit(id);
                self.under[id as usize] = on as u8;
                if on != NONE {
                    self.above[on as usize] = id as u8;
                }
                if on == id + 1 && !is_king(id) {
                    self.sat |= bit(id);
                }
                if i > 0 && i <= down {
                    self.depth[id as usize] = i as u8;
                }
                if i >= down {
                    p.up |= bit(id);
                }
                on = id;
            }
            p.tops[c] = on as u8;
        }
        for shift in [0, 13, 32, 45] {
            if (seen | table) >> shift & SUIT == 0 {
                p.moved |= SUIT << shift | gone_bit(shift);
            }
        }
        if self.stock_len > 0 {
            p.moved |= STOCK;
        }
        Some(p)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let start = out.len();
        // The cards that head a move, and where to: the child of each top, kings to the first empty column.
        let mut heads = [(0u32, 0u32); COLS + 4];
        let mut col_of = [NONE as u8; 64];
        let mut first_empty = COLS as u32;
        let mut k = 0;
        for c in (0..COLS).rev() {
            let t = at!(p.tops, c) as u32;
            if t == NONE {
                first_empty = c as u32;
                continue;
            }
            put!(col_of, t, c as u8);
            let kid = child(t);
            if p.up >> kid & 1 != 0 {
                put!(heads, k, (kid, c as u32));
                k += 1;
            }
        }
        let tops = k;
        if first_empty < COLS as u32 {
            let mut kings = KINGS & p.up & !p.moved;
            while kings != 0 {
                let king = kings.trailing_zeros();
                kings &= kings - 1;
                if self.below(p, king) != NONE {
                    put!(heads, k, (king, first_empty));
                    k += 1;
                }
            }
        }

        for i in 0..k {
            let (head, b) = at!(heads, i);
            // Climb to the top of its column, counting.
            let mut x = head;
            let mut count = 1;
            while at!(col_of, x) as u32 == NONE {
                let j = at!(self.above, x) as u32;
                let kid = child(x);
                x = if j != NONE && p.moved >> j & 1 == 0 {
                    j
                } else if p.moved >> kid & 1 != 0 {
                    kid
                } else {
                    self.landed_on(p, x)
                };
                count += 1;
            }
            let a = at!(col_of, x) as u32;
            if a == b {
                continue;
            }
            // A card with a move to make has never moved: it is where it was dealt.
            let down = at!(self.depth, head) as u32;
            let rate = if i >= tops {
                BIAS + if down > 0 { 12 } else { 40 }
            } else if down > 0 {
                BIAS + 10 - down
            } else {
                BIAS + if self.below(p, head) == NONE { 15 } else { 30 }
            };
            out.push(rate << 12 | a << 9 | (63 - count) << 3 | b);
        }
        sort_all(&mut out[start..]);
        for m in out[start..].iter_mut() {
            *m = (*m >> 9 & 7) << 2 | (*m & 7) << 5 | (63 - (*m >> 3 & 63)) << 8;
        }
        if p.moved & STOCK != 0 {
            out.push(DEAL);
        }
    }

    #[inline(always)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        if m == DEAL {
            self.deal(p);
            return true;
        }
        let from = (m >> 2) as usize & 7;
        let to = (m >> 5) as usize & 7;
        let top = at!(p.tops, from) as u32;
        let on = at!(p.tops, to) as u32;
        let mut head = on.wrapping_sub(1);
        if on == NONE {
            head = top;
            for _ in 1..m >> 8 {
                head = self.below(p, head);
            }
            if to < 3 && p.moved & STOCK != 0 {
                p.spots |= ((head >> 5) * 2 + (suit_shift(head) & 1) + 1) << (6 * to);
            }
        }
        let left = self.lift(p, head);
        p.moved |= bit(head);
        Self::expose(p, from, left);
        put!(p.tops, to, top as u8);
        if left != NONE && is_ace(left) {
            self.graduate(p, from);
        }
        if is_ace(top) {
            self.graduate(p, to);
        }
        true
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.moved & ALL_GONE == ALL_GONE
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        self.locked(p)
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.moved, p.spots as u64, 0)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.moved == b.moved && a.spots == b.spots
    }
}
