# Golf

Quick to play, and harder than it looks. [Play Golf on card.toys](https://card.toys/golf/).

### Rules

- Seven columns of five cards, all face up
- Play a top card if it's one rank up or down from the last one
- Kings and Aces don't go together
- Draw one card at a time, with no redeal
- Clear the columns to win

### Usage

```ts
golf().deal('hello');
```

```js
{
  seed: 23813458,
  table: {
    tableau: [['6H', '6C', 'JD', 'QH', ...], ['4D', 'KH', '10D', '10C', ...], ...],
    stock: [['~9S', '~4C', '~5D', '~6D', ...]],
    foundation: [['7C']],
  },
  solution: [...], // 51 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. A lower score is better.

| | points |
| --- | --- |
| a stock card used | 5 |
| a card left in the columns | 3 |

### Tricks

- A full game fits in 31 bits: how many cards are left in each column and the stock, and the last rank played.
- To spot a lost game, it counts what each rank needs. One 3 can take a 2 or a 4, and can't do both.
- A single add finds any ranks that can never be reached.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Golf | 45.5% | 53.4% | 1.2% | 1.25 ms |

From 10,000 random deals, timed on an Apple M2.
