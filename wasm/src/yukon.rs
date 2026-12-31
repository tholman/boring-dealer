// Yukon, as ../../src/games/yukon/bits.ts plays it: two bits a card, explained there.

use alloc::vec::Vec;
use core::mem::MaybeUninit;
use crate::bits::*;
use crate::pairs::Pairs;
use crate::search::{sort_all, Game, How, Likes, Weights};

const COLS: usize = 7;
const ALL: u64 = 0x3ffffff * BOTH;
const KINGS: u64 = 0x3000000 * BOTH;
const EVEN: u64 = 0x1555555 * BOTH;
const BLACK: u64 = 0xffff_ffff;
const BOTH: u64 = 1 << 32 | 1;

const T2F: u32 = 0;
const T2T: u32 = 1;
const F2T: u32 = 2;
const BIAS: i32 = 64;

/// The other colour's lane.
#[inline(always)]
const fn other(x: u64) -> u64 {
    x.rotate_left(32)
}
/// Every card that can sit on one of these.
#[inline(always)]
const fn children_of(x: u64) -> u64 {
    let x = other(x);
    ((x | x >> 1) & EVEN) * 3 >> 2 & ALL
}
/// Next on their foundations, given the cards that are home.
#[inline(always)]
const fn next_up(home: u64) -> u64 {
    (home << 2 | 3 * BOTH) & !home & ALL
}

/// Nothing can still want these, even with cards back from the foundations: safe() in rules.ts.
#[inline(always)]
const fn safe(home: u64) -> u64 {
    bare(home) & ((home & EVEN) << 5 | (home & !EVEN) << 3 | 15 * BOTH)
}
/// Nothing is left to land on these.
#[inline(always)]
const fn bare(home: u64) -> u64 {
    (other(home) & other(home) >> 1 & EVEN) * 12 | 3 * BOTH
}

/// The cards that go on the lower card (of its rank and colour) of some pair in x, and on the upper.
#[inline(always)]
const fn on_lower(x: u64) -> u64 {
    let x = other(x & EVEN & !(3 * BOTH));
    x >> 1 | x >> 2
}
#[inline(always)]
const fn on_upper(x: u64) -> u64 {
    let x = other(x & EVEN << 1 & !(3 * BOTH));
    x >> 2 | x >> 3
}
/// Of each suit, the cards from the Ace up to the first that isn't in x: adding one at the bottom carries through them all.
#[inline(always)]
const fn climb(x: u64) -> u64 {
    let (even, odd) = (x & EVEN | EVEN << 1, x & EVEN << 1 | EVEN);
    even & !(even + BOTH) & EVEN | odd & !(odd + BOTH) & EVEN << 1
}

#[derive(Clone, Copy)]
pub struct Pos {
    low: u64,
    high: u64,
    up: u64,
    top: u64,
    tops: [u8; 8],
}

pub struct Yukon {
    proofs: bool,
    weights: Weights,
    w: [i32; 4], // YukonScore in rules.ts: down, under, pair, king
    under: [u8; 256],
    above: [u8; 64],
    back: [u8; 64],
    depth: [u8; 64],
    seq_low: u64,
    seq_high: u64,
    bottom: u64,
    /// The cards from each down, as dealt, and its column.
    down: [u64; 64],
    col: [u8; 64],
    deal: Pairs,
}

/// Only for an entry that has been written.
#[inline(always)]
const fn written(x: MaybeUninit<u64>) -> u64 {
    unsafe { x.assume_init() }
}

impl Yukon {
    pub const fn new() -> Self {
        Yukon { proofs: false, weights: Weights::NONE, w: [0; 4], under: [0; 256], above: [0; 64], back: [0; 64], depth: [0; 64], seq_low: 0, seq_high: 0, bottom: 0, down: [0; 64], col: [0; 64], deal: Pairs::new() }
    }

