// Puzzle trainer test suite. Run with:  node game/test/puzzles.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from '../js/chess.js';
import {
  attemptScore,
  createAttempt,
  expectedMove,
  freshProgress,
  mateIn,
  nextPuzzle,
  pace,
  parsePuzzles,
  playOpponent,
  ratingDelta,
  recordResult,
  recordRush,
  restoreProgress,
  targetMs,
  themeNames,
  trySolverMove,
} from '../js/puzzles.js';

const failures = [];
let passed = 0;

function test(name, body) {
  try {
    body();
    passed++;
    console.log(`ok    ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL  ${name}\n      ${String(error && error.message).split('\n').join('\n      ')}`);
  }
}

const puzzles = parsePuzzles(readFileSync(new URL('../puzzles/puzzles.txt', import.meta.url), 'utf8'));
/** Two back-rank mates (Ra8 and Rb8), of which the line names only the first. */
const TWO_MATES = parsePuzzles('6k1/5ppp/7p/8/8/8/1R3PPP/R5K1 b - - 0 1;h6h5 a1a8;500;mate1\n')[0];
const FORK = parsePuzzles('r3k3/8/8/3N4/8/8/8/4K3 b - - 0 1;e8d8 d5b6 a8a7 e1e2;1000;fork\n')[0];

const solve = (puzzle) => ({ puzzle, mode: 'practice', ok: true, ms: 3000, repeat: false });
const miss = (puzzle) => ({ ...solve(puzzle), ok: false });

test('every puzzle in the file is legal, ends on a solver move and has a sane rating', () => {
  assert.ok(puzzles.length >= 200, `only ${puzzles.length} puzzles`);
  for (const puzzle of puzzles) {
    const chess = new Chess(puzzle.fen);
    assert.equal(puzzle.moves.length % 2, 0, puzzle.fen);
    for (const move of puzzle.moves) assert.ok(chess.move(move), `${move} in ${puzzle.fen}`);
    assert.ok(puzzle.rating >= 400 && puzzle.rating <= 2800, puzzle.fen);
  }
});

test('puzzle ids are unique', () => {
  assert.equal(new Set(puzzles.map((puzzle) => puzzle.id)).size, puzzles.length);
});

test('a puzzle called "mate in N" ends in checkmate on the Nth move, and only those do', () => {
  for (const puzzle of puzzles) {
    const chess = new Chess(puzzle.fen);
    puzzle.moves.forEach((move) => chess.move(move));
    const mate = mateIn(puzzle);
    assert.equal(chess.isCheckmate(), mate !== null, puzzle.fen);
    if (mate) assert.equal(puzzle.solverMoves, mate, puzzle.fen);
  }
});

test('the right move goes on, a wrong move is taken back, the last move solves', () => {
  const attempt = createAttempt(FORK);
  assert.equal(trySolverMove(attempt, 'd5b6').result, 'illegal');
  assert.equal(playOpponent(attempt).uci, 'e8d8');
  assert.equal(expectedMove(attempt), 'd5b6');
  const before = attempt.chess.fen();
  assert.equal(trySolverMove(attempt, 'd5c7').result, 'wrong');
  assert.equal(attempt.chess.fen(), before);
  assert.equal(trySolverMove(attempt, 'd5d8').result, 'illegal');
  assert.equal(trySolverMove(attempt, { from: 'd5', to: 'b6' }).result, 'right');
  assert.equal(playOpponent(attempt).uci, 'a8a7');
  assert.equal(trySolverMove(attempt, 'e1e2').result, 'solved');
  assert.equal(expectedMove(attempt), null);
});

test('any checkmate solves the puzzle', () => {
  const attempt = createAttempt(TWO_MATES);
  playOpponent(attempt);
  assert.equal(trySolverMove(attempt, 'b2b8').result, 'solved');
});

test('faster answers score more, and a clean solve never costs points', () => {
  assert.equal(attemptScore(true, 5000, 10000), 1);
  assert.ok(attemptScore(true, 15000, 10000) < 1);
  assert.equal(attemptScore(true, 90000, 10000), 0.6);
  assert.equal(attemptScore(false, 1000, 10000), 0);
  const track = { rating: 1500, played: 50 };
  assert.ok(ratingDelta(track, 1500, 1) > ratingDelta(track, 1500, 0.6));
  assert.equal(ratingDelta(track, 600, 0.6), 1);
  assert.equal(ratingDelta({ rating: 400, played: 50 }, 2800, 0), -1);
});

