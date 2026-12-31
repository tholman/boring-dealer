// The solver's searches over a BitGame. Same order, same answers as over
// the Game (search/solve.ts), but a position is copied, never undone:
// depth-first keeps one copy per level, best-first keeps every position it
// queues and so never walks from one to another. A beam keeps the ones it goes
// on from.

import type { Weights } from '../game.ts';
import type { BitGame } from '../bit-game.ts';
import { Budget } from './budget.ts';
import { Buckets } from './buckets.ts';
import { KeySet } from './keys.ts';
import { ASKED, Back, FRESH, MAX_FORCED_RUN, TRIED, DEFAULT_BEAM, Mood, Shake, type How } from './how.ts';
import { grown, type Ints } from './ints.ts';

/** The positions seen. A caller writes a key at keys[next ..], then add() keeps it, or drops it and says false if it was there. */
export interface Seen {
  readonly keys: Int32Array;
  readonly next: number;
  add(): boolean;
  /** The number of the key written at keys[next ..], counted from 0 in the order they were kept, or -1. */
  find(): number;
  clear(): void;
}

/** The best-first queue: pop() gives the lowest score, the lowest node number first among equals. */
export interface Queue {
  readonly length: number;
  push(score: number, node: number): void;
  pop(): number;
  clear(): void;
}

/** What a search is made of. Any part can be swapped, to try another: same contract, same answers. */
export interface SearchParts<S = unknown> {
  weights?: Weights;
  /** The Game's. */
  hopeless?: (s: S) => boolean;
  /** The seed of the next search's swaps of neighbouring moves (grade.ts). BitSearch leaves them to the game it's given. */
  swaps?: () => number;
  seen?: Seen;
  queue?: Queue;
}

/** More children than one depth of a beam ever has. */
const MANY = 2 ** 26;

/** A search over a packed game. Its answers must be BitSearch's, however it gets them. */
export interface PackedSearch<S> {
  /** Searches from `s`, or says 'unfit' when it can't be packed. `timed` also gives up when the clock in budget.ts runs out. */
  run(s: S, maxStates: number, how: How, timed?: boolean): BitOutcome | 'unfit';
  /** Grader's wins() from `s`, if this search can do that. */
  plays?(s: S, plays: number, easy: number, medium: number): number | undefined;
  /** After a win: the winning moves, forced ones too. */
  readonly path: ArrayLike<number>;
  readonly length: number;
  /** Positions reached. */
  readonly states: number;
}

export type SearchType<S = any> = new (g: BitGame<S>, maxMoves: number, parts?: SearchParts<S>) => PackedSearch<S>;

/** 'exhausted' has tried every move there was, which is a proof if none is left out. 'lost' is a proof anyway. */
export type BitOutcome = 'solved' | 'exhausted' | 'gave-up' | 'lost';

export class BitSearch<S> implements PackedSearch<S> {
  private readonly g: BitGame<S>;
  private readonly maxMoves: number;
  private readonly seen: Seen;
  private readonly queue: Queue;
  private readonly weights: Weights;
  private readonly hopeless: ((s: S) => boolean) | undefined;
  private prover: BitSearch<S> | undefined;
  private p: Ints;
  private arena: Ints;
  private frames = new Int32Array(1024); // next move, end of moves, path length, FRESH | TRIED | ASKED
  private parent = new Int32Array(1024);
  private edge = new Int32Array(1024);
  private depths = new Int32Array(1024);
  /** Moves from the root, forced ones too. After a win: the winning line. */
  path = new Int32Array(1024);
  length = 0;
  states = 0;
  /** No position blurs(), so running out of them is a proof. */
  private sure = true;

  constructor(
    g: BitGame<S>,
    maxMoves: number,
    { weights = { score: 1, depth: 0 } as Weights, seen = new KeySet(g.keyWords), queue = new Buckets(weights.newest), hopeless }: SearchParts<S> = {},
  ) {
    this.g = g;
    this.maxMoves = maxMoves;
    this.weights = weights;
    this.hopeless = hopeless;
    this.seen = seen;
    this.queue = queue;
    this.p = new Int32Array(g.words * 1024);
    this.arena = new Int32Array(Math.max(4096, maxMoves * 2));
  }

