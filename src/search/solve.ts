// Search over any Game: depth-first, best-first or in a beam, with a transposition table.
// A position reached for the first time is checked by dead() (if the game has
// one) and dropped there when no line from it can win.
//
// One state is played forward and undone back. Depth-first keeps its moves in
// one shared arena and frames as four integers each. Best-first keeps every
// position it has seen as a tree node (parent, move) and walks the one state
// between nodes through their common ancestor, so it never copies a state
// either. Neither allocates per position. A game's move order (and, best-first,
// its score) steers; forced() moves are played without branching; hash()
// merges positions that play the same.
//
// Results are a pure function of (game, layout, options): the same in every
// runtime, which is what lets every browser agree on a deal.

import { whole } from '../check.ts';
import { Budget, startClock } from './budget.ts';
import { BitSearch, type PackedSearch } from './bit-search.ts';
import { ASKED, Back, FRESH, MAX_FORCED_RUN, TRIED, DEFAULT_BEAM, Mood, Shake, usualHow, type How } from './how.ts';
import { grown, IntStack, NodeHeap } from './ints.ts';
import type { Hash64 } from '../math/hash.ts';
import type { Layout } from '../cards/layout.ts';
import { SeenSet } from './seen.ts';
import type { Step } from '../cards/step.ts';
import type { Game, Weights } from '../game.ts';

export type Outcome = 'solved' | 'unsolvable' | 'gave-up';

/**
 * - `depth-first`: follows the game's move order to the bottom, then backs up.
 *   Least memory, finds some line fast when the order is good.
 * - `best-first`: always expands the lowest score() seen so far, plus a share
 *   of the moves it took where the game sets `weights`. Needs a game
 *   with a score; usually solves more within a budget, with shorter lines.
 * - `beam`: goes a move deeper at a time, and keeps only the best so many
 *   positions of each depth, by score(). When it runs dry it starts over,
 *   its scores a little shaken, and in time twice as wide. Never stuck in one corner, so it does well where best-first
 *   goes round and round (Spider with 4 suits).
 * - `auto` (default): what the game's `weights` say, or best-first when it has
 *   a score.
 */
export type Strategy = 'auto' | How;

export interface SolveOptions {
  /**
   * Give up after reaching this many positions. Part of what a
   * result means: change it and borderline deals change their answer.
   * Default: the game's own `maxStates`.
   */
  maxStates?: number;
  /**
   * Give up after this many milliseconds, and not after `maxStates` unless that's given too. A quicker computer gets
   * further, so what gives up on one may be solved on another. Solved and unsolvable are always true.
   */
  ms?: number;
  strategy?: Strategy;
  /** Of a win, write out no more than this many steps, or a few more. Default all. */
  most?: number;
}

export interface Solved {
  outcome: 'solved';
  /** Positions reached: distinct ones, but for a beam, which counts every one it looks at. */
  states: number;
  /** The winning line. */
  steps: Step[];
}

export interface Unsolved {
  /** 'unsolvable' is a proof; 'gave-up' only means none was found. */
  outcome: 'unsolvable' | 'gave-up';
  states: number;
  steps?: undefined;
}

export type SolveResult = Solved | Unsolved;

/** Of a timed search, before it turns to whole(). */
const OWN_SHARE = 0.25;

/** What a search in WebAssembly can count to. */
const NO_LIMIT = 2 ** 31 - 1;

/** For a game that names no budget of its own. */
export const DEFAULT_MAX_STATES = 100_000;

const SCORE_ONLY: Weights = { score: 1, depth: 0 };

/** Depth-first frame layout: first move, end of moves, next move, path length on entry. */
const FRAME = 5; // where its moves begin and end in the arena, the next one, the path's length, FRESH | TRIED | ASKED

/**
 * A reusable solver for one game. Keeps its buffers between solves, so
 * checking many deals in a row allocates almost nothing.
 */