test('results move the rating, the streak and the history', () => {
  const progress = freshProgress();
  assert.ok(recordResult(progress, solve(FORK)) > 0);
  assert.ok(recordResult(progress, solve(TWO_MATES)) > 0);
  assert.equal(progress.streak, 2);
  assert.ok(recordResult(progress, miss(FORK)) < 0);
  assert.deepEqual([progress.streak, progress.bestStreak, progress.history.length], [0, 2, 3]);
  assert.equal(progress.calculate.played, 0);
});

test('a missed puzzle comes back after eight others, unrated, and leaves once solved', () => {
  const progress = freshProgress();
  const missed = puzzles[0];
  recordResult(progress, miss(missed));
  for (let i = 1; i <= 8; i++) {
    assert.equal(nextPuzzle(puzzles, progress, 'practice').repeat, false);
    recordResult(progress, solve(puzzles[i]));
  }
  assert.equal(nextPuzzle(puzzles, progress, 'calculate').repeat, false);
  assert.deepEqual(nextPuzzle(puzzles, progress, 'practice'), { puzzle: missed, repeat: true });
  const rating = progress.practice.rating;
  assert.equal(recordResult(progress, { ...solve(missed), repeat: true }), 0);
  assert.equal(progress.practice.rating, rating);
  assert.equal(progress.missed.length, 0);
});

test('new puzzles are unseen, near the rating, and long enough for Calculate', () => {
  const progress = freshProgress();
  progress.practice.rating = 1000;
  const ids = new Set();
  for (let i = 0; i < 20; i++) {
    const { puzzle } = nextPuzzle(puzzles, progress, 'practice');
    assert.ok(Math.abs(puzzle.rating - 1000) <= 300, `rating ${puzzle.rating}`);
    ids.add(puzzle.id);
    assert.ok(nextPuzzle(puzzles, progress, 'calculate').puzzle.solverMoves >= 2);
  }
  assert.equal(ids.size, 20);
});

test('puzzles can still be drawn when all were seen', () => {
  const progress = freshProgress();
  const few = puzzles.slice(0, 3);
  for (let i = 0; i < 10; i++) assert.ok(nextPuzzle(few, progress, 'rush', { rating: 2500 }).puzzle);
});

test('pace compares the latest solves with the ones before', () => {
  const progress = freshProgress();
  assert.equal(pace(progress, 'practice').now, null);
  const entry = (share) => ({ mode: 'practice', ok: true, ms: share * 10000, target: 10000 });
  progress.history = [...Array(20).fill(entry(1.2)), ...Array(20).fill(entry(0.8))];
  assert.deepEqual(pace(progress, 'practice'), { now: 0.8, before: 1.2 });
});

test('Calculate allows more time, harder puzzles too', () => {
  assert.ok(targetMs(FORK, 'calculate') > targetMs(FORK, 'practice'));
  assert.ok(targetMs({ ...FORK, rating: 2000 }) > targetMs(FORK));
});

test('damaged saved progress falls back to a fresh start', () => {
  assert.deepEqual(restoreProgress(null), freshProgress());
  assert.deepEqual(restoreProgress({ practice: 'x', history: 3, missed: null }), freshProgress());
  const progress = freshProgress();
  recordResult(progress, miss(FORK));
  assert.deepEqual(restoreProgress(JSON.parse(JSON.stringify(progress))), progress);
});

test('rush keeps the best score per length', () => {
  const progress = freshProgress();
  assert.equal(recordRush(progress, 3, 7), true);
  assert.equal(recordRush(progress, 3, 5), false);
  assert.equal(recordRush(progress, 5, 5), true);
  assert.deepEqual(progress.rushBest, { 3: 7, 5: 5 });
});

test('themes have readable names', () => {
  assert.deepEqual(themeNames({ themes: ['mate2', 'fork', 'quiet'] }), ['Mate in 2', 'Fork', 'Quiet move']);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exitCode = 1;