    /// The card `id` sits on.
    #[inline(always)]
    fn below(&self, p: &Pos, id: u32) -> u32 {
        at!(self.under, (p.low >> id & 1) << 6 | (p.high >> id & 1) << 7 | id as u64) as u32
    }

    /// `id` is column c's top now; it turns over if it was face down.
    #[inline(always)]
    fn expose(p: &mut Pos, c: usize, id: u32) {
        put!(p.tops, c, id as u8);
        let bit = bit(id) & !bit(NONE);
        p.top |= bit;
        p.up |= bit;
    }

    /// `head` goes onto `on`, a column's top, or into an empty column.
    #[inline(always)]
    fn link(&self, p: &mut Pos, head: u32, on: u32) {
        p.low &= !bit(head);
        p.high &= !bit(head);
        if on == NONE {
            p.low |= bit(head);
        } else {
            if on != at!(self.back, head) as u32 {
                *(if on & 1 != 0 { &mut p.high } else { &mut p.low }) |= bit(head);
            }
            p.top ^= bit(on);
        }
    }

    /// Some face-up card under `head` can go on `top`, the top of their column.
    #[inline(always)]
    fn parts(&self, p: &Pos, head: u32, top: u32) -> bool {
        let kids = children_of(bit(top)) & p.up;
        let mut x = self.below(p, head);
        while x != NONE && p.up >> x & 1 != 0 {
            if kids >> x & 1 != 0 {
                return true;
            }
            x = self.below(p, x);
        }
        false
    }

    /// Back from the foundations: the top ones, but not to be sent straight home again.
    fn returns(&self, p: &Pos, first_empty: u32, col_of: &[u8; 64], out: &mut Vec<u32>) {
        let home = p.low & p.high;
        let kings = if first_empty < COLS as u32 { KINGS } else { 0 };
        let mut back = home & !(home >> 2) & (children_of(p.top) | kings) & !safe(home);
        while back != 0 {
            let id = back.trailing_zeros();
            back &= back - 1;
            let suit = [0, 3, 1, 2][(id >> 5 << 1 | id & 1) as usize];
            let m = ((60 + BIAS) as u32) << 12 | suit << 9 | 1 << 3;
            if bit(id) & KINGS != 0 {
                out.push(m | first_empty);
                continue;
            }
            let parent = parent_of(id);
            for b in [at!(col_of, parent) as u32, at!(col_of, parent | 1) as u32] {
                if b != NONE {
                    out.push(m | b);
                }
            }
        }
    }

    /// What these cards sit on; NONE if one sits on nothing.
    #[inline(always)]
    fn bared(under: &[u8; 64], mut x: u64) -> u64 {
        let mut bare = 0;
        while x != 0 {
            bare |= bit(at!(under, x.trailing_zeros()) as u32);
            x &= x - 1;
        }
        bare
    }

