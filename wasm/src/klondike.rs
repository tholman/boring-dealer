// Klondike, as ../../src/games/klondike/bits.ts plays it: what each part of a
// position says is explained there.

use alloc::vec::Vec;
use crate::bits::*;
use crate::pairs::Pairs;
use crate::search::{sort_moves, Game, How, Likes, Weights, RATE};

const COLS: usize = 7;
const TF: u32 = 0;
const PF: u32 = 1;
const TT: u32 = 2;
const PT: u32 = 3;
const FT: u32 = 4;
const TH: u32 = 5;
/// Ids of the aces by suit; a card is its ace + 2 * (rank - 1).
const ACE: [u32; 4] = [0, 32, 33, 1];
const KINGS: u64 = 0x0300_0000_0300_0000;

#[derive(Clone, Copy)]
pub struct Pos {
    home: u32,
    left: u32,  // cards never moved, 4 bits a column
    talon: u32, // cards left | drawn << 24 | reversed << 29
    risky: u32, // not 0: a move since the last position kept could have left it stuck
    on: Links,
    tops: Tops,
}

pub struct Klondike {
    draw: u32,
    reverse: bool,
    weights: Weights,
    w: [i32; 5], // KlondikeScore in rules.ts: home, down, under, talon, next
    thirds: bool, // only every third card of the talon can be reached
    dealt: [u8; COLS * 16],
    talon: [u8; 32],
    talon_at: [u8; 64],
    talon_set: [[u64; 256]; 3], // the cards of eight talon places, by which are left
    under: [[u64; 16]; COLS],   // the cards under a column's top never-moved one, by how many are left
    deal: Pairs,
}

impl Klondike {
    pub const fn new() -> Self {
        Klondike { draw: 3, reverse: false, weights: Weights::NONE, w: [0; 5], thirds: false, dealt: [0; COLS * 16], talon: [0; 32], talon_at: [0; 64], talon_set: [[0; 256]; 3], under: [[0; 16]; COLS], deal: Pairs::new() }
    }

    #[inline(always)]
    fn untouched(p: &Pos, c: usize) -> u32 {
        (p.left >> (4 * c)) & 15
    }

    /// Takes `id`, the foot of what is moving, off column c; returns what it sat on.
    #[inline(always)]
    fn lift(&self, p: &mut Pos, c: usize, id: u32) -> u32 {
        let on = p.on.unlink(id);
        if on != NONE {
            return on;
        }
        let n = Self::untouched(p, c);
        if n == 0 {
            return NONE; // a King that came to an empty column
        }
        p.left -= 1 << (4 * c);
        if n == 1 {
            return NONE;
        }
        let next = at!(self.dealt, c * 16 + n as usize - 2) as u32;
        // A King at the foot of its own column is as one that came to an empty one.
        if n == 2 && rank_of(next) == 13 {
            p.left -= 1 << (4 * c);
        }
        next
    }

    /// The run from `foot` up to `top` lands on column c.
    #[inline(always)]
    fn land(p: &mut Pos, c: usize, foot: u32, top: u32) {
        let on = p.tops.get(c);
        if on == NONE {
            p.risky = 1;
        } else {
            // With the parent's twin on the table too, nobody is in the way.
            p.risky |= ((p.tops.set | p.on.low | p.on.high) >> (on ^ 1) & 1 == 0) as u32;
            p.on.link(foot, on);
        }
        p.tops.put(c, top);
    }

    /// The talon in draw order.
    #[inline(always)]
    fn read_talon(&self, p: &Pos, cards: &mut [u8; 32]) -> u32 {
        let mut x = p.talon & 0xffffff;
        let n = x.count_ones();
        let back = p.talon >> 29 != 0;
        let mut i = 0;
        while x != 0 {
            let card = at!(self.talon, x.trailing_zeros());
            put!(cards, if back { n - 1 - i } else { i }, card);
            i += 1;
            x &= x - 1;
        }
        n
    }

