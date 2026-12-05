// Game review test suite. Run with:  node game/test/review.test.mjs

import assert from 'node:assert/strict';
import { Chess, START_FEN } from '../js/chess.js';
import { BOOK_LINES, bookPlies } from '../js/opening-book.js';
import {
  classifyGame,
  expectedPoints,
  moveAccuracy,
  sacrificedMaterial,
  staticExchange,
  winPercent,
} from '../js/review.js';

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

const cp = (value) => ({ type: 'cp', value });
const mate = (value) => ({ type: 'mate', value });

/** Plays SAN moves from the start (or `fen`) and returns the chess.js move objects. */
function play(sans, fen = START_FEN) {
  const chess = new Chess(fen);
  return sans.split(' ').map((san) => {
    const move = chess.move(san);
    assert.ok(move, `illegal move ${san}`);
    return move;
  });
}

// ---------------------------------------------------------------------------

test('every book line is legal', () => {
  for (const line of BOOK_LINES) {
    const chess = new Chess();
    for (const san of line.split(' ')) assert.ok(chess.move(san), `${san} in "${line}"`);
  }
});

test('book plies stop at the first move off the book', () => {
  assert.equal(bookPlies(START_FEN, play('e4 e5 Nf3 Nc6 Bb5 a6')), 6);
  assert.equal(bookPlies(START_FEN, play('e4 e5 Nf3 Nc6 Bb5 h5 Ba4')), 5);
  assert.equal(bookPlies(START_FEN, play('a4 e5')), 0);
});