  /** Searches from `s`, or says 'unfit' when it can't be packed. `s` must not be won, once settled. */
  run(s: S, maxStates: number, how: How, timed = false): BitOutcome | 'unfit' {
    this.length = 0;
    this.sure = true;
    if (!this.g.load(s, this.p, 0)) return 'unfit';
    this.seen.clear();
    this.settle(0, true);
    this.see(0);
    this.states = 1;
    if (this.g.dead?.(this.p, 0)) return 'lost';
    const budget = new Budget(maxStates, timed);
    return how === 'beam' ? this.beam(budget, s) : how === 'best-first' ? this.best(budget, s) : this.depth(budget);
  }

  /** Notes the position at `q`. False if it was seen before. */
  private see(q: number): boolean {
    const { seen } = this;
    this.g.key(this.p, q, seen.keys, seen.next);
    return seen.add();
  }

  /** The number of the position at `q` among the seen, or -1. */
  private find(q: number): number {
    const { seen } = this;
    this.g.key(this.p, q, seen.keys, seen.next);
    return seen.find();
  }

  /** Plays forced moves until there are none, onto the path when `keep`. */
  private settle(q: number, keep: boolean): void {
    const { g, p } = this;
    if (!g.forced) return;
    for (let run = 0; ; run++) {
      const m = g.forced(p, q);
      if (m < 0) return;
      if (run === MAX_FORCED_RUN) throw new Error('boring-dealer: forced() never stops');
      g.play(p, q, m);
      if (keep) this.note(m);
    }
  }

  private note(m: number): void {
    if (this.length === this.path.length) this.path = grown(this.path, this.length + 1);
    this.path[this.length++] = m;
  }

  private depth(budget: Budget): BitOutcome {
    const { g, seen } = this;
    const late = g.deadLate === true;
    const dead = late ? undefined : g.dead;
    const w = g.words;
    let states = this.states;
    let d = 0;
    this.open(0, 0);
    this.frames[3] = ASKED; // or the search wouldn't have started
    while (d >= 0) {
      const f = d * 4;
      const { frames } = this;
      const next = frames[f]!;
      if (next === frames[f + 1]) {
        d--;
        continue;
      }
      if (late && frames[f + 3] === TRIED) {
        const alive = this.alive(d);
        if (alive < d) {
          d = alive;
          continue;
        }
      }
      frames[f] = next + 1;
      this.length = frames[f + 2]!;
      const q = (d + 1) * w;
      if (q + w > this.p.length) this.p = grown(this.p, q + w);
      const { p } = this;
      for (let i = q; i < q + w; i++) p[i] = p[i - w]!;
      const m = this.arena[next]!;
      g.play(p, q, m);
      this.note(m);
      this.settle(q, true);
      this.states = states;
      if (g.won(p, q)) return 'solved';
      g.key(p, q, seen.keys, seen.next);
      if (!seen.add() || (dead !== undefined && dead(p, q))) continue;
      if (states >= budget.stop && budget.over(states)) return 'gave-up';
      states++;
      if (frames[f + 3] === FRESH) frames[f + 3] = TRIED;
      this.open(++d, frames[f + 1]!);
    }
    this.states = states;
    return this.exhausted();
  }

  /** The try at open position d failed. Halves its way up to the first that is dead; returns the last one that isn't. */
  private alive(d: number): number {
    const { g, p, frames } = this;
    const w = g.words;
    let known = d; // the last known to be alive
    while (frames[known * 4 + 3] !== ASKED) known--;
    let lost = d + 1;
    for (let look = d; known + 1 < lost; look = (known + 1 + lost) >> 1) {
      if (g.dead!(p, look * w)) lost = look;
      else known = look;
    }
    for (let i = known; frames[i * 4 + 3] !== ASKED; i--) frames[i * 4 + 3] = ASKED;
    return known;
  }

  private open(d: number, at: number): void {
    this.arena = grown(this.arena, at + this.maxMoves);
    this.frames = grown(this.frames, d * 4 + 4);
    const { frames } = this;
    if (this.g.blurs?.(this.p, d * this.g.words)) this.sure = false;
    frames[d * 4] = at;
    frames[d * 4 + 1] = at + this.g.moves(this.p, d * this.g.words, this.arena, at);
    frames[d * 4 + 2] = this.length;
    frames[d * 4 + 3] = FRESH;
  }

