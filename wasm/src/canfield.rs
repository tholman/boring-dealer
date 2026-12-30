// Canfield, as ../../src/games/canfield/bits.ts plays it: what each part of a
// position says is explained there. Ranks count from the foundations' first.

use alloc::vec::Vec;
use crate::bits::*;
use crate::search::{sort_moves, Game, How, Likes, Weights, RATE};

const COLS: usize = 4;
const DRAW: u32 = 3;
const TALON_MAX: usize = 34;
const ROUND: u32 = 26;
const TF: u32 = 0;
const RF: u32 = 1;
const PF: u32 = 2;
const TT: u32 = 3;
const RT: u32 = 4;
const PT: u32 = 5;
const TH: u32 = 6;

#[derive(Clone, Copy)]
pub struct Pos {
    talon: u64, // cards left, by place
    drawable: u64, // and by id
    on: Links,
    tops: [u8; 4],
    feet: [u8; 4],
    home: u32,
    drawn: u8,
    left: u8, // cards in the reserve
}

pub struct Canfield {
    weights: Weights,
    w: [i32; 6], // CanfieldScore in rules.ts: home, reserve, talon, next, under, second
    talon: [u8; 64],
    talon_at: [u8; 64], // by id, for those in it
    reserve: [u8; 16],
    reserve_at: [u8; 64],
    held: [u64; 16], // the lowest so many cards of the reserve
    talon_set: [[u64; 256]; 5], // the cards of eight talon places, by which are left
    chain: [u8; 64], // scratch: a column, from its top
}

/// The lower of the two that could hold `id`; the last rank goes round to the first.
#[inline(always)]
const fn parent(id: u32) -> u32 {
    let up = ((id & 31) | 1) + 1;
    (id & 32) ^ 32 | if up == 26 { 0 } else { up }
}
/// The two cards that could lie on `on`, as a set. None on NONE.
#[inline(always)]
const fn kids(on: u32) -> u64 {
    if on == NONE {
        return 0;
    }
    let place = on & 30;
    3 << (on & 32 ^ 32 | if place == 0 { 24 } else { place - 2 })
}
/// Both cards that could lie on `id` are home.
#[inline(always)]
const fn bare(home: u32, id: u32) -> bool {
    let place = (id & 31) >> 1;
    let need = if place == 0 { 13 } else { place };
    let other = home >> (((id >> 5) ^ 1) << 3);
    other & 15 >= need && other >> 4 & 15 >= need
}

/// Every card there is.
const DECK: u64 = 0x03ff_ffff_03ff_ffff;
/// The first card of each suit; the lower card of each pair.
const FIRSTS: u64 = 3 << 32 | 3;
const EVEN: u64 = 0x0155_5555_0155_5555;

/// The cards that go on these, all the lower of their pair.
#[inline(always)]
const fn onto(x: u64) -> u64 {
    let x = (x | x << 1).rotate_left(32);
    x >> 2 & DECK | (x & FIRSTS) << 24
}
/// The lower of the two that could hold each of these.
#[inline(always)]
const fn holders(x: u64) -> u64 {
    let x = ((x | x >> 1) & EVEN).rotate_left(32);
    x << 2 & DECK | x >> 24 & FIRSTS
}
/// Of each suit, the cards from the first up to the first that isn't in x: adding one at the bottom carries through them all.
#[inline(always)]
const fn climb(x: u64) -> u64 {
    let (even, odd) = (x & EVEN | EVEN << 1, x & EVEN << 1 | EVEN);
    let one = 1 << 32 | 1;
    even & !(even + one) & EVEN | odd & !(odd + 2 * one) & EVEN << 1
}
/// Every third of the places in x that has `more` to go to the next, counting from the first.
#[inline(always)]
fn thirds(x: u64, before: u32) -> u64 {
    let part = |shift: u32| {
        let every = &THIRD[((before + (x & ((1 << shift) - 1)).count_ones()) % 3) as usize];
        (at!(every, x >> shift & 255) as u64) << shift
    };
    part(0) | part(8) | part(16) | part(24) | part(32)
}

