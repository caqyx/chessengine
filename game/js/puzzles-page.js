/**
 * puzzles-page.js - the puzzle trainer (puzzles.html): connects the rules in puzzles.js to the
 * board, the timer, the buttons and saved progress.
 *
 * Practice   one puzzle at a time, moves appear on the board, timed against a target.
 * Calculate  the board stays on the first position; the whole line is entered from memory.
 * Rush       as many puzzles as possible in 3 or 5 minutes, three misses end it.
 *
 * `round` is the puzzle on the board. Everything delayed (the opponent's reply, the next rush
 * puzzle, the solution playing out) checks that the round it was started for is still shown.
 */

import { createBoardView } from './board-view.js';
import { attachBoardInput } from './input.js';
import { Chess, START_FEN } from './chess.js';
import { createSound } from './sound.js';
import { loadPuzzleProgress, loadSettings, savePuzzleProgress } from './storage.js';
import {
  RUSH_LIVES,
  createAttempt,
  expectedMove,
  mateIn,
  nextPuzzle,
  pace,
  parsePuzzles,
  playOpponent,
  recordResult,
  recordRush,
  restoreProgress,
  rushRating,
  solverToMove,
  targetMs,
  themeNames,
  trySolverMove,
} from './puzzles.js';

const PUZZLES_URL = 'game/puzzles/puzzles.txt';
/** How long the position stands before the opponent's mistake is played; the clock starts after it. */
const SETUP_MS = 180;
const REPLY_MS = 200;
const SOLUTION_STEP_MS = 800;
const RUSH_LOW_MS = 20_000;

const byId = (id) => document.getElementById(id);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sideName = (color) => (color === 'w' ? 'White' : 'Black');

const ui = {
  timer: byId('timer'),
  timerFill: byId('timer-fill'),
  timerText: byId('timer-text'),
  prompt: byId('prompt'),
  detail: byId('detail'),
  line: byId('line'),
  puzzleActions: byId('actions-puzzle'),
  rushActions: byId('actions-rush'),
  hint: byId('btn-hint'),
  solution: byId('btn-solution'),
  next: byId('btn-next'),
  stats: byId('stats'),
};

const settings = loadSettings();
const sound = createSound({ enabled: settings.sound });
const board = createBoardView(byId('board'));
const progress = restoreProgress(loadPuzzleProgress());

let puzzles = [];
let mode = 'practice';
let round = null;
/** { minutes, endsAt, solved, misses, ms: number[] } while a rush runs. */
let rush = null;
/** The rush that ended last, for the figures shown until the next one starts. */
let lastRush = null;
let selected = null;
let marks = { arrows: [], squares: [] };
let markPreview = null;

// -- the stopwatch: time spent looking at the page, so switching tabs does not count -----------

function createStopwatch() {
  let total = 0;
  let since = null;
  return {
    start() {
      if (since === null && !document.hidden) since = performance.now();
    },
    stop() {
      if (since !== null) total += performance.now() - since;
      since = null;
    },
    read: () => total + (since === null ? 0 : performance.now() - since),
  };
}

document.addEventListener('visibilitychange', () => {
  if (!round || round.done || !round.started || rush) return;
  if (document.hidden) round.watch.stop();
  else round.watch.start();
});

// -- drawing ----------------------------------------------------------------------------------

function message(prompt, detail = '', { wrong = false } = {}) {
  ui.prompt.textContent = prompt;
  ui.prompt.classList.toggle('is-wrong', wrong);
  ui.detail.textContent = detail;
}

function canMove() {
  return Boolean(round) && round.started && !round.done && !round.busy && solverToMove(round.attempt);
}

/** In Calculate the board keeps showing the first position until the puzzle is over. */
function isBlind() {
  return mode === 'calculate' && !round.done;
}

function targetsOf(square) {
  const targets = new Map();
  for (const move of round.attempt.chess.moves({ square })) targets.set(move.to, Boolean(move.captured));
  return [...targets].map(([target, capture]) => ({ square: target, capture }));
}

function hintArrows() {
  const move = round?.hints >= 2 ? expectedMove(round.attempt) : null;
  return move ? [{ from: move.slice(0, 2), to: move.slice(2, 4) }] : [];
}

function hintSquares() {
  const move = round?.hints === 1 ? expectedMove(round.attempt) : null;
  return move ? [move.slice(0, 2)] : [];
}

