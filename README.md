# Tessera

A chess game for the browser and the chess engine it plays against, both written from scratch.

- **Game** (`index.html`, `game/`): plain HTML/CSS/JS, no build step, no dependencies. Play against the engine or a second person, with clocks, move list, takebacks, an analysis mode (eval bar, best-move arrow, engine line), a game review (every move graded Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Miss or Blunder, plus each player's precision) and FEN/PGN import and export. The engine comments on the game as you play. A puzzle trainer (`puzzles.html`) practises calculating fast.
- **Engine** (`engine/`): Tessera, a C++17 alpha-beta engine with a neural-network evaluation trained on its own games and on positions evaluated by Stockfish (from the public Lichess database). One code base builds a native UCI binary (for GUIs and testing) and a 480 kB WebAssembly module that runs inside the page in a Web Worker.

## Play

Open the site (GitHub Pages: *Settings -> Pages -> Deploy from a branch -> `main` / root*), or locally:

```bash
python3 -m http.server 8000   # serve the repo root; a file:// URL cannot load the wasm worker
# then open http://localhost:8000
```

## Build the engine

```bash
cd engine
make              # native UCI binary -> engine/tessera   (g++ or clang++)
make wasm         # WebAssembly builds -> engine/web/engine.wasm (SIMD) and engine-nosimd.wasm   (clang with wasm32 target + wasm-ld)
make test         # perft from the start position + internal consistency self-test
make tessera-tune # same engine with search thresholds as UCI options (SP_*), for match tests
./tessera bench   # fixed-depth search over 12 positions; node count must match between builds
```

The wasm build needs no emscripten and no libc: the engine core is freestanding C++ and imports only two functions from JavaScript (print a line, read the clock). `engine/web/engine.wasm` is committed so the site works without building anything.

Use the native binary in any UCI GUI (Cute Chess, Arena, En Croissant, ...). Options: `Hash` (MB), `Level` (1-10, 10 = full strength), `Move Overhead` (ms), `EvalFile` (load another network), `Use NNUE` (false = hand-written evaluation).

## How the engine works

**Board.** Bitboards: one 64-bit integer per piece type and per color. Sliding-piece attacks come from magic bitboards (a multiply-and-shift hash from "which squares on the lines are blocked" to a precomputed attack set). Moves are 16 bits. Making a move updates the Zobrist hash, material, piece-square score and game phase incrementally; unmaking just steps a state pointer back.

**Move generation.** Pseudo-legal generation with check evasions already restricted to "capture the checker or block", then a cheap legality test using precomputed pins. Verified with perft on six standard positions (start position depth 6 = 119,060,324 nodes at about 140 M nodes/s).

**Search.** Iterative deepening with aspiration windows around a principal variation search. On top of plain alpha-beta:

| Technique | What it does |
|---|---|
| Transposition table | 3-entry buckets, depth + age replacement; stores score, bound, static eval, best move |
| Quiescence search | resolves captures and check evasions at the leaves, with SEE and delta pruning |
| Move ordering | hash move, captures by victim value + capture history (SEE splits good/bad), killers, counter move, quiets by butterfly + continuation history |
| Null move pruning | with verification search at high depth to avoid zugzwang errors |
| Reverse futility, razoring, futility, late move pruning, SEE pruning | drop moves/nodes that cannot plausibly change the result at low depth |
| ProbCut | a capture that beats beta by a margin at reduced depth cuts the node |
| Late move reductions | later moves get a shallower search first; reduction adapts to history, PV/cut node, checks |
| Singular extensions | extends the hash move when everything else is clearly worse; multi-cut when it is not |
| Correction history | learns per pawn structure how far the static eval was off and corrects it |

**Hand-written evaluation** (the fallback, and what the network learned from). Tapered between middlegame and endgame: material and piece-square tables (PeSTO), pawn structure (isolated, doubled, connected, passed; cached in a pawn hash), mobility, outposts, rooks on open files, bishop pair, king safety (pawn shelter plus an attack-unit danger model with safe checks), passed-pawn advancement and king distance, threats, and endgame scaling for drawish material (opposite bishops, no pawns, KBN-K corner knowledge).

**Tuning.** The weights in `engine/src/eval_params.h` are not hand-picked: `tessera datagen` plays self-play games and writes out quiet positions with the search score and the game result, and `tools/tuner.cpp` fits the weights so that the evaluation predicts those results (Texel tuning: logistic regression by gradient descent, validated on games it never trained on). It covers piece-square tables, mobility, pawn structure, threats and the king-safety weights. Two rounds on about 50,000 games (stored in `data/`) each gained clearly at small search budgets and less at larger ones; the measurements are in `docs/ablations.md`.

**Neural network.** The engine's default evaluation is a small network (768 inputs, one 256-unit hidden layer kept up to date move by move, one output; `engine/src/nnue.cpp`). The network code uses AVX2 on PCs and SIMD128 in the browser, updates a position's hidden layer only when that position is actually evaluated, and produces exactly the same numbers as the plain loops it replaces (checked by identical search trees and byte-identical self-play output). The current network learned from two sources: 60 million positions from Tessera's newest round of self-play games, fitted to predict 80% the engine's own search score and 20% the game result, and positions from the Lichess evaluation database (public domain, CC0), whose scores come from Stockfish's analysis on Lichess and are fitted from the score alone. It was trained on the GPU (`tools/train_gpu.py`) by the self-improvement loop (`tools/loop.py`). So the search and the code are Tessera's own, but part of what the evaluation knows it learned from Stockfish's judgment. The weights are in `engine/net/tessera.nnue` and compiled in. Each network was measured against the one before it at 100 ms per move: the first (128 units, 39.7 million self-play positions) scored +65 Elo [+31, +100] against the hand-written evaluation; the second (256 units, about 60 million self-play positions, trained only on Tessera's own games) scored +45 Elo [+15, +77] against the first; the third (the first one with Lichess data: about 73 million self-play and 26.75 million Lichess positions) scored +145 Elo [+109, +185] against the second; the current one passed the loop's gate match against the third with +24.5 Elo +-15.8 over 964 games at 40,000 nodes per move. The hand-written evaluation is still in the engine (`setoption name Use NNUE value false`) and is still used for mating a bare king. How to train a new network: `docs/training.md`.

