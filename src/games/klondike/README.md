# Klondike

The one most people just call solitaire. [Play Klondike on card.toys](https://card.toys/klondike/).

### Rules

- Seven columns, with the top card of each face up
- Build down in alternating colours, and move any face up run
- Only a King can go in an empty column
- Draw 1 or 3 cards, with unlimited redeals
- Cards can come back from the foundation
- Get all four suits home, from Ace to King, to win

### Usage

```ts
klondike({ draw: 3 }).deal('hello');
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

| option | |
| --- | --- |
| `draw` | 1 or 3, the default is 3 |
| `reverse` | the waste isn't flipped back, so each pass runs backwards |

### Strategy

It takes the best looking move each time, and starts again a little differently when it's stuck. A lower score is better.

| | points |
| --- | --- |
| a face down card | 30 |
| each face down card under that one | 7 |
| a card that isn't home yet | 17 |
| a stock or waste card that could go home now | 17 |
| any stock or waste card | 5 |

### Tricks

- Drawing isn't counted as a move. "Draw until the 9 is on top, then play it" is one move.
- The two black 7s can hold the same cards, so it doesn't track which one holds what. This gets a full game down to 74 bits.
- To spot a lost game, it plays an easier version where open cards stay open. If that can't be won, the real one can't either.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| draw 1 | 90.4% | 8.3% | 1.3% | 0.15 ms |
| draw 3 | 81.3% | 14.4% | 4.3% | 0.35 ms |
| draw 3, reverse | 89.8% | 6.9% | 3.3% | 0.21 ms |

From 10,000 random deals, timed on an Apple M2.
