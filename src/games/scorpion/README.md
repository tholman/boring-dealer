# Scorpion

Yukon, building in suit. Nearly nine in ten deals can't be won. [Play Scorpion on card.toys](https://card.toys/scorpion/).

### Rules

- Seven columns, with some cards face down
- Build down in suit
- Move any face up card, along with everything on top of it
- Only a King can go in an empty column
- The stock deals its three cards onto the first three columns, once
- A full run from King to Ace goes home by itself
- Get all four runs home to win

### Usage

```ts
scorpion().deal('hello');
```

```js
{
  seed: 650440743,
  table: {
    tableau: [['~AH', '~9S', '~4D', '7S', ...], ['~5C', '~8C', '~3S', 'AC', ...], ...],
    stock: [['~KC', '~3H', '~5D']],
    foundation: [[], [], [], []],
  },
  solution: [...], // 56 moves
}
```

### Strategy

It follows one line of moves as far as it goes, then backs up and tries the next. There's no scoring.

### Tricks

- Every card has only one card it can go on, so there are very few moves to try.
- To spot a lost game, it checks which cards could ever leave their spot, and repeats until nothing changes. This skips 98% of the work, and catches most lost deals before the first move.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Scorpion | 11.7% | 88.1% | 0.2% | 0.10 ms |

From 10,000 random deals, timed on an Apple M2.
