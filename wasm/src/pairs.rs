// Proves a deal lost without playing it, as ../../src/search/pairs.ts does:
// which two things can ever be true at the same time? It is explained there.
// A fact is a bit, and what each can be true together with is a row of them.

use alloc::vec::Vec;

const WORDS: usize = 8;
type Row = [u64; WORDS];
const NOTHING: Row = [0; WORDS];
const FACTS: usize = 64 * WORDS;

// Where a card is: where it was dealt, in the talon, on either of its two parents, or home.
const DEALT: usize = 0;
const TALON: usize = 1;
const LOW: usize = 2;
const HOME: usize = 4;
const fn at(card: usize, place: usize) -> usize {
    card * 5 + place
}
/// Face up on the table with nothing on it.
const fn clear(card: usize) -> usize {
    260 + card
}
const fn up(card: usize) -> usize {
    312 + card
}
/// The king of a suit is at the bottom of a column he moved to.
const fn king(suit: usize, col: usize) -> usize {
    364 + suit * 7 + col
}
const fn empty(col: usize) -> usize {
    392 + col
}
/// One card before this place of the talon is gone; two are; the card here is.
const fn one(i: usize) -> usize {
    399 + i
}
const fn two(i: usize) -> usize {
    423 + i
}
const fn out(i: usize) -> usize {
    447 + i
}
/// Something from one card up to its parent, dealt above it in the same column, has moved. Yukon has no talon, so these share its bits.
const APART: usize = 399;
const EXTRA: usize = 72;

const COLS: usize = 7;
const NOWHERE: u8 = 255;

const fn parent(card: usize, which: usize) -> usize {
    let suit = match (card / 13, which) {
        (0 | 3, 0) => 1,
        (0 | 3, _) => 2,
        (_, 0) => 0,
        _ => 3,
    };
    suit * 13 + card % 13 + 1
}
#[inline(always)]
fn on(row: &mut Row, fact: usize) {
    row[fact >> 6 & 7] |= 1 << (fact & 63);
}
#[inline(always)]
fn has(row: &Row, fact: usize) -> bool {
    row[fact >> 6 & 7] >> (fact & 63) & 1 != 0
}

/// The facts it needs and the ones it makes true, both in `lists`, and the ones that can't be true after it.
struct Move {
    needs: (u32, u32),
    makes: (u32, u32),
    gone: Row,
    last: u32,
}

/// A deal to judge: the talon, and the columns, bottom first. A card that is in neither is home.
pub struct Pairs {
    pub talon: Vec<u8>,
    /// Only every third card of the talon comes up.
    pub thirds: bool,
    pub cols: [Vec<u8>; COLS],
    pub down: [usize; COLS],
    moves: Vec<Move>,
    lists: Vec<u16>,
    with: Vec<Row>,
    when: Vec<u32>,
}

/// What changes with what is at the bottom of a column.
fn bottoms(c: usize) -> [usize; 5] {
    [empty(c), king(0, c), king(1, c), king(2, c), king(3, c)]
}

/// A card on its way, and what is known of it.
struct Leaving<'a> {
    x: usize,
    /// All the places it can be: it leaves them.
    places: &'a [usize],
    /// A king that is at the bottom of a column: another is no better.
    stays: bool,
    /// The parents that were dealt above their card, with their heights: card, parent, its height, the parent's.
    apart: &'a [(u8, u8, u8, u8)],
}
impl Leaving<'_> {
    /// To its foundation, a parent or an empty column, from one place: what that needs, what it opens up, and what is gone with it.
    #[inline(never)]
    fn leave(&self, all: &mut Pairs, needs: &[usize], opens: &[usize], changes: &[usize], from: usize) {
        let x = self.x;
        let (suit, rank) = (x / 13, x % 13);
        let fresh: &[usize] = if from == TALON { &[clear(x)] } else { &[] }; // it had no top to be clear before
        let bare: &[usize] = if from == TALON { &[] } else { &[clear(x)] };
        let lower: &[usize] = if rank > 0 { &[at(x - 1, HOME)] } else { &[] };
        all.add(&[needs, bare, lower], &[opens, &[at(x, HOME)]], &[self.places, changes, &[clear(x)]]);
        if rank < 12 {
            for w in 0..2 {
                let y = parent(x, w);
                if from == LOW + w {
                    continue;
                }
                let n = self.apart.iter().position(|a| a.0 as usize == x && a.1 as usize == y).map(|n| APART + n);
                all.add(&[needs, &[clear(y)], n.as_slice()], &[opens, fresh, &[at(x, LOW + w)]], &[self.places, changes, fresh, &[clear(y), at(y, HOME), at(y, TALON)]]);
            }
        } else if from == TALON || from == DEALT && !self.stays {
            for c in 0..COLS {
                all.add(&[needs, &[empty(c)]], &[opens, fresh, &[king(suit, c)]], &[self.places, changes, fresh, &bottoms(c)]);
            }
        }
    }
}

