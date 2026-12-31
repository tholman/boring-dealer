# Forty Thieves

Two packs, one card at a time, and one of the hardest here. [Play Forty Thieves on card.toys](https://card.toys/fortythieves/).

### Rules

- Ten columns of four cards, all face up
- Build down in suit
- Any card can go in an empty column
- Move one card at a time, or a run if you have the empty columns for it
- Draw one card at a time, with no redeal
- Get all eight suits home, from Ace to King, to win

### Usage

```ts
fortyThieves().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['5D', '2S', '2C', 'QS'], ['JD', '10D', '7D', 'KD'], ...],
    stock: [['~2D', '~4H', '~9S', '~8C', ...]],
    waste: [[]],
    foundation: [[], [], [], [], ...],
  },
  solution: [...], // 219 moves
}
```

### Strategy

It takes the best looking move each time. When it's stuck it starts again, playing twice as many games at once every two tries. A lower score is better.

| | points |
| --- | --- |
| a card buried in the waste | 51 |
| a card on one it doesn't belong on | 14 |
| a card on top of a lower one | 11 |
| a card that isn't home yet | 8 |
| an empty column | -56 |

### Tricks

- Three in four tries skip moves that rarely help, like splitting a run. This won a quarter more deals.
- Once both copies of every lower card are home, a card goes home right away.
- Drawing isn't counted as a move. "Draw until the 9 is on top, then play it" is one move.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Forty Thieves | 35.9% | 0.7% | 63.4% | 2.1 ms |

From 10,000 random deals, timed on an Apple M2.