impl Pos {
    #[inline(always)]
    fn under(&self, id: u32) -> u32 {
        if self.on.low >> id & 1 != 0 {
            parent(id)
        } else if self.on.high >> id & 1 != 0 {
            parent(id) | 1
        } else {
            NONE
        }
    }
    #[inline(always)]
    fn top(&self, c: usize) -> u32 {
        at!(self.tops, c & 3) as u32
    }
    /// `head` and all that lies on it, down to the column's new `top`, land on column c.
    #[inline(always)]
    fn land(&mut self, c: usize, head: u32, top: u32) {
        let on = self.top(c);
        if on == NONE {
            put!(self.feet, c & 3, head as u8);
        } else {
            self.on.link(head, on);
        }
        put!(self.tops, c & 3, top as u8);
    }
    /// `head` and all that lies on it leave column c.
    #[inline(always)]
    fn lift(&mut self, c: usize, head: u32) {
        let on = self.under(head);
        if on == NONE {
            put!(self.feet, c & 3, NONE as u8);
        } else {
            self.on.low &= !bit(head);
            self.on.high &= !bit(head);
        }
        put!(self.tops, c & 3, on as u8);
    }
    #[inline(always)]
    fn empty(&self) -> Option<usize> {
        // All four at once: NONE is 63, and only that carries into bit 6.
        let x = (u32::from_le_bytes(self.tops) + 0x0101_0101) & 0x4040_4040;
        if x == 0 { None } else { Some(x.trailing_zeros() as usize >> 3) }
    }
    #[inline(always)]
    fn go_home(&mut self, id: u32) {
        self.home += 1 << home_shift(id);
    }
    /// The bottom cards in order: which column is which makes no difference.
    #[inline(always)]
    fn sorted_feet(&self) -> u32 {
        let mut f = self.feet;
        for (a, b) in [(0, 1), (2, 3), (0, 2), (1, 3), (1, 2)] {
            if f[a] > f[b] {
                f.swap(a, b);
            }
        }
        u32::from_le_bytes(f)
    }
    /// Where the draw stands, as counted in a key: at the start, a third card or the end is all the same.
    #[inline(always)]
    fn stand(&self) -> u32 {
        let drawn = self.drawn as u32;
        if drawn % DRAW == 0 || drawn == self.talon.count_ones() { 0 } else { drawn }
    }
}

impl Canfield {
    /// The cards at these places of the talon.
    #[inline(always)]
    fn cards(&self, x: u64) -> u64 {
        let part = |k: usize| at!(self.talon_set[k], x >> (8 * k) & 255);
        part(0) | part(1) | part(2) | part(3) | part(4)
    }

