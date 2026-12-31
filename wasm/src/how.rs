// How a game is searched, and all that changes from try to try: src/search/how.ts.

use alloc::vec::Vec;

/// How a game is searched: see Strategy in src/search/solve.ts.
pub enum How {
    Depth,
    /// Best first, by score() + moves so far * depth.
    Best(Weights),
    Beam(Weights),
}

/// Weights in src/game.ts.
#[derive(Clone, Copy)]
pub struct Weights {
    pub depth: i32,
    pub beam: usize,
    pub tries: u32,
    pub shake: u32,
    pub patience: u32,
    pub doubt: u32,
    pub worn: i32,
    pub brief: u32,
    /// Likes and dislikes go up to this.
    pub mood: u32,
    /// Of a hundred tries, how many go back along the best line so far.
    pub back: u32,
    pub glooms: [Gloom; 2],
}
/// Gloom in src/game.ts.
#[derive(Clone, Copy)]
pub struct Gloom {
    pub at: u32,
    pub score: i32,
    pub most: u32, // 0 for none
}
impl Weights {
    pub const NONE: Weights = Weights { depth: 0, beam: 0, tries: 1, shake: 0, patience: 0, doubt: 0, worn: 0, brief: 0, mood: 0, back: 0, glooms: [Gloom { at: 0, score: 0, most: 0 }; 2] };
    /// From the next sixteen numbers of the input, as putWeights() in src/search/wasm.ts writes them.
    pub fn read(next: &mut impl FnMut() -> i32) -> Weights {
        Weights { depth: next(), beam: next() as usize, tries: next() as u32, shake: next() as u32, patience: next() as u32, doubt: next() as u32, worn: next(), brief: next() as u32, mood: next() as u32, back: next() as u32, glooms: [(); 2].map(|_| Gloom { at: next() as u32, score: next(), most: next() as u32 }) }
    }
}

/// Dice in src/search/how.ts.
pub struct Dice(pub u32);
impl Dice {
    #[inline(always)]
    pub fn roll(&mut self) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0
    }
    /// From 0 up to `sides` - 1. For few sides: from a roll's high bits.
    pub fn below(&mut self, sides: usize) -> usize {
        (self.roll() >> 8) as usize % sides
    }
}

/// mulberry32() in src/cards/rng.ts. Its numbers are these over 2^32.
pub struct Rng(pub u32);
impl Rng {
    const STEP: u32 = 0x6d2b_79f5;
    /// The number that next() would give after `n` others.
    #[inline(always)]
    pub fn after(&self, n: usize) -> u32 {
        Rng(self.0.wrapping_add(Self::STEP.wrapping_mul(n as u32))).next()
    }
    /// Goes on as if next() had been called `n` times.
    #[inline(always)]
    pub fn skip(&mut self, n: usize) {
        self.0 = self.0.wrapping_add(Self::STEP.wrapping_mul(n as u32));
    }
    #[inline(always)]
    pub fn next(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(Self::STEP);
        let mut t = self.0;
        t = (t ^ t >> 15).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ t >> 7).wrapping_mul(t | 61));
        t ^ t >> 14
    }
}

/// Shake in src/search/how.ts.
pub struct Shake {
    pub most: u32, // 0 until the second try
    pub dice: Dice,
}
impl Shake {
    pub const fn new() -> Shake {
        Shake { most: 0, dice: Dice(0x9e37_79b9) }
    }
    #[inline(always)]
    pub fn next(&mut self) -> i32 {
        if self.most == 0 {
            return 0;
        }
        (self.dice.roll() as u64 * self.most as u64 >> 32) as i32
    }
}

/// For each suit (S, H, D, C), then seven columns.
pub type Likes = [i32; 11];

/// Mood in src/search/how.ts.
pub struct Mood {
    pub likes: Likes,
    pub dice: Dice,
}
impl Mood {
    pub fn next(&mut self, most: u32) {
        for like in &mut self.likes {
            *like = (self.dice.roll() % (2 * most + 1)) as i32 - most as i32;
        }
    }
}

/// Back in src/search/how.ts: where a try of a beam starts.
pub struct Back<P> {
    pub chance: u32,
    pub dice: Dice,
    /// The line of the try that scored best so far, from the root: each position's number, the move to it and what it was then.
    pub line: Vec<(u32, u32, P)>,
    pub record: i32, // its best score
}
impl<P> Back<P> {
    pub fn new(chance: u32) -> Self {
        Back { chance, dice: Dice(0x1234_5677), line: Vec::new(), record: i32::MAX }
    }
    /// How far along the line to start: mostly 0, the root. Not at a place that's `lost`.
    pub fn next(&mut self, lost: impl Fn(u32) -> bool) -> usize {
        if self.line.len() < 2 || self.dice.below(100) >= self.chance as usize {
            return 0;
        }
        let mut from = self.dice.below(self.line.len());
        while from > 0 && lost(self.line[from].0) {
            from -= 1;
        }
        from
    }
}

/// When a beam stops to ask if the deal is lost. Each is asked once.
pub struct Doubts {
    pub hopeless: u32, // from this many positions on
    pub glooms: [Gloom; 2],
    pub next: usize, // of the glooms
    pub low: i32,    // the best score so far
}
