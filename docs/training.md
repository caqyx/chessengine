# Training on your own computer

The networks up to the second one were trained only on Tessera's own games; the current one also learned from
Stockfish evaluations of Lichess positions (see the optional Lichess section below).
A good network needs tens of millions of positions; 100 million is a comfortable amount. The repository holds 8 million; the
rest is generated on your machine with the script below. It can be stopped and
continued as often as you like.

## Step 1: generate games (stop and resume freely)

### Windows

No compiler needed: GitHub builds `tessera.exe` automatically from the current
sources (`.github/workflows/windows-build.yml`). In PowerShell:

```powershell
winget install Python.Python.3.12        # skip if "python --version" already works
winget install Git.Git                   # skip if "git --version" already works; reopen PowerShell after installing
git clone https://github.com/caqyx/chessengine.git      # download the project
cd chessengine
curl.exe -L -o engine\tessera.exe https://github.com/caqyx/chessengine/releases/download/windows-build/tessera.exe   # the ready-made engine
python tools\gen_data.py                 # start generating
```

The download is built for CPUs with AVX2 (anything from about 2015 on). To get
a newer engine later, run the `curl.exe` line again after `git pull`.

Building it yourself is optional: install WSL (`wsl --install -d Ubuntu`) or
MSYS2 and follow the Linux steps.

### Linux

```bash
sudo apt install -y g++ make python3 git                      # or your distribution's equivalent
git clone https://github.com/caqyx/chessengine.git            # download the project
cd chessengine
make -C engine                                                # build the engine, optimised for your CPU
python3 tools/gen_data.py                                     # start generating
```

### Using it

```bash
python3 tools/gen_data.py                 # start, or continue where you stopped
# Ctrl+C                                  # stop: everything finished so far is already saved
python3 tools/gen_data.py --threads 6     # use fewer CPU threads if you want the PC to stay responsive
python3 tools/gen_data.py --target 30000000   # a different goal than the default 100 million positions
git pull && make -C engine                # later, Linux: get a newer engine before continuing (old data stays valid)
```

Before continuing a run with a newer engine, stop the generator first (Ctrl+C):
Windows cannot replace `tessera.exe` while it is running. The data already
generated stays valid and the run continues where it stopped.

What to expect:

- It prints how many positions you have, the speed, and the time left.
- By default it uses every CPU thread but one. On a 6-core/12-thread CPU expect
  a few thousand positions per second, so 100 million takes on the order of
  6 to 10 hours in total, split over as many sessions as you like.
- Data goes to `data/local/` as plain text, about 75 MB per million positions
  (roughly 7.5 GB for 100 million). The folder is ignored by git.
- Stopping loses at most the few batches in progress, a few seconds of work.
  A crash or power cut is handled the same way on the next start.
- Each game gives the two sides different random thinking budgets
  (1,000 to 10,000 positions per move), so stronger and weaker players meet.

### Starting a fresh round

Each network makes the engine stronger, and games from a stronger engine are
better training material. To generate a round with the newest engine without
mixing it with older games, give it its own folder (stop the generator first,
then download or build the newest engine):

```bash
python3 tools/gen_data.py --out data/round3    # new games into their own folder (Windows: data\round3)
```

A new folder starts from a random seed, so it does not replay the random
opening moves of earlier rounds. Keep the older folders: whether they help or
hurt is something to measure, not assume (step 2 shows how).

## Step 2: train the network (stop and resume freely)

Training runs on the CPU with all threads; no graphics card or Python packages
are needed. It is fast: about 350,000 positions per second per CPU thread here,
so a pass over 40 million positions takes well under a minute on a 12-thread CPU.

### Windows

```powershell
cd chessengine
git pull                                  # get the training script and the newest sources
curl.exe -L -o engine\tessera.exe https://github.com/caqyx/chessengine/releases/download/windows-build/tessera.exe   # newest engine (can load networks)
curl.exe -L -o engine\trainer.exe https://github.com/caqyx/chessengine/releases/download/windows-build/trainer.exe   # the trainer
python tools\train_net.py                 # convert the data, then train
```

### Linux / WSL

