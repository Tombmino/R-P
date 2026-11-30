// Rummikub behaviour tests, driven through the real UI.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, freshApp } = require('./helpers');

before(setup);
after(teardown);

async function withApp(opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  const app = await freshApp({ game: 'rummikub', ...opts });
  try { await fn(app); assert.deepEqual(app.errors, [], 'no JavaScript errors'); }
  finally { await app.close(); }
}

// ---------- Setup ----------

test('starts with the full 4-player roster, all on zero', () => withApp(async app => {
  assert.equal(await app.sideCount(), 4);
  assert.equal(await app.sideName(0), 'Player 1');
  assert.equal(await app.sideName(1), 'Player 2');
  assert.equal(await app.sideName(2), 'Player 3');
  assert.equal(await app.sideName(3), 'Player 4');
  assert.equal(await app.sideTotal(0), 0);
  assert.equal(await app.sideTotal(1), 0);
  assert.equal(await app.sideTotal(2), 0);
  assert.equal(await app.sideTotal(3), 0);
}));

test('capped at 4 players — a standard tile set does not stretch further', () => withApp(async app => {
  assert.equal(await app.sideCount(), 4);
  assert.equal(await app.page.isDisabled('#btnAddPlayer'), true);
}));

test('round status reads "Round 1 of 4" at the start', () => withApp(async app => {
  assert.equal(await app.roundStatus(), 'Round 1 of 4');
}));

// ---------- Recording a round ----------

test('Record round is disabled until a winner is marked and everyone else has a value', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // down to 2 for this scenario
  assert.equal(await app.canRecordRound(), false);
  await app.markWinner(0);
  assert.equal(await app.canRecordRound(), false, 'still waiting on player 2');
  await app.enterRoundValue(1, 25);
  assert.equal(await app.canRecordRound(), true);
}));

test('the winner logs 0, everyone else logs their typed value', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.enterRoundValue(1, 42);
  await app.recordRound();
  assert.equal(await app.sideTotal(0), 0);
  assert.equal(await app.sideTotal(1), 42);
  assert.equal(await app.roundStatus(), 'Round 2 of 4');
}));

test('marking a different player as winner clears the first mark', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.markWinner(1);
  await app.enterRoundValue(0, 10);
  await app.recordRound();
  assert.equal(await app.sideTotal(0), 10);
  assert.equal(await app.sideTotal(1), 0);
}));

test('a preset chip stages a value just like typing it', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.addRoundPreset(1, 30);
  await app.recordRound();
  assert.equal(await app.sideTotal(1), 30);
}));

test('more than the max for a round is refused', () => withApp(async app => {
  await app.markWinner(0);
  await app.enterRoundValue(1, 500);
  assert.equal(await app.canRecordRound(), false);
  assert.match(await app.toast(), /max 400/i);
}));

// ---------- Four rounds, lowest wins ----------

test('after 4 rounds the lowest cumulative total wins', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // 2-player scenario
  // Round 1: p1 wins, p2 takes 50.
  await app.markWinner(0); await app.enterRoundValue(1, 50); await app.recordRound();
  // Round 2: p2 wins, p1 takes 20.
  await app.markWinner(1); await app.enterRoundValue(0, 20); await app.recordRound();
  // Round 3: p1 wins, p2 takes 10.
  await app.markWinner(0); await app.enterRoundValue(1, 10); await app.recordRound();
  assert.equal(await app.gameOverOpen(), false, 'only 3 of 4 rounds played');
  // Round 4: p1 wins, p2 takes 5.
  await app.markWinner(0); await app.enterRoundValue(1, 5); await app.recordRound();

  assert.equal(await app.roundStatus(), '🏁 Game over!');
  assert.equal(await app.sideTotal(0), 20);
  assert.equal(await app.sideTotal(1), 65);
  assert.equal(await app.gameOverOpen(), true);
  const s = await app.standings();
  assert.match(s[0], /🥇 Player 1 20 pts/);
  assert.match(s[1], /Player 2 65 pts/);
}));

test('a tie for the lowest total after 4 rounds shows joint winners', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  for (let i = 0; i < 4; i++) {
    await app.markWinner(0);
    await app.enterRoundValue(1, 0);
    await app.recordRound();
  }
  // Both end on 0.
  const s = await app.standings();
  assert.match(s[0], /🥇 Player 1 0 pts/);
  assert.match(s[1], /🥇 Player 2 0 pts/);
}));

// ---------- Engine behaviour for this game ----------

test('undo takes back the last recorded round, not just a staged value', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.enterRoundValue(1, 33);
  await app.recordRound();
  assert.equal(await app.sideTotal(1), 33);
  assert.equal(await app.roundStatus(), 'Round 2 of 4');
  await app.undo();
  assert.equal(await app.sideTotal(1), 0);
  assert.equal(await app.roundStatus(), 'Round 1 of 4');
}));

test('players can be renamed and recoloured', () => withApp(async app => {
  await app.renameSide(0, 'Lucía');
  assert.equal(await app.sideName(0), 'Lucía');
  await app.setSideColor(1, 'teal');
  assert.equal(await app.sideDot(1), 'teal');
}));

test('the game survives a reload', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.enterRoundValue(1, 18);
  await app.recordRound();
  await app.reload();
  assert.equal(await app.sideTotal(1), 18);
  assert.equal(await app.roundStatus(), 'Round 2 of 4');
}));

test('saving files the game in history and clears the board', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer();
  await app.markWinner(0);
  await app.enterRoundValue(1, 15);
  await app.recordRound();
  await app.saveGame();
  assert.equal(await app.sideTotal(1), 0);
  assert.equal(await app.roundStatus(), 'Round 1 of 4');
  const h = await app.history();
  assert.match(h[0], /🏆 Player 1 — 0 pts/);
}));

test('Rummikub carries its own accent', () => withApp(async app => {
  const cls = await app.page.getAttribute('body', 'class');
  assert.match(cls, /game-rummikub/);
}));

test('Spanish wording for the sheet', () => withApp({ lang: 'es' }, async app => {
  assert.equal(await app.roundStatus(), 'Ronda 1 de 4');
  await app.markWinner(0);
  assert.match(await app.sideRow(0).textContent(), /Ganó la ronda/);
}));