    /// Where a talon move can start: on from here, then each later pass. Calls f(place, recycles, card), once each per direction.
    #[inline(always)]
    fn reach(&self, p: &Pos, mut f: impl FnMut(u32, u32, u32)) {
        let mut cards = [0; 32];
        let n = self.read_talon(p, &mut cards);
        if n == 0 {
            return;
        }
        let drawn = (p.talon >> 24) & 31;
        let mut was = [1u32; 2];
        let mut see = |pos: u32, r: u32| {
            let seen = &mut was[(r & 1) as usize];
            if *seen >> pos & 1 != 0 {
                return;
            }
            *seen |= 1 << pos;
            f(pos, r, at!(cards, if r & 1 == 1 { n - pos } else { pos - 1 }) as u32);
        };
        if drawn > 0 {
            see(drawn, 0);
        }
        for pass in 0..if self.reverse { 3 } else { 2 } {
            let r = if self.reverse { pass } else { 0 };
            let mut x = if pass == 0 { drawn + self.draw } else { self.draw };
            loop {
                see(x.min(n), r);
                if x >= n {
                    break;
                }
                x += self.draw;
            }
        }
    }

    /// reach() for draw 1, where every card can be had, but only those of `some` in it: found one by one, not by going through them all.
    #[inline(never)]
    fn reach_some(&self, p: &Pos, some: u64, mut f: impl FnMut(u32, u32, u32)) {
        if self.reverse {
            return self.reach(p, |pos, r, id| if some & bit(id) != 0 { f(pos, r, id) });
        }
        let left = p.talon & 0xffffff;
        let drawn = p.talon >> 24 & 31;
        let mut hits = 0u64; // by place
        let mut x = self.hand(left) & some;
        while x != 0 {
            hits |= 1 << (left & ((2 << at!(self.talon_at, x.trailing_zeros())) - 1)).count_ones();
            x &= x - 1;
        }
        // On from here, then from the start.
        let on = hits >> drawn << drawn;
        for mut hits in [on, hits ^ on] {
            while hits != 0 {
                let pos = hits.trailing_zeros();
                f(pos, 0, at!(self.talon, nth(left as u64, pos - 1)) as u32);
                hits &= hits - 1;
            }
        }
    }

    /// The talon as counted in a key: standing at the start, at a third card or at the end is all the same.
    #[inline(always)]
    fn stand(&self, p: &Pos) -> u32 {
        let drawn = (p.talon >> 24) & 31;
        let left = p.talon & 0xffffff;
        if self.draw == 1 || drawn % 3 == 0 || drawn == left.count_ones() { left } else { p.talon }
    }

    /// The first column `id` can land on. There must be one.
    #[inline(always)]
    fn place(p: &Pos, id: u32) -> u32 {
        let king = rank_of(id) == 13;
        let mut b = 0;
        while b < COLS - 1 && !(if king { p.tops.get(b) == NONE } else { sits_on(id, p.tops.get(b)) }) {
            b += 1;
        }
        b as u32
    }

    /// A talon card's move to the table, but for where it is in the talon.
    #[inline(always)]
    fn to_table(p: &Pos, id: u32) -> u32 {
        (if rank_of(id) == 13 { 40 } else { 30 }) << RATE | PT | Self::place(p, id) << 8
    }

    /// The move of column a's whole face-up run, from `foot` up.
    #[inline(always)]
    fn whole(p: &Pos, a: usize, foot: u32) -> u32 {
        TT | (a as u32) << 3 | Self::place(p, foot) << 8 | (rank_of(foot) - rank_of(p.tops.get(a)) + 1) << 11
    }

}

/// The cards that go on these ranks of a colour: a rank down, the other colour, both suits.
#[inline(always)]
const fn below(ranks: u64) -> u64 {
    ((ranks | ranks << 1).rotate_left(32) >> 2) & 0x3fff_ffff_3fff_ffff
}

