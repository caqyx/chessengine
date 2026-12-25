/**
 * puzzles.js - the puzzle trainer's rules: reading the puzzle file, choosing the next puzzle,
 * checking moves, target times, and the rating. No DOM, no timers, no storage; the page
 * (puzzles-page.js) drives it.
 *
 * A puzzle starts one move early: moves[0] is the opponent's mistake, moves[1], moves[3], ...
 * are the solver's moves and the ones in between the opponent's replies.
 *
 * Rating and speed
 * ----------------
 * The puzzle's difficulty and the player's rating share an Elo-like scale. A clean solve within
 * the target time counts as a full win; a slower one counts for less (down to SLOW_SCORE at
 * three times the target), so answering faster is what moves the rating up quickest. A clean
 * solve never costs points. A wrong move or a hint counts as a miss.
 */

import { Chess } from './chess.js';

export const START_RATING = 800;
const MIN_RATING = 400;
const MAX_RATING = 2800;
const SLOW_SCORE = 0.6;
const PROVISIONAL_GAMES = 20;
const HISTORY_LIMIT = 200;
const SEEN_LIMIT = 1000;
/** A missed puzzle comes back after this many others. */
const REPEAT_AFTER = 8;
/** How many recent clean solves one pace figure covers. */
const PACE_WINDOW = 20;

/** Calculate uses easier puzzles than Practice at the same rating, and allows more time. */
export const MODES = {
  practice: { minSolverMoves: 1, timeFactor: 1 },
  calculate: { minSolverMoves: 2, timeFactor: 1.6 },
  rush: { minSolverMoves: 1, timeFactor: 1 },
};
export const RUSH_LIVES = 3;
const RUSH_START_RATING = 450;
const RUSH_STEP = 45;

// ---------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------

/** A short stable name for a puzzle, so saved progress survives a regenerated file. */
function puzzleId(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

/**
 * @param {string} text  lines of `fen;moves;rating;themes`
 * @returns {{id: string, fen: string, moves: string[], rating: number, themes: string[], solverMoves: number}[]}
 */
export function parsePuzzles(text) {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [fen, moveText, rating, themes = ''] = line.trim().split(';');
      const moves = moveText.split(' ');
      return {
        id: puzzleId(`${fen};${moveText}`),
        fen,
        moves,
        rating: Number(rating),
        themes: themes.split(' ').filter(Boolean),
        solverMoves: moves.length / 2,
      };
    });
}

/** Moves to mate when the puzzle is a forced mate, else null. */
export function mateIn(puzzle) {
  const theme = puzzle.themes.find((name) => /^mate\d$/.test(name));
  return theme ? Number(theme.slice(4)) : null;
}

const THEME_NAMES = {
  sacrifice: 'Sacrifice',
  fork: 'Fork',
  promotion: 'Promotion',
  quiet: 'Quiet move',
  endgame: 'Endgame',
};

export function themeNames(puzzle) {
  return puzzle.themes.map((theme) => THEME_NAMES[theme] ?? `Mate in ${theme.slice(4)}`);
}

// ---------------------------------------------------------------------------
// Solving one puzzle
// ---------------------------------------------------------------------------

/** An attempt at a puzzle, with the opponent's mistake not yet on the board. */
export function createAttempt(puzzle) {
  return { puzzle, chess: new Chess(puzzle.fen), next: 0, solved: false };
}

/** Plays the opponent's next move (the mistake first, then the replies). */
export function playOpponent(attempt) {
  if (attempt.solved || attempt.next % 2 === 1) return null;
  return attempt.chess.move(attempt.puzzle.moves[attempt.next++]);
}

export function solverToMove(attempt) {
  return !attempt.solved && attempt.next % 2 === 1;
}

/** The move the solver has to find now (UCI), or null. */
export function expectedMove(attempt) {
  return solverToMove(attempt) ? attempt.puzzle.moves[attempt.next] : null;
}

/**
 * Tries the solver's move. A wrong move is taken back. Any checkmate counts as right, also when
 * the file names a different one.
 * @returns {{result: 'illegal'|'wrong'|'right'|'solved', move: object|null}}
 */
export function trySolverMove(attempt, input) {
  const expected = expectedMove(attempt);
  if (!expected) return { result: 'illegal', move: null };
  const move = attempt.chess.move(input);
  if (!move) return { result: 'illegal', move: null };
  const mate = attempt.chess.isCheckmate();
  if (move.uci !== expected && !mate) {
    attempt.chess.undo();
    return { result: 'wrong', move };
  }
  attempt.next++;
  attempt.solved = mate || attempt.next >= attempt.puzzle.moves.length;
  return { result: attempt.solved ? 'solved' : 'right', move };
}