```bash
cd ~/chessengine
git pull                                  # get the training script and the newest sources
make -C engine && make -C engine trainer  # rebuild the engine (can load networks) and build the trainer
python3 tools/train_net.py                # convert the data, then train
```

### Using it

```bash
python3 tools/train_net.py                # start, or continue where you stopped
# Ctrl+C                                  # stop: it saves and exits within a second or two
python3 tools/train_net.py --fresh        # start over, e.g. after generating a lot more data
python3 tools/train_net.py --hidden 128   # a smaller, faster network (default 256, what the engine ships)
```

What happens:

1. Every data file is converted once to a compact form in `data/packed/`
   (the files in `data/` and everything in `data/local/`). Unchanged files are
   skipped on later runs.
2. The trainer makes several passes over the data. After each pass it tests the
   network on games it never trained on (2% of every file) and prints that as
   "held-out loss". Only a network that improves on it is written to
   `nets/tessera.nnue`, so training too long cannot make the saved network worse.
3. Progress is in `nets/checkpoint.bin`. Stopping in the middle of a pass is
   fine; the next run continues from the same step.

### Training on chosen folders

```bash
python3 tools/train_net.py --data data/round3 --out nets-round3                      # only the new round
python3 tools/train_net.py --data data data/local data/round3 --out nets-all         # everything
```

Each selection gets its own converted copy (`data/packed-...`) and its own
output folder, so both can be trained and then matched against each other.

### Is the network better? Measure it

The engine uses its built-in network unless told to load another one, so this compares your new network (engine 1) with the built-in one (engine 2):

```bash
pip install chess                         # match runner dependency (python-chess)
python3 tools/match.py --e1 engine/tessera --e2 engine/tessera \
    --opt1 "EvalFile=nets/tessera.nnue" --movetime 100 --games 200 --concurrency 4
# engine 1 = your new network, engine 2 = the built-in one; the Elo line is from engine 1's point of view
```

Before the first game, `match.py` checks both engines: a network file that is missing
or cannot be loaded stops it with a message, and so do two engines that play exactly the
same moves (for example `loop/best.nnue` while it is still the built-in network). Such a
match would always end at exactly 50%. `--allow-same` plays it anyway.

(On Windows use `engine\tessera.exe` and `nets\tessera.nnue`.)

What to expect, from the tests done while building this (300 games each at
20,000 nodes per move, network against the hand-written evaluation):

| Training positions | What the network was taught | Result for the network |
|---|---|---|
| 2 million | half game result, half search score | -263 Elo |
| 4 million | half game result, half search score | -147 Elo |
| 8 million | half game result, half search score | -147 Elo |
| 7 million | search score only | -56 Elo |
| 7 million | 80% search score, 20% game result (the default now) | -10 Elo [-42, +21] |
| 7 million | same, twice as many passes | +3 Elo [-28, +35] |
| 7 million | same as two rows up, 200 games at 100,000 nodes | 0 Elo [-36, +36] |

Two lessons: more data helps, and what the network is asked to predict matters
even more. With the default settings and only 7 million positions the network
is already level with the hand-written evaluation, so with 30 to 40 million it
has a good chance of passing it. The match above is what decides; if it is
still behind, generate more (step 1) and train again with `--fresh`.

## Optional: Stockfish evaluations from Lichess

Lichess publishes about 418 million positions evaluated by Stockfish, as a
public-domain (CC0) download: the "evaluations" file on
https://database.lichess.org/ (`lichess_db_eval.jsonl.zst`). It can be added
to the training data.

**It changes what the engine is.** A network trained on it learns partly from
Stockfish's judgment, so Tessera is then no longer "trained only on its own
games". If a network trained with it ships, the README has to say so.

```bash
pip install zstandard                                          # reads the compressed file
python3 tools/import_lichess.py path/to/lichess_db_eval.jsonl.zst   # calibrate, then import; Ctrl+C stops, same command continues
python3 tools/train_net.py --data data/round3 data/lichess --out nets-lichess   # train on your newest round plus Lichess
```

What the import does:

- **Calibration, once, about a minute:** Tessera searches 4,000 positions from the
  file and compares its scores with Stockfish's. That decides whether the file's
  scores are from White's side or the side to move (the database does not say),
  and converts Stockfish centipawns to Tessera's scale.
