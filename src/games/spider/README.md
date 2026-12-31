# Spider

Two packs, with 1, 2 or 4 suits. 4 is very hard. [Play Spider on card.toys](https://card.toys/spider/).

### Rules

- Ten columns, with the top card of each face up
- Build down in any suit, and move runs of a single suit
- Anything can go in an empty column
- The stock deals one card onto every column, and needs them all to have a card
- A full run from King to Ace in one suit goes home by itself
- Get all eight runs home to win

### Usage

```ts
spider({ suits: 4 }).deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['~5D', '~2S', '~2C', '~QS', ...], ['~7D', '~KD', '~8C', '~QS', ...], ...],
    stock: [['~5C', '~10C', '~4H', '~7H', ...]],
    foundation: [[], [], [], [], ...],
  },
  solution: [...], // 187 moves
}
```

| option | |
| --- | --- |
| `suits` | 1, 2 or 4, the default is 4 |
| `proofs` | tries every move, so it can say `lost` more often (slower) |

### Strategy

With 1 suit it takes the best looking move each time, and starts again when it's stuck. With 2 suits it keeps a queue of positions and carries on from the best one. With 4 suits it plays 14 games at once and keeps the best.

### Tricks

- Each different column is stored once and given a number, so a full table is just ten numbers.
- A run on an 8 can move to another 8 and back forever, so it only does that when something comes of it.
- Once the stock is gone, it checks if any column could ever be emptied. If not, the game is lost.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| 1 suit | 100.0% | 0.0% | 0.0% | 0.16 ms |
| 2 suits | 98.3% | 0.0% | 1.8% | 0.63 ms |
| 4 suits | 96.4% | 0.0% | 3.6% | 4.0 ms |

From 10,000 random deals (3,000 for 4 suits), timed on an Apple M2.