    /// Some card can never get home, even if a card once uncovered stayed uncovered: dead() in rules.ts.
    /// Each set only grows until nothing changes, so the order is no matter: here as many cards at once as can be.
    #[inline(never)]
    fn stranded(&self, p: &Pos) -> bool {
        let home = p.low & p.high;
        // The card it sits on. No face-down card has moved, so those are as dealt.
        let mut under: [u8; 64] = unsafe { *(self.under.as_ptr() as *const [u8; 64]) };
        let mut over = [const { MaybeUninit::<u64>::uninit() }; 64]; // the cards above it, for those face up on the table
        let mut whole = [0u64; COLS]; // of a column with face-down cards: all of it
        let mut empty = 0; // KINGS, once some column can get empty
        let mut bottoms = 0;
        // With the lower parent in its own column, and with the upper: above it, that would come along.
        let (mut low_up, mut high_up) = (0, 0);
        for c in 0..COLS {
            let mut id = at!(p.tops, c) as u32;
            if id == NONE {
                empty = KINGS;
                continue;
            }
            let mut column = 0;
            loop {
                put!(over, id, MaybeUninit::new(column));
                column |= bit(id);
                let next = self.below(p, id);
                put!(under, id, next as u8);
                if next == NONE {
                    bottoms |= bit(id);
                    break;
                }
                if p.up >> next & 1 == 0 {
                    let down = at!(self.down, next);
                    bottoms |= down & self.bottom;
                    column |= down;
                    whole[c] = column;
                    break;
                }
                id = next;
            }
            low_up |= column & on_lower(column);
            high_up |= column & on_upper(column);
        }
        let above_it = |id: u32| if p.up >> id & 1 != 0 { written(at!(over, id)) } else { at!(whole, at!(self.col, id)) & !at!(self.down, id) };
        let mut open = p.top; // can be the top of a column
        let mut stay = !p.up & ALL | home; // face down, or home: no card to move, yet
        let mut back = 0; // home, and can come back
        let mut homed = home; // home, or can get there
        let mut left = 0; // on the table, and can leave the card it is on
        loop {
            if (open | home) == ALL {
                return false; // nothing covers any card for good
            }
            homed = climb(homed | open);
            let (low, high) = (on_lower(open), on_upper(open));
            let can = low & !low_up | high & !high_up | empty & !bottoms;
            let mut x = (homed & !home | can & !stay) & !left;
            if x == 0 {
                // Look closer: a parent under it is no matter, nor is one above if a card from there down to it can go first.
                let mut look = (low & low_up | high & high_up) & !stay & !left;
                while look != 0 {
                    let id = look.trailing_zeros();
                    look &= look - 1;
                    // On the table, like every open card that isn't home: written above.
                    let above = above_it(id);
                    let parent = parent_of(id);
                    for on in [parent, parent | 1] {
                        if (open & above) >> on & 1 == 0 {
                            // Not above it. Open somewhere else?
                            x |= (open >> on & 1) << id;
                        } else if left & above & !above_it(on) != 0 {
                            x |= bit(id);
                        }
                    }
                }
                if x == 0 {
                    let rest = home & !back;
                    let ret = can & rest & !(rest >> 2);
                    if ret == 0 {
                        return true;
                    }
                    back |= ret;
                    open |= ret;
                    continue;
                }
            }
            left |= x;
            let bare = Self::bared(&under, x);
            empty |= if bare & bit(NONE) != 0 { KINGS } else { 0 };
            open |= bare & ALL;
            stay &= !bare;
        }
    }
}

impl Game for Yukon {
    type Pos = Pos;
    const FORCES: bool = true;
    fn late(&self) -> bool {
        true
    }