- **Import:** the file is decompressed on the fly. For each position it takes the
  deepest evaluation and its first move, as Lichess recommends. It keeps quiet
  positions only: not in check, first move not a capture or promotion, no mate
  scores, nothing beyond 15 pawns. That's the same filter as Tessera's own data.
- **Output:** records go to `data/lichess/` in 10-million-position chunks of about
  680 MB, by default up to 100 million positions (`--max` to change). Each finished
  chunk is saved, so stopping loses at most the chunk in progress.
- **Training:** these positions have no game result, so the trainer learns them
  from the score alone; your own games keep the usual 80/20 mix of score and result.

Import speed was about 530,000 lines per second in testing (one thread), so
the whole file takes roughly 15 to 20 minutes.

## Automatic: the self-improvement loop (stop and resume freely)

`tools/loop.py` runs steps 1, 2 and the measurement on its own, round after
round, for as long as you let it:

1. **generate**: the best network so far plays games against itself
   (40 million positions per round, the same 5,000-node games as before);
2. **pack**: the new games are converted to training records, once;
3. **train**: a new network learns from scratch from the two newest rounds
   (so each network sees about 80 million positions while each round only has
   to play 40 million new ones);
4. **gate**: new network vs best network, 40,000 nodes per move, every pair
   of games from its own balanced opening with colors swapped. The match stops
   as soon as it is statistically clear (SPRT: is the new one at least 10 Elo
   better, or not better), usually after a few hundred to a few thousand games;
5. **promote**: only a network that wins the gate becomes the new best one and
   plays the next round. A network that does not is dropped; the round gets
   20 million more positions and the network is trained again.

So the engine can only get stronger: nothing replaces the best network without
beating it first. On a fast 8-core/16-thread PC one round takes roughly 3 to
3.5 hours (about 2.5 h games, 30 min training, a few minutes of match).

```powershell
python tools\loop.py --first-data data\round3   # first start: reuse the round-3 games (already played by the current network)
python tools\loop.py                            # every later start: continues exactly where it stopped
# Ctrl+C                                        # stop at any moment; closing the window or a power cut is also fine
python tools\loop.py --status                   # best network so far, current step, every gate result, time per step
python tools\loop.py --rounds 1                 # stop by itself after the next gate match
python tools\loop.py --extra-data data\lichess  # also learn from the Lichess positions (give --extra-data alone to remove it)
python tools\loop.py --threads 12               # leave some CPU free for other work
```

On Linux use `python3 tools/loop.py` and forward slashes.

- Everything goes into `loop/` (ignored by git). The networks are
  `loop/nets/v01.nnue` (the one you started with), `v02.nnue`, ...; the newest
  best one is also copied to `loop/best.nnue`. `loop/log.txt` records every
  promotion and rejection.
- Settings you give are remembered, so later starts need no options. See all
  of them with `python tools\loop.py --help`.
- Each step continues where it stopped: games keep every finished batch,
  training continues from the pass it was in, the gate match keeps every
  finished pair of games.
- Disk: about 6 GB per round (games as text plus training records). Folders of
  rounds older than the newest two (`loop/v01`, ...) are no longer used and can
  be deleted; keep `loop/nets`.
- Memory: training holds all its positions in RAM, about 76 bytes each
  (80 million = 6 GB). The loop prints the estimate before training starts.
- It uses `engine\tessera.exe` and `engine\trainer.exe` as they are; no new
  download or rebuild is needed between rounds, because the engine loads each
  network from its file.
- To start with a different network (for example one trained with the
  Lichess data that won its match), give it on the first start:
  `python tools\loop.py --best nets-lichess\tessera.nnue`. Without
  `--first-data` the first round then plays its own games with that network.
- To put the best network into the engine and the website, use step 3 with
  `loop/best.nnue`.

## Mistake school (optional step of the loop)

An idea of the project's owner, in the form that keeps Tessera its own teacher:
after a round's games are played, the best network goes back over them and finds
the positions it misjudged, and the next network studies those harder.

1. **Suspicious positions:** in every game file, positions where the network's
   instant evaluation and the game's search score disagree by at least 15
   percentage points of win probability.
