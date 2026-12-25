# Puzzles

`game/puzzles/puzzles.txt` holds the puzzles of the trainer (`puzzles.html`), easiest first, one per line:

```
fen;moves;rating;themes
```

`fen` is the position **before** the opponent's mistake. The first move is that mistake, then the
solver's moves and the opponent's best replies alternate; the line ends on a solver move.

## How they are made

`tools/make_puzzles.mjs` starts from positions of Tessera's self-play games (`data/`):

1. Take a balanced position (within 1.5 pawns) with at least 7 pieces and let a weakened Tessera (level 1-6) move.
2. Keep it when that move was a blunder and the reply is the *only* good move: at least a 72 %
   winning chance, and 30 points more than any other move.
3. Follow the best replies for as long as the solver has exactly one good move, up to 6 moves.
   A forced mate (up to 5 moves) is followed to the end, and no other move may mate as fast.
4. The line must win at least two pawns' worth of material, promote, or mate.
5. Stockfish (the build in `third_party/`) searches every solver move with two lines and must
   choose the same move and see no second solution. For a mate in two, all other first moves are
   also checked exhaustively.

The rating is an **estimate**, not measured on people: it grows with the length of the line, the
depth at which the engine first sees the move, quiet moves, sacrifices and the number of legal
moves. The formula is `estimateRating()`.

## Making more

```bash
(cd engine && make)
xz -dc data/selfplay-05.txt.xz | awk 'NR%3==0' | shuf > /tmp/positions.txt
node tools/make_puzzles.mjs mine /tmp/positions.txt /tmp/found.jsonl --seconds 1500 --workers 4
node tools/make_puzzles.mjs select /tmp/found.jsonl game/puzzles/puzzles.txt --per-bucket 400
node game/test/puzzles.test.mjs
```

`mine` appends, so it can be run again and again on the same output file.