    /// Whether to leave nothing out, the weights' eight, the score's weights, then per column its length, face-down cards, and all its cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        let mut p = Pos { low: ALL, high: ALL, up: 0, top: 0, tops: NO_TOPS }; // home, unless found on the table
        self.proofs = next() != 0;
        self.weights = Weights::read(&mut next);
        self.w = [next(), next(), next(), next()];
        self.deal.clear();
        self.above.fill(NONE as u8);
        self.back.fill(255);
        self.depth.fill(0);
        (self.seq_low, self.seq_high, self.bottom) = (0, 0, 0);
        for id in 0..64 {
            let king = id & 31 >= 24;
            self.under[64 | id as usize] = if king { NONE } else { parent_of(id) } as u8;
            self.under[128 | id as usize] = if king { NONE } else { parent_of(id) | 1 } as u8;
        }
        for c in 0..COLS {
            let (len, down) = (next(), next());
            self.deal.down[c] = down as usize;
            let mut on = NONE;
            for i in 0..len {
                let card = next();
                self.deal.cols[c].push(card as u8);
                let id = lane(card);
                p.low ^= bit(id);
                p.high ^= bit(id);
                self.under[id as usize] = on as u8;
                if on == NONE {
                    self.bottom |= bit(id);
                } else {
                    self.above[on as usize] = id as u8;
                }
                if i > 0 && i <= down {
                    self.depth[id as usize] = i as u8;
                }
                if i > down {
                    self.back[id as usize] = on as u8;
                    if on == parent_of(id) {
                        self.seq_low |= bit(id);
                    }
                    if on == parent_of(id) | 1 {
                        self.seq_high |= bit(id);
                    }
                }
                if i >= down {
                    p.up |= bit(id);
                }
                self.down[id as usize] = bit(id) | if on == NONE { 0 } else { self.down[on as usize] };
                self.col[id as usize] = c as u8;
                on = id;
            }
            if on != NONE {
                Self::expose(&mut p, c, on);
            }
        }
        Some(p)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let start = out.len();
        let home = p.low & p.high;
        let next = next_up(home);
        // No longer where they were dealt; NONE counts, so a climb never takes it.
        let left = p.low | p.high | bit(NONE);
        let to_low = p.low & !p.high;
        let to_high = p.high & !p.low;
        // On the lower parent, or the upper, however they got there.
        let on_low = to_low | !left & self.seq_low;
        let on_high = to_high | !left & self.seq_high;
        // Cards that head a move: face up, with a parent on top of a column. Without
        // proofs, a sequence only splits when the card under the split can go home.
        let mut heads = children_of(p.top) & p.up & !home;
        // The other card of its rank and colour could come to the card under the split.
        let table = p.up & !home | home & !(home >> 2);
        let twin = (table & EVEN) << 1 | table >> 1 & EVEN;
        let stuck = on_low & !children_of(next & EVEN) | on_high & !children_of(next & !EVEN);
        if !self.proofs {
            heads &= !stuck;
        }

        let mut col_of = [NONE as u8; 64];
        let mut first_empty = COLS as u32;
        for c in (0..COLS).rev() {
            let t = at!(p.tops, c) as u32;
            if t == NONE {
                first_empty = c as u32;
                continue;
            }
            put!(col_of, t, c as u8);
            if next >> t & 1 != 0 {
                out.push((BIAS as u32) << 12 | (c as u32) << 9);
            }
        }
        if first_empty < COLS as u32 {
            // Kings not at the bottom of a column: never moved, and not dealt there.
            heads |= KINGS & p.up & !(left | self.bottom);
        }

