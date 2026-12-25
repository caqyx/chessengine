#!/usr/bin/env node
/**
 * make_puzzles.mjs - makes the tactics puzzles in game/puzzles/puzzles.txt out of Tessera's own
 * self-play games (data/selfplay-*.txt.xz). See docs/puzzles.md.
 *
 *   node tools/make_puzzles.mjs mine <positions.txt> <found.jsonl> [--seconds N] [--workers N]
 *   node tools/make_puzzles.mjs select <found.jsonl> <puzzles.txt> [--per-bucket N]
 *
 * mine: for a balanced position, a weakened Tessera (level 1-6) picks a move. When that move is
 * a blunder, the reply is a puzzle candidate. Full-strength Tessera follows the winning line for
 * as long as there is exactly one good move, and Stockfish then has to agree with every move.
 * select: removes duplicates and takes an even spread of difficulties.
 */

import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from '../game/js/chess.js';
import { expectedPoints, sacrificedMaterial, scoreToCp, staticExchange } from '../game/js/review.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TESSERA = [join(ROOT, 'engine/tessera'), []];
const STOCKFISH = [process.execPath, [join(ROOT, 'third_party/stockfish/stockfish-19-lite-single.js')]];

/** Positions further from equality than this (centipawns) are skipped. */
const BALANCED_CP = 150;
/** The solution must reach this winning chance, and beat every other move by the gap. */
const WINNING = 0.72;
const GAP = 0.3;
const GLANCE_NODES = 1_500;
const QUICK_NODES = 12_000;
const LINE_NODES = 100_000;
const CHECK_NODES = 200_000;
/** Share of the easiest candidates (take a free piece, mate in one) that is kept; there are plenty. */
const KEEP_EASY = 0.15;
/** Positions with fewer pieces are textbook endings rather than tactics. */
const MIN_PIECES = 7;
const MAX_SOLVER_MOVES = 6;
const MAX_MATE = 5;
const MAX_PROBE_DEPTH = 14;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// -- engines ---------------------------------------------------------------------------

/** A UCI engine process. search() resolves to { best, lines } with lines[k] = PV number k + 1. */
class Uci {
  constructor([command, args], options) {
    this.process = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    this.buffer = '';
    this.pending = null;
    this.process.stdout.on('data', (data) => this.#read(String(data)));
    this.send('uci');
    for (const [name, value] of Object.entries(options)) this.send(`setoption name ${name} value ${value}`);
  }

  send(line) {
    this.process.stdin.write(`${line}\n`);
  }

  #read(text) {
    this.buffer += text;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop();
    for (const line of lines) this.#line(line.trim());
  }

  #line(line) {
    if (!this.pending) return;
    const score = / score (cp|mate) (-?\d+)(?! (?:lower|upper)bound)/.exec(line);
    if (line.startsWith('info') && score && !/(lower|upper)bound/.test(line)) {
      const index = Number(/ multipv (\d+)/.exec(line)?.[1] ?? 1) - 1;
      this.pending.lines[index] = {
        score: { type: score[1], value: Number(score[2]) },
        move: / pv (\S+)/.exec(line)?.[1] ?? null,
      };
    } else if (line.startsWith('bestmove')) {
      const { resolve, lines } = this.pending;
      this.pending = null;
      resolve({ best: line.split(' ')[1], lines });
    }
  }

  search(fen, go, { fresh = false } = {}) {
    return new Promise((resolve) => {
      this.pending = { resolve, lines: [] };
      if (fresh) this.send('ucinewgame');
      this.send(`position fen ${fen}`);
      this.send(`go ${go}`);
    });
  }

  quit() {
    this.process.kill();
  }
}

// -- finding the line --------------------------------------------------------------------

const isMateFor = (score) => score.type === 'mate' && score.value > 0;

/** True when `first` is clearly the only good move, given the best score of all other moves. */
function isOnlyMove(first, second) {
  if (!second) return true;
  // A mate puzzle says "mate in N", so only an equally fast mate would be a second solution.
  if (isMateFor(first)) return !isMateFor(second) || second.value > first.value;
  return expectedPoints(first) >= WINNING && expectedPoints(first) - expectedPoints(second) >= GAP;
}