/// The lower bit of every pair of twins.
const TWINS: u64 = 0x5555_5555_5555_5555;
/// Of each card's two parents, the lower.
#[inline(always)]
const fn above(set: u64) -> u64 {
    ((set | set >> 1) & TWINS).rotate_left(32) << 2
}
impl Klondike {
    /// The cards at these places of the talon, as a set.
    #[inline(always)]
    fn hand(&self, x: u32) -> u64 {
        at!(self.talon_set[0], x & 255) | at!(self.talon_set[1], x >> 8 & 255) | at!(self.talon_set[2], x >> 16 & 255)
    }

    /// Some face-down card can never be turned up: isStuck in rules.ts, on sets of cards.
    #[inline(never)]
    fn stuck(&self, p: &Pos) -> bool {
        let mut hidden = 0;
        for c in 0..COLS {
            let under = unsafe { self.under.get_unchecked(c) };
            hidden |= at!(under, Self::untouched(p, c));
        }
        if hidden == 0 {
            return false;
        }
        let mut home = 0u64;
        for suit in 0..4 {
            home |= (((1u64 << (2 * ((p.home >> SUIT_SHIFT[suit]) & 15))) - 1) & 0x5555_5555) << ACE[suit];
        }
        let talon = p.talon & 0xffffff;
        let mut table = DECK & !(self.hand(talon) | home) & !hidden;
        // The talon's places: those that can be reached, those waiting for a card before them to go, and for two.
        let (mut near, mut first, mut second) = (talon, 0, 0);
        if self.thirds && talon != 0 {
            first = thirds(talon, 2);
            second = thirds(talon, 1);
            near = talon & !(first | second) | 1 << high_bit(talon);
            let drawn = p.talon >> 24 & 31;
            if drawn % 3 != 0 {
                let mut from = talon;
                for _ in 1..drawn {
                    from &= from - 1;
                }
                near |= (if drawn % 3 == 1 { first } else { second }) & from;
            }
        }
        let mut hand = self.hand(near) | home;
        let mut taken = 0u32; // the places of cards that could be taken
        let mut took = 0; // those cards
        let mut left = p.left;
        let mut empty = p.tops.at[0] == NONE as u8 || p.tops.at[1] == NONE as u8 || p.tops.at[2] == NONE as u8 || p.tops.at[3] == NONE as u8 || p.tops.at[4] == NONE as u8 || p.tops.at[5] == NONE as u8 || p.tops.at[6] == NONE as u8;
        let mut kings = table & KINGS;
        if kings != 0 {
            for c in 0..COLS {
                let n = Self::untouched(p, c) as usize;
                if n > 1 {
                    kings &= !bit(at!(self.dealt, c * 16 + n - 1) as u32);
                }
            }
        }
        let sits = p.on.low | p.on.high;
        let mut goes = 0;
        loop {
            // Twins: two cards of one rank and colour. A card on the table stays where it is until it can go
            // home, or its parent's twin is there to hop to. Till then it pins its parent down, and keeps its
            // own twin off it.
            let stay = sits & !goes;
            let pins = stay & !below(table & table >> 1 & TWINS);
            let pinned = above(pins & p.on.low) | above(pins & p.on.high) << 1;
            let barred = (stay & TWINS) << 1 | stay >> 1 & TWINS;
            // Cards that could go home: each suit, up to its first one out of reach.
            let before = (goes, table, empty);
            let out = !(table | hand) | pinned;
            for suit in 0..4 {
                let suited = 0x5555_5555u64 << ACE[suit];
                let first = out & suited;
                goes |= (first & first.wrapping_neg()).wrapping_sub(1) & suited;
            }
            // Cards in hand that could be put on the table.
            let mut lands;
            loop {
                let (low, high) = (table & TWINS, table >> 1 & TWINS);
                lands = below(low | high) & !barred | below(low & high) | if empty { KINGS } else { 0 };
                let more = lands & hand & !table;
                if more == 0 {
                    break;
                }
                table |= more;
            }
            // A King going home leaves its column empty, unless there are cards under him to turn up.
            if !empty && goes & kings != 0 {
                empty = true;
            }
            let mut moved = (goes, table, empty) != before;
            if near != talon {
                let mut x = hand & !home & (goes | table) & !took;
                if x != 0 {
                    took |= x;
                    let mut more = 0;
                    while x != 0 {
                        let at = at!(self.talon_at, x.trailing_zeros()) as u32;
                        x &= x - 1;
                        taken |= 1 << at;
                        let before = talon & ((1 << at) - 1);
                        if before != 0 {
                            more |= 1 << high_bit(before);
                        }
                    }
                    let one = taken & taken.wrapping_neg();
                    let two = (taken ^ one) & (taken ^ one).wrapping_neg();
                    more |= first & !(one | one - 1);
                    if two != 0 {
                        more |= second & !(two | two - 1);
                    }
                    more &= !near;
                    if more != 0 {
                        near |= more;
                        hand |= self.hand(more);
                        moved = true;
                    }
                }
            }
            for c in 0..COLS {
                let mut n = left >> (4 * c) & 15;
                while n > 0 && (goes | lands) & bit(at!(self.dealt, c * 16 + n as usize - 1) as u32) != 0 {
                    n -= 1;
                    left -= 1 << (4 * c);
                    moved = true;
                    if n == 0 {
                        empty = true;
                    } else {
                        table |= bit(at!(self.dealt, c * 16 + n as usize - 1) as u32);
                    }
                }
            }
            // Down to one card a column, all are face up.
            if left & 0x0eee_eeee == 0 && near == talon {
                return false;
            }
            if !moved {
                return true;
            }
        }
    }
}

