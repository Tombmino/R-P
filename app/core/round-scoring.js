// Reusable engine for games scored round by round, where EVERY active
// side gets a number each round (not one side per turn, like
// core/running-total.js) and the lowest cumulative total wins.
//
// It is the third sibling of core/scorecard.js and core/running-total.js:
// same chrome, persistence and undo conventions, a third scoring shape.
//   scorecard      — fills a fixed grid of boxes once each (Yahtzee).
//   running-total  — one side's turn adds to only that side's total,
//                     first to a target wins (Farkle, Truco).
//   round-scoring  — every side's total changes together each round;
//                     one side "wins" the round (a bonus, possibly
//                     negative), everyone else logs a penalty; the game
//                     ends either after a fixed number of rounds or by
//                     elimination, and the LOWEST total wins (Rummikub,
//                     Chinchón).
//
// A round: tap the side that went out / closed the hand (🏆 — they get
// def.winnerBonus, which can be 0 or negative, not a typed value); tap
// every other active side to type their leftover/deadwood points; once
// all of that is staged, "Record round" commits it as one undo-able
// step and checks whether the game just ended.
//
// ---------------------------------------------------------------------
// Game definition
// ---------------------------------------------------------------------
// {
//   id, storageKey, titleKey,
//   strings: { es: {...}, en: {...} },     // merged over core/i18n COMMON
//   minSides: 2, maxSides: 6,
//   sideKind: 'player' | 'team',
//   defaultSideCount: 2,
//
//   // How the game ends — exactly one of:
//   //   { kind: 'fixedRounds', count: 4 }       Rummikub: play N rounds,
//   //                                            lowest total overall wins.
//   //   { kind: 'elimination', threshold: 100 } Chinchón: a side at or
//   //                                            past the threshold is
//   //                                            out; last one standing
//   //                                            wins (or, if everyone
//   //                                            crosses in the same
//   //                                            round, lowest of those).
//   endCondition: { kind: 'fixedRounds', count: 4 },
//
//   // What the round's winner logs instead of a typed value. 0 for
//   // Rummikub (going out earns nothing extra, it just avoids a
//   // penalty); a fixed bonus for Chinchón (closing the hand knocks
//   // points off your own total).
//   winnerBonus: 0,
//
//   // Typed entry for every OTHER active side's round value.
//   entry: { presets: [10, 20, 30, 40, 50], allowTyped: true, max: 150 }
// }
// ---------------------------------------------------------------------

import { loadJSON, saveJSON } from './storage.js';
import { showToast, escapeHtml, formatHistoryDate } from './ui.js';
import { mergeStrings, LANG_LABEL } from './i18n.js';
import { APP_VERSION } from './config.js';
import { mountRules, RULES_MODAL_HTML } from './rules.js';
import { SAVE_MODAL_HTML } from './ui.js';
import { rankPlayers, medalFor } from './standings.js';
import { defaultColorFor, isValidColor, firstFreeColor, colorSwatchesHtml, applyPlayerColor } from './colors.js';

const MAX_UNDO = 25;

