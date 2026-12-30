# Yukon

Klondike without the stock. [Play Yukon on card.toys](https://card.toys/yukon/).

### Rules

- Seven columns, with some cards face down
- Build down in alternating colours
- Move any face up card, along with everything on top of it
- Only a King can go in an empty column
- Get all four suits home, from Ace to King, to win

### Usage

```ts
yukon().deal('hello');
```

```js
{
  seed: 650440743,
  table: {
    tableau: [['AH'], ['~9S', '4D', '7S', '8H', ...], ...],
    foundation: [[], [], [], []],
  },
  solution: [...], // 97 moves
}
```

| option | |
| --- | --- |
| `proofs` | tries every move, so it can say `lost` more often (slower) |

### Strategy

It takes the best looking move each time, and starts again a little differently when it's stuck. A lower score is better.

| | points |
| --- | --- |
| a face down card | 46 |
| each face down card under that one | 25 |
| a King at the bottom of a column | -13 |
| a card sitting where it belongs | -6 |

### Tricks

- A card is where it was dealt, on one of the two cards it can go on, or home. That takes 2 bits, so a full game fits in 104.
- Sending a run home is adding 1 at the Ace, which carries up to the first missing card.
- To spot a lost game, it plays an easier version where open cards stay open. If that can't be won, the real one can't either.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Yukon | 88.1% | 6.9% | 5.0% | 0.31 ms |

From 10,000 random deals, timed on an Apple M2.
