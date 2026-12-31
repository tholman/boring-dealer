# boring-dealer

boring-dealer is a small stand alone library for dealing and solving solitaire. It powers [card.toys](https://card.toys), and makes sure every game you're dealt can be won.

It covers 14 games, has no dependencies, and runs in the browser or Node.

### Install

```sh
npm install boring-dealer
```

### Usage

Create a dealer for your game, and ask it for a deal.

```ts
import { klondike } from 'boring-dealer';

const dealer = klondike({ draw: 3 });
```

#### Deal

Deals a game that can be won. The seed can be any text or number, and the same seed always gives you the same deal. Leave it out for a random one.

```ts
dealer.deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['7C'], ['~JS', '6H'], ...],
    stock: [['~QC', '~9H', '~9C', '~JH', ...]],
    waste: [[]],
    foundation: [[], [], [], []],
  },
  solution: [...], // 157 moves
}
```

The top card of each pile is last, and `~` means it's face down.

You can also ask for a difficulty: `'easy'`, `'medium'` or `'hard'`. Each is about a third of the deals that can be won.

```ts
dealer.deal('hello', { difficulty: 'easy' });
```

```js
{ seed: 411090415, table: {...}, solution: [...], difficulty: 'easy' }
```

#### Hint

Gives you the next move, without looking at the face down cards. You'll get `null` if it can't find one.

```ts
dealer.hint(table);
```

```js
{
  type: 'move',
  cards: [ 'AC' ],
  from: { group: 'tableau', index: 3 },
  to: { group: 'foundation', index: 3 },
  text: 'A♣ to the foundation'
}
```

Every move looks like this, including the ones in `solution`. The `type` can be:

- `'move'`, cards go from one pile to another
- `'draw'`, deals from the stock
- `'redeal'`, turns the waste over
- `'remove'`, takes cards off the table, like a pair in Pyramid

#### Solve

Checks if a table can still be won, from any point in the game.

```ts
dealer.solve(table);
```

```js
{ result: 'won', moves: [...], searched: 239 }
```

The `result` can be:

- `'won'`, it can be won, and `moves` is how
- `'lost'`, it can't be won
- `'unsure'`, it couldn't tell in time

It gets 100ms, which you can change with `dealer.solve(table, { ms: 1000 })`.

#### Shuffle

Deals without checking if it can be won.

```ts
dealer.shuffle('hello');
```

```js
{ seed: 2290972270, table: {...} }
```

#### Difficulty

Gives you `'easy'`, `'medium'` or `'hard'`, or `null` if it can't find a win.

```ts
dealer.difficulty(table);
```

```js
'easy'
```

#### Odds

Guesses how often a person would win, from 0 to 1.

```ts
dealer.odds(table);
```

```js
0.625
```

#### Last winnable

Pass in every table so far, oldest first, and it finds the last one that could still be won. Handy for an undo button.

```ts
dealer.lastWinnable([first, second]);
```

```js
{ index: 0, moves: [...], proven: true }
```

`proven` is `true` when every later table is proven lost, and `false` when one was too hard to tell.

#### Web workers (optional)

Most deals take a few milliseconds at most, so you can call it straight from your page. The odd one can be slow (up to 100ms or so), and a worker keeps your page smooth while it runs. The calls are the same, with an `await`.

```ts
// worker.ts
import { klondike } from 'boring-dealer';
import { serve } from 'boring-dealer/worker';

serve({ klondike: klondike({ draw: 3 }) });
```

```ts
// your page
import { connect } from 'boring-dealer/worker';

const { klondike } = connect<'klondike'>(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
await klondike.deal('hello');
```

### Games

How long each call takes in milliseconds, on an Apple M2. Confidence is how often it can tell you for certain that a deal can or can't be won.

| game | deal | hint | difficulty | odds | confidence |
| --- | --- | --- | --- | --- | --- |
| [`klondike`](./src/games/klondike/README.md), draw 1 | 0.08 | 0.27 | 0.36 | 0.35 | 98.7% |
| [`klondike`](./src/games/klondike/README.md), draw 3 | 0.38 | 5.3 | 0.52 | 0.31 | 95.7% |
| [`freecell`](./src/games/freecell/README.md) | 0.20 | 0.21 | 0.67 | 1.1 | 99.6% |
| [`eightOff`](./src/games/eight-off/README.md) | 0.05 | 0.03 | 0.13 | 0.09 | 100% |
| [`spider`](./src/games/spider/README.md), 1 suit | 0.19 | 2.4 | 1.1 | 1.6 | 100% |
| [`spider`](./src/games/spider/README.md), 2 suits | 0.74 | 8.2 | 2.6 | 0.75 | 98.2% |
| [`spider`](./src/games/spider/README.md), 4 suits | 3.6 | 60 | 15 | 0.47 | 96.4% |
| [`yukon`](./src/games/yukon/README.md) | 0.23 | 3.5 | 0.33 | 0.22 | 95.0% |
| [`scorpion`](./src/games/scorpion/README.md) | 0.55 | 2.4 | 0.20 | 0.19 | 99.8% |
| [`fortyThieves`](./src/games/forty-thieves/README.md) | 5.2 | 16 | 3.4 | 0.33 | 36.6% |
| [`canfield`](./src/games/canfield/README.md) | 0.22 | 4.8 | 0.64 | 0.16 | 96.8% |
| [`tripeaks`](./src/games/tripeaks/README.md) | 0.11 | 0.89 | 0.09 | 0.07 | 96.6% |
| [`pyramid`](./src/games/pyramid/README.md) | 6.0 | 5.6 | 0.39 | 0.07 | 92.7% |
| [`golf`](./src/games/golf/README.md) | 2.6 | 7.8 | 0.59 | 0.05 | 98.8% |
| [`blackHole`](./src/games/black-hole/README.md) | 0.18 | 0.14 | 0.26 | 0.05 | 98.6% |
| [`acesUp`](./src/games/aces-up/README.md) | 0.61 | 0.66 | 0.20 | 0.04 | 23.6% |
| [`monteCarlo`](./src/games/monte-carlo/README.md) | 0.33 | 1.4 | 0.15 | 0.11 | 99.2% |

Aces Up and Forty Thieves are low because it rarely proves a deal is lost. Every deal it gives you can still be won.

### But How?

**Cards are bits.** Each card is one bit, so a pack fits in a 64 bit number, and a full game of Klondike fits in 74 bits. Finding the cards that can move is mostly a single `&`.

**Adding 1 sends cards home.** If the Ace, 2, 3, 5 and 6 of spades are free, adding 1 carries up through the run and stops at the missing 4. Yukon and Canfield both use this.

```
        7 6 5 4 3 2 A
free    0 1 1 0 1 1 1
add 1   0 1 1 1 0 0 0
```

**It gives up early.** If the 5♠ is stuck under the 9♦, and the 9♦ needs the 5♠ to move first, the game is lost and the search stops there. This is where most of the speed comes from.

**It has moods.** When a Klondike, Canfield or Yukon search gets stuck, it starts again preferring some suits or columns over others, for the whole game. It wins more games this way.

**It's Rust.** The solver runs as WebAssembly, with a TypeScript version for anywhere that isn't supported. Both give the same answers.

**It's checked.** Every game's rules are written a second time in the tests, and used to replay the solver's wins.

### Reporting a bug

If it gets a deal wrong, please [open an issue](https://github.com/tholman/boring-dealer/issues/new/choose) with the game and the seed. You can also clone the repo and run this, which checks the deal and prints a report to paste in.

```sh
npm run report -- klondike-draw3 411090415
```

```
**klondike-draw3**, boring-dealer 0.1.0, Node v24.20.0, darwin arm64
- WebAssembly: won, 258 positions, 137 steps
- TypeScript: won, 258 positions, 137 steps
- the readable rules: won, 258 positions, 137 steps
- All three agree.
...
```

### Contributing

```sh
npm install
npm run check   # types, lint and quick tests
npm test        # everything
```

### License

The MIT License (MIT)

Copyright (c) 2026 [Tim Holman](https://tholman.com)