/** Time in which a player of the puzzle's strength should see the whole line. */
export function targetMs(puzzle, mode = 'practice') {
  const seconds = 4 + 4 * puzzle.solverMoves + Math.max(0, puzzle.rating - 600) / 60;
  return Math.round(seconds * MODES[mode].timeFactor) * 1000;
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

function freshTrack() {
  return { rating: START_RATING, played: 0 };
}

export function freshProgress() {
  return {
    practice: freshTrack(),
    calculate: freshTrack(),
    streak: 0,
    bestStreak: 0,
    /** Best rush score by minutes. */
    rushBest: {},
    /** Newest last: { mode, ok, ms, target }. */
    history: [],
    /** Ids already shown, newest last. */
    seen: [],
    /** Missed puzzles waiting to come back: { id, mode, wait }. */
    missed: [],
  };
}

/** Saved progress with anything missing or damaged replaced by its starting value. */
export function restoreProgress(saved) {
  const fresh = freshProgress();
  if (!saved || typeof saved !== 'object') return fresh;
  const track = (value) =>
    Number.isFinite(value?.rating) && Number.isFinite(value?.played) ? { rating: value.rating, played: value.played } : freshTrack();
  const list = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);
  return {
    practice: track(saved.practice),
    calculate: track(saved.calculate),
    streak: Number(saved.streak) || 0,
    bestStreak: Number(saved.bestStreak) || 0,
    rushBest: saved.rushBest && typeof saved.rushBest === 'object' ? { ...saved.rushBest } : {},
    history: list(saved.history).slice(-HISTORY_LIMIT),
    seen: list(saved.seen).slice(-SEEN_LIMIT),
    missed: list(saved.missed),
  };
}

/** What a result is worth, 0..1: see "Rating and speed" above. */
export function attemptScore(ok, ms, target) {
  if (!ok) return 0;
  const over = Math.min(1, Math.max(0, (ms - target) / (2 * target)));
  return 1 - over * (1 - SLOW_SCORE);
}

/** Rating change for one result. */
export function ratingDelta(track, puzzleRating, score) {
  const expected = 1 / (1 + 10 ** ((puzzleRating - track.rating) / 400));
  const k = track.played < PROVISIONAL_GAMES ? 48 : 20;
  const delta = Math.round(k * (score - expected));
  return score > 0 ? Math.max(1, delta) : Math.min(-1, delta);
}

/**
 * Records a finished Practice or Calculate puzzle (changes `progress`). A puzzle that came back
 * after a miss trains the pattern but does not change the rating.
 * @returns {number} the rating change
 */
export function recordResult(progress, { puzzle, mode, ok, ms, repeat }) {
  const track = progress[mode];
  const target = targetMs(puzzle, mode);
  let delta = 0;
  if (!repeat) {
    const wanted = track.rating + ratingDelta(track, puzzle.rating, attemptScore(ok, ms, target));
    const next = Math.min(MAX_RATING, Math.max(MIN_RATING, wanted));
    delta = next - track.rating;
    track.rating = next;
    track.played++;
    progress.history = [...progress.history, { mode, ok, ms: Math.round(ms), target }].slice(-HISTORY_LIMIT);
  }
  progress.streak = ok ? progress.streak + 1 : 0;
  progress.bestStreak = Math.max(progress.bestStreak, progress.streak);
  for (const entry of progress.missed) if (entry.mode === mode) entry.wait--;
  progress.missed = progress.missed.filter((entry) => entry.id !== puzzle.id || entry.mode !== mode);
  if (!ok) progress.missed.push({ id: puzzle.id, mode, wait: REPEAT_AFTER });
  return delta;
}

/** Stores a rush score. @returns {boolean} true when it is a new best */
export function recordRush(progress, minutes, solved) {
  const best = progress.rushBest[minutes] ?? 0;
  if (solved <= best) return false;
  progress.rushBest[minutes] = solved;
  return true;
}

/**
 * Pace: the median share of the target time used in the latest clean solves of a mode, and the
 * same for the ones before them. Shares rather than seconds, because puzzles get harder as the
 * rating rises. Null while there are too few solves.
 * @returns {{now: number|null, before: number|null}}
 */
export function pace(progress, mode) {
  const shares = progress.history.filter((entry) => entry.mode === mode && entry.ok).map((entry) => entry.ms / entry.target);
  const median = (values) => {
    if (values.length < 5) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  return { now: median(shares.slice(-PACE_WINDOW)), before: median(shares.slice(-2 * PACE_WINDOW, -PACE_WINDOW)) };
}

// ---------------------------------------------------------------------------
// Choosing puzzles
// ---------------------------------------------------------------------------

export function rushRating(solved) {
  return RUSH_START_RATING + RUSH_STEP * solved;
}

/**
 * The next puzzle for a mode: a missed one whose turn has come, else a random unseen one near
 * the wanted rating (the window widens until something is found). Marks it as seen.
 * @returns {{puzzle: object, repeat: boolean}}
 */
export function nextPuzzle(puzzles, progress, mode, { rating = progress[mode]?.rating, random = Math.random } = {}) {
  const due = mode === 'rush' ? null : progress.missed.find((entry) => entry.mode === mode && entry.wait <= 0);
  const again = due && puzzles.find((puzzle) => puzzle.id === due.id);
  if (again) return { puzzle: again, repeat: true };

  const eligible = puzzles.filter((puzzle) => puzzle.solverMoves >= MODES[mode].minSolverMoves);
  const seen = new Set(progress.seen);
  const unseen = eligible.filter((puzzle) => !seen.has(puzzle.id));
  const pool = unseen.length ? unseen : eligible;
  const wanted = mode === 'calculate' ? rating - 100 : rating;
  let near = [];
  for (let window = 75; near.length === 0; window *= 2) {
    near = pool.filter((puzzle) => Math.abs(puzzle.rating - wanted) <= window);
  }
  const puzzle = near[Math.floor(random() * near.length)];
  progress.seen = [...progress.seen.filter((id) => id !== puzzle.id), puzzle.id].slice(-SEEN_LIMIT);
  return { puzzle, repeat: false };
}
