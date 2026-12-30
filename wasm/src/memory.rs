// What Rust's standard library would bring, in a few lines, so the binaries
// stay small. Memory comes in powers of two, and what is given back waits in a
// list for the next of its size: all a search asks for is a few lists that double.

use core::alloc::{GlobalAlloc, Layout};
use core::arch::wasm32::{memory_grow, memory_size, unreachable};

const PAGE: usize = 1 << 16;

struct Memory;
#[global_allocator]
static MEMORY: Memory = Memory;

static mut FREE: [usize; 32] = [0; 32]; // the first free block of each size, which holds the next
static mut NEXT: usize = 0; // where the memory never used yet starts, and ends
static mut END: usize = 0;

/// Which power of two holds it: 16 bytes at least, so everything is aligned.
fn size_of(layout: Layout) -> usize {
    (layout.size().max(layout.align()).max(16)).next_power_of_two().trailing_zeros() as usize
}

unsafe impl GlobalAlloc for Memory {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let k = size_of(layout);
        let block = FREE[k & 31];
        if block != 0 {
            FREE[k & 31] = *(block as *const usize);
            return block as *mut u8;
        }
        let size = 1 << k;
        if END - NEXT < size {
            let pages = size.div_ceil(PAGE);
            let at = memory_grow(0, pages);
            if at == usize::MAX {
                return core::ptr::null_mut();
            }
            if at * PAGE != END {
                NEXT = at * PAGE;
            }
            END = memory_size(0) * PAGE;
        }
        let block = NEXT;
        NEXT += size;
        block as *mut u8
    }
    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        let k = size_of(layout);
        *(block as *mut usize) = FREE[k & 31];
        FREE[k & 31] = block as usize;
    }
}

/// A bug here stops the search with an error in JavaScript.
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}
