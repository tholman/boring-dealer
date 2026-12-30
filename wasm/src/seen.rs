// The positions a search has seen: SeenSet and KeySet in src/search.

use alloc::{vec, vec::Vec};

/// No position, or none before it.
pub const NIL: u32 = u32::MAX;

/// Slots in use when a search starts. The table grows from there.
const START: usize = 1 << 12;

/// Every position seen, in order, and a table to find them by: a slot is
/// hash << 32 | base + number + 1. Nothing is ever wiped. A new search, or a bigger
/// table, moves `base` past every number used so far, and so empties every slot.
pub struct Seen<P> {
    slots: Vec<u64>,
    mask: usize,
    base: u32,
    pub kept: Vec<P>,
}

impl<P: Copy> Seen<P> {
    pub const fn new() -> Self {
        Seen { slots: Vec::new(), mask: 0, base: 0, kept: Vec::new() }
    }
    pub fn clear(&mut self) {
        self.empty();
        self.kept.clear();
        self.resize(START);
    }
    fn empty(&mut self) {
        self.base += self.kept.len() as u32;
        if self.base > 1 << 30 {
            self.slots.fill(0);
            self.base = 0;
        }
    }
    fn resize(&mut self, slots: usize) {
        if self.slots.len() < slots {
            self.slots = Vec::new(); // given back first: it may be the block that comes
            self.slots = vec![0; slots];
        }
        self.mask = slots - 1;
    }
    /// False when it was there, or is dead: those needn't be kept, they would only be dead again.
    #[inline(always)]
    pub fn add(&mut self, mut p: P, hash: u32, same: impl Fn(&P, &P) -> bool, dead: impl Fn(&P) -> bool, keep: impl Fn(&mut P), hash_of: impl Fn(&P) -> u32) -> bool {
        let mut s = hash as usize & self.mask;
        loop {
            let x = at!(self.slots, s);
            if x as u32 <= self.base {
                break;
            }
            if (x >> 32) as u32 == hash && same(&at!(self.kept, x as u32 - self.base - 1), &p) {
                return false;
            }
            s = (s + 1) & self.mask;
        }
        if dead(&p) {
            return false;
        }
        #[cfg(feature = "check")]
        self.check(&p, hash, &same, &hash_of);
        keep(&mut p);
        self.insert(p, hash, s, hash_of);
        true
    }
    /// same() is only asked when hashes agree, so a slack one would hardly
    /// ever show. Asks it of near neighbours, which mostly differ in one thing.
    #[cfg(feature = "check")]
    pub fn check(&self, p: &P, hash: u32, same: impl Fn(&P, &P) -> bool, hash_of: impl Fn(&P) -> u32) {
        for k in self.kept.iter().rev().take(40) {
            assert!(!same(k, p) || hash_of(k) == hash);
        }
    }
    /// Keeps a position that isn't there, in the slot where it would have been.
    #[inline(always)]
    pub fn insert(&mut self, p: P, hash: u32, s: usize, hash_of: impl Fn(&P) -> u32) {
        self.kept.push(p);
        put!(self.slots, s, (hash as u64) << 32 | (self.base as u64 + self.kept.len() as u64));
        if self.kept.len() * 2 > self.mask {
            self.grow(hash_of);
        }
    }
    /// The number of a position, or NIL, and its slot in the table.
    #[inline(always)]
    pub fn find(&self, p: &P, hash: u32, same: impl Fn(&P, &P) -> bool) -> (u32, usize) {
        let mut s = hash as usize & self.mask;
        loop {
            let x = at!(self.slots, s);
            if x as u32 <= self.base {
                return (NIL, s);
            }
            let i = x as u32 - self.base - 1;
            if (x >> 32) as u32 == hash && same(&at!(self.kept, i), p) {
                return (i, s);
            }
            s = (s + 1) & self.mask;
        }
    }
    #[cold]
    #[inline(never)]
    fn grow(&mut self, hash_of: impl Fn(&P) -> u32) {
        self.empty();
        self.resize((self.mask + 1) * 4);
        for (i, p) in self.kept.iter().enumerate() {
            let hash = hash_of(p); // worked out again: it's hardly ever needed
            let mut s = hash as usize & self.mask;
            while at!(self.slots, s) as u32 > self.base {
                s = (s + 1) & self.mask;
            }
            put!(self.slots, s, (hash as u64) << 32 | (self.base as u64 + i as u64 + 1));
        }
    }
}
