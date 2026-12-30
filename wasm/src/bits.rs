// Cards as bits, as ../../src/bits: here both colours fit one 64-bit word, so
// a card's lane id is its bit. Black 0..25, red 32..57, two to a rank.

/// No card. Its bit is never a card's.
pub const NONE: u32 = 63;
pub const NO_TOPS: [u8; 8] = [NONE as u8; 8];

/// Card code (suit * 13 + rank - 1; spades, hearts, diamonds, clubs) to lane id.
pub const fn lane(card: i32) -> u32 {
    let (suit, rank) = (card as u32 / 13, card as u32 % 13);
    ((suit == 1 || suit == 2) as u32) << 5 | rank * 2 + (suit >= 2) as u32
}
pub const fn rank(card: i32) -> u32 {
    card as u32 % 13 + 1
}
#[inline(always)]
pub const fn bit(id: u32) -> u64 {
    1 << (id & 63)
}
#[inline(always)]
pub const fn rank_of(id: u32) -> u32 {
    ((id & 31) >> 1) + 1
}
/// The lower of the two that could hold `id` in alternating colours; the other is one more. Not for kings.
#[inline(always)]
pub const fn parent_of(id: u32) -> u32 {
    (((id >> 5) ^ 1) << 5) | (((id & 31) | 1) + 1)
}
#[inline(always)]
pub const fn sits_on(id: u32, on: u32) -> bool {
    on != NONE && (parent_of(id) | 1) == (on | 1)
}
/// Is either card that could hold `id` in this set?
#[inline(always)]
pub const fn has_parent(id: u32, set: u64) -> bool {
    (set >> parent_of(id)) & 3 != 0
}

// Foundations: how many of each suit are home, 4 bits each: spades, clubs, hearts, diamonds.
pub const ALL_HOME: u32 = 0xdddd;
/// By suit: spades, hearts, diamonds, clubs.
pub const SUIT_SHIFT: [u32; 4] = [0, 8, 12, 4];

#[inline(always)]
pub const fn home_shift(id: u32) -> u32 {
    ((id >> 5) << 3) | ((id & 1) << 2)
}
#[inline(always)]
pub const fn fits_home(home: u32, id: u32) -> bool {
    (home >> home_shift(id)) & 15 == (id & 31) >> 1
}
/// The next card of each suit. A whole suit's next is past its last card.
#[inline(always)]
pub const fn next_home(home: u32) -> u64 {
    1 << (2 * (home & 15)) | 2 << (2 * ((home >> 4) & 15)) | 1 << (32 + 2 * ((home >> 8) & 15)) | 2 << (32 + 2 * ((home >> 12) & 15))
}
/// No tableau card can ever need `id` again.
#[inline(always)]
pub const fn safe_home(home: u32, id: u32) -> bool {
    let below = (id & 31) >> 1;
    if below <= 1 {
        return true;
    }
    let other = home >> (((id >> 5) ^ 1) << 3);
    other & 15 >= below && (other >> 4) & 15 >= below && (home >> home_shift(id ^ 1)) & 15 >= below - 1
}
/// The counts at the start of the input, by suit.
pub fn pack_home(count: &[i32]) -> u32 {
    (0..4).fold(0, |home, suit| home | (count[suit] as u32) << SUIT_SHIFT[suit])
}

/// Which card sits on which: a moved card is on the lower or the upper of its two parents.
#[derive(Clone, Copy, PartialEq, Default)]
pub struct Links {
    pub low: u64,
    pub high: u64,
}
impl Links {
    /// What `id` is linked to, or NONE.
    #[inline(always)]
    pub fn of(&self, id: u32) -> u32 {
        if (self.low >> id) & 1 != 0 {
            parent_of(id)
        } else if (self.high >> id) & 1 != 0 {
            parent_of(id) | 1
        } else {
            NONE
        }
    }
    #[inline(always)]
    pub fn link(&mut self, id: u32, on: u32) {
        *(if on & 1 == 0 { &mut self.low } else { &mut self.high }) |= bit(id);
    }
    #[inline(always)]
    pub fn unlink(&mut self, id: u32) -> u32 {
        let on = self.of(id);
        self.low &= !bit(id);
        self.high &= !bit(id);
        on
    }
}

/// The columns' top cards, by column and as a set.
#[derive(Clone, Copy)]
pub struct Tops {
    pub at: [u8; 8],
    pub set: u64,
}
impl Tops {
    pub const EMPTY: Tops = Tops { at: NO_TOPS, set: 0 };
    #[inline(always)]
    pub fn get(&self, c: usize) -> u32 {
        at!(self.at, c) as u32
    }
    #[inline(always)]
    pub fn put(&mut self, c: usize, id: u32) {
        // NONE's bit comes and goes, and no card has it.
        self.set = (self.set ^ bit(self.get(c)) ^ bit(id)) & !bit(NONE);
        put!(self.at, c, id as u8);
    }
}

