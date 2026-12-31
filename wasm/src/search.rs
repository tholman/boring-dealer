// The three searches, compiled for one game. The same order as
// ../../src/search/bit-search.ts, so the same answers: test/check-wasm.ts
// checks that they are.

use crate::how::{Back, Dice, Doubts, Mood, Rng, Shake};
use crate::order::{front, raise, Queue};
use crate::seen::{Seen, NIL};
use alloc::{vec, vec::Vec};

// All a game needs, from one place.
pub use crate::how::{How, Likes, Weights};
pub use crate::order::{sort_all, sort_moves};

/// A move is its low bits, as the Game writes it. Above them, while a list is sorted, how soon to try it.
pub const RATE: u32 = 18;
pub const MOVE: u32 = (1 << RATE) - 1;

pub trait Game {
    type Pos: Copy;
    /// Equal scores come out newest first, instead of oldest.
    const NEWEST: bool = false;
    /// It has forced moves.
    const FORCES: bool = false;
    /// The position JavaScript wrote, and any tables that stay fixed for the deal. None when it doesn't fit.
    fn load(&mut self, input: &[i32]) -> Option<Self::Pos>;
    fn how(&self) -> How {
        How::Depth
    }
    /// Can go depth-first too when it's asked to: `deep` in wasm.ts.
    const DEEP: bool = false;
    /// From here on, moves() may leave out some that hardly ever help, or not: `brief` in game.ts. load() turns it off.
    fn brief(&mut self, _: bool) {}
    fn moves(&mut self, p: &Self::Pos, out: &mut Vec<u32>);
    /// False when the position no longer fits the packing: the search stops as unfit.
    fn play(&mut self, p: &mut Self::Pos, m: u32) -> bool;
    /// A move to make at once, or -1.
    fn forced(&mut self, _: &Self::Pos) -> i32 {
        -1
    }
    /// Depth-first, dead() is slow, so ask it only of a position whose try has failed: deadLate in game.ts.
    fn late(&self) -> bool {
        false
    }
    /// Called on a position that is new and not dead, before it is kept.
    fn keep(&self, _: &mut Self::Pos) {}
    fn won(&self, p: &Self::Pos) -> bool;
    fn dead(&self, _: &Self::Pos) -> bool {
        false
    }
    /// May same() be wrong about this one? Running out of moves is then no proof: blurs() in game.ts.
    fn blurs(&self, _: &Self::Pos) -> bool {
        false
    }
    /// Can the loaded deal be proved lost? Slow, so it's asked once, after `doubt` positions.
    fn hopeless(&mut self) -> bool {
        false
    }
    fn score(&self, _: &Self::Pos) -> i32 {
        0
    }
    /// What a try in a mood adds to the score: `mood` in game.ts.
    fn mood(&self, _: &Self::Pos, _: &Likes) -> i32 {
        0
    }
    /// Alike for any two positions that are the same().
    fn hash(&self, p: &Self::Pos) -> u32;
    /// Exactly: do the two play the same? Asked only when their hashes agree.
    fn same(&self, a: &Self::Pos, b: &Self::Pos) -> bool;
}

pub const SOLVED: i32 = 0;
pub const EXHAUSTED: i32 = 1;
pub const GAVE_UP: i32 = 2;
pub const UNFIT: i32 = 3;
/// Proved, whatever moves are left out.
pub const LOST: i32 = 4;
/// From sweep(): out of patience, not out of time.
const TRY_AGAIN: i32 = 5;

/// Of an open position, with its path length: a move of it was tried and failed, or dead() has said no.
const TRIED: u32 = 1 << 31;
const ASKED: u32 = 1 << 30;
/// Of a position in a beam, with how many tries it was in: lost, or nothing but dead ends after it.
const DEAD: u32 = 1 << 31;

/// A timed search gives up here however long it still has: positions are kept, and memory runs out too. In budget.ts as well.
const MOST: usize = 1 << 22;

// For grading, as in src/grade.ts.
const MAX_TURNS: u32 = 600;
const WANDER: f64 = 2.5;
/// SWAP there, of 2^32.
const SWAP: u32 = 1_503_238_554;

#[link(wasm_import_module = "js")]
extern "C" {
    /// Is the time up?
    fn late() -> i32;
}

/// Best-first and in a beam: parent, move, depth. Depth-first: next move, end of moves, path length.
type From = (u32, u32, u32);

