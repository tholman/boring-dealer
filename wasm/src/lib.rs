// What JavaScript calls. A position goes in through input(), the winning moves
// come out through path(). One thread, one search at a time, and one game to a
// build: the feature says which.
#![no_std]
// Every build has one game, and no game uses all of the parts.
#![allow(dead_code, unused_imports)]
#![allow(static_mut_refs, non_snake_case)]
extern crate alloc;

#[macro_use]
mod raw;
mod bits;
mod how;
mod memory;
mod order;
mod pairs;
mod piles;
mod search;
mod seen;

macro_rules! games {
    ($($name:literal $file:ident $game:ident),*) => { $(
        #[cfg(feature = $name)]
        mod $file;
        #[cfg(feature = $name)]
        use $file::$game as Chosen;
    )* };
}
games!("aces-up" aces_up AcesUp, "canfield" canfield Canfield, "eight-off" eight_off EightOff, "black-hole" black_hole BlackHole, "forty-thieves" forty_thieves FortyThieves, "freecell" freecell FreeCell, "golf" golf Golf,
    "klondike" klondike Klondike, "monte-carlo" monte_carlo MonteCarlo, "pyramid" pyramid Pyramid, "scorpion" scorpion Scorpion, "spider" spider Spider,
    "tripeaks" tripeaks TriPeaks, "yukon" yukon Yukon);

static mut INPUT: [i32; 256] = [0; 256];
static mut SEARCH: search::Search<Chosen> = search::Search::new(Chosen::new());

#[no_mangle]
pub extern "C" fn input() -> *mut i32 {
    unsafe { INPUT.as_mut_ptr() }
}
#[no_mangle]
pub extern "C" fn inputLength() -> usize {
    unsafe { INPUT.len() }
}
/// Searches from the position at input() until it has reached `max`, or asks js.late() every `slice` if that isn't 0: 0 won, 1 all tried, 2 gave up, 3 didn't fit, 4 proved lost. `swaps` seeds the swaps of neighbouring moves, unless it's 0.
#[no_mangle]
pub extern "C" fn run(max: u32, slice: u32, deep: bool, swaps: u32) -> i32 {
    unsafe { SEARCH.run(&INPUT, max, slice, deep, swaps) }
}
/// Grader's wins() in src/grade.ts from the position at input(), or -1 when it didn't fit.
#[no_mangle]
pub extern "C" fn plays(plays: u32, easy: u32, medium: u32) -> i32 {
    unsafe { SEARCH.plays(&INPUT, plays, easy, medium) }
}
#[no_mangle]
pub extern "C" fn states() -> u32 {
    unsafe { SEARCH.states }
}
#[no_mangle]
pub extern "C" fn path() -> *const u32 {
    unsafe { SEARCH.path.as_ptr() }
}
#[no_mangle]
pub extern "C" fn pathLength() -> usize {
    unsafe { SEARCH.path.len() }
}