async function bestAndSecond(engine, chess, nodes = LINE_NODES) {
  const fen = chess.fen();
  const first = await engine.search(fen, `nodes ${nodes}`);
  const others = chess.moves().map((move) => move.uci).filter((uci) => uci !== first.best);
  if (!first.lines[0]) return null;
  let second = null;
  if (others.length) {
    const reply = await engine.search(fen, `nodes ${nodes} searchmoves ${others.join(' ')}`);
    second = reply.lines[0]?.score ?? null;
  }
  return { move: first.best, score: first.lines[0].score, second };
}

/**
 * The solution from `fen`: solver moves at even indexes, best replies in between, ending with
 * the last solver move that has no alternative. Null when there is no such move at all.
 */
async function solutionLine(engine, fen) {
  const chess = new Chess(fen);
  const moves = [];
  let mate = null;
  for (let turn = 0; turn < MAX_SOLVER_MOVES; turn++) {
    const found = await bestAndSecond(engine, chess);
    if (!found) break;
    if (turn === 0 && isMateFor(found.score)) mate = found.score.value;
    if (mate !== null && (mate > MAX_MATE || !isMateFor(found.score) || found.score.value !== mate - turn)) return null;
    const lastMate = mate !== null && mate - turn === 1;
    if (!lastMate && !isOnlyMove(found.score, found.second)) break;
    moves.push(found.move);
    chess.move(found.move);
    if (chess.isGameOver()) break;
    const reply = await engine.search(chess.fen(), `nodes ${LINE_NODES}`);
    moves.push(reply.best);
    chess.move(reply.best);
    if (chess.isGameOver()) return null;
  }
  if (moves.length % 2 === 0) moves.pop();
  if (moves.length === 0) return null;
  if (mate !== null && moves.length !== 2 * mate - 1) return null;
  return { moves, mate };
}

/** Stockfish must choose every solver move and see no second solution. */
async function stockfishAgrees(stockfish, fen, { moves, mate }) {
  const chess = new Chess(fen);
  for (let i = 0; i < moves.length; i++) {
    if (i % 2 === 0 && !(mate !== null && i === moves.length - 1)) {
      const { best, lines } = await stockfish.search(chess.fen(), `nodes ${CHECK_NODES}`, { fresh: true });
      if (best !== moves[i] || !lines[0] || !isOnlyMove(lines[0].score, lines[1]?.score ?? null)) return false;
      if (mate !== null && (!isMateFor(lines[0].score) || lines[0].score.value !== mate - i / 2)) return false;
    }
    if (!chess.move(moves[i])) return false;
  }
  return mate === null || chess.isCheckmate();
}

/** In a mate in two, no other first move may force mate in two either (checked exhaustively). */
function hasSecondMateInTwo(fen, solution) {
  const chess = new Chess(fen);
  const matesNow = () =>
    chess.moves().some((move) => {
      chess.move(move.uci);
      const mate = chess.isCheckmate();
      chess.undo();
      return mate;
    });
  return chess.moves().some((first) => {
    if (first.uci === solution) return false;
    chess.move(first.uci);
    const replies = chess.moves();
    const forced = chess.isCheckmate() || (replies.length > 0 && replies.every((reply) => {
      chess.move(reply.uci);
      const mated = matesNow();
      chess.undo();
      return mated;
    }));
    chess.undo();
    return forced;
  });
}

// -- describing the puzzle ------------------------------------------------------------------

function balance(chess, color) {
  return chess.board().flat().reduce((sum, piece) => {
    return piece ? sum + (piece.color === color ? VALUE[piece.type] : -VALUE[piece.type]) : sum;
  }, 0);
}

/** Enemy pieces worth attacking that the piece on `square` can capture (its side not to move). */
function forkTargets(chess, square) {
  const piece = chess.get(square);
  if (!piece) return 0;
  const fields = chess.fen().split(' ');
  fields[1] = piece.color;
  fields[3] = '-';
  // The enemy king may be in check here, so it is counted by hand and the rest by legal moves.
  let count = chess.inCheck() ? 1 : 0;
  try {
    const flipped = new Chess(fields.join(' '));
    for (const move of flipped.moves({ square })) {
      if (move.captured && VALUE[move.captured] > Math.max(1, VALUE[piece.type])) count++;
    }
  } catch {
    // a position with the side not to move in check is refused; use the open-board fallback
    count += attackedWhileCheck(chess, square, piece);
  }
  return count;
}