const K1: u64 = 0x9e3779b97f4a7c15;
const K2: u64 = 0xbf58476d1ce4e5b9;
const K3: u64 = 0xd6e8feb86659fd93;
#[inline(always)]
pub const fn hash1(a: u64) -> u32 {
    let x = a.wrapping_mul(K1);
    (x ^ x >> 32) as u32
}
#[inline(always)]
pub const fn hash3(a: u64, b: u64, c: u64) -> u32 {
    let x = a.wrapping_mul(K1) ^ b.wrapping_mul(K2).rotate_left(23) ^ c.wrapping_mul(K3).rotate_left(47);
    hash1(x ^ x >> 29)
}

// Cards left of each rank, 4 bits a rank, in two words: ranks 1, 3, .. 13 and
// 2, 4, .. 12. For the games that play one rank up or down (Golf, TriPeaks).
pub const ODD: [u32; 16] = rank_words(1);
pub const EVEN: [u32; 16] = rank_words(0);
const fn rank_words(odd: usize) -> [u32; 16] {
    let mut out = [0; 16];
    let mut r = 1;
    while r <= 13 {
        if r & 1 == odd {
            out[r] = 1 << (2 * (r + odd - 2));
        }
        r += 1;
    }
    out
}
/// The counts in the even word; the bits above say how many cards are left.
pub const COUNTS: u32 = 0xffffff;
pub const LEFT: u32 = 24;
/// Some rank's `need` (0..5) is over its `supply` (0..8).
#[inline(always)]
pub const fn short(supply: u32, need: u32) -> bool {
    let seven = supply - ((supply >> 3) & 0x1111111); // an 8 reads as 7, so nothing carries
    (seven + 0x8888888 - need) & 0x8888888 != 0x8888888
}
/// Can't every card needed have a card of its own, a rank away? A group of ranks
/// can want more than its neighbours hold though no one rank does. `need` and `have`
/// are count words, `left` what the rank under the first has to give. Lowest rank first,
/// each taking from below before above, is the best there is, so what it says is exact.
#[inline(always)]
pub const fn short_group(need: u32, have: u32, mut left: i32) -> bool {
    let mut bad = 0;
    let mut i = 0;
    while i < 28 {
        let short = (need >> i & 15) as i32 - left;
        left = (have >> i & 15) as i32 - (short & !(short >> 31));
        bad |= left;
        i += 4;
    }
    bad < 0
}
/// Some run of neighbouring ranks still to play (count words) has nothing to start it: no card
/// of `free` next to any of it. Two cards can each be the other's match, but not the first.
#[inline(always)]
pub const fn no_start(odd: u32, even: u32, free_odd: u32, free_even: u32) -> bool {
    let (ranks, free) = (ranks(odd, even), ranks(free_odd, free_even));
    let start = (free << 2 | free >> 2) & ranks;
    // From the lowest rank of each run a carry climbs until it meets a start, or comes out on top.
    let gaps = ranks << 1;
    ((ranks & !start | gaps) + (ranks & !(ranks << 2))) & !(ranks | gaps) & 0x5555555 != 0
}
/// Which ranks have a card: rank r at bit 2r - 2.
const fn ranks(odd: u32, even: u32) -> u32 {
    let (odd, even) = (odd | odd >> 1, even | even >> 1);
    (odd | odd >> 2) & 0x1111111 | ((even | even >> 2) & 0x1111111) << 2
}
/// Bit q set when rank q is one away from rank r. `wrap`: King and Ace are neighbours.
pub const fn neighbours(wrap: bool) -> [u32; 14] {
    let mut out = [0; 14];
    let mut r = 1;
    while r <= 13 {
        let up = if r < 13 { r + 1 } else if wrap { 1 } else { 0 };
        let down = if r > 1 { r - 1 } else if wrap { 13 } else { 0 };
        out[r] = (if up > 0 { 1 << up } else { 0 }) | (if down > 0 { 1 << down } else { 0 });
        r += 1;
    }
    out
}

/// Where the bit is that has `n` lower ones below it: halves its way there. For a set with more than `n`.
#[inline(always)]
pub const fn nth(set: u64, mut n: u32) -> u32 {
    let (mut x, mut at, mut half) = (set, 0, 32);
    while half > 0 {
        let below = (x & ((1 << half) - 1)).count_ones();
        let up = (n >= below) as u32;
        n -= below * up;
        at += half * up;
        x >>= half * up;
        half /= 2;
    }
    at
}

/// By how many came before, mod 3, and which of eight places have a card: every third card's place.
pub const THIRD: [[u8; 256]; 3] = {
    let mut all = [[0; 256]; 3];
    let mut i = 0;
    while i < 3 * 256 {
        let (mut k, mut x) = (i / 256, i % 256);
        while x != 0 {
            if k % 3 == 2 {
                all[i / 256][i % 256] |= 1 << x.trailing_zeros();
            }
            k += 1;
            x &= x - 1;
        }
        i += 1;
    }
    all
};