impl Pairs {
    pub const fn new() -> Self {
        Pairs { talon: Vec::new(), thirds: false, cols: [const { Vec::new() }; COLS], down: [0; COLS], moves: Vec::new(), lists: Vec::new(), with: Vec::new(), when: Vec::new() }
    }
    pub fn clear(&mut self) {
        self.talon.clear();
        self.thirds = false;
        self.cols.iter_mut().for_each(Vec::clear);
    }

    #[inline(never)]
    fn list(&mut self, facts: &[&[usize]]) -> (u32, u32) {
        let from = self.lists.len() as u32;
        for some in facts {
            self.lists.extend(some.iter().map(|&f| f as u16));
        }
        (from, self.lists.len() as u32)
    }
    #[inline(never)]
    fn add(&mut self, needs: &[&[usize]], makes: &[&[usize]], undoes: &[&[usize]]) {
        let (needs, makes) = (self.list(needs), self.list(makes));
        let mut gone = NOTHING;
        undoes.iter().for_each(|some| some.iter().for_each(|&f| on(&mut gone, f)));
        self.moves.push(Move { needs, makes, gone, last: 0 });
    }

    /// It can't be won.
    #[inline(never)]
    pub fn hopeless(&mut self) -> bool {
        self.moves.clear();
        self.lists.clear();
        let mut start: Vec<usize> = Vec::with_capacity(80);
        let mut place = [HOME; 52];
        let mut under = [NOWHERE; 52];
        let mut column = [0; 52];
        let mut open = [false; 52];
        let mut spot = [0; 52];
        let mut apart: Vec<(u8, u8, u8, u8)> = Vec::new(); // a card, its parent, and their heights in the column
        let talon = core::mem::take(&mut self.talon);
        let last = talon.len().saturating_sub(1); // of its places
        for (i, &x) in talon.iter().enumerate() {
            place[x as usize] = TALON;
            spot[x as usize] = i;
        }
        for c in 0..COLS {
            let cards = &self.cols[c];
            if cards.is_empty() {
                start.push(empty(c));
            }
            for (i, &x) in cards.iter().enumerate() {
                let x = x as usize;
                (place[x], column[x], spot[x]) = (DEALT, c, i);
                if i > 0 {
                    under[x] = cards[i - 1];
                }
                if i >= self.down[c] {
                    open[x] = true;
                    start.push(up(x));
                }
                if i + 1 == cards.len() {
                    start.push(clear(x));
                }
                for (j, &y) in cards.iter().enumerate().skip(i + 1) {
                    if x % 13 < 12 && (y as usize == parent(x, 0) || y as usize == parent(x, 1)) && talon.is_empty() && apart.len() < EXTRA {
                        apart.push((x as u8, y, i as u8, j as u8));
                    }
                }
            }
        }
        start.extend((0..52).map(|x| at(x, place[x])));

        let mut opens: Vec<usize> = Vec::new();
        for x in 0..52 {
            let (suit, rank) = (x / 13, x % 13);
            let mut places = [at(x, DEALT); 12];
            (1..5).for_each(|p| places[p] = at(x, p));
            if rank == 12 {
                (0..COLS).for_each(|c| places[5 + c] = king(suit, c));
            }
            let places = &places[..];
            let how = Leaving { x, places, stays: place[x] != DEALT || under[x] == NOWHERE, apart: &apart };
            if place[x] == DEALT {
                opens.clear();
                for (n, a) in apart.iter().enumerate() {
                    if self.cols[column[x]].get(a.2 as usize) == Some(&a.0) && (a.2 as usize) < spot[x] && spot[x] <= a.3 as usize {
                        opens.push(APART + n);
                    }
                }
                let u = under[x] as usize;
                if under[x] == NOWHERE {
                    opens.push(empty(column[x]));
                    how.leave(self, &[at(x, DEALT), up(x)], &opens, &bottoms(column[x]), DEALT);
                } else {
                    opens.push(clear(u));
                    if !open[u] {
                        opens.push(up(u));
                    }
                    how.leave(self, &[at(x, DEALT), up(x)], &opens, &[clear(u)], DEALT);
                }
            }
            if place[x] == TALON && !self.thirds {
                how.leave(self, &[at(x, TALON)], &[], &[], TALON);
            }
            if place[x] == TALON && self.thirds {
                // The third of each three comes up, and the last. The first of three needs one card
                // before it gone, the second two. Or the card after it is gone, and it lies there.
                let i = spot[x];
                let ways = if i % 3 == 2 || i == last { [at(x, TALON), NOWHERE as usize * 9] } else { [if i % 3 == 0 { one(i) } else { two(i) }, out(i + 1)] };
                for way in ways {
                    if way >= FACTS {
                        continue;
                    }
                    opens.clear();
                    opens.extend((i + 1..last).filter(|j| j % 3 == 0).map(one));
                    opens.push(out(i));
                    how.leave(self, &[at(x, TALON), way], &opens, &[], TALON);
                }
            }
            if rank < 12 {
                for w in 0..2 {
                    let y = parent(x, w);
                    how.leave(self, &[at(x, LOW + w)], &[clear(y)], &[clear(y)], LOW + w);
                    // And back from its foundation.
                    if rank > 0 {
                        self.add(&[&[at(x, HOME), clear(y)]], &[&[at(x, LOW + w), clear(x)]], &[places, &[clear(x), clear(y), at(y, HOME), at(y, TALON), at(x + 1, HOME)]]);
                    }
                }
            } else {
                for c in 0..COLS {
                    how.leave(self, &[king(suit, c)], &[empty(c)], &bottoms(c), LOW);
                    self.add(&[&[at(x, HOME), empty(c)]], &[&[king(suit, c), clear(x)]], &[places, &[clear(x)], &bottoms(c)]);
                }
            }
        }
        if self.thirds {
            for b in 1..last {
                opens.clear();
                opens.extend((b + 1..last).filter(|j| j % 3 == 1).map(two));
                if !opens.is_empty() {
                    (0..b).for_each(|a| self.add(&[&[out(a), out(b)]], &[&opens], &[]));
                }
            }
        }
        self.talon = talon;
        !self.close(&start)
    }

