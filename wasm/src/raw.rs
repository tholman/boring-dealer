// Reads and writes that skip the check that the index fits, for the hot loops. The
// build that `npm run wasm` tests with checks every one of them.

macro_rules! at {
    ($v:expr, $i:expr) => {{
        let i = $i as usize;
        debug_assert!(i < $v.len());
        unsafe { *$v.get_unchecked(i) }
    }};
}
macro_rules! put {
    ($v:expr, $i:expr, $x:expr) => {{
        let (i, x) = ($i as usize, $x);
        debug_assert!(i < $v.len());
        unsafe { *$v.get_unchecked_mut(i) = x }
    }};
}