function drawBoard({ instant = false } = {}) {
  const chess = !round ? new Chess(START_FEN) : isBlind() && round.blindFen ? new Chess(round.blindFen) : round.attempt.chess;
  const played = round ? round.attempt.chess.history() : [];
  const last = round && isBlind() ? played[0] : played[played.length - 1];
  const showTargets = selected && settings.showLegalMoves && !isBlind();
  board.render({
    board: chess.board(),
    orientation: round?.solver ?? 'w',
    lastMove: last ? { from: last.from, to: last.to } : null,
    checkSquare: chess.inCheck() ? chess.kingSquare(chess.turn()) : null,
    selected,
    targets: showTargets ? targetsOf(selected) : [],
    arrows: hintArrows(),
    marks: { arrows: marks.arrows, squares: [...marks.squares, ...hintSquares()] },
    markPreview,
    interactive: canMove(),
    instant,
  });
}

/** The moves since the puzzle began, numbered as in a game: "24. Rxf7 Kxf7 25. Qd7+". */
function lineText() {
  if (!round) return '';
  const moves = round.attempt.chess.history().slice(1);
  return moves
    .map((move, i) => {
      const number = move.before.split(' ')[5];
      if (move.color === 'w') return `${number}. ${move.san}`;
      return i === 0 ? `${number}... ${move.san}` : move.san;
    })
    .join(' ');
}

function stat(name, value, note = '') {
  const box = document.createElement('div');
  const term = document.createElement('dt');
  const figure = document.createElement('dd');
  term.textContent = name;
  figure.textContent = value;
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    figure.append(small);
  }
  box.append(term, figure);
  return box;
}

function drawStats() {
  if (mode === 'rush') {
    ui.stats.replaceChildren(
      stat('Solved', String((rush ?? lastRush)?.solved ?? 0)),
      stat('Misses', `${(rush ?? lastRush)?.misses ?? 0} of ${RUSH_LIVES}`),
      stat('Best', String(progress.rushBest[3] ?? 0), `5 min: ${progress.rushBest[5] ?? 0}`),
    );
    return;
  }
  const percent = (share) => `${Math.round(share * 100)}%`;
  const { now, before } = pace(progress, mode);
  const paceNote = now === null ? 'after 5 solves' : before === null ? 'of target time' : `before: ${percent(before)}`;
  ui.stats.replaceChildren(
    stat('Rating', String(progress[mode].rating), `${progress[mode].played} played`),
    stat('Time used', now === null ? '–' : percent(now), paceNote),
    stat('Streak', String(progress.streak), `best: ${progress.bestStreak}`),
  );
}

function drawControls() {
  const inPuzzle = mode !== 'rush';
  ui.puzzleActions.hidden = !inPuzzle || !round;
  ui.rushActions.hidden = inPuzzle || Boolean(rush);
  const over = Boolean(round?.done);
  ui.hint.hidden = over;
  ui.solution.hidden = over;
  ui.next.hidden = !over;
  ui.hint.disabled = ui.solution.disabled = !canMove();
}

function draw(options) {
  drawBoard(options);
  ui.line.textContent = rush ? '' : lineText();
  drawControls();
  drawStats();
}

function formatClock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function drawTimer() {
  if (rush) {
    const left = Math.max(0, rush.endsAt - performance.now());
    ui.timer.hidden = false;
    ui.timer.classList.remove('is-late');
    ui.timer.classList.toggle('is-low', left < RUSH_LOW_MS);
    ui.timerFill.style.transform = `scaleX(${left / (rush.minutes * 60_000)})`;
    ui.timerText.textContent = formatClock(left);
    if (left === 0) endRush('Time is up');
    return;
  }
  ui.timer.hidden = !round || mode === 'rush';
  if (ui.timer.hidden) return;
  const used = round.watch.read();
  ui.timer.classList.remove('is-low');
  ui.timer.classList.toggle('is-late', used > round.target);
  ui.timerFill.style.transform = `scaleX(${Math.min(1, used / round.target)})`;
  ui.timerText.textContent = `${(used / 1000).toFixed(1)} s, target ${Math.round(round.target / 1000)} s`;
}

setInterval(drawTimer, 100);

// -- a round -----------------------------------------------------------------------------------

function goalText() {
  const { puzzle } = round;
  const mate = mateIn(puzzle);
  const side = sideName(round.solver);
  return mate ? `${side} to move: mate in ${mate}` : `${side} to move and win`;
}

function modeText() {
  if (mode === 'rush') return '';
  const again = round.repeat ? 'You missed this one before. ' : '';
  if (mode === 'calculate') {
    return `${again}The board will not change. Enter all ${round.puzzle.solverMoves} of your moves from memory.`;
  }
  return again;
}