2. **The teacher is deep Tessera:** a sample of them (spread evenly over the
   file) is searched again with 100,000 nodes, 20 times deeper than the games.
3. **Lessons:** where the deep search confirms the network was wrong, the position
   is added to the training data with the deep score, counted 3 times.
4. **Exam:** every 20th confirmed mistake is kept out of training. Before each
   gate match the loop reports how many of these unseen mistakes the new network
   now judges right, next to the old network's share: the "mistakes it no longer
   makes" score.

No other engine is involved: the teacher is the same engine with more thinking
time, and it gets stronger each time the network does.

```powershell
python tools\loop.py --lessons 500000     # turn it on: 500,000 positions re-searched per round (remembered)
python tools\loop.py --lessons 0          # turn it off again
python tools\loop.py --status             # the history shows each exam result
```

Cost: about 0.05 s per position per CPU thread, so 500,000 positions take roughly
40 minutes on 12 threads. It needs a `tessera.exe` from 14 November 2026 or newer
(the `lessons` and `exam` commands). **It is experimental and off by default.** The first, small measurement found no
gain: 0 Elo [-29, +29] over 400 games, and none of 531 exam positions fixed (see
`docs/ablations.md`). Most confirmed mistakes turned out to be pending tactics,
which an instant evaluation cannot learn to see. It has not been measured at
full scale.

## GPU training (NVIDIA graphics card)

`tools/train_gpu.py` trains exactly the same network as the CPU trainer (same
inputs, targets, loss, optimizer, learning-rate decay and `.nnue` output), but on
the graphics card, and it reads the training records from disk as it goes instead
of loading them all into memory. So:

- **no memory limit:** the amount of data is limited by disk space, not RAM. All
  of the Lichess file (roughly 250 million positions) plus your own rounds works
  on a 32 GB PC;
- **faster passes** on any recent NVIDIA card (an RTX 3060 is plenty).

Tested against the CPU trainer on the same 2.5 million positions: held-out loss
0.04336 vs 0.04349 after 4 passes, and the two networks drew their match
(+21 Elo [-22, +65] over 200 games). The network it computes matches the engine's
own evaluation to within 1 centipawn, and stopping and continuing gives a
byte-identical network.

Install once (PyTorch with CUDA, about 3 GB):

```powershell
pip install torch --index-url https://download.pytorch.org/whl/cu130                       # PyTorch for NVIDIA GPUs
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"  # should print: True NVIDIA GeForce RTX 3060
```

If it prints `False`, update the NVIDIA driver (CUDA 13 needs a driver from
2025 or newer), or use the older CUDA 12.6 build:
`pip install torch --index-url https://download.pytorch.org/whl/cu126`.

Then add `--gpu` to the usual training command, or to the loop:

```powershell
python tools\train_net.py --data data\round3 data\lichess --out nets-gpu --gpu   # same as before, on the GPU
python tools\loop.py --gpu                                                     # the loop trains on the GPU from now on (--cpu switches back)
```

Ctrl+C stops it after the current step; the same command continues exactly where
it stopped. The files it writes are `tessera.nnue` (the best network so far),
`checkpoint-gpu.pt` and `status.json` in the `--out` folder.

Speed depends on the disk as well as the GPU: each pass reads all the records
(68 bytes per position), so data on an SSD is best. The progress line shows
positions per second and the minutes left in the pass.

## Step 3: put a better network into the engine

The engine ships with the network in `engine/net/tessera.nnue`. To replace it
with one you trained and measured to be stronger:

```bash
python3 tools/embed_net.py nets/tessera.nnue   # copy it to engine/net/ and regenerate engine/src/net_data.h
make -C engine && make -C engine wasm          # rebuild the native engine and both browser builds (needs clang for wasm)
git add engine/net engine/src/net_data.h engine/web && git commit -m "New network" && git push   # publish; GitHub rebuilds tessera.exe
```

On Windows without a compiler, run the first line with `python tools\embed_net.py nets\tessera.nnue`,
commit and push `engine/net` and `engine/src/net_data.h`; the browser builds then
have to be rebuilt on a machine with clang.

After a new network is in, newly generated games (step 1) are played with it,
so each round of generate, train, measure starts from a stronger player.