/** The same for a piece giving check: walk its lines by hand. */
function attackedWhileCheck(chess, square, piece) {
  const diagonal = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const straight = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const steps = {
    n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
    b: diagonal, r: straight, q: [...diagonal, ...straight], k: [...diagonal, ...straight],
    p: piece.color === 'w' ? [[1, 1], [-1, 1]] : [[1, -1], [-1, -1]],
  }[piece.type];
  const slides = 'brq'.includes(piece.type);
  let count = 0;
  for (const [df, dr] of steps) {
    let file = square.charCodeAt(0) - 97 + df;
    let rank = Number(square[1]) + dr;
    while (file >= 0 && file < 8 && rank >= 1 && rank <= 8) {
      const other = chess.get(`${'abcdefgh'[file]}${rank}`);
      if (other) {
        if (other.color !== piece.color && VALUE[other.type] > Math.max(1, VALUE[piece.type])) count++;
        break;
      }
      if (!slides) break;
      file += df;
      rank += dr;
    }
  }
  return count;
}

/** Themes, material won, and the facts the difficulty estimate uses. */
function describe(fen, { moves, mate }) {
  const chess = new Chess(fen);
  const solver = chess.turn();
  const before = balance(chess, solver);
  const legal = chess.moves().length;
  const facts = { quiet: 0, sacrifice: 0, fork: false, promotion: false, legal };
  let last = null;
  moves.forEach((uci, i) => {
    const fenBefore = chess.fen();
    last = chess.move(uci);
    if (i % 2) return;
    if (!last.captured && !last.promotion && !chess.inCheck()) facts.quiet++;
    if (sacrificedMaterial(fenBefore, uci) >= 2) facts.sacrifice++;
    if (last.promotion) facts.promotion = true;
    if (!chess.isGameOver() && forkTargets(chess, last.to) >= 2) facts.fork = true;
  });
  const lost = chess.isGameOver() ? 0 : staticExchange(chess, last.to);
  facts.gain = balance(chess, solver) - before - lost;
  const heavy = chess.board().flat().filter((piece) => piece && !'pk'.includes(piece.type)).length;
  const themes = [];
  if (mate) themes.push(`mate${mate}`);
  if (facts.sacrifice) themes.push('sacrifice');
  if (facts.fork) themes.push('fork');
  if (facts.promotion) themes.push('promotion');
  if (facts.quiet) themes.push('quiet');
  if (heavy <= 4) themes.push('endgame');
  return { ...facts, themes };
}

/** The first depth from which a full-strength search keeps choosing the solution's first move. */
async function depthToSee(engine, fen, move) {
  let since = 1;
  engine.send('ucinewgame');
  for (let depth = 1; depth <= MAX_PROBE_DEPTH; depth++) {
    const { best } = await engine.search(fen, `depth ${depth}`);
    if (best !== move) since = depth + 1;
  }
  return since;
}

/**
 * Difficulty on an Elo-like scale. It is an estimate from features of the puzzle, not measured
 * on people: how far one must look, how deep the engine searches before it sees the move, and
 * whether the key moves are quiet or give up material.
 */
function estimateRating({ solverMoves, seen, quiet, sacrifice, mate, legal, firstTakesFree }) {
  let rating = 560 + 230 * (solverMoves - 1) + 75 * (seen - 1);
  rating += 170 * Math.min(2, quiet) + 130 * Math.min(2, sacrifice);
  rating += Math.min(120, 3 * Math.max(0, legal - 10));
  if (mate) rating -= 60;
  if (firstTakesFree) rating -= 150;
  return Math.round(Math.max(400, Math.min(2800, rating)) / 10) * 10;
}

// -- mining ---------------------------------------------------------------------------------

function pieceCount(fen) {
  return fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
}

