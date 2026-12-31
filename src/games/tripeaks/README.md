# TriPeaks

Three little mountains to clear. [Play TriPeaks on card.toys](https://card.toys/tripeaks/).

### Rules

- 28 cards in three peaks, over a shared bottom row
- Play an open card if it's one rank up or down from the waste
- Kings and Aces go together
- Draw one card at a time, with no redeal
- Clear the peaks to win

### Usage

```ts
tripeaks().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['~7C'], ['~JS'], ...],
    stock: [['~9H', '~9C', '~JH', '~9S', ...]],
    foundation: [['QC']],
  },
  solution: [...], // 48 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. It wants fewer cards on the peaks and fewer cards drawn, and each peak still standing costs 5.

### Tricks

- 28 cards is 28 bits, so finding what you can play is two `&`s.
- To spot a lost game, it counts what each rank needs. Every 6 needs a 5 or a 7, and if there aren't enough left, it's lost.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| TriPeaks | 96.3% | 0.3% | 3.4% | 0.10 ms |

From 10,000 random deals, timed on an Apple M2.
