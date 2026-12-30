// What comes first: the best-first queue, a sort that only sorts the front, and the
// little sorts for a list of moves.

use crate::search::RATE;
use crate::seen::NIL;
use alloc::{vec, vec::Vec};

/// Lowest score first, then the oldest, or the newest: a list per score.
pub struct Queue<const NEWEST: bool> {
    ends: Vec<(u32, u32)>, // head, tail
    link: Vec<u32>,        // by node, which come in order
    base: i32,
    low: usize,
    pub len: usize,
}

impl<const NEWEST: bool> Queue<NEWEST> {
    pub const fn new() -> Self {
        Queue { ends: Vec::new(), link: Vec::new(), base: 0, low: 0, len: 0 }
    }
    pub fn clear(&mut self, score: i32) {
        if self.ends.is_empty() || self.ends.len() > 1 << 14 {
            self.ends = vec![(NIL, NIL); 1024];
        } else {
            self.ends.fill((NIL, NIL));
        }
        self.link.clear();
        self.base = score - (self.ends.len() / 2) as i32;
        self.low = self.ends.len() / 2;
        self.len = 0;
    }
    /// Adds the next node: they are numbered as they are pushed.
    #[inline(always)]
    pub fn push(&mut self, score: i32) {
        let mut b = (score - self.base) as usize;
        if b >= self.ends.len() {
            self.widen(score);
            b = (score - self.base) as usize;
        }
        let node = self.link.len() as u32;
        let (head, tail) = at!(self.ends, b);
        self.link.push(if NEWEST { head } else { NIL });
        if NEWEST || head == NIL {
            put!(self.ends, b, (node, node));
        } else {
            put!(self.link, tail, node);
            put!(self.ends, b, (head, node));
        }
        if b < self.low {
            self.low = b;
        }
        self.len += 1;
    }
    #[inline(always)]
    pub fn pop(&mut self) -> u32 {
        while at!(self.ends, self.low).0 == NIL {
            self.low += 1;
        }
        let (node, tail) = at!(self.ends, self.low);
        put!(self.ends, self.low, (at!(self.link, node), tail));
        self.len -= 1;
        node
    }
    #[cold]
    #[inline(never)]
    fn widen(&mut self, score: i32) {
        let old = self.ends.len() as i32;
        let from = self.base.min(score);
        let to = (self.base + old).max(score + 1);
        let n = (to - from) * 2;
        let base = from - (n - (to - from)) / 2;
        let shift = (self.base - base) as usize;
        let mut ends = vec![(NIL, NIL); n as usize];
        ends[shift..shift + old as usize].copy_from_slice(&self.ends);
        self.ends = ends;
        self.low += shift;
        self.base = base;
    }
}

/// Puts the lowest `n` or so first, in order, and says how many.
#[inline(always)]
pub fn front(v: &mut [u64], n: usize) -> usize {
    let mut n = n;
    if v.len() <= n + 8 {
        n = v.len();
    } else {
        // Splits around a number, lower ones first, and goes on in the part where n is.
        let (mut low, mut high) = (0, v.len());
        while high - low > 1 {
            let (a, b, c) = (at!(v, low), at!(v, (low + high) / 2), at!(v, high - 1));
            let p = a.min(b).max(a.max(b).min(c)); // the middle one
            let k = if p == a { low } else if p == b { (low + high) / 2 } else { high - 1 };
            v.swap(k, high - 1);
            let mut to = low;
            for i in low..high - 1 {
                let x = at!(v, i);
                put!(v, i, at!(v, to));
                put!(v, to, x);
                to += (x < p) as usize;
            }
            v.swap(to, high - 1);
            if to == n {
                break;
            }
            if to < n { low = to + 1 } else { high = to }
        }
    }
    for i in 1..n {
        lower(v, i);
    }
    n
}

/// Moves the number at i down to its place among those before it, which are in order.
#[inline(always)]
fn lower(v: &mut [u64], mut i: usize) {
    let x = at!(v, i);
    while i > 0 && at!(v, i - 1) > x {
        put!(v, i, at!(v, i - 1));
        i -= 1;
    }
    put!(v, i, x);
}

/// Makes the number at i, the lowest from there on, `x`: moves it up to its place. A higher one must follow in the part that's in order.
#[inline(always)]
pub fn raise(v: &mut [u64], mut i: usize, x: u64) {
    while at!(v, i + 1) < x {
        put!(v, i, at!(v, i + 1));
        i += 1;
    }
    put!(v, i, x);
}

/// Insertion sort by rate << RATE | move: short lists, and equal ones keep their order.
#[inline(always)]
pub fn sort_moves(list: &mut [u32]) {
    for i in 1..list.len() {
        let x = at!(list, i);
        let mut j = i;
        while j > 0 && at!(list, j - 1) >> RATE > x >> RATE {
            put!(list, j, at!(list, j - 1));
            j -= 1;
        }
        put!(list, j, x);
    }
}

/// Insertion sort by the whole number.
#[inline(always)]
pub fn sort_all(list: &mut [u32]) {
    for i in 1..list.len() {
        let x = at!(list, i);
        let mut j = i;
        while j > 0 && at!(list, j - 1) > x {
            put!(list, j, at!(list, j - 1));
            j -= 1;
        }
        put!(list, j, x);
    }
}