/** Shows a puzzle: the position before the mistake, then the mistake, then the clock starts. */
async function startRound({ puzzle, repeat }) {
  board.cancelPromotion();
  selected = null;
  marks = { arrows: [], squares: [] };
  const attempt = createAttempt(puzzle);
  const current = {
    puzzle,
    repeat,
    attempt,
    solver: attempt.chess.turn() === 'w' ? 'b' : 'w',
    target: targetMs(puzzle, mode),
    watch: createStopwatch(),
    started: false,
    done: false,
    busy: false,
    hints: 0,
    missed: false,
    blindFen: null,
  };
  round = current;
  message(goalText(), modeText());
  // A new position appears at once; only the moves played in it slide.
  draw({ instant: true });
  await delay(SETUP_MS);
  if (round !== current || current.done) return;
  sound.playMove(playOpponent(attempt));
  current.blindFen = attempt.chess.fen();
  current.started = true;
  current.watch.start();
  draw();
}

function nextRound() {
  const options = rush ? { rating: rushRating(rush.solved) } : {};
  const chosen = nextPuzzle(puzzles, progress, mode, options);
  savePuzzleProgress(progress);
  return startRound(chosen);
}

async function choosePromotion(from, to) {
  const options = round.attempt.chess.moves({ square: from }).filter((move) => move.to === to);
  if (!options.some((move) => move.promotion)) return undefined;
  return board.askPromotion(to, round.solver);
}

async function movePiece(from, to) {
  if (!canMove()) return;
  const current = round;
  const promotion = await choosePromotion(from, to);
  if (round !== current || !canMove()) return;
  selected = null;
  if (promotion === null) {
    draw();
    return;
  }
  const { result, move } = trySolverMove(current.attempt, { from, to, promotion });
  if (result === 'illegal') {
    draw();
    return;
  }
  if (result === 'wrong') {
    onWrong(move);
    return;
  }
  sound.playMove(move);
  current.hints = 0;
  if (result === 'solved') {
    onSolved();
    return;
  }
  message(isBlind() ? 'Right. What next?' : 'Right, keep going', isBlind() ? modeText() : '');
  current.busy = true;
  draw();
  await delay(REPLY_MS);
  if (round !== current || current.done) return;
  current.busy = false;
  sound.playMove(playOpponent(current.attempt));
  draw();
}

/** Counts the puzzle once, at the first miss or at a clean solve. */
function settle(ok) {
  if (round.settled) return 0;
  round.settled = true;
  const delta = recordResult(progress, { puzzle: round.puzzle, mode, ok, ms: round.watch.read(), repeat: round.repeat });
  savePuzzleProgress(progress);
  return delta;
}

function onWrong(move) {
  sound.play('wrong');
  if (rush) {
    rush.misses++;
    round.done = true;
    message(`${move.san} is not it`, '', { wrong: true });
    draw();
    if (rush.misses >= RUSH_LIVES) endRush('Three misses');
    else nextRound();
    return;
  }
  round.missed = true;
  settle(false);
  if (mode === 'calculate') {
    showSolution(`${move.san} is not it`);
    return;
  }
  message(`${move.san} is not it`, 'Try again. This one counts as a miss and will come back later.', { wrong: true });
  draw();
}

function onSolved() {
  const ms = round.watch.read();
  round.watch.stop();
  round.done = true;
  sound.play('solved');
  if (rush) {
    rush.solved++;
    rush.ms.push(ms);
    message('Solved');
    draw();
    nextRound();
    return;
  }
  const clean = !round.missed;
  const delta = settle(clean);
  const inTime = ms <= round.target;
  const seconds = `${(ms / 1000).toFixed(1)} s`;
  let headline = 'Solved';
  if (clean) headline = inTime ? `Solved in ${seconds}` : `Solved, but slowly: ${seconds}`;
  const facts = [`Difficulty ${round.puzzle.rating}`, ...themeNames(round.puzzle)];
  if (delta) facts.unshift(`Rating ${delta > 0 ? '+' : ''}${delta}`);
  message(headline, facts.join(' · '));
  draw();
}