  private best(budget: Budget, s: S): BitOutcome {
    const { g, queue, arena, seen } = this;
    const { dead } = g; // locals, not fields, in the hot loop
    let states = this.states;
    const { score: W, depth: D, patience = 0, tries = 1 } = this.weights;
    const shake = new Shake(this.weights.shake);
    let left = patience > 0 ? tries : 0; // tries that end
    let end = left > 0 ? states + patience : Infinity;
    let doubt = this.hopeless ? this.weights.doubt || Infinity : Infinity;
    const w = g.words;
    queue.clear();
    queue.push(W * g.score!(this.p, 0), 0);
    this.parent[0] = -1;
    this.depths[0] = 0;
    let n = 1; // positions kept; the next candidate is built in place at n
    while (queue.length > 0) {
      if (states >= doubt) {
        doubt = Infinity;
        if (this.hopeless!(s)) return this.end(states, 'lost');
      }
      const node = queue.pop();
      const from = node * w;
      if (g.blurs?.(this.p, from)) this.sure = false;
      const count = g.moves(this.p, from, arena, 0);
      for (let i = 0; i < count; i++) {
        const q = n * w;
        if (q + w > this.p.length) this.p = grown(this.p, q + w);
        const { p } = this;
        for (let j = 0; j < w; j++) p[q + j] = p[from + j]!;
        const m = arena[i]!;
        g.play(p, q, m);
        this.settle(q, false);
        if (g.won(p, q)) {
          this.trace(node, m);
          return this.end(states, 'solved');
        }
        g.key(p, q, seen.keys, seen.next);
        if (!seen.add() || (dead !== undefined && dead(p, q))) continue;
        if (states >= budget.stop && budget.over(states)) return this.end(states, 'gave-up');
        if (states >= end) {
          left--;
          end = left > 0 ? states + patience : Infinity;
          shake.start();
          this.again();
          queue.clear();
          queue.push(W * g.score!(this.p, 0), 0);
          n = 1;
          break;
        }
        states++;
        if (n >= this.parent.length) {
          this.parent = grown(this.parent, n + 1);
          this.edge = grown(this.edge, n + 1);
          this.depths = grown(this.depths, n + 1);
        }
        this.parent[n] = node;
        this.edge[n] = m;
        const depth = this.depths[node]! + 1;
        this.depths[n] = depth;
        queue.push(W * g.score!(p, q) + D * depth + shake.next(), n++);
      }
    }
    return this.end(states, this.exhausted());
  }

  private exhausted(): BitOutcome {
    return this.sure ? 'exhausted' : 'gave-up';
  }

  /** The position at `node` with `m` played, forced moves and all, written at place n. */
  private make(node: number, m: number, n: number): number {
    const { g } = this;
    const w = g.words;
    const q = n * w;
    const from = node * w;
    if (q + w > this.p.length) this.p = grown(this.p, q + w);
    const { p } = this;
    for (let j = 0; j < w; j++) p[q + j] = p[from + j]!;
    g.play(p, q, m);
    this.settle(q, false);
    return q;
  }

