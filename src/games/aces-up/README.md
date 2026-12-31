# Aces Up

Throw out everything except the Aces. [Play Aces Up on card.toys](https://card.toys/acesup/).

### Rules

- Four columns
- Throw out a top card if another column shows a higher one of its suit
- Aces are high
- Any top card can go in an empty column
- The stock deals one card onto every column
- Finish with only the four Aces to win

### Usage

```ts
acesUp().deal('hello');
```

```js
{
  seed: 1037717700,
  table: {
    tableau: [['AS'], ['7D'], ...],
    stock: [['~QH', '~QC', '~2D', '~9D', ...]],
    discard: [[]],
  },
  solution: [...], // 70 moves
}
```

| option | |
| --- | --- |
| `proofs` | tries every move, so it can say `lost` (slower) |

### Strategy

It throws out everything it can, then tries every way to fill the empty columns. There's no scoring.

### Tricks

- About half of the possible wins need you to move a lone card around to change where the next deal lands. You'd need to see the stock to know that, so `deal` never asks for it.
- Cards stay in the order they were dealt, so a column is just a set of bits, and the highest one is the top card.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Aces Up | 23.6% | 0.0% | 76.4% | 0.14 ms |

From 10,000 random deals, timed on an Apple M2.