    /// Some card can never get home: isStuck in rules.ts, on sets of cards.
    #[inline(never)]
    fn stuck(&self, p: &Pos) -> bool {
        if p.empty().is_some() {
            return false;
        }
        let home = (0..4).fold(0, |all, suit: u32| all | ((1u64 << (2 * (p.home >> (4 * suit) & 15))) - 1 & 0x0155_5555) << (suit >> 1 << 5 | suit & 1));
        let table = DECK & !(home | p.drawable | at!(self.held, p.left & 15));
        let feet = table & !(p.on.low | p.on.high);
        let mut open = (bit(p.top(0)) | bit(p.top(1)) | bit(p.top(2)) | bit(p.top(3))) & DECK;
        let mut left = p.left as usize;
        let mut freed = 0u64; // the reserve's cards that have come to the top
        if left > 0 {
            freed = bit(at!(self.reserve, left - 1) as u32);
        }
        // The talon's places: those that come up, those waiting for a card before them to go, and for two.
        let talon = p.talon;
        let (mut near, mut first, mut second) = (0, 0, 0);
        if talon != 0 {
            near = thirds(talon, 0);
            first = thirds(talon, 2);
            second = thirds(talon, 1);
            let drawn = p.drawn as u32;
            if drawn % DRAW != 0 {
                let from = talon & !((1 << nth(talon, drawn - 1)) - 1);
                near |= from & if drawn % DRAW == 1 { first } else { second };
            }
            near |= 1 << 63 - talon.leading_zeros();
        }
        let mut hand = self.cards(near);
        let mut took = 0u64; // the cards that could be taken from it
        let mut taken = 0u64; // and their places
        loop {
            let before = (open, left, near);
            let goes = climb(home | open | freed | hand);
            let lands = onto(open & EVEN) & !p.on.low | onto(open >> 1 & EVEN) & !p.on.high;
            if feet & (goes | lands) != 0 {
                return false;
            }
            let leave = table & (goes | lands);
            open |= holders(leave & p.on.low) | holders(leave & p.on.high) << 1 | (hand | freed) & lands;
            while left > 0 && (goes | lands) & bit(at!(self.reserve, left - 1) as u32) != 0 {
                left -= 1;
                if left > 0 {
                    freed |= bit(at!(self.reserve, left - 1) as u32);
                }
            }
            let mut x = hand & (goes | lands) & !took;
            if x != 0 {
                took |= x;
                while x != 0 {
                    let place = at!(self.talon_at, x.trailing_zeros()) as u32;
                    x &= x - 1;
                    taken |= 1 << place;
                    let under = talon & ((1 << place) - 1);
                    if under != 0 {
                        near |= 1 << 63 - under.leading_zeros();
                    }
                }
                let one = taken & taken.wrapping_neg();
                let two = (taken ^ one) & (taken ^ one).wrapping_neg();
                near |= first & !(one | one - 1);
                if two != 0 {
                    near |= second & !(two | two - 1);
                }
                hand = self.cards(near);
            }
            if (open, left, near) == before {
                return true;
            }
        }
    }

    pub const fn new() -> Self {
        Canfield { weights: Weights::NONE, w: [0; 6], talon: [0; 64], talon_at: [0; 64], reserve: [0; 16], reserve_at: [0; 64], held: [0; 16], talon_set: [[0; 256]; 5], chain: [0; 64] }
    }

    #[inline(always)]
    fn reserve_top(&self, p: &Pos) -> u32 {
        if p.left > 0 { at!(self.reserve, p.left - 1) as u32 } else { NONE }
    }

    /// The move that fills an empty column from the reserve.
    #[inline(always)]
    fn fill(p: &Pos) -> Option<u32> {
        if p.left == 0 { None } else { p.empty().map(|c| RT | (c as u32) << 9) }
    }

    /// The cards of these that can be drawn, in the order they come: on from here, then from the start. Calls f(place, card).
    #[inline(always)]
    fn reach(&self, p: &Pos, some: u64, mut f: impl FnMut(u32, u32)) {
        let mut x = p.drawable & some;
        if x == 0 {
            return;
        }
        let (n, drawn) = (p.talon.count_ones(), p.drawn as u32);
        // Not wiped: only what's written is read.
        let mut room = [const { core::mem::MaybeUninit::<u32>::uninit() }; TALON_MAX];
        let found = room.as_mut_ptr() as *mut u32;
        let mut count = 0;
        while x != 0 {
            let id = x.trailing_zeros();
            x &= x - 1;
            let pos = (p.talon & ((2 << at!(self.talon_at, id)) - 1)).count_ones();
            let when = if pos >= drawn && ((pos - drawn) % DRAW == 0 || pos == n) && pos > 0 {
                pos
            } else if pos % DRAW == 0 {
                64 + pos
            } else {
                continue;
            };
            // Few, and mostly one: each goes down to its place.
            let mut i = count;
            while i > 0 && unsafe { *found.add(i - 1) } > when << 16 {
                unsafe { *found.add(i) = *found.add(i - 1) };
                i -= 1;
            }
            unsafe { *found.add(i) = when << 16 | pos << 8 | id };
            count += 1;
        }
        for i in 0..count {
            let x = unsafe { *found.add(i) };
            f(x >> 8 & 63, x & 63);
        }
    }
}

impl Game for Canfield {
    type Pos = Pos;
    const DEEP: bool = true;
    fn late(&self) -> bool {
        true
    }
    const FORCES: bool = true;

