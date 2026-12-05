/**
 * review.js - game review: grades every move of a game and works out each player's precision.
 *
 * Nothing here talks to the engine. The controller searches each position of the game and
 * hands the results to classifyGame(); everything else is arithmetic on those results.
 *
 * How a move is graded
 * --------------------
 * 1. Every engine score is turned into a winning chance for the side that moved (0..1), with
 *    the same logistic curve Lichess uses for its accuracy numbers. A mate counts as 0 or 1.
 * 2. "Loss" is how much of that chance the move gave away: the chance before the move (when
 *    the best move is played) minus the chance after the move that was actually played.
 * 3. The loss decides the base grade: Best (the engine's move, or one just as good),
 *    Excellent (< 2 %), Good (< 5 %), Inaccuracy (< 10 %), Mistake (< 20 %), Blunder.
 * 4. Special grades on top of that:
 *    - Book: the game is still on a well-known opening line (opening-book.js).
 *    - Brilliant: a best or excellent move that gives up material (a piece, not a pawn, the
 *      opponent can win by a plain sequence of captures), after which the mover is still at
 *      least equal, in a position that was not already completely won (there, only a sacrifice
 *      that leads to a forced mate counts).
 *    - Great: the best move, when every other move would have lost at least 20 % and left the
 *      mover no better than equal (the only good move), in a position that was not already
 *      lost; a plain recapture or a checkmate does not count.
 *    - Miss: the opponent's previous move was a mistake or a blunder, and this move throws
 *      that chance away (it loses 10 % or more) without being a blunder that leaves the
 *      mover worse.
 *
 * Precision (accuracy)
 * --------------------
 * Each move gets an accuracy from 0 to 100 from the winning chance it lost, with the formula
 * Lichess publishes (103.17 * exp(-0.0435 * lost percentage points) - 3.17). A player's
 * precision is the average of two means over their moves: one weighted by how sharp the
 * position was at that moment (the spread of winning chances around it), and the harmonic
 * mean, which punishes a few big errors more than the plain average would.
 */

import { Chess } from './chess.js';
import { bookPlies } from './opening-book.js';

export const LABELS = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

/** Name, short symbol for the move list, and which side of the summary it belongs to. */
export const LABEL_INFO = {
  brilliant: { name: 'Brilliant', symbol: '!!' },
  great: { name: 'Great', symbol: '!' },
  best: { name: 'Best', symbol: '★' },
  excellent: { name: 'Excellent', symbol: '+' },
  good: { name: 'Good', symbol: '✓' },
  book: { name: 'Book', symbol: 'B' },
  inaccuracy: { name: 'Inaccuracy', symbol: '?!' },
  mistake: { name: 'Mistake', symbol: '?' },
  miss: { name: 'Miss', symbol: '×' },
  blunder: { name: 'Blunder', symbol: '??' },
};

/** Losses (winning chance, 0..1) at which a move drops to the next grade. */
export const THRESHOLDS = { best: 0.0025, excellent: 0.02, good: 0.05, inaccuracy: 0.1, mistake: 0.2 };
/** "Only move": the second-best move would lose at least this much. */
const GREAT_GAP = 0.2;
/** Brilliant: material the opponent can win, in pawns, after the move (a minor piece for a pawn). */
const SACRIFICE_MIN = 2;
const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const MATE_CP = 10_000;

// ---------------------------------------------------------------------------
// Scores and chances
// ---------------------------------------------------------------------------

/** Engine score (side to move's view) as centipawns; a mate becomes a very large number. */
export function scoreToCp(score) {
  if (!score) return 0;
  if (score.type === 'mate') return score.value > 0 ? MATE_CP - score.value : -MATE_CP - score.value;
  return score.value;
}

/** Winning chance in percent (0..100) for a centipawn score, the curve Lichess uses. */
export function winPercent(cp) {
  const clamped = Math.max(-MATE_CP, Math.min(MATE_CP, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/** Winning chance 0..1 for an engine score from the side to move's view. */
export function expectedPoints(score) {
  return winPercent(scoreToCp(score)) / 100;
}

/** Accuracy of one move (0..100) from the winning percentages before and after it. */
export function moveAccuracy(winBefore, winAfter) {
  const lost = Math.max(0, winBefore - winAfter);
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * lost) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
}

function harmonicMean(values) {
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + 1 / Math.max(value, 1e-6), 0);
  return values.length / sum;
}

function weightedMean(values, weights) {
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  if (values.length === 0 || totalWeight <= 0) return null;
  return values.reduce((total, value, index) => total + value * weights[index], 0) / totalWeight;
}

function standardDeviation(values) {
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  return Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length);
}