  private beam(budget: Budget, s: S): BitOutcome {
    const { g, arena } = this;
    let states = this.states;
    let score = new Float64Array(1024); // of each child: its score * MANY + its number
    let node = new Int32Array(1024);
    let move = new Int32Array(1024);
    this.parent[0] = -1;
    const { beam = DEFAULT_BEAM, tries = 1 } = this.weights;
    let doubt = this.hopeless ? this.weights.doubt || Infinity : Infinity;
    const { worn = 0, brief: every = 0, glooms = [] } = this.weights;
    let gloom = budget.timed ? glooms.length : 0; // the next to come
    let low = Infinity; // the best score so far
    // By a position's number among the seen, which are kept from try to try: the last try it was in,
    // how many it was in, and whether it's lost, or has nothing but dead ends after it.
    const last = [1];
    const times = [1];
    const dead = [false];
    let number = new Int32Array(1024); // of each position of this try
    const shake = new Shake(this.weights.shake);
    const mood = new Mood(this.weights.mood);
    const back = new Back<{ x: number; move: number; spot: Int32Array }>(this.weights.back);
    for (let width = beam, now = 1; ; now++) {
      const brief = every > 0 && now % every !== 0;
      let all = !brief; // none was ever left out
      last[0] = now; // no line comes back to the start
      let first = 0; // the positions of this depth: first up to n
      let n = 1;
      for (const { x, move, spot } of back.next(({ x }) => dead[x]!)) {
        this.p = grown(this.p, (n + 1) * g.words);
        this.p.set(spot, n * g.words);
        this.parent = grown(this.parent, n + 1);
        this.edge = grown(this.edge, n + 1);
        number = grown(number, n + 1);
        this.parent[n] = first;
        this.edge[n] = move;
        number[n] = x;
        last[x] = now;
        first = n++;
        all = false;
      }
      let top = Infinity; // this try's best score
      let end = first; // the best position of the deepest level
      while (first < n) {
        if (states >= doubt) {
          doubt = Infinity;
          if (this.hopeless!(s)) return this.end(states, 'lost');
        }
        low = Math.min(low, top);
        while (gloom < glooms.length && states >= glooms[gloom]!.at && states < budget.stop) {
          const { score, most } = glooms[gloom++]!;
          if (low < score) continue;
          gloom = glooms.length; // only once
          this.prover ??= new BitSearch(g, this.maxMoves);
          const outcome = this.prover.run(s, Math.min(most, budget.stop - states), 'depth-first') as BitOutcome;
          states += this.prover.states;
          if (outcome === 'solved') ({ path: this.path, length: this.length } = this.prover);
          if (outcome !== 'gave-up') return this.end(states, outcome);
        }
        let kids = 0;
        for (let x = first; x < n; x++) {
          if (g.blurs?.(this.p, x * g.words)) this.sure = false;
          const count = g.moves(this.p, x * g.words, arena, 0, brief);
          for (let i = 0; i < count; i++) {
            const m = arena[i]!;
            const q = this.make(x, m, n);
            if (g.won(this.p, q)) {
              this.trace(x, m);
              return this.end(states, 'solved');
            }
            if (states >= budget.stop && budget.over(states)) return this.end(states, 'gave-up');
            states++;
            if (kids === node.length) {
              const more = new Float64Array(kids * 2);
              more.set(score);
              score = more;
              node = grown(node, kids * 2);
              move = grown(move, kids * 2);
            }
            node[kids] = x;
            move[kids] = m;
            let sum = g.score!(this.p, q);
            if (sum < top) top = sum;
            sum += shake.next();
            if (mood.on) sum += g.mood!(this.p, q, mood.likes);
            if (worn > 0 && now > 1) {
              const x = this.find(q);
              if (x >= 0) sum += worn * Math.max(0, times[x]! - (last[x] === now ? 1 : 0)); // earlier tries only
            }
            score[kids] = sum * MANY + kids++;
          }
        }
        const best = score.subarray(0, kids).sort();
        const before = first;
        first = n;
        let dry = true; // they only led to dead ends
        for (let i = 0; i < kids; i++) {
          if (n - first === width) {
            all = false;
            break;
          }
          const kid = ((best[i]! % MANY) + MANY) % MANY;
          const q = this.make(node[kid]!, move[kid]!, n);
          let x = this.find(q);
          if (x < 0) {
            x = last.length;
            this.see(q);
            last.push(0);
            times.push(0);
            dead.push(g.dead?.(this.p, q) ?? false);
          }
          if (dead[x]) continue;
          dry = false;
          if (last[x] === now) continue;
          last[x] = now;
          times[x]!++;
          number = grown(number, n + 1);
          number[n] = x;
          if (n >= this.parent.length) {
            this.parent = grown(this.parent, n + 1);
            this.edge = grown(this.edge, n + 1);
          }
          this.parent[n] = node[kid]!;
          this.edge[n++] = move[kid]!;
        }
        if (dry && !brief) for (let x = before; x < first; x++) dead[number[x]!] = true;
        if (first < n) end = first;
      }
      if (all || dead[0]) return this.end(states, this.exhausted());
      back.done(top, () => {
        const line = [];
        for (let x = end; x >= 0; x = this.parent[x]!) line.push({ x: number[x]!, move: this.edge[x]!, spot: this.p.slice(x * g.words, (x + 1) * g.words) });
        return line;
      });
      shake.start();
      mood.next();
      if (now % tries === 0) width *= 2;
    }
  }

  /** Forgets all but the first position. */
  private again(): void {
    this.seen.clear();
    this.see(0);
  }

  private end(states: number, outcome: BitOutcome): BitOutcome {
    this.states = states;
    return outcome;
  }

  /** Rebuilds the line to `node`, then `last`, with the forced moves in between. */
  private trace(node: number, last: number): void {
    const { g } = this;
    const line = [last];
    for (let x = node; x > 0; x = this.parent[x]!) line.push(this.edge[x]!);
    // Position 0 is already settled, and its forced moves are on the path.
    const q = g.words; // position 1 is free to use now: the search is over
    if (q * 2 > this.p.length) this.p = grown(this.p, q * 2);
    for (let i = 0; i < g.words; i++) this.p[q + i] = this.p[i]!;
    for (let i = line.length - 1; i >= 0; i--) {
      g.play(this.p, q, line[i]!);
      this.note(line[i]!);
      this.settle(q, true);
    }
  }
}