/// Every third of the places in x, had `before` more come first.
#[inline(always)]
fn thirds(x: u32, before: u32) -> u32 {
    let part = |shift: u32| (THIRD[((before + (x & ((1 << shift) - 1)).count_ones()) % 3) as usize][(x >> shift & 255) as usize] as u32) << shift;
    part(0) | part(8) | part(16)
}
#[inline(always)]
const fn high_bit(x: u32) -> u32 {
    31 - x.leading_zeros()
}

/// Every card there is.
const DECK: u64 = 0x03ff_ffff_03ff_ffff;

impl Game for Klondike {
    type Pos = Pos;
    const DEEP: bool = true;
    fn late(&self) -> bool {
        self.draw == 3 // draw 1 has fewer positions to a deal, and more of them lost
    }
    const FORCES: bool = true;

    /// Draw, reverse, the weights' fifteen, the score's weights, four home counts, cards drawn, the talon's length and cards, then per column its length, face-down cards and all its cards.
    fn load(&mut self, input: &[i32]) -> Option<Pos> {
        let mut input = input.iter().copied();
        let mut next = || input.next().unwrap_or(0);
        self.draw = next() as u32;
        self.reverse = next() & 1 == 1;
        self.thirds = self.draw == 3 && !self.reverse;
        self.weights = Weights::read(&mut next);
        self.w = [next(), next(), next(), next(), next()];
        let home = pack_home(&[next(), next(), next(), next()]);
        let mut p = Pos { home, left: 0, talon: (next() as u32) << 24, risky: 1, on: Links::default(), tops: Tops::EMPTY };
        self.talon_at.fill(255);
        self.deal.clear();
        self.deal.thirds = self.thirds && p.talon == 0; // nothing drawn yet
        let n = next() as usize;
        p.talon |= (1 << n) - 1;
        for i in 0..n {
            let card = next();
            self.deal.talon.push(card as u8);
            let id = lane(card);
            self.talon[i] = id as u8;
            self.talon_at[id as usize] = i as u8;
        }
        for (k, set) in self.talon_set.iter_mut().enumerate() {
            for x in 1..256usize {
                let i = k * 8 + x.trailing_zeros() as usize;
                set[x] = set[x & (x - 1)] | if i < n { bit(self.talon[i] as u32) } else { 0 };
            }
        }
        for c in 0..COLS {
            let (len, down) = (next(), next());
            self.deal.down[c] = down as usize;
            if len == 0 {
                continue;
            }
            if down + 1 > 15 {
                return None;
            }
            for i in 0..len {
                let card = next();
                self.deal.cols[c].push(card as u8);
                let id = lane(card);
                if i <= down {
                    self.dealt[c * 16 + i as usize] = id as u8;
                    p.tops.put(c, id);
                } else {
                    Self::land(&mut p, c, id, id);
                }
            }
            self.under[c][0] = 0;
            self.under[c][1] = 0;
            for i in 1..=down as usize {
                self.under[c][i + 1] = self.under[c][i] | bit(self.dealt[c * 16 + i - 1] as u32);
            }
            if down > 0 || rank_of(self.dealt[c * 16] as u32) != 13 {
                p.left |= (down as u32 + 1) << (4 * c);
            }
        }
        Some(p)
    }

