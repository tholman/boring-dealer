import { describe, expect, it } from 'vitest';
import { freecell } from './index.ts';
import { connect, serve, type Signal, type WorkerLike, type WorkerScope } from './worker.ts';

// The library is typed without DOM or Node; these are in both.
declare const structuredClone: <T>(value: T) => T;
declare const setTimeout: (go: () => void, ms: number) => unknown;
declare const AbortController: new () => { signal: Signal; abort(reason: unknown): void };

/** A stand-in for a Worker: messages are copied, arrive later, and stop when it is terminated. */
function fakeWorker(log: string[]): WorkerLike {
  const scope: WorkerScope = { onmessage: null, postMessage: (m) => later(() => (page.onmessage as (e: object) => void)({ data: m })) };
  let alive = true;
  const later = (go: () => void, data?: unknown) => (structuredClone(data), setTimeout(() => alive && go(), 1));
  const page: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(m) {
      const data = structuredClone(m);
      later(() => (scope.onmessage as (e: object) => void)({ data }));
    },
    terminate() {
      alive = false;
      log.push('end');
    },
  };
  log.push('start');
  serve({ freecell: freecell() }, scope);
  return page;
}

describe('worker', () => {
  const game = freecell();
  const open = () => {
    const log: string[] = [];
    const remote = connect<'freecell'>(() => fakeWorker(log));
    return { log, remote, dealer: remote.freecell };
  };

  it('answers exactly as the dealer does on the page', async () => {
    const { dealer, log } = open();
    const { table } = game.shuffle(1);
    expect(await Promise.all([dealer.solve(table), dealer.deal('hello', { tries: 5 }), dealer.hint(table), dealer.shuffle(7), dealer.odds(table)])).toEqual([
      game.solve(table),
      game.deal('hello', { tries: 5 }),
      game.hint(table),
      game.shuffle(7),
      game.odds(table),
    ]);
    expect((await dealer.deal()).solution.length).toBeGreaterThan(0);
    expect(log).toEqual(['start']);
  });

  it('an abort rejects that call alone, and the rest still finish', async () => {
    const { dealer, log } = open();
    const stop = new AbortController();
    const dropped = dealer.solve(game.shuffle(1).table, { signal: stop.signal });
    const kept = dealer.solve(game.shuffle(2).table);
    stop.abort(new Error('enough'));
    await expect(dropped).rejects.toThrow('enough');
    expect(await kept).toEqual(game.solve(game.shuffle(2).table));
    expect(log).toEqual(['start', 'end', 'start']);
    await expect(dealer.solve(game.shuffle(1).table, { signal: stop.signal })).rejects.toThrow('enough');
  });

  it('passes errors back, and works on after them', async () => {
    const { dealer } = open();
    await expect(dealer.solve({ tableau: [] })).rejects.toThrow(/expected 8 tableau piles/);
    await expect(connect<'golf'>(() => fakeWorker([])).golf.solve({})).rejects.toThrow(/no "golf"/);
    expect((await dealer.solve(game.shuffle(1).table)).result).toBe('won');
  });

  it('rejects what is waiting when closed, or when the worker dies', async () => {
    const { dealer, remote, log } = open();
    const waiting = dealer.solve(game.shuffle(1).table);
    remote.close();
    await expect(waiting).rejects.toThrow(/closed/);
    expect((await dealer.solve(game.shuffle(1).table)).result).toBe('won');
    expect(log).toEqual(['start', 'end', 'start']);
    let dying: WorkerLike;
    const other = connect<'freecell'>(() => (dying = fakeWorker([])));
    const lost = other.freecell.solve(game.shuffle(1).table);
    (dying!.onerror as (e: object) => void)({ message: 'boom' });
    await expect(lost).rejects.toThrow(/boom/);
  });
});