export class Solver<S, G extends string = string> {
  private table: SeenSet | undefined; // only made when it's needed: it's half a megabyte, and a packed search has its own
  private get seen(): SeenSet {
    return (this.table ??= new SeenSet());
  }
  private readonly key: Hash64 = { lo: 0, hi: 1 };
  private readonly path = new IntStack(); // moves played since the root, forced ones too
  private readonly tokens = new IntStack(); // their undo tokens, same order
  private arena = new Int32Array(1 << 12); // depth-first: every open frame's moves, back to back
  // depth-first
  private readonly frames = new IntStack();
  // best-first: the tree of positions seen, and where the one state stands in it
  private readonly heap = new NodeHeap();
  private readonly parent = new IntStack();
  private readonly edge = new IntStack(); // the move from the parent
  private readonly depths = new IntStack(); // moves chosen to reach each node
  private readonly at = new IntStack(); // nodes from the root to the state's node
  private readonly marks = new IntStack(); // path length before each edge of `at` was played
  private readonly chain = new IntStack(); // scratch: a target node's ancestors

  private readonly bits: PackedSearch<S> | undefined;
  private whole: Solver<S, G> | undefined;
  private prover: Solver<S, G> | undefined;
  /** No position blurs(), so running out of them is a proof. */
  private sure = true;
  private most = Infinity; // steps to write out

  readonly game: Game<S, G>;

  constructor(game: Game<S, G>) {
    this.game = game;
    this.bits = game.bits && new (game.search ?? BitSearch)(game.bits, game.maxMoves, { weights: game.weights, hopeless: game.hopeless });
  }

  solve(layout: Layout<G>, options: SolveOptions = {}): SolveResult {
    const { ms, maxStates = Infinity, strategy = 'auto' } = options;
    if (ms !== undefined) whole('ms', ms, 1);
    if (ms === undefined || strategy !== 'auto' || !this.game.whole) return this.search(layout, options);
    // A quarter of the time its own way, then the rest depth-first through everything: see whole() in game.ts.
    const first = this.search(layout, { ...options, ms: Math.max(1, Math.floor(ms * OWN_SHARE)) });
    const left = ms - Math.floor(ms * OWN_SHARE);
    if (first.outcome !== 'gave-up' || first.states >= maxStates || left < 1) return first;
    this.whole ??= new Solver(this.game.whole());
    const then = this.whole.search(layout, { ms: left, strategy: 'depth-first', ...(options.most && { most: options.most }), ...(options.maxStates && { maxStates: maxStates - first.states }) });
    return { ...then, states: first.states + then.states };
  }

  private search(layout: Layout<G>, options: SolveOptions): SolveResult {
    const g = this.game;
    const { ms } = options;
    const timed = ms !== undefined;
    const maxStates = whole('maxStates', options.maxStates ?? (timed ? NO_LIMIT : (g.maxStates ?? DEFAULT_MAX_STATES)), 1);
    if (timed) startClock(ms);
    const strategy = options.strategy ?? 'auto';
    if ((strategy === 'best-first' || strategy === 'beam') && !g.score) throw new Error(`boring-dealer: ${g.id} has no score() for ${strategy}`);
    const how: How = strategy === 'auto' ? usualHow(g) : strategy;

    this.sure = true;
    this.most = options.most ?? Infinity;
    this.table?.clear();
    this.path.length = this.tokens.length = 0;
    const s = g.load(layout);
    this.settle(s);
    if (g.won(s)) return this.solved(s, 0);
    if (this.bits) {
      const outcome = this.bits.run(s, maxStates, how, timed);
      const { states, path, length } = this.bits;
      if (outcome === 'gave-up') return { outcome, states };
      if (outcome === 'exhausted') return this.exhausted(states);
      if (outcome === 'lost') return { outcome: 'unsolvable', states };
      if (outcome === 'solved') {
        for (let i = 0; i < length; i++) this.path.push(path[i]!);
        return this.solved(s, states);
      }
    }
    if (g.dead?.(s)) return { outcome: 'unsolvable', states: 1 };
    g.hash(s, this.key);
    this.seen.add(this.key.lo, this.key.hi);
    const budget = new Budget(maxStates, timed);
    if (how === 'beam') return this.beam(layout, s, budget);
    return how === 'best-first' ? this.bestFirst(s, budget) : this.depthFirst(s, budget);
  }

