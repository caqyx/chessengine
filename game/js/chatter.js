/**
 * chatter.js - what the engine says during a game: preset lines and the rules for when one fits.
 *
 * Nothing here talks to the engine, the DOM or a timer. The controller asks what happened
 * (replyEvent after each engine move, swingEvent when new win chances are in, endEvent when the
 * game is over) and passes the answer to a chatter, which picks a line or decides to stay quiet.
 *
 * No line may help the person: replyEvent only talks about what has already happened on the
 * board, so a piece that is hanging but not yet taken is never mentioned. swingEvent does say
 * that a move was bad, so the controller only asks for it while the win-chance bar, which shows
 * the same thing, is switched on.
 */

import { Chess } from './chess.js';
import { bookPlies } from './opening-book.js';
import { staticExchange } from './review.js';
import { materialSummary } from './state.js';

/** Lines per event. Keep them within MAX_LINE_LENGTH: the bubble has two short rows on a phone. */
export const LINES = {
  greeting: [
    'Good luck. You will want some.',
    'Hello. Shall we?',
    'Pieces are set. Your nerves too?',
    'A fresh board. I like those.',
    'Ready when you are.',
  ],
  opening: [
    'Ah, theory. We both did our homework.',
    'I know this opening well.',
    'A classic. Let us see who leaves first.',
    'Many games have started like this one.',
  ],
  engineCastles: ['My king prefers a quiet corner.', 'Safety first.', 'King tucked in. Now we can talk.'],
  humanCastles: ['Sensible. I will come and visit.', 'A nice shelter. For now.', 'Hiding already?'],
  engineChecks: ['Check.', 'Check. Mind your king.', 'Knock, knock. Check.', 'Your king looks restless.'],
  humanChecks: ['A check. How bold.', 'My king needed the exercise.', 'You have my attention.', 'Noted. I am still here.'],
  engineWinsPiece: [
    'I will take that, thank you.',
    'That one was free, I assume?',
    'One more for my side of the table.',
    'You will miss that piece.',
  ],
  engineWinsQueen: ['Your queen. How generous.', 'A queen! You should not have.', 'Long live the queen. Mine, that is.'],
  humanWinsPiece: ['Ouch. I was using that.', 'Well spotted.', 'Fine. I have others.', 'That was not in my plan.'],
  humanWinsQueen: ['My queen! That hurts.', 'I will need a moment. My queen...', 'Well played. I liked that queen.'],
  enginePromotes: ['Small steps, big crown.', 'A pawn with ambition.', 'And that is why pawns matter.'],
  humanPromotes: ['A new queen? I let that happen.', 'That pawn went far. Respect.', 'That pawn ran too far too fast.'],
  humanSlips: ['Are you sure about that?', 'Interesting choice.', 'I was hoping you would play that.', 'Thank you. That helps me.'],
  engineSlips: ['Hmm. I may regret that.', 'That looked better in my head.', 'Forget you saw that move.', 'Not my finest idea.'],
  quiet: [
    'I enjoy a slow, tense game.',
    'Still thinking? So am I.',
    'The board is getting interesting.',
    'Nobody blinks. Good.',
    'Take your time. I like the view.',
  ],
  takeback: ['Second thoughts? Go on.', 'I saw nothing.', 'History, rewritten.', 'Very well. Try again.'],
  engineMates: ['Checkmate. Good game!', 'And that is mate. Another one?', 'Mate. You made me work for it.'],
  humanMates: ['Checkmate. Well played!', 'You got me. Rematch?', 'Mated. I will remember this.'],
  humanResigns: ['Good game. Another one?', 'Accepted. Well fought.', 'A graceful exit. Again?'],
  humanFlags: ['The clock was on my side.', 'Time flies. Good game.'],
  engineFlags: ['Out of time. I think too much.', 'Beaten by the clock. Well played.'],
  draw: ['A draw. We can both live with that.', 'Half a point each. Fair.', 'Nobody wins. Again?'],
};

export const MAX_LINE_LENGTH = 42;

/** Events that are always worth a line; the others wait until the last line is some moves old. */
const ALWAYS = new Set([
  'greeting',
  'engineWinsQueen',
  'humanWinsQueen',
  'enginePromotes',
  'humanPromotes',
  'takeback',
  'engineMates',
  'humanMates',
  'humanResigns',
  'humanFlags',
  'engineFlags',
  'draw',
]);
const ONCE = new Set(['opening']);
/** Plies since the last line before an ordinary event, or a line about nothing, may speak. */
const GAP_PLIES = 6;
const QUIET_GAP_PLIES = 16;

/** The opening remark comes once both sides have shown that they follow a known line. */
const OPENING_PLIES = 6;
const PIECE = 3;
const QUEEN = 8;
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
/** A change of this much in expected points (0..1) between two turns of the person is a slip. */
const SWING = 0.2;