pub struct Search<G: Game> {
    pub game: G,
    seen: Seen<G::Pos>,
    oldest: Queue<false>,
    newest: Queue<true>,
    nodes: Vec<G::Pos>,
    from: Vec<From>,
    ground: Vec<(u32, u32)>, // a beam: the last try a position was in, how many it was in
    moves: Vec<u32>,
    /// Of the other search, while prove() is at it: `seen` and `from`.
    spare: (Seen<G::Pos>, Vec<From>),
    /// Moves from the root, forced ones too. After a win: the winning line.
    pub path: Vec<u32>,
    /// Positions reached.
    pub states: u32,
    /// No position blurs(), so running out of them is a proof.
    sure: bool,
    /// Asks over() from this many positions on.
    stop: u32,
    max: u32,
    slice: u32, // positions between two looks at the clock; 0 when it isn't timed
    swaps: Option<Rng>, // swap neighbouring moves here and there
}

impl<G: Game> Search<G> {
    pub const fn new(game: G) -> Self {
        Search {
            game,
            seen: Seen::new(),
            oldest: Queue::new(),
            newest: Queue::new(),
            nodes: Vec::new(),
            from: Vec::new(),
            ground: Vec::new(),
            moves: Vec::new(),
            spare: (Seen::new(), Vec::new()),
            path: Vec::new(),
            states: 0,
            sure: true,
            stop: 0,
            max: 0,
            slice: 0,
            swaps: None,
        }
    }

    /// At `stop`: is that it? If not, `stop` moves on.
    #[cold]
    #[inline(never)]
    fn over(&mut self) -> bool {
        if self.states >= self.max || self.slice == 0 || self.seen.kept.len() >= MOST || unsafe { late() } != 0 {
            return true;
        }
        self.stop = self.max.min(self.states + self.slice);
        false
    }

    /// Gives up after `max` positions, or when late() says so if `slice` isn't 0. Goes the game's own way, or depth-first.
    pub fn run(&mut self, input: &[i32], max: u32, slice: u32, deep: bool, swaps: u32) -> i32 {
        self.swaps = (swaps != 0).then_some(Rng(swaps));
        (self.max, self.slice) = (max, slice);
        self.stop = if slice == 0 { max } else { max.min(slice) };
        self.path.clear();
        self.moves.clear();
        self.nodes.clear();
        self.from.clear();
        self.states = 1;
        self.sure = true;
        let Some(mut root) = self.game.load(input) else { return UNFIT };
        if !self.settle(&mut root, true) {
            return UNFIT;
        }
        if self.lost(&root) {
            return LOST;
        }
        self.begin(root);
        if G::DEEP && deep {
            return self.depth(root);
        }
        match self.game.how() {
            How::Depth => self.depth(root),
            How::Best(w) => self.best(root, w),
            How::Beam(w) => self.beam(root, w),
        }
    }

    /// Is it dead from the start? On its own, for the size.
    #[inline(never)]
    fn lost(&self, root: &G::Pos) -> bool {
        self.game.dead(root)
    }

    /// Lets a depth-first search through everything have `most` positions. A beam goes round and round a lost deal, and this may see the end of it.
    #[inline(never)]
    fn prove(&mut self, root: G::Pos, most: u32) -> i32 {
        let (stop, length) = (self.stop, self.path.len());
        self.stop = stop.min(self.states + most);
        self.states += 1; // the first
        core::mem::swap(&mut self.seen, &mut self.spare.0);
        core::mem::swap(&mut self.from, &mut self.spare.1);
        self.begin(root);
        self.from.clear();
        self.nodes.clear();
        self.moves.clear();
        let sure = core::mem::replace(&mut self.sure, true);
        let outcome = self.depth(root);
        self.sure = sure;
        core::mem::swap(&mut self.seen, &mut self.spare.0);
        core::mem::swap(&mut self.from, &mut self.spare.1);
        self.stop = stop;
        if outcome != SOLVED {
            self.path.truncate(length);
        }
        outcome
    }

    /// Forgets all but the first position.
    #[inline(never)]
    fn begin(&mut self, root: G::Pos) {
        self.seen.clear();
        self.seen.add(root, self.game.hash(&root), |_, _| false, |_| false, |_| {}, |p| self.game.hash(p));
    }

