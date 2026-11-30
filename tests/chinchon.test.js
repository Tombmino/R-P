// Chinchón behaviour tests, driven through the real UI.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, freshApp } = require('./helpers');

before(setup);
after(teardown);

async function withApp(opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  const app = await freshApp({ game: 'chinchon', ...opts });
  try { await fn(app); assert.deepEqual(app.errors, [], 'no JavaScript errors'); }
  finally { await app.close(); }
}

// ---------- Setup ----------

test('starts with the full 4-player roster, all on zero', () => withApp(async app => {
  assert.equal(await app.sideCount(), 4);
  assert.equal(await app.sideTotal(0), 0);
  assert.equal(await app.sideTotal(1), 0);
  assert.equal(await app.sideTotal(2), 0);
  assert.equal(await app.sideTotal(3), 0);
}));

test('up to 6 players, same cap as every other game', () => withApp(async app => {
  await app.addPlayer(); await app.addPlayer(); // 4 -> 6
  assert.equal(await app.sideCount(), 6);
  assert.equal(await app.page.isDisabled('#btnAddPlayer'), true);
}));

test('round status reads how many are still in, not a round count', () => withApp(async app => {
  assert.equal(await app.roundStatus(), '4 of 4 still in');
}));

// ---------- Closing bonus ----------

test('closing the hand subtracts 25 from the closer, not a typed value', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // down to 2 for this scenario
  await app.markWinner(0);
  await app.enterRoundValue(1, 15);
  await app.recordRound();
  assert.equal(await app.sideTotal(0), -25);
  assert.equal(await app.sideTotal(1), 15);
}));

// ---------- Elimination ----------

test('reaching 100 eliminates a player but the game continues', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // 2-player scenario
  // Drive player 2 to >=100 over a few rounds while player 1 closes each time.
  await app.markWinner(0); await app.enterRoundValue(1, 60); await app.recordRound();
  assert.equal(await app.isEliminated(1), false);
  await app.markWinner(0); await app.enterRoundValue(1, 50); await app.recordRound();
  assert.equal(await app.sideTotal(1), 110);
  assert.equal(await app.isEliminated(1), true);
  assert.equal(await app.gameOverOpen(), true, 'only one side left, so the game ends');
  const s = await app.standings();
  assert.match(s[0], /🥇 Player 1/);
}));

test('with 3 players, eliminating one still leaves the game running', () => withApp(async app => {
  await app.removePlayer(); // 4 -> 3 players
  await app.markWinner(0); await app.enterRoundValue(1, 60); await app.enterRoundValue(2, 10); await app.recordRound();
  await app.markWinner(0); await app.enterRoundValue(1, 50); await app.enterRoundValue(2, 5); await app.recordRound();
  assert.equal(await app.isEliminated(1), true, 'player 2 is now over 100');
  assert.equal(await app.gameOverOpen(), false, 'two players remain');
  assert.equal(await app.roundStatus(), '2 of 3 still in');
}));

test('a player who never closes can still win by staying under the line', () => withApp(async app => {
  // Player 1 closes every round (so their own total only ever drops);
  // players 2 and 3 both cross 100 in the very same round. Since the
  // round's winner can't be eliminated in their own winning round, the
  // sole survivor (player 1) takes the game even with a negative total.
  await app.removePlayer(); // 4 -> 3 players
  await app.markWinner(0); await app.enterRoundValue(1, 95); await app.enterRoundValue(2, 20); await app.recordRound();
  await app.markWinner(0); await app.enterRoundValue(1, 10); await app.enterRoundValue(2, 85); await app.recordRound();
  assert.equal(await app.sideTotal(1), 105);
  assert.equal(await app.sideTotal(2), 105);
  assert.equal(await app.isEliminated(1), true);
  assert.equal(await app.isEliminated(2), true);
  assert.equal(await app.gameOverOpen(), true, 'only player 1 is left standing');
  const s = await app.standings();
  assert.match(s[0], /🥇 Player 1 -50 pts/);
}));

// ---------- Engine behaviour for this game ----------

test('undo reinstates an eliminated player', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // 2-player scenario
  await app.markWinner(0); await app.enterRoundValue(1, 60); await app.recordRound();
  await app.markWinner(0); await app.enterRoundValue(1, 50); await app.recordRound();
  assert.equal(await app.isEliminated(1), true);
  await app.standings();          // the game just ended — close the sheet first
  await app.undo();
  assert.equal(await app.isEliminated(1), false);
  assert.equal(await app.sideTotal(1), 60);
}));

test('saving files the game in history and clears the board', () => withApp(async app => {
  await app.removePlayer(); await app.removePlayer(); // 2-player scenario
  await app.markWinner(0);
  await app.enterRoundValue(1, 15);
  await app.recordRound();
  await app.saveGame();
  assert.equal(await app.sideTotal(0), 0);
  assert.equal(await app.roundStatus(), '2 of 2 still in');
  const h = await app.history();
  assert.match(h[0], /🏆 Player 1 — -25 pts/);
}));

test('Chinchón carries its own accent', () => withApp(async app => {
  const cls = await app.page.getAttribute('body', 'class');
  assert.match(cls, /game-chinchon/);
}));

test('Spanish wording for the sheet', () => withApp({ lang: 'es' }, async app => {
  assert.equal(await app.roundStatus(), '4 de 4 siguen en juego');
}));
