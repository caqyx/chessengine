/**
 * review-view.js - the game review panel: start button and time per move, progress while the
 * engine works, and the result (each player's precision, how many moves got each grade, and
 * a line about the move on the board). Pure rendering: it shows the model it is given.
 */

import { LABELS, LABEL_INFO } from './review.js';

function byId(id) {
  return document.getElementById(id);
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function formatSeconds(ms) {
  return `${ms / 1000} s`;
}

/** A small round badge with the grade's symbol, as in the move list. */
export function labelBadge(label, extraClass = '') {
  const info = LABEL_INFO[label];
  const badge = document.createElement('span');
  badge.className = `review-badge tag-${label}${extraClass ? ` ${extraClass}` : ''}`;
  badge.textContent = info.symbol;
  badge.title = info.name;
  badge.setAttribute('aria-label', info.name);
  return badge;
}

/**
 * @param {{onStart: () => void, onCancel: () => void, onTime: (ms: number) => void}} handlers
 */
export function createReviewView({ onStart, onCancel, onTime }) {
  const root = byId('review');
  const startButton = byId('btn-review');
  const timeSelect = byId('select-review-time');
  const progress = byId('review-progress');
  const progressFill = byId('review-progress-fill');
  const progressText = byId('review-progress-text');
  const result = byId('review-result');
  const precision = { w: byId('review-precision-w'), b: byId('review-precision-b') };
  const names = { w: byId('review-name-w'), b: byId('review-name-b') };
  const counts = byId('review-counts');
  const comment = byId('review-comment');
  let builtTimes = null;
  let builtCounts = null;

  startButton.addEventListener('click', () => onStart());
  byId('btn-review-cancel').addEventListener('click', () => onCancel());
  timeSelect.addEventListener('change', () => onTime(Number(timeSelect.value)));

  function renderTimes(times, selected) {
    const signature = times.join(',');
    if (signature !== builtTimes) {
      timeSelect.replaceChildren(
        ...times.map((ms) => {
          const option = document.createElement('option');
          option.value = String(ms);
          option.textContent = formatSeconds(ms);
          return option;
        }),
      );
      builtTimes = signature;
    }
    timeSelect.value = String(selected);
  }

  /** One row per grade that either player received, best grades first. */
  function renderCounts(players) {
    const shown = LABELS.filter((label) => players.w.counts[label] + players.b.counts[label] > 0);
    const signature = shown.map((label) => `${label}:${players.w.counts[label]}:${players.b.counts[label]}`).join('|');
    if (signature === builtCounts) return;
    builtCounts = signature;
    counts.replaceChildren(
      ...shown.map((label) => {
        const row = document.createElement('tr');
        const white = document.createElement('td');
        const name = document.createElement('th');
        const black = document.createElement('td');
        white.className = 'review-count';
        black.className = 'review-count';
        name.scope = 'row';
        white.textContent = String(players.w.counts[label]);
        black.textContent = String(players.b.counts[label]);
        name.append(labelBadge(label), document.createTextNode(LABEL_INFO[label].name));
        row.append(white, name, black);
        return row;
      }),
    );
  }

  function renderComment(model) {
    comment.hidden = !model;
    if (!model) return;
    const signature = `${model.label}|${model.text}`;
    if (comment.dataset.rendered === signature) return;
    comment.dataset.rendered = signature;
    comment.replaceChildren(labelBadge(model.label), document.createTextNode(model.text));
  }

  return {
    /**
     * @param {object} model
     *   visible, status: 'idle'|'running'|'done', times: number[], movetimeMs,
     *   progress: { done, total }, players: { w, b } each { name, precision, counts } | null,
     *   comment: { label, text } | null
     */
    render(model) {
      root.hidden = !model.visible;
      if (!model.visible) return;
      const running = model.status === 'running';
      renderTimes(model.times, model.movetimeMs);
      startButton.disabled = running;
      timeSelect.disabled = running;
      setText(startButton, model.status === 'done' ? 'Review again' : 'Review game');
      progress.hidden = !running;
      if (running) {
        const share = model.progress.total ? model.progress.done / model.progress.total : 0;
        progressFill.style.setProperty('--share', `${(share * 100).toFixed(1)}%`);
        setText(progressText, `Reviewing the game: ${Math.round(share * 100)}%`);
      }
      result.hidden = !model.players;
      if (!model.players) return;
      for (const color of ['w', 'b']) {
        const player = model.players[color];
        setText(names[color], player.name);
        setText(precision[color], player.precision === null ? '–' : player.precision.toFixed(1));
      }
      renderCounts(model.players);
      renderComment(model.comment);
    },
  };
}