/**
 * Weight of each move for the weighted mean: how much the winning chances moved around in a
 * window of positions near it (0.5..12). Quiet stretches of a game count less.
 * @param {number[]} whiteWins  winning percentage for White in every position (plies + 1 values)
 */
function volatilityWeights(whiteWins) {
  const moves = whiteWins.length - 1;
  const window = Math.max(2, Math.min(8, Math.floor(moves / 10)));
  const weights = [];
  for (let ply = 0; ply < moves; ply++) {
    const start = Math.max(0, Math.min(ply - Math.floor(window / 2), whiteWins.length - window));
    const slice = whiteWins.slice(start, start + window);
    weights.push(Math.max(0.5, Math.min(12, standardDeviation(slice))));
  }
  return weights;
}

/**
 * Precision of one player: the average of the volatility-weighted mean and the harmonic mean
 * of their move accuracies, or null when they made no graded move.
 */
export function playerPrecision(accuracies, weights) {
  if (accuracies.length === 0) return null;
  const weighted = weightedMean(accuracies, weights);
  const harmonic = harmonicMean(accuracies);
  return (weighted + harmonic) / 2;
}

// ---------------------------------------------------------------------------
// Material: is a move a sacrifice?
// ---------------------------------------------------------------------------

/**
 * Static exchange evaluation: what the side to move wins (in pawns, >= 0) by capturing on
 * `square` and letting the capture sequence play out, each side always taking with its
 * cheapest piece and free to stop. Uses legal moves only, so pinned pieces do not take part.
 */
export function staticExchange(chess, square) {
  const target = chess.get(square);
  if (!target) return 0;
  const captures = chess.moves().filter((move) => move.to === square && move.captured);
  if (captures.length === 0) return 0;
  captures.sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece] || (a.promotion ? -1 : 1));
  const capture = captures[0];
  const promotionGain = capture.promotion ? PIECE_VALUE[capture.promotion] - 1 : 0;
  chess.move(capture.uci);
  const reply = staticExchange(chess, square);
  chess.undo();
  return Math.max(0, PIECE_VALUE[target.type] + promotionGain - reply);
}

/**
 * How much material (pawns) the move gives away: the most the opponent can win on any square
 * holding one of the mover's pieces (not pawns or the king) after the move, minus what the
 * move itself captured. 0 when nothing is given away.
 * @param {string} fenBefore
 * @param {string} uci
 */
export function sacrificedMaterial(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const mover = chess.turn();
  const move = chess.move(uci);
  if (!move || chess.isGameOver()) return 0;
  const gained = move.captured ? PIECE_VALUE[move.captured] : 0;
  let worst = 0;
  chess.board().forEach((row, rank) => {
    row.forEach((piece, file) => {
      if (!piece || piece.color !== mover || piece.type === 'p' || piece.type === 'k') return;
      const square = `${'abcdefgh'[file]}${8 - rank}`;
      worst = Math.max(worst, staticExchange(chess, square));
    });
  });
  return Math.max(0, worst - gained);
}

// ---------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------

function baseLabel(loss, isEngineBest) {
  if (isEngineBest || loss <= THRESHOLDS.best) return 'best';
  if (loss < THRESHOLDS.excellent) return 'excellent';
  if (loss < THRESHOLDS.good) return 'good';
  if (loss < THRESHOLDS.inaccuracy) return 'inaccuracy';
  if (loss < THRESHOLDS.mistake) return 'mistake';
  return 'blunder';
}

/** A capture on the square where the opponent has just captured. */
function isRecapture(previousMove, move) {
  return Boolean(previousMove?.captured && move.captured && previousMove.to === move.to);
}

/**
 * The score of a finished position from the side to move's view: mated, or a draw.
 * @param {Chess} chess  the position after the last move, with the game's history
 */