  private depthFirst(s: S, budget: Budget): SolveResult {
    const g = this.game;
    const late = g.deadLate === true;
    const dead = late ? undefined : g.dead;
    const { seen, key, path, tokens, frames } = this;
    frames.length = 0;
    let states = 1;
    this.open(s, 0);
    frames.data[4] = ASKED; // or the search wouldn't have started
    while (frames.length > 0) {
      const f = frames.length - FRAME;
      const fd = frames.data;
      const mark = fd[f + 3]!;
      while (path.length > mark) {
        g.undo(s, tokens.pop());
        path.length--;
      }
      const next = fd[f + 2]!;
      const end = fd[f + 1]!;
      if (next === end) {
        frames.length = f;
        continue;
      }
      if (late && fd[f + 4] === TRIED && !this.alive(s)) continue;
      fd[f + 2] = next + 1;
      this.play(s, this.arena[next]!);
      this.settle(s);
      if (g.won(s)) return this.solved(s, states);
      g.hash(s, key);
      if (!seen.add(key.lo, key.hi) || (dead !== undefined && dead.call(g, s))) continue;
      if (states >= budget.stop && budget.over(states)) return { outcome: 'gave-up', states };
      states++;
      if (fd[f + 4] === FRESH) fd[f + 4] = TRIED;
      this.open(s, end);
    }
    return this.exhausted(states);
  }

  /** The try at the last open position failed. Halves its way up to the first that is dead, and closes from there on. False if it closed any. */
  private alive(s: S): boolean {
    const { frames, path } = this;
    const { data } = frames;
    const d = frames.length / FRAME - 1;
    const line = path.data.slice(0, path.length);
    const goTo = (i: number) => {
      const length = data[i * FRAME + 3]!;
      this.undoTo(s, length);
      while (path.length < length) this.play(s, line[path.length]!);
    };
    let known = d; // the last known to be alive
    while (data[known * FRAME + 4] !== ASKED) known--;
    let lost = d + 1;
    for (let look = d; known + 1 < lost; look = (known + 1 + lost) >> 1) {
      goTo(look);
      if (this.game.dead!(s)) lost = look;
      else known = look;
    }
    goTo(known);
    for (let i = known; data[i * FRAME + 4] !== ASKED; i--) data[i * FRAME + 4] = ASKED;
    frames.length = lost * FRAME;
    return lost > d;
  }

  private bestFirst(s: S, budget: Budget): SolveResult {
    const g = this.game;
    const score = g.score!;
    const dead = g.dead;
    const { seen, key, path, heap, parent, edge, depths, at, marks } = this;
    const { score: W, depth: D, newest, patience = 0, tries = 1 } = g.weights ?? SCORE_ONLY;
    const shake = new Shake(g.weights?.shake);
    const age = newest ? -1 : 1; // the heap breaks ties by the lower number
    heap.clear();
    parent.length = edge.length = depths.length = at.length = marks.length = 0;
    parent.push(-1);
    edge.push(-1);
    depths.push(0);
    at.push(0);
    heap.push(W * score.call(g, s), 0);
    let states = 1;
    let left = patience > 0 ? tries : 0; // tries that end
    let end = left > 0 ? states + patience : Infinity;
    let doubt = g.hopeless ? g.weights?.doubt || Infinity : Infinity;
    this.reserveArena(g.maxMoves);
    while (heap.length > 0) {
      if (states >= doubt) {
        doubt = Infinity;
        this.goTo(s, 0);
        if (g.hopeless!(s)) return { outcome: 'unsolvable', states };
      }
      this.goTo(s, age * heap.pop());
      const node = at.top;
      if (g.blurs?.(s)) this.sure = false;
      const n = g.moves(s, this.arena, 0);
      for (let i = 0; i < n; i++) {
        const m = this.arena[i]!;
        const mark = path.length;
        this.play(s, m);
        this.settle(s);
        if (g.won(s)) return this.solved(s, states);
        g.hash(s, key);
        if (seen.add(key.lo, key.hi) && (dead === undefined || !dead.call(g, s))) {
          if (states >= budget.stop && budget.over(states)) return { outcome: 'gave-up', states };
          if (states >= end) {
            left--;
            end = left > 0 ? states + patience : Infinity;
            shake.start();
            this.again(s);
            heap.clear();
            heap.push(W * score.call(g, s), 0);
            parent.length = edge.length = depths.length = 1;
            break;
          }
          states++;
          parent.push(node);
          edge.push(m);
          const depth = depths.data[node]! + 1;
          depths.push(depth);
          heap.push(W * score.call(g, s) + D * depth + shake.next(), age * (parent.length - 1));
        }
        this.undoTo(s, mark);
      }
    }
    return this.exhausted(states);
  }