    #[inline(always)]
    fn moves(&mut self, p: &Pos, out: &mut Vec<u32>) {
        let start = out.len();
        let home = p.home;
        let nexts = next_home(home);
        let mut full = true;
        for c in 0..COLS {
            let t = p.tops.get(c);
            if t == NONE {
                full = false;
            } else if fits_home(home, t) {
                out.push(TF | (c as u32) << 3);
            }
        }
        // Cards with somewhere to land: a rank under a top and the other colour, or a King on an empty column.
        let ranks = (p.tops.set | p.tops.set >> 1) & 0x0155_5555_0155_5555;
        let room = ((ranks | ranks << 1).rotate_left(32) >> 2) & 0x00ff_ffff_00ff_ffff | if full { 0 } else { KINGS };

        let mut free = 0u64; // cards that can land whenever there is room
        for suit in 0..4 {
            let count = (home >> SUIT_SHIFT[suit]) & 15;
            if count < 1 || count == 13 {
                continue;
            }
            // The next card of the suit, if something lies on it.
            let id = ACE[suit] + 2 * count;
            let child = ((id >> 5) ^ 1) << 5 | 2 * (count - 1);
            let head = if p.on.of(child) == id { child } else if p.on.of(child | 1) == id { child | 1 } else { continue };
            free |= bit(head);
            if room & bit(head) == 0 {
                continue;
            }
            for a in 0..COLS {
                // Its column is the one whose run comes down through it.
                let mut n = 0;
                let mut x = p.tops.get(a);
                while x != NONE && rank_of(x) <= count {
                    n += 1;
                    x = p.on.of(x);
                }
                if x == id {
                    out.push(1 << RATE | TH | (a as u32) << 3 | Self::place(p, head) << 8 | n << 11);
                }
            }
        }

        let mut spare = 0u64; // draw 1: the talon, all of it at hand
        if self.draw == 1 {
            spare = self.hand(p.talon & 0xffffff);
            if spare & nexts != 0 {
                self.reach_some(p, nexts, |pos, r, id| {
                    if nexts & bit(id) != 0 {
                        out.push(10 << RATE | PF | pos << 3 | r << 15);
                    }
                });
            }
        } else {
            self.reach(p, |pos, r, id| {
                free |= bit(id);
                if (nexts | room) & bit(id) != 0 {
                    if nexts & bit(id) != 0 {
                        out.push(10 << RATE | PF | pos << 3 | r << 15);
                    }
                    if room & bit(id) != 0 {
                        out.push(Self::to_table(p, id) | pos << 3 | r << 15);
                    }
                }
            });
        }

        let mut feet = 0u64; // cards that would leave an empty column
        for a in 0..COLS {
            let left = Self::untouched(p, a);
            if left == 0 {
                continue;
            }
            let foot = at!(self.dealt, a * 16 + left as usize - 1) as u32;
            if left == 1 {
                feet |= bit(foot);
                continue;
            }
            free |= bit(foot);
            if room & bit(foot) != 0 {
                out.push((21 - left) << RATE | Self::whole(p, a, foot));
            }
        }

        // Cards that could come back: the foundations' tops, from the threes up.
        let mut returns = 0u64;
        for suit in 0..4 {
            let count = (home >> SUIT_SHIFT[suit]) & 15;
            if count >= 3 {
                returns |= bit(ACE[suit] + 2 * (count - 1));
            }
        }
        returns &= room;
        let leave = full && feet & room != 0;
        if returns | spare & room != 0 || leave {
            let gone = (0..4).fold(0, |all, suit| all | (((1u64 << (2 * ((home >> SUIT_SHIFT[suit]) & 15))) - 1) & 0x5555_5555) << ACE[suit]);
            // What each card is worth, a rank at a time: the cards something useful could land on, and those worth taking back.
            let weigh = |free: u64| {
                let (mut holds, mut back) = (0u64, 0u64);
                let mut useful = (free >> 2 & 0x3_0000_0003).rotate_left(32); // the rank below, by the colour it lands on
                let mut v = 0u64;
                for rank in 2..13 {
                    let s = 2 * rank;
                    let on = ((useful | useful >> 1) & 0x1_0000_0001) * 3;
                    v |= on;
                    holds |= on << s;
                    back |= v << s;
                    useful = ((free >> s | on & spare >> s | v & gone >> s) & 0x3_0000_0003).rotate_left(32);
                }
                (useful != 0, holds, back)
            };
            let (mut king, mut holds, mut back) = weigh(free);
            if king && feet != 0 {
                (king, holds, back) = weigh(free | feet);
            }
            // Something would land on these, and couldn't do so already on their twins.
            let twins = (p.tops.set & 0x5555_5555_5555_5555) << 1 | p.tops.set >> 1 & 0x5555_5555_5555_5555;
            let needed = holds & !twins & room;
            if spare & needed != 0 {
                self.reach_some(p, needed, |pos, r, id| {
                    if needed & bit(id) != 0 {
                        out.push(Self::to_table(p, id) | pos << 3 | r << 15);
                    }
                });
            }
            if king && leave {
                for a in 0..COLS {
                    let foot = at!(self.dealt, a * 16) as u32;
                    if Self::untouched(p, a) == 1 && room & bit(foot) != 0 {
                        out.push(55 << RATE | Self::whole(p, a, foot));
                    }
                }
            }
            // `back` of the card below: it goes up a rank to the card itself.
            returns &= needed | back << 2;
            for suit in 0..4 {
                let count = (home >> SUIT_SHIFT[suit]) & 15;
                let id = ACE[suit] + 2 * count.wrapping_sub(1);
                if count >= 3 && returns & bit(id) != 0 {
                    out.push(80 << RATE | FT | (suit as u32) << 3 | Self::place(p, id) << 8);
                }
            }
        }
        sort_moves(&mut out[start..]);
    }

