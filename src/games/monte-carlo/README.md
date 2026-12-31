# Monte Carlo

Pairs on a grid. [Play Monte Carlo on card.toys](https://card.toys/montecarlo/).

### Rules

- 25 cards in a 5 by 5 grid
- Remove two cards of the same rank that touch, corners included
- Close up the gaps whenever you like, and the stock fills the end
- Clear every card to win

### Usage

```ts
monteCarlo().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['7C'], ['JS'], ...],
    stock: [['~AD', '~3D', '~2H', '~QC', ...]],
    discard: [[]],
  },
  solution: [...], // 46 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. A lower score is better.

| | points |
| --- | --- |
| a card left | 52 |
| a gap in the grid | 20 |
| a pair you could take now | -4 |

### Tricks

- Cards never pass each other, so a full game fits in three numbers.
- A few shifts find every touching pair in the grid at once.
- Taking pair A then B is the same as B then A, so it only tries one.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Monte Carlo | 88.0% | 11.2% | 0.8% | 0.11 ms |

From 10,000 random deals, timed on an Apple M2.