    /// Plays forced moves until there are none, onto the path when `keep`. False when it no longer fits.
    #[inline(always)]
    fn settle(&mut self, p: &mut G::Pos, keep: bool) -> bool {
        if !G::FORCES {
            return true;
        }
        loop {
            let m = self.game.forced(p);
            if m < 0 {
                return true;
            }
            if !self.game.play(p, m as u32) {
                return false;
            }
            if keep {
                self.path.push(m as u32);
            }
        }
    }

    #[inline(always)]
    fn queue(&mut self, score: i32) {
        if G::NEWEST { self.newest.push(score) } else { self.oldest.push(score) }
    }

    fn best(&mut self, root: G::Pos, w: Weights) -> i32 {
        let mut doubt = if w.doubt == 0 { u32::MAX } else { w.doubt };
        let mut shake = Shake::new();
        let mut left = if w.patience > 0 { w.tries } else { 0 }; // tries that end
        loop {
            let end = if left > 0 { self.states + w.patience } else { u32::MAX };
            let outcome = self.sweep(root, end, w.depth, &mut shake, &mut doubt);
            if outcome != TRY_AGAIN {
                return outcome;
            }
            left -= 1;
            shake.most = w.shake;
            self.begin(root);
        }
    }

    #[inline(always)]
    fn sweep(&mut self, root: G::Pos, end: u32, d: i32, shake: &mut Shake, doubt: &mut u32) -> i32 {
        let mut stop = end.min(self.stop);
        let score = self.game.score(&root);
        if G::NEWEST { self.newest.clear(score) } else { self.oldest.clear(score) }
        self.queue(score);
        self.from.clear();
        self.from.push((NIL, 0, 0));
        while (if G::NEWEST { self.newest.len } else { self.oldest.len }) > 0 {
            if self.states >= *doubt {
                *doubt = u32::MAX;
                if self.game.hopeless() {
                    return LOST;
                }
            }
            let node = if G::NEWEST { self.newest.pop() } else { self.oldest.pop() };
            let here = at!(self.seen.kept, node); // a node's number is its place among the seen
            let depth = at!(self.from, node).2 + 1;
            self.moves.clear();
            self.list(&here);
            for i in 0..self.moves.len() {
                let m = at!(self.moves, i) & MOVE;
                let mut p = here;
                if !self.game.play(&mut p, m) || !self.settle(&mut p, false) {
                    return UNFIT;
                }
                if self.game.won(&p) {
                    self.trace(root, node, m);
                    return SOLVED;
                }
                let Search { game, seen, .. } = self;
                if !seen.add(p, game.hash(&p), |a, b| game.same(a, b), |p| game.dead(p), |p| game.keep(p), |p| game.hash(p)) {
                    continue;
                }
                if self.states >= stop {
                    if self.states >= self.stop && self.over() {
                        return GAVE_UP;
                    }
                    if self.states >= end {
                        return TRY_AGAIN;
                    }
                    stop = end.min(self.stop);
                }
                self.states += 1;
                self.from.push((node, m, depth));
                let score = self.game.score(&p) + d * depth as i32 + shake.next();
                self.queue(score);
            }
        }
        self.exhausted()
    }

