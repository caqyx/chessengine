/**
 * opening-book.js - a small set of well-known opening lines, used by the game review to mark
 * moves as "Book". A move is a book move when the position it reaches lies on one of these
 * lines and every earlier move of the game was a book move too.
 *
 * Each line is a space-separated SAN sequence from the standard starting position. The list is
 * deliberately short (main lines of the common openings, about 6-10 moves deep): it only has
 * to stop the review from grading textbook opening moves against the engine.
 */

import { Chess, START_FEN } from './chess.js';

const LINES = [
  // 1. e4 e5
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3',
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6',
  'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4',
  'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8+ Kxd8',
  'e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 c3 O-O O-O d6',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6 dxc6 bxc6',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7',
  'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6',
  'e4 e5 Nf3 Nc6 Nc3 Nf6 d4 exd4 Nxd4 Bb4 Nxc6 bxc6 Bd3 d5',
  'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Nc6 O-O Be7',
  'e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O',
  'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5',
  'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7',
  // Sicilian
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 f3 Be7',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6 Bg5 e6 Qd2 Be7 O-O-O O-O',
  'e4 c5 Nf3 d6 Bb5+ Bd7 Bxd7+ Qxd7 O-O Nc6 c3 Nf6',
  'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5',
  'e4 c5 Nf3 Nc6 Bb5 g6 O-O Bg7 Re1 e5',
  'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6 Bd3 Nf6',
  'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6 O-O Qc7',
  'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6',
  'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6',
  'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3',
  // French, Caro-Kann, Scandinavian, Pirc, Alekhine
  'e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3+ bxc3 Ne7 Qg4',
  'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4',
  'e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6',
  'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6',
  'e4 e6 d4 d5 Nd2 c5 exd5 exd5 Ngf3 Nc6',
  'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3',
  'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Bd6',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7',
  'e4 c6 d4 d5 Nd2 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6+ Nxf6',
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3',
  'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6 c3 Nf6 Bf4',
  'e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3',
  'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5 Bc4 e6',
  'e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 a6',
  'e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6',
  'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O',
  'e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O',
  'e4 g6 d4 Bg7 Nc3 d6 Nf3 Nf6',
  'e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7',
  // 1. d4 d5
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6',
  'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7',
  'd4 d5 c4 e6 Nf3 Nf6 g3 Be7 Bg2 O-O O-O dxc4',
  'd4 d5 c4 e6 Nc3 Be7 Nf3 Nf6 Bf4 O-O e3 c5',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 h6 Bxf6 Qxf6',
  'd4 d5 c4 c6 Nc3 Nf6 e3 a6',
  'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6',
  'd4 d5 c4 dxc4 e4 e5 Nf3 exd4 Bxc4',
  'd4 d5 c4 Nc6 Nc3 dxc4 Nf3 Nf6',
  'd4 d5 Nf3 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nbd2 Bd6',
  'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3 Nc6 Nbd2 Bd6 O-O O-O',
  'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6',
  'd4 d5 Nf3 Nf6 c4 e6 Nc3 c6 Bg5',
  // 1. d4 Nf6
  'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O',
  'd4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3+ Qxc3 b6 Bg5',
  'd4 Nf6 c4 e6 Nc3 Bb4 Nf3 c5 g3 cxd4 Nxd4 O-O Bg2 d5',
  'd4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4+ Bd2 Be7 Bg2 c6',
  'd4 Nf6 c4 e6 Nf3 b6 a3 Bb7 Nc3 d5 cxd5 Nxd5',
  'd4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Qe7 g3 Nc6 Bg2',
  'd4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5 d5',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 h3 O-O Bg5',
  'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Be3',
  'd4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4 Qxc4 O-O e4',
  'd4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nc6 Nc3',
  'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6 e4 g6 Nf3 Bg7',
  'd4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 g6 Nc3 Bxa6',
  'd4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+',
  'd4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O Be2 d6 h3',
  'd4 Nf6 Nf3 e6 Bg5 c5 e3 h6 Bh4',
  'd4 Nf6 Bg5 Ne4 Bf4 c5 f3 Qa5+ c3 Nf6',
  'd4 Nf6 Nf3 d5 Bf4 c5 e3 Nc6 Nbd2 e6 c3 Bd6 Bg3',
  // Dutch and others after 1. d4
  'd4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6 Nc3',
  'd4 f5 c4 Nf6 g3 e6 Bg2 Be7 Nf3 O-O O-O d5',
  'd4 e6 c4 f5 g3 Nf6 Bg2 Be7',
  'd4 d6 Nf3 g6 c4 Bg7 Nc3 Nf6 e4 O-O',
  // English, Réti and other first moves
  'c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7',
  'c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 e4',
  'c4 e5 g3 Nf6 Bg2 d5 cxd5 Nxd5 Nc3 Nb6',
  'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 e6 O-O Nge7',
  'c4 c5 Nf3 Nf6 Nc3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nc7',
  'c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7',
  'c4 Nf6 Nc3 e5 Nf3 Nc6 g3 Bb4 Bg2 O-O O-O',
  'c4 Nf6 Nc3 c5 g3 d5 cxd5 Nxd5 Bg2 Nc7',
  'c4 Nf6 g3 e6 Bg2 d5 Nf3 Be7 O-O O-O',
  'c4 e6 Nc3 d5 d4 Nf6 Nf3 Be7',
  'c4 c6 e4 d5 exd5 cxd5 cxd5 Nf6',
  'c4 g6 Nc3 Bg7 g3 c5 Bg2 Nc6',
  'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7',
  'Nf3 d5 c4 d4 e3 Nc6 exd4 Nxd4',
  'Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3 c5',
  'Nf3 d5 c4 c6 b3 Nf6 g3 Bf5 Bg2 e6 O-O',
  'Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6 d4 O-O',
  'Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O d3 d6',
  'Nf3 c5 c4 Nc6 Nc3 e5 g3 g6 Bg2 Bg7',
  'g3 d5 Bg2 Nf6 Nf3 c6 O-O Bg4',
  'g3 e5 Bg2 d5 d3 Nf6 Nf3 Nc6',
  'b3 e5 Bb2 Nc6 e3 d5 Bb5 Bd6',
  'b3 d5 Bb2 Nf6 e3 Bf5 Nf3 e6',
  'f4 d5 Nf3 Nf6 e3 g6 Be2 Bg7 O-O O-O',
  'e4 e5 Bc4 Nf6 d3 c6 Nf3 d5 Bb3',
  'e4 e5 d4 exd4 Qxd4 Nc6 Qe3 Nf6 Nc3 Bb4 Bd2 O-O O-O-O Re8',
];

/** The part of a FEN that identifies a position: placement, side to move, castling, en passant. */
export function positionId(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}

let bookPositions = null;

/** Every position reached on a book line (built once, on first use). */
function positions() {
  if (bookPositions) return bookPositions;
  bookPositions = new Set();
  for (const line of LINES) {
    const chess = new Chess();
    for (const san of line.split(' ')) {
      const move = chess.move(san);
      if (!move) break;
      bookPositions.add(positionId(move.after));
    }
  }
  return bookPositions;
}

/** True when the position (a FEN) lies on one of the book lines. */
export function isBookPosition(fen) {
  return positions().has(positionId(fen));
}

/**
 * How many plies from the start of a game are book moves: the moves up to the first one that
 * leaves the book. Only games from the standard starting position have book moves.
 * @param {string} startFen
 * @param {{after: string}[]} moves  the game's moves (chess.js move objects)
 */
export function bookPlies(startFen, moves) {
  if (positionId(startFen) !== positionId(START_FEN)) return 0;
  let plies = 0;
  while (plies < moves.length && isBookPosition(moves[plies].after)) plies++;
  return plies;
}

/** For tests: every line, so a test can check that each one is legal. */
export const BOOK_LINES = LINES;