test('book moves need the standard start position', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 3';
  assert.equal(bookPlies('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1', play('e4', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1')), 0);
  assert.equal(bookPlies(fen, play('e4', fen)), 1);   // move counters do not matter
});

test('win percent: 0 is 50, symmetric, mates saturate', () => {
  assert.equal(winPercent(0), 50);
  assert.ok(Math.abs(winPercent(300) + winPercent(-300) - 100) < 1e-9);
  assert.ok(expectedPoints(mate(3)) > 0.999);
  assert.ok(expectedPoints(mate(-3)) < 0.001);
});

test('move accuracy: no loss is 100, a big loss is near 0', () => {
  assert.equal(moveAccuracy(60, 60), 100);
  assert.ok(moveAccuracy(60, 55) < 90);
  assert.ok(moveAccuracy(90, 10) < 5);
});

test('static exchange: hanging piece, defended piece, pinned attacker', () => {
  // White to move, black knight on d5 hangs to the e4 pawn.
  assert.equal(staticExchange(new Chess('4k3/8/8/3n4/4P3/8/8/4K3 w - - 0 1'), 'd5'), 3);
  // Rook takes a pawn defended by a pawn: not worth it.
  assert.equal(staticExchange(new Chess('4k3/8/2p5/3p4/8/8/8/3RK3 w - - 0 1'), 'd5'), 0);
  // The knight on e4 is pinned to the king by the bishop: it cannot take on d6... (c5 capture).
  assert.equal(staticExchange(new Chess('4k3/8/3r4/8/4N3/8/6b1/7K w - - 0 1'), 'd6'), 0);
});

test('sacrifice: Bxf7+ gives up a bishop for a pawn', () => {
  const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  assert.equal(sacrificedMaterial(fen, 'c4f7'), 2);
  assert.equal(sacrificedMaterial(fen, 'e1g1'), 0);
});

test('sacrifice: an even trade is not a sacrifice', () => {
  const fen = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3';
  // Bb5 attacks nothing and is not attacked; Nd5 Nxd5 exd5 is a knight trade.
  assert.equal(sacrificedMaterial(fen, 'c3d5'), 0);
});

test('grades follow the loss thresholds', () => {
  const moves = play('e4 a5 d4 h5 Nf3 g5');
  // Positions 0..6, scores from the side to move's view.
  const evals = [
    { score: cp(30), best: 'e2e4' },
    { score: cp(-30), best: 'e7e5' },    // a5: about 8 % lost
    { score: cp(120), best: 'b1c3' },    // d4 instead of Nc3: about 1 % lost
    { score: cp(-110), best: 'd7d5' },   // h5: about 15 % lost
    { score: cp(300), best: 'g1f3' },
    { score: cp(-300), best: 'e7e6' },   // g5: more than 20 % lost
    { score: cp(900), best: 'c1g5' },
  ];
  const { plies } = classifyGame({ startFen: START_FEN, moves, evals });
  assert.deepEqual(
    plies.map((entry) => entry.label),
    ['book', 'inaccuracy', 'excellent', 'mistake', 'best', 'blunder'],
  );
});

test('great: the only good move', () => {
  // Black to move must defend; synthetic evals say every other move loses heavily.
  const fen = '6k1/5ppp/8/8/8/8/r4PPP/1R4K1 b - - 0 1';
  const moves = play('Ra8', fen);
  const evals = [
    { score: cp(0), best: 'a2a8', second: cp(-600) },
    { score: cp(0), best: 'g2g3' },
  ];
  const { plies } = classifyGame({ startFen: fen, moves, evals });
  assert.equal(plies[0].label, 'great');
});

test('brilliant: a sound piece sacrifice', () => {
  const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  const moves = play('Bxf7+', fen);
  const evals = [
    { score: cp(60), best: 'c4f7' },
    { score: cp(-60), best: 'e8f7' },
  ];
  assert.equal(classifyGame({ startFen: fen, moves, evals }).plies[0].label, 'brilliant');
  // The same sacrifice in a lost position for the mover is not brilliant.
  const losing = [
    { score: cp(-300), best: 'c4f7' },
    { score: cp(300), best: 'e8f7' },
  ];
  assert.equal(classifyGame({ startFen: fen, moves, evals: losing }).plies[0].label, 'best');
  // Already completely winning: brilliant only when the sacrifice forces mate.
  const won = [
    { score: cp(1500), best: 'c4f7' },
    { score: cp(-1500), best: 'e8f7' },
  ];
  assert.equal(classifyGame({ startFen: fen, moves, evals: won }).plies[0].label, 'best');
  const mating = [
    { score: mate(3), best: 'c4f7' },
    { score: mate(-2), best: 'e8f7' },
  ];
  assert.equal(classifyGame({ startFen: fen, moves, evals: mating }).plies[0].label, 'brilliant');
});

test('miss: not punishing a blunder', () => {
  const moves = play('a3 h6 a4 h5');
  const evals = [
    { score: cp(0), best: 'e2e4' },
    { score: cp(-20), best: 'e7e5' },
    { score: cp(400), best: 'e2e4' },    // Black's h6 was a blunder (synthetic)
    { score: cp(-150), best: 'e7e5' },   // White's a4 let most of it go
    { score: cp(150), best: 'e2e4' },
  ];
  const { plies } = classifyGame({ startFen: START_FEN, moves, evals });
  assert.equal(plies[1].label, 'blunder');
  assert.equal(plies[2].label, 'miss');
});

test('precision: perfect play scores 100, errors lower it', () => {
  const moves = play('a3 a6 b3 b6');
  const flat = moves.map(() => ({ score: cp(0), best: null })).concat([{ score: cp(0), best: null }]);
  moves.forEach((move, index) => {
    flat[index].best = move.uci;
  });
  const perfect = classifyGame({ startFen: START_FEN, moves, evals: flat });
  assert.equal(Math.round(perfect.players.w.precision), 100);
  assert.equal(Math.round(perfect.players.b.precision), 100);
  const worse = flat.map((entry) => ({ ...entry }));
  worse[1] = { score: cp(0), best: 'e7e5' };
  worse[2] = { score: cp(300), best: 'e2e4' };
  worse[3] = { score: cp(-300), best: 'e7e5' };
  const graded = classifyGame({ startFen: START_FEN, moves, evals: worse });
  assert.ok(graded.players.b.precision < 80, `black precision ${graded.players.b.precision}`);
  assert.equal(graded.players.b.counts.blunder + graded.players.b.counts.mistake, 1);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