    #[inline(never)]
    fn play(&mut self, p: &mut Pos, m: u32) -> bool {
        let from = (m >> 3) & 31;
        let c = from as usize & 7;
        let to = (m >> 8) as usize & 7;
        match m & 7 {
            TF => {
                p.risky = 1;
                let id = p.tops.get(c);
                let on = self.lift(p, c, id);
                p.tops.put(c, on);
                p.home += 1 << home_shift(id);
            }
            TT | TH => {
                let top = p.tops.get(c);
                let mut foot = top;
                for _ in 1..(m >> 11) & 15 {
                    foot = p.on.of(foot);
                }
                let on = self.lift(p, c, foot);
                p.tops.put(c, on);
                Self::land(p, to, foot, top);
                if m & 7 == TH {
                    p.risky = 1;
                    let id = p.tops.get(c);
                    let on = self.lift(p, c, id);
                    p.tops.put(c, on);
                    p.home += 1 << home_shift(id);
                }
            }
            FT => {
                let shift = at!(SUIT_SHIFT, from & 3);
                let id = at!(ACE, from & 3) + 2 * (((p.home >> shift) & 15) - 1);
                p.home -= 1 << shift;
                Self::land(p, to, id, id);
            }
            kind => {
                let r = (m >> 15) & 3;
                let n = (p.talon & 0xffffff).count_ones();
                // The place of the card in draw order, then among the cards left as they were dealt.
                let place = if r & 1 == 1 { n - from } else { from - 1 };
                let place = if p.talon >> 29 != 0 { n - 1 - place } else { place };
                let mut x = p.talon & 0xffffff;
                for _ in 0..place {
                    x &= x - 1;
                }
                let at = x.trailing_zeros();
                let id = at!(self.talon, at) as u32;
                let left = (p.talon & 0xffffff) ^ 1 << at;
                // One card or none reads the same both ways.
                let way = if left & left.wrapping_sub(1) != 0 { p.talon >> 29 ^ r & 1 } else { 0 };
                p.talon = left | (from - 1) << 24 | way << 29;
                p.risky |= self.thirds as u32; // the others may no longer be at a third place
                if kind == PF {
                    p.home += 1 << home_shift(id);
                } else {
                    Self::land(p, to, id, id);
                }
            }
        }
        true
    }

