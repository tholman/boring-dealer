// A dealer in a Web Worker, so a long search never freezes a page. The same
// calls, with await:
//
//   // deals.worker.ts
//   serve({ klondike: klondike({ draw: 3 }) });
//
//   // the page
//   const { klondike } = connect<'klondike'>(() => new Worker(new URL('./deals.worker.ts', import.meta.url), { type: 'module' }));
//   const deal = await klondike.deal('hello', { difficulty: 'hard', signal });
//
// A search can't be interrupted from inside, so aborting one ends the worker;
// a new one starts and picks up whatever else was waiting.

import type { LayoutCard } from './cards/layout.ts';
import type { Seed } from './check.ts';
import type { Deal, Dealer, DealOptions, HintOptions, LastWinnable, Limit, OddsOptions, Result, Shuffled, SolveOptions, Table } from './dealer.ts';
import type { Difficulty } from './grade.ts';
import type { Move } from './moves.ts';

const CALLS = ['deal', 'shuffle', 'layOut', 'solve', 'hint', 'difficulty', 'odds', 'lastWinnable'] as const;
type Call = (typeof CALLS)[number];

interface Request {
  id: number;
  call: Call;
  game: string;
  input: unknown;
  options: object | undefined;
}
type Reply = { id: number; value: unknown } | { id: number; error: string };

/** What serve() needs of a worker's global scope. */
export interface WorkerScope {
  onmessage: ((e: { data: never }) => void) | null;
  postMessage(message: unknown): void;
}

/** What connect() needs of a Worker. */
export interface WorkerLike {
  onmessage: ((e: never) => void) | null;
  onerror: ((e: never) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

/** In the worker: answers for these dealers, by the names you give them. */
export function serve(dealers: Readonly<Record<string, Dealer<any>>>, scope: WorkerScope = globalThis as unknown as WorkerScope): void {
  scope.onmessage = ({ data }: { data: Request }) => {
    const { id, call, game, input, options } = data;
    let reply: Reply;
    try {
      const dealer = Object.hasOwn(dealers, game) ? dealers[game] : undefined;
      if (!dealer || !CALLS.includes(call)) throw new Error(`boring-dealer: this worker has no "${game}"`);
      reply = { id, value: (dealer[call] as (input: unknown, options: unknown) => unknown)(input, options) };
    } catch (e) {
      reply = { id, error: e instanceof Error ? e.message : String(e) };
    }
    scope.postMessage(reply);
  };
}

/** The part of an AbortSignal used here. */
export interface Signal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

type Stop = { signal?: Signal };

/** A dealer whose answers come later. */
export interface RemoteDealer {
  /** `accept` is a function, and can't be sent to a worker: use `difficulty`. */
  deal(seed?: Seed, options?: Omit<DealOptions, 'accept'> & Stop): Promise<Deal>;
  shuffle(seed?: Seed): Promise<Shuffled>;
  layOut(cards: readonly LayoutCard[]): Promise<Shuffled['table']>;
  solve(table: Table, options?: SolveOptions & Stop): Promise<Result>;
  hint(table: Table, options?: HintOptions & Stop): Promise<Move | null>;
  difficulty(table: Table, options?: Limit & Stop): Promise<Difficulty | null>;
  odds(table: Table, options?: OddsOptions & Stop): Promise<number>;
  lastWinnable(tables: readonly Table[], options?: Limit & Stop): Promise<LastWinnable | null>;
}

/** The worker's dealers, by name. */
export type Connection<N extends string> = { readonly [K in N]: RemoteDealer } & {
  /** Ends the worker. Anything waiting is rejected; a later call starts a new one. */
  close(): void;
};

/** On the page: `open` starts the worker, when first needed and again after an abort. */
export function connect<N extends string = string>(open: () => WorkerLike): Connection<N> {
  interface Job {
    request: Request;
    settle(reply: { value: unknown } | { error: unknown }): void;
  }
  const jobs = new Map<number, Job>();
  let worker: WorkerLike | undefined;
  let nextId = 0;

  function stop(): void {
    worker?.terminate();
    worker = undefined;
  }

  function fail(error: unknown): void {
    stop();
    for (const job of jobs.values()) job.settle({ error });
  }

  function start(): WorkerLike {
    const w = open();
    w.onmessage = ({ data }: { data: Reply }) => {
      if (w !== worker) return; // a reply already on its way when its worker was ended
      jobs.get(data.id)?.settle('error' in data ? { error: new Error(data.error) } : data);
    };
    w.onerror = (e: { message?: string }) => {
      if (w === worker) fail(new Error(`boring-dealer: the worker failed${e?.message ? `: ${e.message}` : ''}`));
    };
    return w;
  }

  function send(call: Call, game: string, input: unknown, { signal, ...options }: Stop = {}): Promise<never> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const request: Request = { id: nextId++, call, game, input, options };
      const abort = () => {
        jobs.get(request.id)?.settle({ error: signal!.reason });
        stop();
        if (jobs.size === 0) return;
        worker = start();
        for (const job of jobs.values()) worker.postMessage(job.request);
      };
      try {
        worker ??= start();
        worker.postMessage(request);
      } catch (e) {
        return reject(e);
      }
      jobs.set(request.id, {
        request,
        settle(reply) {
          jobs.delete(request.id);
          signal?.removeEventListener('abort', abort);
          if ('error' in reply) reject(reply.error);
          else resolve(reply.value as never);
        },
      });
      signal?.addEventListener('abort', abort);
    });
  }

  const close = () => fail(new Error('boring-dealer: the worker was closed'));
  const remote = (game: string) => Object.fromEntries(CALLS.map((call) => [call, (input: unknown, options?: Stop) => send(call, game, input, options)])) as unknown as RemoteDealer;
  // Any name is a dealer: the worker knows which it has. Symbols and `then` are not, or awaiting this would never end.
  const known = new Map<string, unknown>([['close', close], ['then', undefined]]);
  return new Proxy({} as Connection<N>, {
    get(_, name) {
      if (typeof name !== 'string') return undefined;
      if (!known.has(name)) known.set(name, remote(name));
      return known.get(name);
    },
  });
}