        while heads != 0 {
            let head = heads.trailing_zeros();
            heads &= heads - 1;
            // Climb to the top of its column, counting.
            let mut x = head;
            let mut count = 1;
            while at!(col_of, x) as u32 == NONE {
                let j = at!(self.above, x) as u32;
                x = if left >> j & 1 == 0 {
                    j
                } else {
                    // The one of x's two children that moved onto x.
                    let kid = ((x >> 5) ^ 1) << 5 | (x & 30).wrapping_sub(2) & 31;
                    let on = if x & 1 != 0 { to_high } else { to_low };
                    kid | (on >> (kid | 1) & 1) as u32
                };
                count += 1;
            }
            if stuck & !twin & bit(head) != 0 && !self.parts(p, head, x) {
                continue;
            }
            let a = at!(col_of, x) as u32;
            let m = a << 9 | (63 - count) << 3;
            let dealt = left >> head & 1 == 0;
            let depth = at!(self.depth, head) as i32;
            let reveals = dealt && depth > 0;
            if bit(head) & KINGS != 0 {
                out.push(((if reveals { 12 } else { 40 } + BIAS) as u32) << 12 | m | first_empty);
                continue;
            }
            let rate = if reveals {
                10 - depth
            } else if dealt && self.bottom >> head & 1 != 0 {
                15
            } else if stuck >> head & 1 != 0 {
                45
            } else if (on_low | on_high) >> head & 1 != 0 {
                5
            } else {
                30
            };
            let parent = parent_of(head);
            for b in [at!(col_of, parent) as u32, at!(col_of, parent | 1) as u32] {
                if b != NONE && b != a {
                    out.push(((rate + BIAS) as u32) << 12 | m | b);
                }
            }
        }
        if self.proofs {
            self.returns(p, first_empty, &col_of, out);
        }
        sort_all(&mut out[start..]);
        for m in out[start..].iter_mut() {
            let from = (*m >> 9 & 7) << 2;
            let count = 63 - (*m >> 3 & 63);
            *m = if count == 63 { T2F | from | 1 << 8 } else if count == 62 { F2T | from | (*m & 7) << 5 | 1 << 8 } else { T2T | from | (*m & 7) << 5 | count << 8 };
        }
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let from = (m >> 2) as usize & 7;
        if m & 3 == F2T {
            let suit = [EVEN & 0xffffffff, EVEN >> 32 << 32, EVEN << 1 >> 32 << 32, EVEN << 1 & 0xffffffff][from & 3];
            let id = 63 - (p.low & p.high & suit).leading_zeros();
            let to = (m >> 5) as usize & 7;
            let on = at!(p.tops, to) as u32;
            self.link(p, id, on);
            if on == NONE {
                p.low &= !(bit(id) & self.bottom); // a king dealt at a bottom is back where it was
            }
            Self::expose(p, to, id);
            return true;
        }
        let top = at!(p.tops, from) as u32;
        if m & 3 == T2F {
            let on = self.below(p, top);
            p.low |= bit(top);
            p.high |= bit(top);
            p.top ^= bit(top);
            Self::expose(p, from, on);
            return true;
        }
        let to = (m >> 5) as usize & 7;
        let on = at!(p.tops, to) as u32;
        // The head is one of the two cards that fit the target: only when both
        // are face up (or it is a king) does it take a walk down to tell.
        let kid = ((on >> 5) ^ 1) << 5 | (on & 30).wrapping_sub(2) & 31;
        let up = if on == NONE { 3 } else { ((p.up & !(p.low & p.high)) >> kid & 3) as u32 };
        let mut head = kid | up >> 1;
        if up == 3 {
            head = top;
            for _ in 1..m >> 8 {
                head = self.below(p, head);
            }
        }
        let under = self.below(p, head);
        Self::expose(p, from, under);
        self.link(p, head, on);
        put!(p.tops, to, top as u8);
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let home = p.low & p.high;
        let go = p.top & next_up(home) & if self.proofs { safe(home) } else { bare(home) };
        if go == 0 {
            return -1;
        }
        for c in 0..COLS {
            if go >> at!(p.tops, c) & 1 != 0 {
                return (T2F | (c as u32) << 2 | 1 << 8) as i32;
            }
        }
        -1
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.low & p.high == ALL
    }

    fn hopeless(&mut self) -> bool {
        self.deal.hopeless()
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        self.stranded(p)
    }

    fn how(&self) -> How {
        if self.proofs { How::Depth } else { How::Beam(self.weights) }
    }

    #[inline(always)]
    fn mood(&self, p: &Pos, likes: &Likes) -> i32 {
        let home = p.low & p.high;
        let suits = [EVEN & BLACK, EVEN & !BLACK, !EVEN & !BLACK, !EVEN & BLACK];
        -(0..4).map(|s| likes[s] * (home & ALL & suits[s]).count_ones() as i32).sum::<i32>()
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let [w_down, w_under, w_pair, w_king] = self.w;
        let table = ALL & !(p.low & p.high);
        let left = p.low | p.high;
        let down = table & !p.up;
        let paired = table & ((p.low ^ p.high) & !KINGS | !left & (self.seq_low | self.seq_high));
        let kings = table & KINGS & (left | self.bottom);
        let mut sum = w_down * down.count_ones() as i32 - w_pair * paired.count_ones() as i32 - w_king * kings.count_ones() as i32;
        let mut x = down;
        while x != 0 {
            sum += w_under * at!(self.depth, x.trailing_zeros()) as i32;
            x &= x - 1;
        }
        sum
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.low, p.high, 0)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.low == b.low && a.high == b.high
    }
}