export function terminalEval(chess) {
  if (chess.isCheckmate()) return { type: 'mate', value: -1 };
  return { type: 'cp', value: 0 };
}

/**
 * Grades every move of a game.
 *
 * @param {Object} input
 * @param {string} input.startFen
 * @param {import('./chess.js').Move[]} input.moves     the game's moves
 * @param {Array<{score: {type: 'cp'|'mate', value: number}, best?: string|null,
 *                second?: {type: 'cp'|'mate', value: number}|null}>} input.evals
 *        one per position (moves.length + 1 entries): the engine's score of that position from
 *        the side to move's view, its best move, and for positions where the best move was
 *        played, the score of the best other move (null when there is no other legal move)
 * @returns {{plies: Array<{label: string, loss: number, accuracy: number, best: string|null,
 *            bestSan: string|null, color: 'w'|'b'}>,
 *           players: {w: PlayerSummary, b: PlayerSummary}}}
 *   PlayerSummary: { precision: number|null, counts: Object<string, number> }
 */
export function classifyGame({ startFen, moves, evals }) {
  const book = bookPlies(startFen, moves);
  const plies = [];
  const whiteWins = evals.map((entry, ply) => {
    const pct = winPercent(scoreToCp(entry.score));
    const whiteToMove = ply < moves.length ? moves[ply].color === 'w' : moves[ply - 1]?.color === 'b';
    return whiteToMove ? pct : 100 - pct;
  });

  for (let ply = 0; ply < moves.length; ply++) {
    const move = moves[ply];
    const before = evals[ply];
    const after = evals[ply + 1];
    const chanceBefore = expectedPoints(before.score);
    const chanceAfter = 1 - expectedPoints(after.score);
    const isEngineBest = Boolean(before.best) && before.best === move.uci;
    // The best move cannot lose anything; differences there are just two searches disagreeing.
    const loss = isEngineBest ? 0 : Math.max(0, chanceBefore - chanceAfter);
    const accuracy = moveAccuracy(100 * chanceBefore, 100 * (chanceBefore - loss));

    let label = baseLabel(loss, isEngineBest);
    if (ply < book) {
      label = 'book';
    } else if (label === 'best' || label === 'excellent') {
      const sacrifice = sacrificedMaterial(move.before, move.uci);
      // In a position that is already won, only a sacrifice that forces mate is brilliant.
      const forcesMate = after.score?.type === 'mate' && after.score.value < 0;
      if (sacrifice >= SACRIFICE_MIN && chanceAfter >= 0.5 && (chanceBefore < 0.97 || forcesMate)) {
        label = 'brilliant';
      } else if (
        isEngineBest &&
        before.second &&
        chanceBefore - expectedPoints(before.second) >= GREAT_GAP &&
        expectedPoints(before.second) <= 0.5 &&
        chanceBefore >= 0.25 &&
        !isRecapture(moves[ply - 1], move) &&
        !move.san.endsWith('#')
      ) {
        label = 'great';
      }
    } else if (loss >= THRESHOLDS.inaccuracy && ply > 0) {
      const previous = plies[ply - 1];
      const opponentErred = previous && (previous.label === 'mistake' || previous.label === 'blunder');
      if (opponentErred && chanceBefore >= 0.6 && chanceAfter >= 0.35) label = 'miss';
    }

    plies.push({
      label,
      loss,
      accuracy,
      best: before.best ?? null,
      bestSan: before.best ? sanOf(move.before, before.best) : null,
      color: move.color,
    });
  }

  const weights = volatilityWeights(whiteWins);
  const players = {};
  for (const color of ['w', 'b']) {
    const counts = Object.fromEntries(LABELS.map((label) => [label, 0]));
    const accuracies = [];
    const own = [];
    plies.forEach((entry, ply) => {
      if (entry.color !== color) return;
      counts[entry.label]++;
      accuracies.push(entry.accuracy);
      own.push(weights[ply]);
    });
    players[color] = { precision: playerPrecision(accuracies, own), counts };
  }
  return { plies, players };
}

function sanOf(fen, uci) {
  try {
    return new Chess(fen).move(uci)?.san ?? null;
  } catch {
    return null;
  }
}