export function mountRoundScoring(container, def) {
  const STRINGS = mergeStrings(def.strings);
  const STATE_KEY = `${def.storageKey}.state`;
  const HISTORY_KEY = `${def.storageKey}.history`;
  const UNDO_KEY = `${def.storageKey}.undo`;
  const MIN_SIDES = def.minSides || 2;
  const MAX_SIDES = def.maxSides || 6;
  const WINNER_BONUS = def.winnerBonus || 0;

  let state, history, undoStack;

  const t = () => STRINGS[state.lang] || STRINGS.es;

  // ---------- State ----------
  // A side's rounds are kept as a log, not just a total, so the sheet
  // can show what happened each round and undo can step back cleanly.

  function createSide(name, color) {
    return {
      id: 's_' + Math.random().toString(36).slice(2, 9),
      name,
      color: color || defaultColorFor(0),
      rounds: [],         // committed per-round deltas, in order
      eliminated: false
    };
  }

  function defaultState() {
    const dict = STRINGS.es;
    const count = def.defaultSideCount || MIN_SIDES;
    const prefix = dict[def.sideKind === 'team' ? 'defaultTeamPrefix' : 'defaultPlayerPrefix'];
    const sides = [];
    for (let i = 0; i < count; i++) {
      sides.push(createSide(`${prefix} ${i + 1}`, defaultColorFor(i)));
    }
    return {
      lang: 'es',
      dark: false,
      roundNumber: 1,
      pendingWinnerId: null,
      pendingValues: {},   // { [sideId]: number } staged for this round
      winnerIds: [],        // final winner(s); non-empty once the game ends
      sides
    };
  }

  function normaliseSide(s, index = 0) {
    return {
      id: (s && s.id) || 's_' + Math.random().toString(36).slice(2, 9),
      name: (s && typeof s.name === 'string' && s.name) || 'Jugador',
      color: (s && isValidColor(s.color)) ? s.color : defaultColorFor(index),
      rounds: Array.isArray(s && s.rounds) ? s.rounds.filter(x => typeof x === 'number') : [],
      eliminated: Boolean(s && s.eliminated)
    };
  }

  function loadState() {
    const parsed = loadJSON(STATE_KEY, null);
    if (!parsed || !Array.isArray(parsed.sides) || parsed.sides.length === 0) {
      return defaultState();
    }
    const sides = parsed.sides.map((x, i) => normaliseSide(x, i));
    const sideIds = new Set(sides.map(s => s.id));
    return {
      lang: parsed.lang === 'en' ? 'en' : 'es',
      dark: Boolean(parsed.dark),
      roundNumber: typeof parsed.roundNumber === 'number' ? parsed.roundNumber : 1,
      pendingWinnerId: sideIds.has(parsed.pendingWinnerId) ? parsed.pendingWinnerId : null,
      pendingValues: (parsed.pendingValues && typeof parsed.pendingValues === 'object') ? parsed.pendingValues : {},
      winnerIds: Array.isArray(parsed.winnerIds) ? parsed.winnerIds.filter(id => sideIds.has(id)) : [],
      sides
    };
  }

  const saveState = () => saveJSON(STATE_KEY, state);

  function loadHistory() {
    const parsed = loadJSON(HISTORY_KEY, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(e => (e.winners ? e : (e.winner ? { ...e, winners: [e.winner] } : e)));
  }

  const saveHistory = () => saveJSON(HISTORY_KEY, history);
  const saveUndoStack = () => saveJSON(UNDO_KEY, undoStack);

  function pushUndoSnapshot() {
    undoStack.push(JSON.stringify({
      roundNumber: state.roundNumber,
      pendingWinnerId: state.pendingWinnerId,
      pendingValues: state.pendingValues,
      winnerIds: state.winnerIds,
      sides: state.sides,
      history
    }));
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    saveUndoStack();
  }

  function performUndo() {
    if (undoStack.length === 0) return;
    const prev = JSON.parse(undoStack.pop());
    state.sides = prev.sides.map((x, i) => normaliseSide(x, i));
    state.roundNumber = prev.roundNumber ?? 1;
    state.pendingWinnerId = prev.pendingWinnerId ?? null;
    state.pendingValues = prev.pendingValues ?? {};
    state.winnerIds = Array.isArray(prev.winnerIds) ? prev.winnerIds : [];
    if (Array.isArray(prev.history)) { history = prev.history; saveHistory(); }
    saveState();
    saveUndoStack();
    render();
    showToast(t().toastUndone);
  }

  // ---------- Totals ----------

  const totalOf = (side) => side.rounds.reduce((a, x) => a + x, 0);
  const activeSides = () => state.sides.filter(s => !s.eliminated);
  const isGameOver = () => state.winnerIds.length > 0;

  function standings() {
    return rankPlayers(
      state.sides.map(s => ({ id: s.id, name: s.name, total: totalOf(s), eliminated: s.eliminated })),
      { lowestWins: true }
    );
  }

  // ---------- Round entry ----------

  function stageValue(sideId, n) {
    if (!Number.isFinite(n) || n < 0) return;
    if (n > def.entry.max) { showToast(t().maxScoreToast(def.entry.max)); return; }
    state.pendingValues = { ...state.pendingValues, [sideId]: n };
    saveState();
    render();
  }

  function toggleWinner(sideId) {
    state.pendingWinnerId = (state.pendingWinnerId === sideId) ? null : sideId;
    // A side marked the round's winner doesn't type a value.
    if (state.pendingWinnerId) {
      const { [state.pendingWinnerId]: _drop, ...rest } = state.pendingValues;
      state.pendingValues = rest;
    }
    saveState();
    render();
  }

  function canRecordRound() {
    if (isGameOver()) return false;
    const active = activeSides();
    if (!state.pendingWinnerId) return false;
    return active.every(s => s.id === state.pendingWinnerId || typeof state.pendingValues[s.id] === 'number');
  }

  // Elimination mode: mark anyone past the threshold as out, then see
  // who (if anyone) is left. Everyone crossing in the same round is the
  // edge case — nobody is "left", so the lowest of the newly-eliminated
  // sides wins instead.
  function evaluateElimination() {
    const threshold = def.endCondition.threshold;
    state.sides.forEach(s => {
      if (!s.eliminated && totalOf(s) >= threshold) s.eliminated = true;
    });
    const remaining = activeSides();
    if (remaining.length > 1) return;
    const pool = remaining.length === 1 ? remaining : state.sides;
    const lowest = Math.min(...pool.map(totalOf));
    state.winnerIds = pool.filter(s => totalOf(s) === lowest).map(s => s.id);
  }

  function evaluateFixedRounds() {
    if (state.roundNumber <= def.endCondition.count) return;
    const lowest = Math.min(...state.sides.map(totalOf));
    state.winnerIds = state.sides.filter(s => totalOf(s) === lowest).map(s => s.id);
  }

  function recordRound() {
    if (!canRecordRound()) return;
    pushUndoSnapshot();
    activeSides().forEach(s => {
      const delta = (s.id === state.pendingWinnerId) ? WINNER_BONUS : state.pendingValues[s.id];
      s.rounds.push(delta);
    });
    state.pendingWinnerId = null;
    state.pendingValues = {};
    state.roundNumber += 1;

    if (def.endCondition.kind === 'elimination') evaluateElimination();
    else evaluateFixedRounds();

    saveState();
    render();
    if (isGameOver()) {
      openLeaderboard();
    } else {
      showToast(t().toastRoundRecorded(state.roundNumber));
    }
  }

  // ---------- Template ----------

  const presetHtml = (def.entry.presets || []).map(v =>
    `<button type="button" class="preset-chip" data-add="${v}">${v}</button>`
  ).join('');

  const TEMPLATE = `
    <div id="installBanner" class="install-banner">
      <span id="lblInstallPrompt"></span>
      <button id="btnInstallApp" class="primary"></button>
    </div>

    <div class="app-container">
      <header>
        <div class="top-bar">
          <div class="brand">
            <h1 id="gameTitle"></h1>
            <span class="badge" id="appVersion">v${escapeHtml(APP_VERSION)}</span>
          </div>
          <div class="actions">
            <button id="btnHome" title="Inicio / Home">🏠</button>
            <button id="btnRules" title="Reglas / Rules">📖</button>
            <button id="btnHistory" title="Historial / History">📜</button>
            <button id="btnLang" class="lang-btn" title="Idioma / Language"></button>
            <button id="btnTheme" title="Tema / Theme">🌙</button>
            <button id="btnReset" class="danger-outline"></button>
          </div>
        </div>

        <div class="player-controls">
          <div><span id="lblRoundStatus"></span></div>
          <div style="display:flex; gap:6px;">
            <button id="btnAddPlayer"></button>
            <button id="btnRemovePlayer" class="danger-outline" aria-label="✕"></button>
          </div>
        </div>

        <div class="settings-strip">
          <span id="targetLabel" class="row-desc"></span>
          <button id="btnFinishGame" class="success-btn"></button>
        </div>
      </header>

      <main>
        <section class="section-card">
          <div class="section-header"><span id="lblSides"></span></div>
          <div id="sidesList"></div>
        </section>

        <section class="section-card entry-card">
          <button type="button" id="btnRecordRound" class="primary" style="width:100%; padding:13px;" disabled></button>
        </section>
      </main>
    </div>

    <div class="total-dock">
      <div class="total-dock-inner">
        <div>
          <div class="grand-total-label" id="lblGrandTotal"></div>
          <div class="grand-total-value" id="grandTotalVal">0</div>
        </div>
        <div class="dock-actions">
          <button id="btnDockUndo" disabled></button>
          <button id="btnLeaderboard"></button>
        </div>
      </div>
    </div>

    ${RULES_MODAL_HTML}
    ${SAVE_MODAL_HTML}

    <div id="roundEntryModal" class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-sheet">
        <div class="modal-header">
          <h2 id="lblRoundEntryTitle"></h2>
          <button id="btnCloseRoundEntry" aria-label="✕">✕</button>
        </div>
        <div class="preset-grid" id="roundPresetGrid">${presetHtml}</div>
        <div class="custom-input-row">
          <input type="number" id="roundTypedAmount" min="0" max="${def.entry.max}" />
          <button type="button" id="btnSaveRoundValue" class="primary"></button>
        </div>
      </div>
    </div>

    <div id="playerModal" class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-sheet">
        <div class="modal-header">
          <h2 id="lblPlayerModalTitle"></h2>
          <button id="btnClosePlayerModal" aria-label="✕">✕</button>
        </div>
        <div class="field-label" id="lblNameField"></div>
        <input type="text" id="playerNameInput" maxlength="18" />
        <div id="colorFields">
          <div class="field-label" id="lblColorField" style="margin-top:14px"></div>
          <div class="color-row" id="colorRow"></div>
        </div>
        <button id="btnSavePlayer" class="primary" style="width:100%; padding:13px"></button>
      </div>
    </div>

    <div id="leaderboardModal" class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-sheet">
        <div class="modal-header">
          <h2 id="lblLeaderboardTitle"></h2>
          <button id="btnCloseLeaderboard" aria-label="✕">✕</button>
        </div>
        <div id="leaderboardList"></div>
        <div style="margin-top: 12px;">
          <button id="btnModalFinishGame" class="primary" style="width:100%; padding:12px;"></button>
        </div>
      </div>
    </div>

    <div id="historyModal" class="modal-backdrop" role="dialog" aria-modal="true">
      <div class="modal-sheet">
        <div class="modal-header">
          <h2 id="lblHistoryTitle"></h2>
          <div style="display:flex; gap:6px;">
            <button id="btnClearHistory" class="danger-outline"></button>
            <button id="btnCloseHistory" aria-label="✕">✕</button>
          </div>
        </div>
        <div id="recordBanner" class="record-banner" style="display:none;"></div>
        <div id="historyList"></div>
      </div>
    </div>
  `;

  // ---------- Render ----------

  const $ = (id) => document.getElementById(id);
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

  function roundStatusText(dict) {
    if (isGameOver()) return dict.gameOverTitle;
    if (def.endCondition.kind === 'fixedRounds') {
      return dict.roundOfTotal(state.roundNumber, def.endCondition.count);
    }
    return dict.stillInLabel(activeSides().length, state.sides.length);
  }

  function render() {
    const dict = t();
    document.documentElement.lang = state.lang;
    document.body.classList.toggle('dark', state.dark);

    setText('gameTitle', dict[def.titleKey] || def.id);
    setText('lblInstallPrompt', dict.installPrompt || '');
    setText('btnInstallApp', dict.installBtn);
    setText('btnLang', LANG_LABEL[state.lang]);
    setText('btnTheme', state.dark ? '☀️' : '🌙');
    setText('btnReset', dict.reset);
    setText('lblRoundStatus', roundStatusText(dict));
    setText('btnAddPlayer', def.sideKind === 'team' ? dict.addTeam : dict.addPlayer);
    setText('btnFinishGame', dict.finishGame);
    setText('btnModalFinishGame', dict.modalFinishGame);
    setText('btnDockUndo', dict.undoBtn);
    setText('btnLeaderboard', dict.leaderboardBtn);
    setText('lblLeaderboardTitle', isGameOver() ? dict.gameOverTitle : dict.leaderboardTitle);
    setText('lblHistoryTitle', dict.historyTitle);
    setText('btnClearHistory', dict.clearHistory);
    setText('lblSides', def.sideKind === 'team' ? dict.teams : dict.players);
    setText('targetLabel', dict.endConditionLabel(def.endCondition));
    setText('btnRecordRound', dict.recordRound);

    $('btnDockUndo').disabled = undoStack.length === 0;
    $('btnRemovePlayer').disabled = state.sides.length <= MIN_SIDES;
    $('btnAddPlayer').disabled = state.sides.length >= MAX_SIDES;
    $('btnRecordRound').disabled = !canRecordRound();

    // The dock shows the lowest total on the table right now — the
    // number everyone's chasing down, not up.
    const lowestNow = Math.min(...state.sides.map(totalOf));
    const leader = state.sides.find(s => totalOf(s) === lowestNow);
    setText('lblGrandTotal', dict.lowestLabel);
    setText('grandTotalVal', `${leader ? escapeHtml(leader.name) + ': ' : ''}${lowestNow}`);

    const list = $('sidesList');
    list.innerHTML = '';
    state.sides.forEach((s) => {
      const total = totalOf(s);
      const isWinnerPending = state.pendingWinnerId === s.id;
      const hasValuePending = typeof state.pendingValues[s.id] === 'number';
      const row = document.createElement('div');
      row.className = 'row-item side-row' + (s.eliminated ? ' side-eliminated' : '');
      row.dataset.sideId = s.id;

      const lastFew = s.rounds.slice(-4).map(v =>
        `<span class="turn-chip${v < 0 ? ' turn-chip-bonus' : ''}">${v > 0 ? '+' : ''}${v}</span>`
      ).join('');

      let actionHtml = '';
      if (s.eliminated) {
        actionHtml = `<span class="milestone-chip">${escapeHtml(dict.eliminatedChip)}</span>`;
      } else if (!isGameOver()) {
        actionHtml =
          `<button type="button" class="action-btn winner-pill${isWinnerPending ? ' primary' : ''}" data-winner="${s.id}">` +
            (isWinnerPending ? escapeHtml(dict.wentOutMarked) : escapeHtml(dict.wentOutBtn)) +
          `</button>` +
          (isWinnerPending ? '' :
            `<button type="button" class="action-btn pending-value-chip" data-enter="${s.id}">` +
              (hasValuePending ? `${state.pendingValues[s.id]} pts` : escapeHtml(dict.enterValueBtn)) +
            `</button>`);
      }

      row.innerHTML =
        `<div class="row-info">` +
          `<button type="button" class="row-title row-title-edit" data-edit="${s.id}">` +
            (def.playerColors ? `<span class="player-dot pc-${escapeHtml(s.color)}"></span>` : '') +
            `${escapeHtml(s.name)}` +
          `</button>` +
          `<div class="row-desc turn-log">${lastFew || escapeHtml(dict.noRoundsYet)}</div>` +
        `</div>` +
        `<div class="side-total${total === lowestNow ? ' side-total-lead' : ''}">` +
          `<span class="side-total-num">${total}</span>` +
        `</div>` +
        `<div class="row-actions">${actionHtml}</div>`;

      list.appendChild(row);
    });

    list.querySelectorAll('[data-winner]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); toggleWinner(btn.dataset.winner); });
    });
    list.querySelectorAll('[data-enter]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); openRoundEntryModal(btn.dataset.enter); });
    });
  }

  // ---------- Round entry modal ----------

  let enteringSideId = null;

  function openRoundEntryModal(sideId) {
    const dict = t();
    enteringSideId = sideId;
    const side = state.sides.find(s => s.id === sideId);
    setText('lblRoundEntryTitle', dict.roundEntryTitle(side ? side.name : ''));
    setText('btnSaveRoundValue', dict.save);
    const input = $('roundTypedAmount');
    input.value = typeof state.pendingValues[sideId] === 'number' ? state.pendingValues[sideId] : '';
    input.placeholder = dict.inputPlaceholder(def.entry.max);
    $('roundEntryModal').classList.add('open');
    input.focus();
  }

  function closeRoundEntryModal() {
    enteringSideId = null;
    $('roundEntryModal').classList.remove('open');
  }

  // ---------- Standings / history ----------

  function standingsWithWinner() {
    const ranked = standings();
    if (state.winnerIds.length === 0) return ranked;
    const winners = ranked.filter(r => state.winnerIds.includes(r.id));
    const rest = ranked.filter(r => !state.winnerIds.includes(r.id));
    return [...winners.map(w => ({ ...w, rank: 1 })), ...rest.map((r, i) => ({ ...r, rank: winners.length + 1 + i }))];
  }

  function openLeaderboard() {
    const dict = t();
    setText('lblLeaderboardTitle', isGameOver() ? dict.gameOverTitle : dict.leaderboardTitle);
    const list = $('leaderboardList');
    list.innerHTML = '';
    standingsWithWinner().forEach(e => {
      const div = document.createElement('div');
      div.className = 'leaderboard-item';
      div.innerHTML =
        `<span>${medalFor(e.rank)} ${escapeHtml(e.name)}${e.eliminated ? ' ' + escapeHtml(dict.eliminatedChip) : ''}</span>` +
        `<span>${e.total} pts</span>`;
      list.appendChild(div);
    });
    $('leaderboardModal').classList.add('open');
  }

  function hasAnythingToSave() {
    return state.sides.some(s => s.rounds.length > 0);
  }

  function openSaveModal() {
    const dict = t();
    if (!hasAnythingToSave()) { showToast(dict.emptyGameAlert); return; }
    setText('lblSaveTitle', dict.saveMatchTitle);
    setText('lblMatchName', dict.matchNameLabel);
    setText('lblFinalScore', dict.finalScore);
    setText('btnConfirmSave', dict.saveToHistory);
    const input = $('matchNameInput');
    input.placeholder = dict.matchNamePlaceholder;
    input.value = '';
    $('saveSummary').innerHTML = standingsWithWinner().map(e =>
      `<div class="rules-row">` +
        `<span class="rules-row-name">${medalFor(e.rank)} ${escapeHtml(e.name)}</span>` +
        `<span class="rules-row-value">${e.total}</span>` +
      `</div>`).join('');
    $('leaderboardModal').classList.remove('open');
    $('saveModal').classList.add('open');
    input.focus();
  }

  function closeSaveModal() { $('saveModal').classList.remove('open'); }

  function archiveCurrentGame(label) {
    const dict = t();
    if (!hasAnythingToSave()) { showToast(dict.emptyGameAlert); return; }

    pushUndoSnapshot();
    const ranked = standingsWithWinner();
    const winners = ranked.filter(r => r.rank === 1);
    history.unshift({
      id: 'g_' + Date.now(),
      game: def.id,
      label: label || '',
      dateISO: new Date().toISOString(),
      date: new Date().toLocaleDateString(state.lang === 'es' ? 'es-ES' : 'en-US', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      }),
      winner: winners[0],
      winners,
      standings: ranked
    });
    if (history.length > 50) history.pop();
    saveHistory();

    state.sides = state.sides.map(s => ({ ...s, rounds: [], eliminated: false }));
    state.roundNumber = 1;
    state.pendingWinnerId = null;
    state.pendingValues = {};
    state.winnerIds = [];
    saveState();
    $('leaderboardModal').classList.remove('open');
    closeSaveModal();
    render();
    showToast(dict.toastSaved);
  }

  function openHistoryModal() {
    const dict = t();
    const list = $('historyList');
    const banner = $('recordBanner');
    list.innerHTML = '';
    if (history.length === 0) {
      banner.style.display = 'none';
      list.innerHTML = `<div class="empty-state">${escapeHtml(dict.emptyHistory)}</div>`;
    } else {
      let best = { name: '-', total: Infinity };
      history.forEach(g => {
        const top = (g.winners && g.winners[0]) || g.winner;
        if (top && top.total < best.total) best = top;
      });
      banner.style.display = 'flex';
      banner.innerHTML =
        `<span>${dict.recordLabel} ${escapeHtml(best.name)}</span><span>${best.total} pts</span>`;
      history.forEach(g => {
        const card = document.createElement('div');
        card.className = 'history-card';
        const rows = g.standings || [];
        const winners = g.winners || (g.winner ? [g.winner] : []);
        const names = winners.map(w => escapeHtml(w.name)).join(' & ');
        const score = winners.length ? winners[0].total : '';
        const chips = rows.map((s, i) =>
          `<span class="history-chip">${medalFor(typeof s.rank === 'number' ? s.rank : i + 1)} ${escapeHtml(s.name)}: ${s.total}</span>`
        ).join('');
        card.innerHTML =
          `<div class="history-card-top"><span>${escapeHtml(formatHistoryDate(g, state.lang))}</span>` +
          `<span>${rows.length} ${dict.playersShort}</span></div>` +
          (g.label ? `<div class="history-label">${escapeHtml(g.label)}</div>` : '') +
          `<div class="history-winner">🏆 ${names} — ${score} pts</div>` +
          `<div class="history-players">${chips}</div>`;
        list.appendChild(card);
      });
    }
    $('historyModal').classList.add('open');
  }

  // ---------- Mount ----------

  container.innerHTML = TEMPLATE;
  state = loadState();
  history = loadHistory();
  undoStack = (() => { const u = loadJSON(UNDO_KEY, []); return Array.isArray(u) ? u : []; })();

  import('../main.js').then(({ installPromptAvailable, triggerInstallPrompt }) => {
    const btn = $('btnInstallApp');
    if (btn) btn.addEventListener('click', async () => {
      if (!installPromptAvailable()) return;
      await triggerInstallPrompt();
      $('installBanner').classList.remove('visible');
    });
  });

  const rules = mountRules(def, () => state.lang, () => t());

  $('btnHome').addEventListener('click', () => { location.hash = '#/'; });
  $('btnDockUndo').addEventListener('click', performUndo);
  $('btnFinishGame').addEventListener('click', openSaveModal);
  $('btnModalFinishGame').addEventListener('click', openSaveModal);
  $('btnCloseSave').addEventListener('click', closeSaveModal);
  $('saveModal').addEventListener('click', e => {
    if (e.target.id === 'saveModal') closeSaveModal();
  });
  $('btnConfirmSave').addEventListener('click', () => {
    archiveCurrentGame($('matchNameInput').value.trim().slice(0, 40));
  });

  $('btnHistory').addEventListener('click', openHistoryModal);
  $('btnCloseHistory').addEventListener('click', () => $('historyModal').classList.remove('open'));
  $('historyModal').addEventListener('click', e => {
    if (e.target.id === 'historyModal') $('historyModal').classList.remove('open');
  });
  $('btnClearHistory').addEventListener('click', () => {
    if (history.length === 0) return;
    if (!confirm(t().clearHistoryConfirm)) return;
    history = [];
    saveHistory();
    openHistoryModal();
  });

  $('btnLang').addEventListener('click', () => {
    const key = def.sideKind === 'team' ? 'defaultTeamPrefix' : 'defaultPlayerPrefix';
    const oldPrefix = STRINGS[state.lang][key] + ' ';
    state.lang = state.lang === 'es' ? 'en' : 'es';
    const newPrefix = STRINGS[state.lang][key] + ' ';
    state.sides.forEach(s => {
      if (s.name.startsWith(oldPrefix)) {
        const suffix = s.name.slice(oldPrefix.length);
        if (/^\d+$/.test(suffix)) s.name = newPrefix + suffix;
      }
    });
    saveState();
    render();
    rules.refresh();
  });

  $('btnTheme').addEventListener('click', () => {
    state.dark = !state.dark;
    saveState();
    render();
  });

  $('btnAddPlayer').addEventListener('click', () => {
    const dict = t();
    if (state.sides.length >= MAX_SIDES) { showToast(dict.maxPlayersAlert(MAX_SIDES)); return; }
    pushUndoSnapshot();
    const key = def.sideKind === 'team' ? 'defaultTeamPrefix' : 'defaultPlayerPrefix';
    const free = firstFreeColor(state.sides.map(s => s.color));
    state.sides.push(createSide(`${dict[key]} ${state.sides.length + 1}`, free));
    saveState();
    render();
  });

  // A side to rename/recolour is picked by tapping its row, same as the
  // other engines pick a side to act for — here it's just for editing,
  // since nothing "acts" on a particular side's turn in this engine.
  let editingSideId = null;
  let pendingColor = null;

  function openPlayerModal(sideId) {
    const dict = t();
    const side = state.sides.find(s => s.id === sideId);
    if (!side) return;
    editingSideId = sideId;
    pendingColor = side.color;
    setText('lblPlayerModalTitle', def.sideKind === 'team' ? dict.editTeam : dict.editPlayer);
    setText('lblNameField', dict.nameLabel);
    setText('lblColorField', dict.colorLabel);
    setText('btnSavePlayer', dict.saveChanges);
    $('playerNameInput').value = side.name;
    $('colorFields').style.display = def.playerColors ? '' : 'none';
    if (def.playerColors) renderSwatches();
    $('playerModal').classList.add('open');
    $('playerNameInput').focus();
  }

  function renderSwatches() {
    const row = $('colorRow');
    // Every player's colour is meant to be unique, so a colour already
    // claimed by someone else is rendered disabled and can't be picked.
    const taken = state.sides.filter(s => s.id !== editingSideId).map(s => s.color);
    row.innerHTML = colorSwatchesHtml(pendingColor, state.lang, taken);
    row.querySelectorAll('.swatch:not(:disabled)').forEach(btn => {
      btn.addEventListener('click', () => {
        pendingColor = btn.dataset.color;
        renderSwatches();
      });
    });
  }

  function closePlayerModal() { $('playerModal').classList.remove('open'); }

  $('btnClosePlayerModal').addEventListener('click', closePlayerModal);
  $('playerModal').addEventListener('click', e => {
    if (e.target.id === 'playerModal') closePlayerModal();
  });
  $('btnSavePlayer').addEventListener('click', () => {
    const side = state.sides.find(s => s.id === editingSideId);
    if (!side) return;
    const name = $('playerNameInput').value.trim().slice(0, 18);
    pushUndoSnapshot();
    if (name) side.name = name;
    if (def.playerColors && pendingColor && isValidColor(pendingColor)) side.color = pendingColor;
    saveState();
    closePlayerModal();
    render();
  });

  // Tapping a row (outside its action buttons, which stop propagation)
  // opens the rename/recolour sheet — same gesture as the other games.
  // Only the name itself opens rename/recolour — the rest of the row is
  // taken up by the round-entry actions, so it stays inert rather than
  // fighting them for taps.
  $('sidesList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit]');
    if (btn) openPlayerModal(btn.dataset.edit);
  });

  $('btnRemovePlayer').addEventListener('click', () => {
    if (state.sides.length <= MIN_SIDES) return;
    // Remove the last side added, same convention as "no side selected"
    // makes sense for an engine with no single active side.
    const side = state.sides[state.sides.length - 1];
    if (!confirm(t().deleteConfirm(side.name))) return;
    pushUndoSnapshot();
    state.sides.pop();
    if (state.pendingWinnerId === side.id) state.pendingWinnerId = null;
    delete state.pendingValues[side.id];
    saveState();
    render();
  });

  $('btnReset').addEventListener('click', () => {
    if (!confirm(t().resetConfirm)) return;
    pushUndoSnapshot();
    state.sides = state.sides.map(s => ({ ...s, rounds: [], eliminated: false }));
    state.roundNumber = 1;
    state.pendingWinnerId = null;
    state.pendingValues = {};
    state.winnerIds = [];
    saveState();
    render();
  });

  $('roundPresetGrid').addEventListener('click', e => {
    const btn = e.target.closest('[data-add]');
    if (btn && enteringSideId) {
      stageValue(enteringSideId, Number(btn.dataset.add));
      closeRoundEntryModal();
    }
  });
  $('btnCloseRoundEntry').addEventListener('click', closeRoundEntryModal);
  $('roundEntryModal').addEventListener('click', e => {
    if (e.target.id === 'roundEntryModal') closeRoundEntryModal();
  });
  $('btnSaveRoundValue').addEventListener('click', () => {
    const n = parseInt($('roundTypedAmount').value, 10);
    if (Number.isNaN(n) || n < 0 || !enteringSideId) return;
    stageValue(enteringSideId, n);
    closeRoundEntryModal();
  });

  $('btnRecordRound').addEventListener('click', recordRound);

  $('btnLeaderboard').addEventListener('click', openLeaderboard);
  $('btnCloseLeaderboard').addEventListener('click', () => $('leaderboardModal').classList.remove('open'));
  $('leaderboardModal').addEventListener('click', e => {
    if (e.target.id === 'leaderboardModal') $('leaderboardModal').classList.remove('open');
  });

  render();
}
