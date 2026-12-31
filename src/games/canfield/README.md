# Canfield

Said to come from a casino, where you bought the pack for $50 and got $5 back for every card you got home. [Play Canfield on card.toys](https://card.toys/canfield/).

### Rules

- Four columns, and a reserve of 13 cards
- The first foundation card is dealt for you, and the other suits start from the same rank
- Build down in alternating colours, and a King can go on an Ace
- Empty columns are filled from the reserve
- Draw 3 cards, with unlimited redeals
- Get all four suits home to win

### Usage

```ts
canfield().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['6S'], ['9D'], ...],
    reserve: [['~7C', '~JS', '~2S', '~5D', ...]],
    stock: [['~AC', '~QD', '~AS', '~8S', ...]],
    waste: [[]],
    foundation: [[], ['7H'], ...],
  },
  solution: [...], // 228 moves
}
```

### Strategy

It takes the best looking move each time, and starts again a little differently when it's stuck. A lower score is better.

| | points |
| --- | --- |
| a card in the reserve | 227 |
| a stock or waste card | 30 |
| a stock or waste card that could go home now | 29 |
| each card on top of a reserve card that could go home | 19 |
| the reserve's second card has somewhere to go | -130 |

### Tricks

- Emptying the reserve matters more than anything else.
- To spot a lost game, it checks if any column could ever be emptied. If none can, the reserve is stuck.
- Adding 1 sends a whole run home, up to the first missing card.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Canfield | 87.9% | 8.9% | 3.2% | 0.28 ms |

From 10,000 random deals, timed on an Apple M2.

[Blake and Gent](https://arxiv.org/abs/1906.12314) found 71.2% can be won. It's higher here because a King can always go on an Ace.