    /// Makes every move whose facts can be true together, until nothing is new. True when all four Kings can be home at once.
    fn close(&mut self, start: &[usize]) -> bool {
        const WON: [usize; 4] = [at(12, HOME), at(25, HOME), at(38, HOME), at(51, HOME)];
        let Pairs { moves, lists, with, when, .. } = self;
        with.clear();
        with.resize(FACTS, NOTHING);
        when.clear();
        when.resize(FACTS, 1);
        let mut first = NOTHING;
        start.iter().for_each(|&f| on(&mut first, f));
        start.iter().for_each(|&f| with[f] = first);
        let mut now = 1;
        loop {
            let mut news = false;
            for m in moves.iter_mut() {
                let needs = &lists[m.needs.0 as usize..m.needs.1 as usize];
                if needs.iter().all(|&f| at!(when, f) <= m.last) {
                    continue;
                }
                m.last = now;
                // What can be true together with all it needs. Those must be, with each other.
                let mut all = [!0; WORDS];
                for &f in needs {
                    let row = &with[f as usize & (FACTS - 1)];
                    for w in 0..WORDS {
                        all[w] &= row[w];
                    }
                }
                if !needs.iter().all(|&f| has(&all, f as usize)) {
                    continue;
                }
                let makes = &lists[m.makes.0 as usize..m.makes.1 as usize];
                for w in 0..WORDS {
                    all[w] &= !m.gone[w];
                }
                for &f in makes {
                    on(&mut all, f as usize);
                }
                now += 1;
                for &f in makes {
                    let f = f as usize & (FACTS - 1);
                    for w in 0..WORDS {
                        let mut new = all[w] & !with[f][w];
                        if new == 0 {
                            continue;
                        }
                        news = true;
                        put!(when, f, now);
                        with[f][w] |= new;
                        while new != 0 {
                            let g = w << 6 | new.trailing_zeros() as usize;
                            new &= new - 1;
                            on(&mut with[g & (FACTS - 1)], f);
                            put!(when, g, now);
                        }
                    }
                }
            }
            if WON.iter().all(|&f| WON.iter().all(|&g| has(&with[f], g))) {
                return true;
            }
            if !news {
                return false;
            }
        }
    }
}