  private beam(layout: Layout<G>, s: S, budget: Budget): SolveResult {
    const g = this.game;
    const { key, path, parent, edge, at, marks } = this;
    let states = 1;
    this.reserveArena(g.maxMoves);
    at.length = marks.length = 0;
    at.push(0);
    const { beam = DEFAULT_BEAM, tries = 1, worn = 0, brief: every = 0, glooms = [] } = g.weights ?? SCORE_ONLY;
    let gloom = budget.timed ? glooms.length : 0; // the next to come
    let low = Infinity; // the best score so far
    let doubt = g.hopeless ? g.weights?.doubt || Infinity : Infinity;
    const shake = new Shake(g.weights?.shake);
    // Every position there was, kept from try to try: the last one it was in, how many it was in, and
    // whether it's lost, or has nothing but dead ends after it.
    const ground = new Map<string, { last: number; times: number; dead: boolean }>();
    g.hash(s, key);
    const root = { last: 1, times: 1, dead: false };
    ground.set(`${key.lo},${key.hi}`, root);
    const mood = new Mood(g.weights?.mood);
    const back = new Back<{ spot: typeof root; move: number }>(g.weights?.back);
    for (let width = beam, now = 1; ; now++) {
      parent.length = edge.length = 0;
      parent.push(-1);
      edge.push(-1);
      const spots = [root]; // by node
      const brief = every > 0 && now % every !== 0;
      let all = !brief; // none was ever left out
      root.last = now; // no line comes back to the start
      for (const { spot, move } of back.next(({ spot }) => spot.dead)) {
        parent.push(parent.length - 1);
        edge.push(move);
        spots.push(spot);
        spot.last = now;
        all = false;
      }
      let top = Infinity; // this try's best score
      let end = parent.length - 1; // the best node of the deepest level
      let level = [{ node: end, spot: spots[end]! }];
      while (level.length > 0) {
        if (states >= doubt) {
          doubt = Infinity;
          this.goTo(s, 0);
          if (g.hopeless!(s)) return { outcome: 'unsolvable', states };
        }
        low = Math.min(low, top);
        while (gloom < glooms.length && states >= glooms[gloom]!.at && states < budget.stop) {
          const { score, most } = glooms[gloom++]!;
          if (low < score) continue;
          gloom = glooms.length; // only once
          this.prover ??= new Solver(g);
          const proof = this.prover.search(layout, { maxStates: Math.min(most, budget.stop - states), strategy: 'depth-first' });
          states += proof.states;
          if (proof.outcome !== 'gave-up') return { ...proof, states };
        }
        const kids: { score: number; node: number; move: number; id: string; dead: boolean }[] = [];
        for (const { node } of level) {
          this.goTo(s, node);
          if (g.blurs?.(s)) this.sure = false;
          const n = g.moves(s, this.arena, 0, brief);
          for (let i = 0; i < n; i++) {
            const move = this.arena[i]!;
            const mark = path.length;
            this.play(s, move);
            this.settle(s);
            if (g.won(s)) return this.solved(s, states);
            if (states >= budget.stop && budget.over(states)) return { outcome: 'gave-up', states };
            states++;
            g.hash(s, key);
            const id = `${key.lo},${key.hi}`;
            const old = now > 1 ? ground.get(id) : undefined;
            const before = old ? Math.max(0, old.times - (old.last === now ? 1 : 0)) : 0; // earlier ones only
            const score = g.score!(s);
            top = Math.min(top, score);
            kids.push({ score: score + shake.next() + (mood.on ? g.mood!(s, mood.likes) : 0) + worn * before, node, move, id, dead: g.dead?.(s) ?? false });
            this.undoTo(s, mark);
          }
        }
        kids.sort((a, b) => a.score - b.score); // stable: equals stay in the order they came
        const before = level;
        level = [];
        let dry = true; // they only led to dead ends
        for (const { node, move, id, dead } of kids) {
          if (level.length === width) {
            all = false;
            break;
          }
          let spot = ground.get(id);
          if (!spot) ground.set(id, (spot = { last: 0, times: 0, dead }));
          if (spot.dead) continue;
          dry = false;
          if (spot.last === now) continue;
          spot.last = now;
          spot.times++;
          level.push({ node: parent.length, spot });
          parent.push(node);
          edge.push(move);
          spots.push(spot);
        }
        if (dry && !brief) for (const { spot } of before) spot.dead = true;
        end = level[0]?.node ?? end;
      }
      if (all || root.dead) return this.exhausted(states);
      this.goTo(s, 0);
      back.done(top, () => {
        const line = [];
        for (let x = end; x >= 0; x = parent.data[x]!) line.push({ spot: spots[x]!, move: edge.data[x]! });
        return line;
      });
      shake.start();
      mood.next();
      if (now % tries === 0) width *= 2;
    }
  }