**Levels.** Levels 1-9 cap the search depth and add deterministic per-position noise to the evaluation, so weaker levels make plausible human-like mistakes instead of random moves.

## Strength, honestly

Tessera is not stronger than Stockfish and will not be. Stockfish is the product of well over a decade of work by many contributors, a distributed testing fleet that plays millions of games per change, and neural-network evaluation trained on billions of positions. Tessera is a small engine whose network was trained on a few tens of millions of positions, its own and Lichess's. It plays far above human level, but the realistic comparison is against Stockfish with its strength limited (`UCI_LimitStrength`).

Measure it yourself:

```bash
pip install chess                       # python-chess, used as the match runner
python3 tools/match.py --e1 engine/tessera --e2 /path/to/stockfish \
    --opt2 "UCI_LimitStrength=true;UCI_Elo=2500" --tc 10+0.1 --games 200 --concurrency 2
```

The script plays every opening twice with colors swapped and prints the score, the Elo difference and a 95% interval.

What has been verified in this repository:

- perft matches the published node counts on six positions; `selftest` cross-checks `pseudo_legal()`, `gives_check()` and the incremental hash on 13.8 M random probes with 0 errors;
- native and wasm builds search exactly the same tree (`bench` node counts are identical);
- self-play ablations at a fixed node budget (`docs/ablations.md`): every evaluation term gains 50-80 Elo, the full evaluation gains about +168 over material and piece-square tables alone, singular extensions gain about +67, and two rounds of tuning the weights on self-play games each gained further (between about +20 and +110 depending on the search budget); three search features (ProbCut, check extension, correction history) are within noise;
- the game was driven in headless Chrome against the real wasm engine at phone and desktop sizes (moves by tap and drag, promotion, clocks, analysis, PGN/FEN, reload restore). Not tested: Safari, Firefox, a physical phone.