    /// A move deeper at a time, keeping the best `width` of each depth. Dry, it starts over.
    fn beam(&mut self, root: G::Pos, w: Weights) -> i32 {
        let mut width = w.beam;
        let mut doubts = Doubts {
            hopeless: if w.doubt == 0 { u32::MAX } else { w.doubt },
            glooms: w.glooms,
            next: if G::DEEP && self.slice == 0 { 0 } else { w.glooms.len() }, // by the clock, there's a whole search to come
            low: i32::MAX,
        };
        let mut shake = Shake::new();
        let mut order: Vec<u64> = Vec::new(); // of each child: its score << 32 | its number
        let mut kids: Vec<(u32, u32, bool, u32)> = Vec::new(); // and its parent and move, whether old ground is in the score, and its number if that's known
        let mut spots: Vec<G::Pos> = Vec::new(); // and the position: far cheaper kept than played again
        let mut level: Vec<u32> = Vec::new();
        let mut next: Vec<u32> = Vec::new();
        self.from.clear();
        self.from.push((NIL, 0, 0));
        self.ground.clear();
        self.ground.push((1, 1));
        let mut mood = Mood { likes: [0; 11], dice: Dice(0x2545_f491) };
        let mut back = Back::new(w.back);
        for now in 1.. {
            let brief = w.brief > 0 && now % w.brief != 0;
            self.game.brief(brief);
            let mut all = !brief; // none was ever left out
            let from = back.next(|x| self.ground[x as usize].1 & DEAD != 0);
            all &= from == 0;
            self.ground[0].0 = now; // or a line that comes back to the start would write over it
            let mut last = self.go_back(&back.line[..(from + 1).min(back.line.len())], now); // the best position of the deepest level
            let mut top = i32::MAX; // this try's best score
            level.clear();
            level.push(last);
            while !level.is_empty() {
                doubts.low = doubts.low.min(top);
                if let Some(outcome) = self.ask(root, &mut doubts) {
                    return outcome;
                }
                order.clear();
                kids.clear();
                spots.clear();
                for &node in &level {
                    let here = at!(self.seen.kept, node);
                    self.moves.clear();
                    self.list(&here);
                    for i in 0..self.moves.len() {
                        let m = at!(self.moves, i) & MOVE;
                        let mut p = here;
                        if !self.game.play(&mut p, m) || !self.settle(&mut p, false) {
                            return UNFIT;
                        }
                        if self.game.won(&p) {
                            self.trace(root, node, m);
                            return SOLVED;
                        }
                        if self.states >= self.stop && self.over() {
                            return GAVE_UP;
                        }
                        self.states += 1;
                        let mut score = self.game.score(&p);
                        top = top.min(score);
                        score += shake.next();
                        if w.mood > 0 && now > 1 {
                            score += self.game.mood(&p, &mood.likes);
                        }
                        order.push(((score + (1 << 30)) as u64) << 32 | kids.len() as u64);
                        kids.push((node, m, now == 1 || w.worn == 0, NIL));
                        spots.push(p);
                    }
                }
                next.clear();
                let mut dry = true; // they only led to dead ends
                let mut at = 0;
                let mut sorted = 0; // up to here, and the rest is no lower
                while at < order.len() {
                    if next.len() == width {
                        all = false;
                        break;
                    }
                    if at == sorted {
                        sorted += front(&mut order[at..], 2 * (width - next.len()) + 1);
                    }
                    let best = at!(order, at);
                    let (node, m, charged, known) = at!(kids, best as u32);
                    let mut p = at!(spots, best as u32);
                    let (mut x, mut hash, mut slot) = (known, 0, 0);
                    if x == NIL {
                        hash = self.game.hash(&p);
                        (x, slot) = self.seen.find(&p, hash, |a, b| self.game.same(a, b));
                    }
                    if !charged && x != NIL {
                        // Only now is it worth knowing how worn it is. Then back it goes, unless it's still the best.
                        let (last, times) = at!(self.ground, x);
                        let before = (times & !DEAD).saturating_sub((last == now) as u32); // earlier tries only
                        let worse = best + (((w.worn as u32 * before) as u64) << 32);
                        if at + 1 < order.len() && (at + 1 == sorted || worse > at!(order, at + 1)) {
                            put!(kids, best as u32, (node, m, true, x));
                            if worse > at!(order, sorted - 1) {
                                at += 1;
                                order.push(worse);
                            } else {
                                raise(&mut order, at, worse);
                            }
                            continue;
                        }
                    }
                    at += 1;
                    if x == NIL {
                        x = self.ground.len() as u32;
                        let dead = self.game.dead(&p);
                        self.game.keep(&mut p);
                        #[cfg(feature = "check")]
                        self.seen.check(&p, hash, |a, b| self.game.same(a, b), |p| self.game.hash(p));
                        self.seen.insert(p, hash, slot, |p| self.game.hash(p));
                        self.ground.push((now, if dead { DEAD } else { 1 }));
                        self.from.push((node, m, 0));
                        if dead {
                            continue;
                        }
                    } else {
                        let (last, times) = &mut self.ground[x as usize];
                        if *times & DEAD != 0 {
                            continue;
                        }
                        dry = false;
                        if *last == now {
                            continue;
                        }
                        *last = now;
                        *times += 1;
                        // The same, but its columns may lie in another order.
                        self.game.keep(&mut p);
                        put!(self.seen.kept, x, p);
                        put!(self.from, x, (node, m, 0));
                    }
                    dry = false;
                    next.push(x);
                }
                if dry && !brief {
                    for &node in &level {
                        self.ground[node as usize].1 |= DEAD;
                    }
                }
                core::mem::swap(&mut level, &mut next);
                if let Some(&x) = level.first() {
                    last = x;
                }
            }
            if all || self.ground[0].1 & DEAD != 0 {
                return self.exhausted();
            }
            if w.back > 0 && top <= back.record {
                back.record = top;
                self.line_to(last, &mut back.line);
            }
            shake.most = w.shake;
            if w.mood > 0 {
                mood.next(w.mood);
            }
            if now % w.tries == 0 {
                width = (width * 2).min(1 << 28); // wider than any depth gets, and it mustn't overflow
            }
        }
        GAVE_UP
    }