    #[inline(always)]
    fn forced(&mut self, p: &Pos) -> i32 {
        let home = p.home;
        // Is the next card of any suit on top at all? Mostly not.
        if next_home(home) & p.tops.set != 0 {
            for c in 0..COLS {
                let t = p.tops.get(c);
                if t != NONE && fits_home(home, t) && safe_home(home, t) {
                    return (TF | (c as u32) << 3) as i32;
                }
            }
        }
        if self.draw == 1 && !self.reverse {
            // The first in the talon of the suits' next cards.
            let left = p.talon & 0xffffff;
            let mut first = 24;
            for suit in 0..4 {
                let id = ACE[suit] + 2 * ((home >> SUIT_SHIFT[suit]) & 15);
                let t = at!(self.talon_at, id & 63) as u32;
                if t < first && left >> t & 1 == 1 && safe_home(home, id) {
                    first = t;
                }
            }
            if first < 24 {
                return (PF | ((left & ((1 << first) - 1)).count_ones() + 1) << 3) as i32;
            }
        }
        -1
    }

    fn hopeless(&mut self) -> bool {
        self.deal.hopeless()
    }

    #[inline(always)]
    fn dead(&self, p: &Pos) -> bool {
        #[cfg(feature = "check")]
        assert!(p.risky != 0 || !self.stuck(p));
        p.risky != 0 && self.stuck(p)
    }

    #[inline(always)]
    fn keep(&self, p: &mut Pos) {
        p.risky = 0;
    }

    fn how(&self) -> How {
        How::Beam(self.weights)
    }

    #[inline(always)]
    fn mood(&self, p: &Pos, likes: &Likes) -> i32 {
        let suits = (0..4).map(|s| likes[s] * (p.home >> SUIT_SHIFT[s] & 15) as i32).sum::<i32>();
        (0..COLS).map(|c| likes[4 + c] * (Self::untouched(p, c) as i32 - 1).max(0)).sum::<i32>() - suits
    }

    #[inline(always)]
    fn score(&self, p: &Pos) -> i32 {
        let [w_home, w_down, w_under, w_talon, w_next] = self.w;
        let h = p.home;
        let home = (h & 15) + (h >> 4 & 15) + (h >> 8 & 15) + (h >> 12);
        let talon = p.talon & 0xffffff;
        let mut sum = w_home * (52 - home as i32) + w_talon * talon.count_ones() as i32;
        for c in 0..COLS {
            let down = (Self::untouched(p, c) as i32 - 1).max(0);
            sum += w_down * down + w_under * down * (down - 1) / 2;
        }
        sum + w_next * (self.hand(talon) & next_home(h)).count_ones() as i32
    }

    #[inline(always)]
    fn won(&self, p: &Pos) -> bool {
        p.home == ALL_HOME
    }

    #[inline(always)]
    fn hash(&self, p: &Pos) -> u32 {
        hash3(p.home as u64 | (p.left as u64) << 16, 0, self.stand(p) as u64)
    }

    #[inline(always)]
    fn same(&self, a: &Pos, b: &Pos) -> bool {
        a.home == b.home && a.left == b.left && self.stand(a) == self.stand(b)
    }
}
