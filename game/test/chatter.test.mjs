// Engine chat test suite. Run with:  node game/test/chatter.test.mjs

import assert from 'node:assert/strict';
import { Chess, START_FEN } from '../js/chess.js';
import { LINES, MAX_LINE_LENGTH, createChatter, endEvent, replyEvent, swingEvent } from '../js/chatter.js';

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

/** The event after playing SAN moves; the engine made the last one. */
function eventAfter(sans, startFen = START_FEN) {
  const chess = new Chess(startFen);
  const moves = sans.split(' ').map((san) => {
    const move = chess.move(san);
    assert.ok(move, `illegal move ${san}`);
    return move;
  });
  return replyEvent({ startFen, moves });
}

test('every line fits the bubble and no event repeats a line', () => {
  for (const [event, lines] of Object.entries(LINES)) {
    assert.ok(lines.length >= 2, event);
    assert.equal(new Set(lines).size, lines.length, event);
    for (const line of lines) assert.ok(line.length <= MAX_LINE_LENGTH, `${line} (${line.length})`);
  }
});

test('an even trade is not a won piece, for either side', () => {
  assert.equal(eventAfter('e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6'), 'quiet');
  // the engine starts the trade, the person takes back
  assert.equal(eventAfter('e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nxd4'), 'quiet');
  assert.equal(eventAfter('e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nxd4 Qxd4 d6'), 'quiet');
  assert.equal(eventAfter('e4 e5 d4 exd4 Qxd4 Qf6 Qxf6 Nxf6'), 'quiet');
});

test('a piece or a queen that is really won gets a line', () => {
  assert.equal(eventAfter('e4 e5 Nf3 d6 Ng5 Qxg5'), 'engineWinsPiece');
  assert.equal(eventAfter('e4 e5 Qh5 Nf6 a3 Nxh5'), 'engineWinsQueen');
  assert.equal(eventAfter('e4 Nf6 a3 Ng4 Qxg4 e6'), 'humanWinsPiece');
  assert.equal(eventAfter('e4 e5 Nf3 Qg5 Nxg5 a6'), 'humanWinsQueen');
});

test('a piece the engine leaves hanging is not given away before it is taken', () => {
  assert.equal(eventAfter('e4 e5 Nf3 Qg5'), 'quiet');
  assert.equal(eventAfter('e4 d5 Nf3 e5 exd5 Qg5'), 'quiet');
});

test('checks, castling, promotion and book openings', () => {
  assert.equal(eventAfter('e4 e5 d4 Bb4+'), 'engineChecks');
  assert.equal(eventAfter('e4 d6 Bb5+ c6'), 'humanChecks');
  assert.equal(eventAfter('e4 e5 Nf3 Nc6 Bc4 Bc5 O-O a6'), 'humanCastles');
  assert.equal(eventAfter('Kd1 h1=Q+', '4k3/8/8/8/8/8/7p/4K3 w - - 0 1'), 'enginePromotes');
  assert.equal(eventAfter('a8=Q+ Kf7', '4k3/P7/8/8/8/8/8/4K3 w - - 0 1'), 'humanPromotes');
  assert.equal(eventAfter('e4 e5 Nf3 Nc6 Bb5 a6'), 'opening');
});

test('the engine moving first has nothing to say yet', () => {
  assert.equal(eventAfter('e4'), 'quiet');
});

test('a swing is blamed on the side that went wrong', () => {
  const even = { white: 300, draw: 400, black: 300 };
  const lost = { white: 50, draw: 150, black: 800 };
  assert.equal(swingEvent(even, lost, 'w'), 'humanSlips');
  assert.equal(swingEvent(even, lost, 'b'), 'engineSlips');
  assert.equal(swingEvent(even, { white: 250, draw: 400, black: 350 }, 'w'), null);
});

test('the end of the game', () => {
  assert.equal(endEvent({ reason: 'checkmate', winner: 'w' }, 'w'), 'humanMates');
  assert.equal(endEvent({ reason: 'checkmate', winner: 'w' }, 'b'), 'engineMates');
  assert.equal(endEvent({ reason: 'timeout', winner: 'b' }, 'b'), 'engineFlags');
  assert.equal(endEvent({ reason: 'timeout', winner: 'b' }, 'w'), 'humanFlags');
  assert.equal(endEvent({ reason: 'timeout', winner: null }, 'w'), 'draw');
  assert.equal(endEvent({ reason: 'resignation', winner: 'b' }, 'w'), 'humanResigns');
  assert.equal(endEvent({ reason: 'stalemate', winner: null }, 'w'), 'draw');
});

test('the chatter keeps its distance and uses every line before repeating one', () => {
  const chatter = createChatter();
  assert.ok(chatter.line('greeting', 0));
  assert.equal(chatter.line('engineChecks', 4), null);
  assert.ok(chatter.line('engineChecks', 6));
  assert.equal(chatter.line('quiet', 20), null);
  assert.ok(chatter.line('humanWinsQueen', 8), 'a lost queen is always worth a line');
  assert.ok(chatter.line('quiet', 24));
  assert.ok(chatter.line('opening', 40));
  assert.equal(chatter.line('opening', 60), null);
  const fresh = createChatter();
  const heard = LINES.takeback.map(() => fresh.line('takeback', 2));
  assert.deepEqual(heard.sort(), LINES.takeback.slice().sort());
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
