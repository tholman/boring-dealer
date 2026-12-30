# Pyramid

Pair up cards to make 13. Nearly nine in ten deals can't be won. [Play Pyramid on card.toys](https://card.toys/pyramid/).

### Rules

- 28 cards in a pyramid, all face up
- Remove two open cards that add up to 13 (Jack is 11, Queen is 12)
- Kings go on their own
- Pair with the top of the waste too
- Draw one card at a time, with no redeal
- Clear the pyramid to win

### Usage

```ts
pyramid().deal('hello');
```

```js
{
  seed: 2256051501,
  table: {
    tableau: [['8C'], ['10C'], ...],
    stock: [['~JD', '~3H', '~7H', '~KH', ...]],
    waste: [[]],
    discard: [[]],
  },
  solution: [...], // 40 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. A lower score is better.

| | points |
| --- | --- |
| a card left in the pyramid | 4 |
| a waste card that could still be used | 3 |

### Tricks

- With each row 7 bits apart, two shifts find every covered card.
- To spot a lost game, it plays an easier version where open cards can be used again. If that can't be won, the real one can't either.
- It also works out which two things can never both happen, which proves about two in three deals are lost without playing a card.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Pyramid | 3.7% | 88.9% | 7.3% | 0.22 ms |

From 10,000 random deals, timed on an Apple M2.
