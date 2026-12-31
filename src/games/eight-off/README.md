# Eight Off

FreeCell's cousin, with twice the cells. [Play Eight Off on card.toys](https://card.toys/eightoff/).

### Rules

- Eight columns, all face up
- Eight free cells, and four of them start full
- Build down in suit
- Only a King can go in an empty column
- Get all four suits home, from Ace to King, to win

### Usage

```ts
eightOff().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['7C', 'KC', 'KH', 'QS', ...], ['JS', '3H', '5S', 'AD', ...], ...],
    cell: [['JD'], ['10S'], ...],
    foundation: [[], [], [], []],
  },
  solution: [...], // 96 moves
}
```

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. It wants cards home, empty columns and free cells.

### Tricks

- Building in suit gives every card one place to go. If a card in a cell can go there, it goes right away.
- Runs always move whole, as splitting one never helps.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| Eight Off | 99.8% | 0.2% | 0.0% | 0.05 ms |

From 10,000 random deals, timed on an Apple M2.