Measured against Stockfish (on the owner's PC, 2026-11-12): against Stockfish with its strength capped at `UCI_Elo` 3000, at 10 s + 0.1 s per game, Tessera (with the previous 256-unit network, before the Lichess data) scored **+54 =30 -16 (69%) over 100 games, about +139 Elo [+83, +203]**. A second match against the highest setting, `UCI_Elo` 3190, gave **+20 =50 -30 (45%), about -35 Elo [-84, +13]**. The two results agree: they place that network very roughly around 3150 (about 3100-3200) on Stockfish's `UCI_Elo` scale, which is anchored to the CCRL 40/4 list. Treat it as a rough placement, not a rating: Stockfish calibrated that scale at a slower time control, and a capped engine plays differently from a genuinely weaker one. With the current network (round-3 self-play plus Lichess positions), a match against `UCI_Elo` 3190 at the same settings stood at **+29 =31 -10 (63.6%) after 70 games, about +97 Elo [+38, +162]** when it was stopped, which puts it very roughly around 3250-3350 on that scale. The network after it (loop v02) scored **+79 =101 -20 (64.8%) over 200 games, +106 Elo [+73, +140]**, at the same settings: about 3300 (3260-3330) on that scale. 3190 is Stockfish's highest `UCI_Elo` setting, so a stronger Tessera can no longer be placed this way; the next step would be matches against uncapped Stockfish at a fixed small number of nodes.

### Rate it in the browser

`rate.html` plays Tessera against Stockfish (the small single-threaded browser build, vendored in `third_party/stockfish/` under the GPLv3) with Stockfish's strength capped via `UCI_Elo`. The cap follows the running estimate, both engines get the same time per move, and the page shows an Elo estimate with a 95% interval. About 20 games give roughly +/-150; it works on a phone. The number is a rough placement: the cap was calibrated by Stockfish's authors at much longer time controls.

## Engine chat

While you play, the engine says a short preset line now and then in a bubble next to its name: when the game starts and ends, when a piece or a queen is won, on checks, castling, promotions, known openings and takebacks. The lines and the rules for when they appear are in `game/js/chatter.js`. They never point out something you could still use: a hanging piece is not mentioned until it is taken, and remarks about a bad move appear only while the win-chance bar, which shows the same thing, is on. *More -> Engine chat* turns it off.

## Game review

After a game (or for any game loaded from PGN), **Review game** under the move list searches every position at full strength (Level 10) for a chosen time per move, 3 s by default. Each move then carries a badge in the move list, and the panel shows each player's precision and how many moves got each grade; stepping through the moves shows a line about the move on the board and the engine's better move.

How a move is graded (`game/js/review.js`): every score becomes a winning chance for the player who moved (the logistic curve Lichess uses), and the grade comes from how much of that chance the move gave away compared with the engine's best move: Best (the engine's move or one as good), Excellent (< 2 %), Good (< 5 %), Inaccuracy (< 10 %), Mistake (< 20 %), Blunder. On top of that: **Book** while the game follows a well-known opening line; **Brilliant** for a best or excellent move that gives up a piece (the opponent can win at least a minor piece for a pawn by plain captures) and still leaves the player at least equal; **Great** for the only good move, measured with a second search that leaves the best move out (`go searchmoves`); **Miss** for a move that lets an opponent's mistake or blunder go unpunished. Precision follows Lichess's published accuracy formula: an accuracy per move from the winning chance lost, averaged per player as the mean of a volatility-weighted mean and the harmonic mean. The grades are this repository's own rules in the spirit of the familiar review tools, not a copy of any of them, and Tessera's verdicts will differ from another engine's in close positions.

## Puzzles

**Puzzles** next to *New game* opens a trainer built to make you calculate faster. The puzzles come from Tessera's own self-play games and every solution is confirmed by Stockfish (`docs/puzzles.md`). Three modes:

- **Practice**: one puzzle at a time, near your rating, against a target time. Solving within the target earns the most rating points; a slow solve earns fewer.
- **Calculate**: the board stays on the first position while you enter the whole line, so you have to see it in your head.
- **Rush**: as many as you can in 3 or 5 minutes, getting harder; three misses end it.

"Time used" is the median share of the target time over your last 20 clean solves, next to the 20 before, so it shows whether you are getting faster. A missed puzzle comes back after eight others. Progress is stored in the browser only.

## Layout

```
index.html                 the game
puzzles.html               puzzle trainer
rate.html                  in-browser rating match against capped Stockfish
third_party/stockfish/     Stockfish.js lite build (GPLv3, not part of Tessera)
game/js/chess.js           rules: legal moves, FEN, SAN, PGN, draw rules (perft-tested)
game/js/review.js          game review: move grades and precision (node game/test/review.test.mjs)
game/js/chatter.js         what the engine says and when (node game/test/chatter.test.mjs)
game/js/opening-book.js    the opening lines behind the "Book" grade
game/js/puzzles.js         puzzle trainer rules: move checking, target times, rating (node game/test/puzzles.test.mjs)
game/puzzles/puzzles.txt   the puzzles
game/js/*.js, game/css/    UI
game/test/rules.test.mjs   node game/test/rules.test.mjs
engine/src/                engine sources
engine/web/                engine.wasm + engine-worker.js used by the game
docs/engine-protocol.md    contract between game and engine worker
tools/make_puzzles.mjs     makes the puzzles from self-play positions (docs/puzzles.md)
tools/match.py             engine-vs-engine match runner
tools/tuner.cpp            fits the evaluation weights to self-play games
tools/gen_data.py          generates self-play data on your own machine, stop and resume freely (docs/training.md)
tools/train_net.py         trains the neural-network evaluation on that data (wraps tools/trainer.cpp)
tools/train_gpu.py         the same training on an NVIDIA GPU (PyTorch), reading the data from disk: no memory limit
tools/loop.py              self-improvement loop: play, train, gate match, promote, repeat; stop and resume freely
tools/embed_net.py         compiles a trained network into the engine
engine/net/tessera.nnue    the network the engine ships with
tools/fit_wdl.py           fits the win/draw/loss model shown in the game
tools/import_lichess.py    optional: imports Lichess's Stockfish evaluations as training data (see docs/training.md)
data/                      4 million self-play positions with scores and results
```

## Credits

Piece-square tables are the PeSTO tables by Ronald Friederich. The search and evaluation ideas are the shared, well-documented toolkit of computer chess (chessprogramming.org); the king-danger model follows the classical Stockfish design. All code in this repository was written for this project.