function materialFor(color, chess) {
  const { lead } = materialSummary(chess.board());
  return color === 'w' ? lead : -lead;
}

/**
 * The engine's material before the person's move. If the engine had just captured something that
 * can be taken back, the exchange is still open, so that capture does not count as won yet.
 */
function materialBefore(color, fen, previous) {
  const chess = new Chess(fen);
  const open = previous?.captured ? Math.min(VALUES[previous.captured], staticExchange(chess, previous.to)) : 0;
  return materialFor(color, chess) - open;
}

/** Who came out of the last two moves a piece ahead, if anyone. */
function materialEvent(engineColor, previous, humanMove, engineMove) {
  if (!humanMove.captured && !engineMove.captured) return null;
  const before = materialBefore(engineColor, humanMove.before, previous);
  const chess = new Chess(engineMove.after);
  const now = materialFor(engineColor, chess);
  if (humanMove.captured && now - before <= -PIECE) return now - before <= -QUEEN ? 'humanWinsQueen' : 'humanWinsPiece';
  // Only a capture that stands counts: what the person can win back right away is taken off.
  const kept = engineMove.captured ? now - staticExchange(chess, engineMove.to) - before : 0;
  if (kept >= PIECE) return kept >= QUEEN ? 'engineWinsQueen' : 'engineWinsPiece';
  return null;
}

const castles = (move) => /[kq]/.test(move.flags);

/**
 * The most notable thing about the engine's latest move and the person's move before it.
 * @param {{startFen: string, moves: import('./chess.js').Move[]}} game  the engine moved last
 * @returns {string} a key of LINES; 'quiet' when nothing stands out
 */
export function replyEvent({ startFen, moves }) {
  const engineMove = moves[moves.length - 1];
  const humanMove = moves[moves.length - 2];
  if (!engineMove || !humanMove) return 'quiet';
  if (engineMove.promotion) return 'enginePromotes';
  if (humanMove.promotion) return 'humanPromotes';
  const material = materialEvent(engineMove.color, moves[moves.length - 3], humanMove, engineMove);
  if (material) return material;
  if (engineMove.san.endsWith('+')) return 'engineChecks';
  if (humanMove.san.endsWith('+')) return 'humanChecks';
  if (castles(engineMove)) return 'engineCastles';
  if (castles(humanMove)) return 'humanCastles';
  const inOpening = moves.length >= OPENING_PLIES && moves.length <= OPENING_PLIES + 1;
  if (inOpening && bookPlies(startFen, moves) === moves.length) return 'opening';
  return 'quiet';
}

/**
 * Compares the win chances on two successive turns of the person. Their own move cannot raise
 * their chances and the engine's reply cannot lower them (both only by going wrong), so a big
 * drop is the person's mistake and a big rise is the engine's.
 * @param {{white: number, draw: number, black: number}} before
 * @param {{white: number, draw: number, black: number}} after
 * @param {'w'|'b'} humanColor
 * @returns {'humanSlips'|'engineSlips'|null}
 */
export function swingEvent(before, after, humanColor) {
  const points = ({ white, draw, black }) => ((humanColor === 'w' ? white : black) + draw / 2) / (white + draw + black);
  const change = points(after) - points(before);
  if (change <= -SWING) return 'humanSlips';
  return change >= SWING ? 'engineSlips' : null;
}

/**
 * @param {{reason: string, winner: 'w'|'b'|null}} over  outcome() of a finished game
 * @param {'w'|'b'} humanColor
 */
export function endEvent(over, humanColor) {
  if (!over.winner) return 'draw';
  const humanWon = over.winner === humanColor;
  if (over.reason === 'timeout') return humanWon ? 'engineFlags' : 'humanFlags';
  if (over.reason === 'resignation') return 'humanResigns';
  return humanWon ? 'humanMates' : 'engineMates';
}

/** Picks lines: no line comes back before the others of its event were used, and not too often. */
export function createChatter({ random = Math.random } = {}) {
  /** Lines not used yet, per event. */
  const unused = {};
  let lastPly = 0;
  let said = new Set();

  function draw(event) {
    if (!unused[event]?.length) unused[event] = LINES[event].slice();
    const index = Math.floor(random() * unused[event].length);
    return unused[event].splice(index, 1)[0];
  }

  function isDue(event, ply) {
    if (ALWAYS.has(event)) return true;
    if (ONCE.has(event) && said.has(event)) return false;
    return ply - lastPly >= (event === 'quiet' ? QUIET_GAP_PLIES : GAP_PLIES);
  }

  return {
    /** A line for `event` after `ply` moves, or null to stay quiet. */
    line(event, ply) {
      if (!isDue(event, ply)) return null;
      lastPly = ply;
      said.add(event);
      return draw(event);
    },

    /** A new game (or a loaded one) starts at `ply`. */
    reset(ply = 0) {
      lastPly = ply;
      said = new Set();
    },
  };
}