async function tryPosition(engines, text) {
  const fields = text.split(';');
  if (fields.length !== 3 || Math.abs(Number(fields[1])) > BALANCED_CP) return null;
  const fen = fields[0];
  if (pieceCount(fen) < MIN_PIECES) return null;
  const level = 1 + Math.floor(Math.random() * 6);
  engines.weak.send(`setoption name Level value ${level}`);
  const { best: blunder } = await engines.weak.search(fen, 'nodes 800');
  const chess = new Chess(fen);
  const before = Number(fields[1]) * (chess.turn() === 'w' ? -1 : 1); // from the solver's view
  if (!chess.move(blunder) || chess.isGameOver()) return null;
  const start = chess.fen();

  // A cheap look first: most candidates are not winning, or have several good moves.
  const glance = await engines.strong.search(start, `nodes ${GLANCE_NODES}`);
  if (!glance.lines[0] || expectedPoints(glance.lines[0].score) < WINNING - 0.1) return null;
  const quick = await bestAndSecond(engines.strong, chess, QUICK_NODES);
  if (!quick || expectedPoints(quick.score) < WINNING || scoreToCp(quick.score) - before < 150) return null;
  if (!isOnlyMove(quick.score, quick.second)) return null;
  const free = chess.move(quick.move);
  const easy = chess.isCheckmate() || (Boolean(free.captured) && staticExchange(chess, free.to) === 0);
  if (easy && Math.random() > KEEP_EASY) return null;

  const line = await solutionLine(engines.strong, start);
  if (!line) return null;
  const facts = describe(start, line);
  if (!line.mate && facts.gain < 2 && !facts.promotion) return null;
  if (!(await stockfishAgrees(engines.stockfish, start, line))) return null;
  if (line.mate === 2 && hasSecondMateInTwo(start, line.moves[0])) return null;

  const first = new Chess(start);
  const opening = first.move(line.moves[0]);
  const features = {
    solverMoves: (line.moves.length + 1) / 2,
    seen: line.mate === 1 ? 1 : await depthToSee(engines.strong, start, line.moves[0]),
    quiet: facts.quiet,
    sacrifice: facts.sacrifice,
    mate: line.mate,
    legal: facts.legal,
    firstTakesFree: Boolean(opening.captured) && staticExchange(first, opening.to) === 0,
  };
  return { fen, moves: [blunder, ...line.moves], themes: facts.themes, features };
}

async function mine(input, output, { seconds, workers }) {
  const lines = readFileSync(input, 'utf8').split('\n').filter(Boolean);
  const deadline = Date.now() + seconds * 1000;
  let next = 0;
  let found = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    const engines = {
      weak: new Uci(TESSERA, { Hash: 1 }),
      strong: new Uci(TESSERA, { Hash: 16, 'Opening Variety': false }),
      stockfish: new Uci(STOCKFISH, { Hash: 16, MultiPV: 2 }),
    };
    while (next < lines.length && Date.now() < deadline) {
      const puzzle = await tryPosition(engines, lines[next++]);
      if (!puzzle) continue;
      found++;
      appendFileSync(output, `${JSON.stringify(puzzle)}\n`);
    }
    Object.values(engines).forEach((engine) => engine.quit());
  }));
  console.log(`${next} positions tried, ${found} puzzles found`);
}

// -- selecting --------------------------------------------------------------------------------

const BUCKET = 200;

function select(input, output, { perBucket }) {
  const seen = new Set();
  const buckets = new Map();
  for (const line of readFileSync(input, 'utf8').split('\n').filter(Boolean)) {
    const puzzle = JSON.parse(line);
    if (pieceCount(puzzle.fen) < MIN_PIECES) continue;
    puzzle.rating = estimateRating(puzzle.features);
    // Neighbouring positions of one game often lead to the same puzzle: same moves, same pieces.
    const pieces = puzzle.fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').split('').sort().join('');
    const key = `${puzzle.moves.slice(1).join(' ')} ${pieces}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = Math.floor(puzzle.rating / BUCKET);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    if (buckets.get(bucket).length < perBucket) buckets.get(bucket).push(puzzle);
  }
  const chosen = [...buckets.values()].flat().sort((a, b) => a.rating - b.rating || (a.fen < b.fen ? -1 : 1));
  writeFileSync(output, chosen.map((p) => `${p.fen};${p.moves.join(' ')};${p.rating};${p.themes.join(' ')}\n`).join(''));
  for (const [bucket, list] of [...buckets].sort((a, b) => a[0] - b[0])) {
    console.log(`${bucket * BUCKET}-${(bucket + 1) * BUCKET - 1}: ${list.length}`);
  }
  console.log(`${chosen.length} puzzles written to ${output}`);
}

// -- command line -------------------------------------------------------------------------------

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : Number(process.argv[at + 1]);
}

const [command, input, output] = process.argv.slice(2);
if (command === 'mine') await mine(input, output, { seconds: option('seconds', 600), workers: option('workers', 4) });
else if (command === 'select') select(input, output, { perBucket: option('per-bucket', 400) });
else {
  console.error('usage: make_puzzles.mjs mine|select <input> <output> [options]');
  process.exitCode = 1;
}
