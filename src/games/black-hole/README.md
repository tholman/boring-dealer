# Black Hole

Every card goes into the middle. Invented by David Parlett. [Play Black Hole on card.toys](https://card.toys/blackhole/).

### Rules

- 17 fans of three cards, all face up
- The Ace of spades starts in the hole
- Play the top card of a fan if it's one rank up or down from the hole
- Kings and Aces go together
- Get every card in the hole to win

### Usage

```ts
blackHole().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['7C', 'JS', '2S'], ['5D', 'AH', '10D'], ...],
    foundation: [['AS']],
  },
  solution: [...], // 51 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. It tries to keep neighbouring ranks even (8 points for each card of difference), and digs into the tallest fans.

### Tricks

- Suits don't matter, so a lot of positions count as the same one.
- If two cards of the same rank can go, it plays the one that uncovers another card.
- To spot a lost game, it counts the steps needed between each two ranks. If they can't add up, it's lost.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Black Hole | 86.7% | 12.0% | 1.4% | 0.21 ms |

From 10,000 random deals, timed on an Apple M2.