    /// The weights' sixteen, the score's six, four home counts, the first rank, cards drawn, the talon's length and cards, the reserve's, and each column's.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.weights = Weights::read(&mut next);
        self.w = [next(), next(), next(), next(), next(), next()];
        let home = pack_home(&[next(), next(), next(), next()]);
        let base = next();
        let id_of = |card: i32| lane(card / 13 * 13 + (card % 13 - base + 14) % 13);
        let mut p = Pos { talon: 0, drawable: 0, on: Links::default(), tops: [NONE as u8; 4], feet: [NONE as u8; 4], home, drawn: next() as u8, left: 0 };
        let n = next() as usize;
        if n > TALON_MAX {
            return None;
        }
        p.talon = (1 << n) - 1;
        for i in 0..n {
            let id = id_of(next());
            self.talon[i] = id as u8;
            self.talon_at[id as usize & 63] = i as u8;
            p.drawable |= bit(id);
        }
        for (k, set) in self.talon_set.iter_mut().enumerate() {
            for x in 1..256usize {
                let i = k * 8 + x.trailing_zeros() as usize;
                set[x] = set[x & (x - 1)] | if i < n { bit(self.talon[i] as u32) } else { 0 };
            }
        }
        p.left = next() as u8;
        for i in 0..p.left as usize {
            let id = id_of(next());
            self.reserve[i & 15] = id as u8;
            self.reserve_at[id as usize & 63] = i as u8;
            self.held[(i + 1) & 15] = self.held[i & 15] | bit(id);
        }
        for c in 0..COLS {
            for _ in 0..next() {
                let id = id_of(next());
                p.land(c, id, id);
            }
        }
        Some(p)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        if let Some(m) = Self::fill(p) {
            out.push(m);
            return;
        }
        let start = out.len();
        let next = next_home(p.home);
        let takes = [kids(p.top(0)), kids(p.top(1)), kids(p.top(2)), kids(p.top(3))];
        let some = takes[0] | takes[1] | takes[2] | takes[3];
        // The first column that takes a card. Only for one of `some`.
        let room = |id: u32| (0..COLS).find(|&c| at!(takes, c) >> id & 1 != 0).unwrap_or(0) as u32;
        // The same but for the card's own, a: a long one's top can hold cards from lower in it.
        let other = |id: u32, a: usize| if some >> id & 1 == 0 { None } else { (0..COLS).find(|&c| c != a && at!(takes, c) >> id & 1 != 0) };
        let top = self.reserve_top(p);
        if top != NONE {
            if next >> top & 1 != 0 {
                out.push(RF);
            }
            if some >> top & 1 != 0 {
                out.push(20 << RATE | RT | room(top) << 9);
            }
        }
        let free = p.empty();
        // Next to go home, and in a column.
        let due = next & !p.drawable & !at!(self.held, p.left & 15);
        for a in 0..COLS {
            let last = p.top(a);
            if last == NONE {
                continue;
            }
            let from = (a as u32) << 3;
            if next >> last & 1 != 0 {
                out.push(1 << RATE | TF | from);
            }
            let foot = at!(p.feet, a) as u32;
            let whole = other(foot, a);
            if whole.is_none() && due & !bit(last) == 0 {
                continue; // no need to walk down it
            }
            let chain = &mut self.chain; // not wiped: only what's written is read
            let mut n = 0u32;
            let mut x = last;
            while x != NONE {
                put!((*chain), n & 63, x as u8);
                n += 1;
                x = p.under(x);
            }
            for i in (1..n).rev() {
                if next >> at!(chain, i & 63) & 1 != 0 {
                    let above = at!(chain, (i - 1) & 63) as u32;
                    if let Some(b) = other(above, a).or(free) {
                        out.push(2 << RATE | TH | from | (b as u32) << 9 | i << 11);
                    }
                }
            }
            if let Some(b) = whole {
                out.push(30 << RATE | TT | from | (b as u32) << 9 | n << 11);
            }
        }
        self.reach(p, if free.is_some() { u64::MAX } else { next | some }, |pos, id| {
            if next >> id & 1 != 0 {
                out.push(10 << RATE | PF | pos << 3);
            }
            if some >> id & 1 != 0 {
                out.push(40 << RATE | PT | pos << 3 | room(id) << 9);
            }
            if let Some(b) = free {
                out.push(50 << RATE | PT | pos << 3 | (b as u32) << 9);
            }
        });
        sort_moves(&mut out[start..]);
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let from = m >> 3 & 63;
        let a = from as usize & 3;
        let to = (m >> 9) as usize & 3;
        match m & 7 {
            TF => {
                let id = p.top(a);
                p.lift(a, id);
                p.go_home(id);
            }
            RF | RT => {
                let id = self.reserve_top(p);
                p.left -= 1;
                if m & 7 == RF {
                    p.go_home(id);
                } else {
                    p.land(to, id, id);
                }
            }
            TT | TH => {
                let top = p.top(a);
                let mut head = top;
                for _ in 1..m >> 11 & 63 {
                    head = p.under(head);
                }
                p.lift(a, head);
                p.land(to, head, top);
                if m & 7 == TH {
                    let id = p.top(a);
                    p.lift(a, id);
                    p.go_home(id);
                }
            }
            kind => {
                let at = nth(p.talon, from - 1);
                let id = at!(self.talon, at & 63) as u32;
                p.talon ^= 1 << at;
                p.drawable ^= bit(id);
                p.drawn = from as u8 - 1;
                if kind == PF {
                    p.go_home(id);
                } else {
                    p.land(to, id, id);
                }
            }
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        if let Some(m) = Self::fill(p) {
            return m as i32;
        }
        let next = next_home(p.home);
        let safe = |id: u32| next >> id & 1 != 0 && bare(p.home, id); // NONE is never next
        if safe(self.reserve_top(p)) {
            return RF as i32;
        }
        (0..COLS).find(|&c| safe(p.top(c))).map_or(-1, |c| (TF | (c as u32) << 3) as i32)
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        self.stuck(p)
    }