  /** Back to the first position, forgetting all others. */
  private again(s: S): void {
    const { seen, key } = this;
    this.goTo(s, 0);
    seen.clear();
    this.game.hash(s, key);
    seen.add(key.lo, key.hi);
  }

  /** Walks the state to tree node `target`: up to the common ancestor, then down. */
  private goTo(s: S, target: number): void {
    const { chain, at, marks, parent, edge } = this;
    chain.length = 0;
    for (let x = target; x >= 0; x = parent.data[x]!) chain.push(x);
    // chain holds target..root; at holds root..current.
    let common = 0;
    const depth = chain.length;
    while (common < at.length && common < depth && at.data[common] === chain.data[depth - 1 - common]) common++;
    while (at.length > common) {
      at.length--;
      this.undoTo(s, marks.pop());
    }
    for (let i = depth - 1 - common; i >= 0; i--) {
      const x = chain.data[i]!;
      marks.push(this.path.length);
      this.play(s, edge.data[x]!);
      this.settle(s);
      at.push(x);
    }
  }

  /** The search ran out of positions: a proof, unless the game says its moves are incomplete, or it came by one that blurs(). */
  private exhausted(states: number): Unsolved {
    return { outcome: this.game.complete === false || !this.sure ? 'gave-up' : 'unsolvable', states };
  }

  private play(s: S, move: number): void {
    this.tokens.push(this.game.play(s, move));
    this.path.push(move);
  }

  private undoTo(s: S, pathLength: number): void {
    const { path, tokens } = this;
    while (path.length > pathLength) {
      this.game.undo(s, tokens.pop());
      path.length--;
    }
  }

  /** Plays forced moves until there are none. */
  private settle(s: S): void {
    const forced = this.game.forced;
    if (!forced) return;
    for (let run = 0; ; run++) {
      const m = forced.call(this.game, s);
      if (m < 0) return;
      if (run === MAX_FORCED_RUN) throw new Error(`boring-dealer: ${this.game.id} forced() never stops`);
      this.play(s, m);
    }
  }

  private reserveArena(need: number): void {
    this.arena = grown(this.arena, need);
  }

  /** Depth-first: pushes a frame for the moves at `s`, written to the arena from `at`. */
  private open(s: S, at: number): void {
    this.reserveArena(at + this.game.maxMoves);
    if (this.game.blurs?.(s)) this.sure = false;
    const n = this.game.moves(s, this.arena, at);
    const { frames } = this;
    frames.reserve(frames.length + FRAME);
    const fd = frames.data;
    const f = frames.length;
    fd[f] = at;
    fd[f + 1] = at + n;
    fd[f + 2] = at;
    fd[f + 3] = this.path.length;
    fd[f + 4] = FRESH;
    frames.length = f + FRAME;
  }

  /** Goes back to the start, and plays the winning path to turn its moves into public steps. */
  private solved(s: S, states: number): Solved {
    const g = this.game;
    while (this.tokens.length > 0) g.undo(s, this.tokens.pop());
    const steps: Step[] = [];
    const { data, length } = this.path;
    for (let i = 0; i < length && steps.length < this.most; i++) {
      g.steps(s, data[i]!, steps);
      g.play(s, data[i]!);
    }
    return { outcome: 'solved', states, steps };
  }
}

/** One-off solve. For many deals of one game, keep a Solver. */
export function solve<S, G extends string>(game: Game<S, G>, layout: Layout<NoInfer<G>>, options?: SolveOptions): SolveResult {
  return new Solver(game).solve(layout, options);
}
