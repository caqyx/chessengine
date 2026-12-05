/**
 * review-runner.js - searches every position of a game for the game review.
 *
 * For each position, from the first to the last: one full-strength search for its score and
 * best move. Where the game's move is that best move, a second, shorter search over all the
 * other moves (`searchmoves`) tells how much worse the next best move is, which is what makes
 * a move "Great" (the only good move). The final position, if the game ended on the board, is
 * scored by the rules instead of the engine.
 *
 * The results go to classifyGame() in review.js.
 */

import { Chess } from './chess.js';
import { terminalEval } from './review.js';

/** Full strength: the review grades against the engine's best play. */
const REVIEW_LEVEL = 10;
/** The search for the second-best move gets this share of the time. */
const SECOND_SHARE = 0.5;

/**
 * The score of a search: the deepest info line with an exact score, else the deepest one.
 * @param {import('./engine-client.js').EngineInfo[]} infos
 */
function finalScore(infos) {
  const scored = infos.filter((info) => info.score);
  const exact = scored.filter((info) => !info.score.bound);
  const pick = (exact.length ? exact : scored).at(-1);
  return pick ? { type: pick.score.type, value: pick.score.value } : null;
}

async function searchScore(engine, request) {
  const infos = [];
  const result = await engine.search(request, (info) => infos.push(info));
  if (!result) return null;
  return { score: finalScore(infos) ?? { type: 'cp', value: 0 }, best: result.bestmove };
}

/**
 * @param {Object} options
 * @param {import('./engine-client.js').EngineClient} options.engine  a worker of its own
 * @param {string} options.startFen
 * @param {import('./chess.js').Move[]} options.moves
 * @param {import('./chess.js').Chess} options.finalChess  the game's live position, with history
 * @param {number} options.movetimeMs  time per position
 * @param {(done: number, total: number) => void} [options.onProgress]
 * @returns {Promise<Array|null>} one entry per position for classifyGame(), or null when the
 *          review was cancelled (the engine search was cancelled or superseded)
 */
export async function runReview({ engine, startFen, moves, finalChess, movetimeMs, onProgress = () => {} }) {
  const uciMoves = moves.map((move) => move.uci);
  const total = moves.length + 1;
  const evals = [];
  for (let ply = 0; ply <= moves.length; ply++) {
    onProgress(ply, total);
    if (ply === moves.length && finalChess.isGameOver()) {
      evals.push({ score: terminalEval(finalChess), best: null, second: null });
      continue;
    }
    const request = { startFen, uciMoves: uciMoves.slice(0, ply), movetime: movetimeMs, level: REVIEW_LEVEL };
    const searched = await searchScore(engine, request);
    if (!searched) return null;
    const entry = { score: searched.score, best: searched.best, second: null };
    const played = moves[ply];
    if (played && played.uci === searched.best) {
      const others = legalUciMoves(played.before).filter((uci) => uci !== searched.best);
      if (others.length > 0) {
        const second = await searchScore(engine, {
          ...request,
          movetime: Math.max(100, Math.round(movetimeMs * SECOND_SHARE)),
          searchMoves: others,
        });
        if (!second) return null;
        entry.second = second.score;
      }
    }
    evals.push(entry);
  }
  onProgress(total, total);
  return evals;
}

/** Legal moves of a FEN in UCI notation. */
function legalUciMoves(fen) {
  return new Chess(fen).moves().map((move) => move.uci);
}
