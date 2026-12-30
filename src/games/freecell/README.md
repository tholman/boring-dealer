# FreeCell

Every card is face up, and nearly every deal can be won. [Play FreeCell on card.toys](https://card.toys/freecell/).

### Rules

- Eight columns, all face up
- Four free cells that hold one card each
- Build down in alternating colours
- Any card can go in an empty column
- Move as many cards at once as your free cells and empty columns allow
- Get all four suits home, from Ace to King, to win

### Usage

```ts
freecell().deal('hello');
```

```js
{
  seed: 2290972270,
  table: {
    tableau: [['7C', 'KC', 'KH', 'QS', ...], ['JS', '3H', '5S', 'AD', ...], ...],
    cell: [[], [], [], []],
    foundation: [[], [], [], []],
  },
  solution: [...], // 89 moves
}
```

| option | |
| --- | --- |
| `cells` | how many free cells, the default is 4 |
| `columns` | how many columns, the default is 8 |
| `returns` | cards can come back from the foundation |

### Strategy

It keeps a queue of every position it has seen, and carries on from the best looking one. A lower score is better.

| | points |
| --- | --- |
| a card on top of a lower one | 18 |
| a card in a cell | 16 |
| a card that isn't home yet | 12 |
| each card on top of the next one to go home | 3 |
| an empty column | -23 |
| a King at the bottom of a column | -18 |
| a card sitting where it belongs | -6 |

### Tricks

- The cards that can move and the spots they can go are both sets of bits, and a single `&` matches them up.
- Swapping two columns or two cells gives you the same game, so it only looks at one of them.
- `freecell().layOut(microsoft(11982))` deals the numbered games from Windows. Eight of the first million can't be won, and the tests prove all eight.

### Benchmarks

| | won | lost | unsure | time per deal |
| --- | --- | --- | --- | --- |
| FreeCell | 99.6% | 0.0% | 0.4% | 0.24 ms |

From 10,000 random deals, timed on an Apple M2.
