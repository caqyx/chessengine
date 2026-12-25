/**
 * storage.js - localStorage access that never throws.
 *
 * Storage can be missing, full or blocked (private mode, embedded views). Every call is
 * wrapped, and a failure simply means "nothing saved".
 */

const GAME_KEY = 'chess.game.v1';
const SETTINGS_KEY = 'chess.settings.v1';
const REVIEW_KEY = 'chess.review.v1';
const PUZZLES_KEY = 'chess.puzzles.v1';

export const DEFAULT_SETTINGS = {
  /** 'auto' follows the system; 'light' and 'dark' are explicit choices. */
  theme: 'auto',
  flipped: false,
  showLegalMoves: true,
  /** The win-chance indicator under the status line. */
  winChance: true,
  /** Lines the engine says during a game (chatter.js). */
  chat: true,
  /** Sound effects for moves, captures, checks, game start and end, low time. */
  sound: true,
  /** Options last used in the New game dialog. */
  newGame: null,
  /** Game review: engine time per position, in ms. */
  reviewMs: 3000,
};

/** Choices for the game review's time per position. */
export const REVIEW_TIMES_MS = [1000, 3000, 5000, 10000];

function readJson(key) {
  try {
    const text = window.localStorage.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadSettings() {
  const saved = readJson(SETTINGS_KEY);
  const settings = { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
  if (!['auto', 'light', 'dark'].includes(settings.theme)) settings.theme = 'auto';
  settings.flipped = settings.flipped === true;
  settings.showLegalMoves = settings.showLegalMoves !== false;
  settings.winChance = settings.winChance !== false;
  settings.chat = settings.chat !== false;
  settings.sound = settings.sound !== false;
  if (!REVIEW_TIMES_MS.includes(settings.reviewMs)) settings.reviewMs = DEFAULT_SETTINGS.reviewMs;
  return settings;
}

export function saveSettings(settings) {
  return writeJson(SETTINGS_KEY, settings);
}

/** @returns {object|null} whatever saveGame() stored last */
export function loadSavedGame() {
  return readJson(GAME_KEY);
}

export function saveGame(data) {
  return writeJson(GAME_KEY, data);
}

/** @returns {object|null} the last finished game review ({ signature, movetimeMs, result }) */
export function loadSavedReview() {
  return readJson(REVIEW_KEY);
}

export function saveReview(data) {
  return writeJson(REVIEW_KEY, data);
}

/** @returns {object|null} the puzzle trainer's progress (see puzzles.js) */
export function loadPuzzleProgress() {
  return readJson(PUZZLES_KEY);
}

export function savePuzzleProgress(progress) {
  return writeJson(PUZZLES_KEY, progress);
}