    /// Is the deal lost, or won after all? Mostly it isn't time to ask yet.
    #[inline(always)]
    fn ask(&mut self, root: G::Pos, doubts: &mut Doubts) -> Option<i32> {
        if self.states >= doubts.hopeless {
            doubts.hopeless = u32::MAX;
            if self.game.hopeless() {
                return Some(LOST);
            }
        }
        while doubts.next < doubts.glooms.len() {
            let gloom = doubts.glooms[doubts.next];
            if self.states < gloom.at || self.states >= self.stop {
                break;
            }
            doubts.next += 1;
            if gloom.most > 0 && doubts.low >= gloom.score {
                doubts.next = doubts.glooms.len(); // only once
                let outcome = self.prove(root, gloom.most);
                if outcome != GAVE_UP {
                    return Some(outcome);
                }
            }
        }
        None
    }

    /// Puts a line's positions back as they were, for try `now`: other tries have been here since. Its end, or the root.
    fn go_back(&mut self, line: &[(u32, u32, G::Pos)], now: u32) -> u32 {
        let mut last = 0;
        for &(x, m, p) in line.iter().skip(1) {
            self.ground[x as usize].0 = now;
            self.from[x as usize] = (last, m, 0);
            self.seen.kept[x as usize] = p;
            last = x;
        }
        last
    }

    /// Writes the line from the root to `x` into `line`.
    fn line_to(&self, mut x: u32, line: &mut Vec<(u32, u32, G::Pos)>) {
        line.clear();
        while x != NIL {
            let (before, m, _) = self.from[x as usize];
            line.push((x, m, self.seen.kept[x as usize]));
            x = before;
        }
        line.reverse();
    }

    /// Adds the moves from `p` to `moves`. On its own so that a game's moves(), its largest part, is in the binary once.
    #[inline(never)]
    fn list(&mut self, p: &G::Pos) {
        if self.game.blurs(p) {
            self.sure = false;
        }
        let at = self.moves.len();
        self.game.moves(p, &mut self.moves);
        if let Some(rng) = &mut self.swaps {
            for i in at + 1..self.moves.len() {
                if rng.next() < SWAP {
                    self.moves.swap(i - 1, i);
                }
            }
        }
    }

    /// Grader's wins() in src/grade.ts: how many of `plays` games its player wins, or -1 when the position doesn't fit.
    pub fn plays(&mut self, input: &[i32], plays: u32, easy: u32, medium: u32) -> i32 {
        self.swaps = None;
        let Some(root) = self.game.load(input) else { return -1 };
        let mut rng = Rng(1);
        let mut won = 0;
        for left in (0..plays).rev() {
            let Some(win) = self.player(root, &mut rng) else { return -1 };
            won += win as u32;
            if easy > 0 && (won >= easy || won + left < medium || (won >= medium && won + left < easy)) {
                break;
            }
        }
        won as i32
    }

