# Engine <-> game contract

The game talks to the engine through a **classic Web Worker** that speaks a
subset of UCI. One message = one UCI line (a plain string), in both directions.

```
game/js/engine-client.js  --postMessage(string)-->  engine/web/engine-worker.js  -->  engine.wasm
                          <--postMessage(string)--
```

## Worker

- URL: `engine/web/engine-worker.js` (relative to the site root, where `index.html` lives).
- Classic worker (`new Worker(url)`), not a module worker.
- It fetches `engine.wasm` (SIMD build) from its own directory, or `engine-nosimd.wasm` when the browser has no WebAssembly SIMD or the first one fails to load. Commands sent before the
  wasm is ready are queued, so the client may start sending immediately.
- If the wasm fails to load the worker posts a single line: `error <message>`.

## Commands the worker accepts

| Command | Reply |
|---|---|
| `uci` | `id name ...`, `id author ...`, `option ...` lines, then `uciok` |
| `isready` | `readyok` |
| `ucinewgame` | nothing (clears hash and history) |
| `setoption name Hash value <MB>` | nothing. 1..4096, web default 32 (the game uses 32) |
| `setoption name Level value <1..10>` | nothing. 10 = full strength (default). 1 = beginner. Changing the level clears the hash |
| `setoption name UCI_ShowWDL value true\|false` | nothing. Web default true: adds win/draw/loss chances to `info` lines |
| `setoption name Opening Variety value true\|false` | nothing. Web default true: a little evaluation noise in the first 4 moves at Level 10 so games do not all open the same way |
| `position startpos [moves e2e4 e7e5 ...]` | nothing |
| `position fen <fen> [moves ...]` | nothing |
| `go movetime <ms>` | `info ...` lines, then `bestmove ...` |
| `go depth <n>` | same |
| `go nodes <n>` | same |
| `go wtime <ms> btime <ms> [winc <ms>] [binc <ms>] [movestogo <n>]` | same |
| `go infinite` | same, but never finishes on its own in the web build (see Abort) |
| `go ... searchmoves <m1> <m2> ...` | same, but only these root moves are searched (must be the last argument; illegal moves are ignored, and if none is left every move is searched). Such a search does not store the root position in the hash table |

Moves are long algebraic: `e2e4`, `e7e8q`, castling as king move `e1g1`.

## Output while searching

```
info depth 12 seldepth 19 score cp 34 wdl 412 236 352 nodes 412345 nps 980000 hashfull 120 time 420 pv e2e4 e7e5 g1f3
info depth 18 seldepth 30 score mate 4 nodes ... pv ...
bestmove e2e4 ponder e7e5
```

- `score cp X` is centipawns from the **side to move** point of view.
- `wdl W D L` right after the score: chances of win, draw and loss in per-mille for the side to move, always adding up to 1000. Fitted to Tessera's own self-play results (`tools/fit_wdl.py`). Tolerate its absence.
- `score mate N` is mate in N moves (negative: side to move gets mated).
- `bestmove 0000` when the position has no legal move.
- `ponder` part is optional.

## Abort (important)

The search runs synchronously inside the worker. A `stop` message sent during a
search is only read **after** that search ends. To cancel a running search:

1. `worker.terminate()`
2. create a new `Worker`
3. re-send options (`Hash`, `Level`) and the `position`

Startup is a few tens of milliseconds, so this is cheap. For analysis use
`go movetime <ms>` (finishes by itself) and terminate+respawn when the position
changes before it finishes.

## Levels

`Level` 1..9 weaken the engine (shallower search plus evaluation noise). The
level only changes strength; the time the engine spends is still controlled by
the `go` command, so the game can use short `movetime` values on low levels.

## Evaluation

The network is compiled into the wasm, so the game sends nothing for it.
`setoption name Use NNUE value false` switches to the hand-written evaluation;
`EvalFile` exists only in the native build.

## Other options

`uci` also lists `Move Overhead` (ms subtracted from the time budget, default
10), `Clear Hash`, and two debug switches used for self-play testing,
`EvalMask` and `SearchMask` (see `docs/ablations.md`). The game does not set
them.

## What the game sends

- worker start (first load and every respawn): `uci`, `setoption name Hash value 32`, `isready`
- new game: `ucinewgame`
- engine move, no clock: `setoption name Level value N`, `position ...`, `go movetime T` (T grows with the level, 2000 ms at level 10)
- engine move, with clock: `go wtime .. btime .. winc .. binc ..`
- analysis: Level 10, `go movetime 3000`; hint: `go movetime 1200`
- win-chance probe (setting "Win chance"): a second worker with `Hash 8`, `Opening Variety false`, Level 10, then `position ...`, `go movetime 500` on the human's turn; only the `wdl` values are used and its `bestmove` is discarded. The playing engine's worker is never used for probes.

- game review: a third worker with `Hash 64`, `Opening Variety false`, Level 10. For every position of the game `go movetime T` (T chosen by the person, 1-10 s, default 3 s); where the game's move was the engine's best move, a second `go movetime T/2 searchmoves <all other legal moves>` gives the score of the next best move. Only the final score and the bestmove are used.

At low levels the engine answers in a few milliseconds, so the game holds the
reply back until at least 300 ms have passed.