    #[inline(always)]
    fn blurs(&self, p: &Pos) -> bool {
        (p.on.low | p.on.high).count_ones() >= ROUND - 1
            && (0..COLS).any(|c| {
                let (mut n, mut x) = (0, p.top(c));
                while x != NONE {
                    n += 1;
                    x = p.under(x);
                }
                n >= ROUND
            })
    }

    fn how(&self) -> How {
        How::Beam(self.weights)
    }

    #[inline(always)]
    fn mood(&self, p: &Pos, likes: &Likes) -> i32 {
        -(0..4).map(|s| likes[s] * (p.home >> SUIT_SHIFT[s] & 15) as i32).sum::<i32>()
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let [w_home, w_reserve, w_talon, w_next, w_under, w_second] = self.w;
        let h = p.home;
        let two = (h & 0x0f0f) + (h >> 4 & 0x0f0f);
        let home = (two & 255) + (two >> 8);
        let mut sum = w_home * (52 - home as i32) + w_reserve * p.left as i32 + w_talon * p.talon.count_ones() as i32;
        let next = next_home(h);
        // A whole suit's next is no card, so it's in neither.
        sum += w_next * (next & p.drawable).count_ones() as i32;
        let mut x = next & at!(self.held, p.left & 15);
        while x != 0 {
            sum += w_under * (p.left as i32 - 1 - at!(self.reserve_at, x.trailing_zeros()) as i32);
            x &= x - 1;
        }
        if p.left > 1 {
            let (first, second) = (at!(self.reserve, p.left - 1) as u32, at!(self.reserve, p.left - 2) as u32);
            let goes = next | kids(first) | kids(p.top(0)) | kids(p.top(1)) | kids(p.top(2)) | kids(p.top(3));
            sum -= w_second * (goes >> second & 1) as i32;
        }
        sum
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.home == ALL_HOME
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.home as u64 | (p.left as u64) << 16 | (p.stand() as u64) << 24 | (p.sorted_feet() as u64) << 32, 0, p.talon)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.home == b.home && a.talon == b.talon && a.left == b.left && a.stand() == b.stand() && a.sorted_feet() == b.sorted_feet()
    }
}