/** Gives up (or ends a Calculate miss) and plays the rest of the solution on the board. */
async function showSolution(reason = 'The solution') {
  const current = round;
  current.missed = true;
  settle(false);
  current.watch.stop();
  selected = null;
  current.hints = 0;
  // Calculate replays from the first position, because the board has not shown any move yet.
  if (mode === 'calculate') {
    current.attempt = createAttempt(current.puzzle);
    playOpponent(current.attempt);
  }
  current.done = true;
  const facts = [`Difficulty ${current.puzzle.rating}`, ...themeNames(current.puzzle)];
  message(reason, `Here is the solution. ${facts.join(' · ')}`, { wrong: reason !== 'The solution' });
  draw();
  const { attempt, puzzle } = current;
  while (attempt.next < puzzle.moves.length) {
    await delay(SOLUTION_STEP_MS);
    if (round !== current) return;
    sound.playMove(attempt.chess.move(puzzle.moves[attempt.next++]));
    draw();
  }
}

/** First press marks the piece, the second shows the move. Either counts as a miss. */
function giveHint() {
  if (!canMove()) return;
  round.missed = true;
  settle(false);
  round.hints++;
  const text = round.hints === 1 ? 'Move the marked piece' : 'Play the arrow';
  message(text, 'With a hint this one counts as a miss and will come back later.');
  draw();
}

// -- rush --------------------------------------------------------------------------------------

function startRush(minutes) {
  rush = { minutes, endsAt: performance.now() + minutes * 60_000, solved: 0, misses: 0, ms: [] };
  sound.play('start');
  nextRound();
}

function endRush(reason) {
  const { minutes, solved, ms } = rush;
  lastRush = rush;
  rush = null;
  round.done = true;
  board.cancelPromotion();
  selected = null;
  const isBest = recordRush(progress, minutes, solved);
  savePuzzleProgress(progress);
  const average = ms.length ? ` ${(ms.reduce((a, b) => a + b, 0) / ms.length / 1000).toFixed(1)} s per solved puzzle.` : '';
  message(`${reason}: ${solved} solved`, `${isBest ? 'A new best.' : ''}${average}`.trim());
  sound.play('end');
  ui.timer.hidden = true;
  draw();
}

// -- modes and wiring ----------------------------------------------------------------------------

function setMode(next) {
  mode = next;
  rush = null;
  lastRush = null;
  round = null;
  selected = null;
  board.cancelPromotion();
  if (mode !== 'rush') {
    nextRound();
    return;
  }
  message('Solve as many as you can', 'They start easy and get harder. Three misses end the run.');
  ui.timer.hidden = true;
  draw();
}

attachBoardInput(board, {
  selection: () => (canMove() ? selected : null),
  canPickUp(square) {
    const piece = canMove() ? round.attempt.chess.get(square) : null;
    return piece?.color === round?.solver && Boolean(piece);
  },
  isTarget: (from, to) => canMove() && round.attempt.chess.moves({ square: from }).some((move) => move.to === to),
  select(square) {
    selected = square;
    drawBoard();
  },
  move: movePiece,
  clearMarks() {
    marks = { arrows: [], squares: [] };
    markPreview = null;
    drawBoard();
  },
  previewMark(from, to) {
    markPreview = to ? { from, to } : null;
    drawBoard();
  },
  toggleMark(from, to) {
    const isSame = (arrow) => arrow.from === from && arrow.to === to;
    if (from === to) {
      const has = marks.squares.includes(from);
      marks.squares = has ? marks.squares.filter((square) => square !== from) : [...marks.squares, from];
    } else {
      marks.arrows = marks.arrows.some(isSame) ? marks.arrows.filter((arrow) => !isSame(arrow)) : [...marks.arrows, { from, to }];
    }
    drawBoard();
  },
});

ui.hint.addEventListener('click', giveHint);
ui.solution.addEventListener('click', () => canMove() && showSolution());
ui.next.addEventListener('click', nextRound);
ui.rushActions.addEventListener('click', (event) => {
  const minutes = Number(event.target.closest('button')?.dataset.minutes);
  if (minutes && puzzles.length) startRush(minutes);
});
document.querySelectorAll('input[name="mode"]').forEach((input) => {
  input.addEventListener('change', () => puzzles.length && setMode(input.value));
});
document.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === 'n' && !ui.next.hidden && !ui.puzzleActions.hidden) nextRound();
  if (key === 'h' && !ui.puzzleActions.hidden) giveHint();
});

async function start() {
  draw();
  try {
    const response = await fetch(PUZZLES_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    puzzles = parsePuzzles(await response.text());
  } catch {
    message('The puzzles could not be loaded', 'Check the connection and reload the page.', { wrong: true });
    return;
  }
  // The browser may restore the last chosen mode after a reload.
  setMode(document.querySelector('input[name="mode"]:checked')?.value ?? 'practice');
}

start();