    /// One game by the player: is it won? None when a position doesn't fit.
    fn player(&mut self, mut p: G::Pos, rng: &mut Rng) -> Option<bool> {
        self.seen.clear();
        'turns: for _ in 0..MAX_TURNS {
            if !self.settle(&mut p, false) {
                return None;
            }
            if self.game.won(&p) {
                return Some(true);
            }
            self.moves.clear();
            self.list(&p);
            // Move i ranks from i up to i + WANDER, so the lowest is one of three: the first not tried yet, or one of
            // the two after it. Each move has its own number, but only those looked at are worked out.
            let n = self.moves.len();
            let dice = Rng(rng.0);
            rng.skip(n);
            let rank = |i: usize| if i < n { i as f64 + dice.after(i) as f64 / 4_294_967_296.0 * WANDER } else { f64::INFINITY };
            let mut first = 0;
            let mut near = [rank(0), rank(1), rank(2)];
            while first < n {
                if near[0] == f64::INFINITY {
                    first += 1;
                    near = [near[1], near[2], rank(first + 2)];
                    continue;
                }
                let mut at = (near[1] < near[0]) as usize;
                if near[2] < near[at] {
                    at = 2;
                }
                near[at] = f64::INFINITY;
                let best = first + at;
                let mut q = p;
                if !self.game.play(&mut q, self.moves[best] & MOVE) {
                    return None;
                }
                let Search { game, seen, .. } = self;
                if seen.add(q, game.hash(&q), |a, b| game.same(a, b), |_| false, |p| game.keep(p), |p| game.hash(p)) {
                    game.keep(&mut q);
                    p = q;
                    continue 'turns;
                }
            }
            return Some(false);
        }
        Some(false)
    }

    /// There was nothing left to try.
    fn exhausted(&self) -> i32 {
        if self.sure { EXHAUSTED } else { GAVE_UP }
    }

    /// Plays a move known to be fine. One copy, out of the way: it is the rarer one, and a game's play() can be large.
    #[inline(never)]
    fn again(&mut self, p: &mut G::Pos, m: u32, keep: bool) {
        self.game.play(p, m);
        self.settle(p, keep);
    }

    /// The line to `node`, then `last`, with the forced moves in between.
    fn trace(&mut self, root: G::Pos, node: u32, last: u32) {
        let mut line = vec![last];
        let mut x = node;
        while x != 0 {
            line.push(self.from[x as usize].1);
            x = self.from[x as usize].0;
        }
        let mut p = root;
        for &m in line.iter().rev() {
            self.path.push(m);
            self.again(&mut p, m, true);
        }
    }

    /// Something was tried at open position d and failed: is it lost? Then so may be the ones above it, up to one
    /// known to be alive. Halves its way to the first that is, and closes it and all below. False when d went too.
    fn alive(&mut self, d: usize) -> bool {
        let mut known = d; // the last known to be alive
        while self.from[known].2 & ASKED == 0 {
            known -= 1;
        }
        let mut lost = d + 1;
        let mut look = d;
        while known + 1 < lost {
            if self.game.dead(&at!(self.nodes, look)) {
                lost = look;
            } else {
                known = look;
            }
            look = (known + 1 + lost) / 2;
        }
        while self.from[known].2 & ASKED == 0 {
            self.from[known].2 ^= TRIED | ASKED;
            known -= 1;
        }
        self.from.truncate(lost);
        self.nodes.truncate(lost);
        lost > d
    }

    fn depth(&mut self, root: G::Pos) -> i32 {
        let late = self.game.late();
        self.nodes.push(root);
        // An open position's moves lie back to back in `moves`.
        self.list(&root);
        self.from.push((0, self.moves.len() as u32, self.path.len() as u32 | ASKED));
        while let Some(&(next, end, length)) = self.from.last() {
            if next == end {
                self.from.pop();
                self.nodes.pop();
                continue;
            }
            let d = self.from.len() - 1;
            if late && length & TRIED != 0 && !self.alive(d) {
                continue;
            }
            self.from[d].0 += 1;
            self.moves.truncate(end as usize);
            self.path.truncate((length & !(TRIED | ASKED)) as usize);
            let m = at!(self.moves, next) & MOVE;
            let mut p = at!(self.nodes, d);
            self.path.push(m);
            if !self.game.play(&mut p, m) || !self.settle(&mut p, true) {
                return UNFIT;
            }
            if self.game.won(&p) {
                return SOLVED;
            }
            let Search { game, seen, .. } = self;
            if !seen.add(p, game.hash(&p), |a, b| game.same(a, b), |p| !late && game.dead(p), |p| if !late { game.keep(p) }, |p| game.hash(p)) {
                continue;
            }
            if self.states >= self.stop && self.over() {
                return GAVE_UP;
            }
            self.states += 1;
            if !late {
                self.game.keep(&mut p); // asked late, it isn't known to be alive yet
            }
            if late && self.from[d].2 & ASKED == 0 {
                self.from[d].2 |= TRIED;
            }
            self.nodes.push(p);
            self.list(&p);
            self.from.push((end, self.moves.len() as u32, self.path.len() as u32));
        }
        self.exhausted()
    }
}
