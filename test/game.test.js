const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../game');

function setup(n = 3, start = 100) {
  const { table: t, player } = G.createTable({ name: 'Prova', start, player: 'P0' }, 'ABCDE');
  const p = [player]; for (let i = 1; i < n; i++) p.push(G.addPlayer(t, 'P' + i));
  return { t, p, do: (i, type, x = {}) => G.act(t, p[i], { type, hand: t.hand, pot: t.pot, rev: t.rev, ...x }) };
}
const total = t => t.pot + t.players.reduce((s, p) => s + p.balance - p.buyin, 0);

test('puntate, piatto diviso con resto e nuova mano', () => {
  const g = setup();
  g.do(0, 'bet', { amount: 10 }); g.do(1, 'bet', { amount: 10 }); g.do(2, 'bet', { amount: 5 }); g.do(2, 'fold');
  assert.equal(g.t.pot, 25);
  g.do(0, 'award', { amount: 25, winners: [g.p[0].id, g.p[1].id] });
  assert.deepEqual(g.p.map(p => p.balance), [103, 102, 95]);
  assert.equal(g.t.hand, 2); assert.equal(g.p[2].folded, false); assert.equal(total(g.t), 0);
});
test('piatto assegnato a parti, poi annullato', () => {
  const g = setup();
  g.do(0, 'ante', { amount: 20 });
  g.do(0, 'award', { amount: 40, winners: [g.p[1].id] });
  assert.equal(g.t.pot, 20); assert.equal(g.t.hand, 1);
  g.do(0, 'award', { amount: 20, winners: [g.p[2].id] });
  assert.equal(g.t.hand, 2);
  g.do(0, 'undo'); g.do(0, 'undo');
  assert.equal(g.t.pot, 60); assert.equal(g.t.hand, 1); assert.deepEqual(g.p.map(p => p.balance), [80, 80, 80]);
});
test('rifiuta azioni non valide', () => {
  const g = setup();
  for (const amount of [0, -5, 1.5, 101, '10', NaN]) assert.throws(() => g.do(1, 'bet', { amount }));
  assert.throws(() => g.do(1, 'award', { amount: 1, winners: [g.p[1].id] }), /cassiere/);
  assert.throws(() => g.do(1, 'bet', { amount: 5, hand: 9 }), /giocata è cambiata/);
  g.do(1, 'bet', { amount: 5 });
  assert.throws(() => g.do(0, 'award', { amount: 5, pot: 0, winners: [g.p[1].id] }), /cambiato/);
  assert.throws(() => G.addPlayer(g.t, 'p1'), /già/);
});
test('conto finale con ricariche', () => {
  const g = setup();
  g.do(0, 'adjust', { player: g.p[2].id, amount: 50 });
  g.do(2, 'pay', { to: g.p[0].id, amount: 120 }); g.do(1, 'pay', { to: g.p[0].id, amount: 30 });
  assert.deepEqual(G.settle(g.t), [
    { from: g.p[2].id, to: g.p[0].id, amount: 120 }, { from: g.p[1].id, to: g.p[0].id, amount: 30 }]);
  g.do(1, 'bet', { amount: 1 }); assert.equal(G.settle(g.t), null);
});
test('la vista non mostra i codici segreti; la copia si ripristina', () => {
  const g = setup(); g.do(0, 'bet', { amount: 7 });
  assert.ok(!JSON.stringify(G.view(g.t)).includes(g.p[1].token));
  const b = JSON.parse(JSON.stringify(G.backup(g.t)));
  assert.deepEqual(G.restore(b).players, g.t.players);
  b.players[0].balance += 1; assert.throws(() => G.restore(b));
});
test('giocate separate, totale e annulla', () => {
  const g = setup();
  g.do(0, 'ante', { amount: 10 }); g.do(0, 'award', { amount: 30, winners: [g.p[1].id] });
  g.do(2, 'pay', { to: g.p[0].id, amount: 5 }); g.do(0, 'adjust', { player: g.p[2].id, amount: 50 });
  g.do(0, 'nextHand'); g.do(0, 'ante', { amount: 1 }); g.do(0, 'nextHand');
  assert.deepEqual(g.t.rounds.map(r => [r.hand, r.staked, r.left, r.rows]), [
    [3, 3, 3, [[0, 1, -1], [1, 1, -1], [2, 1, -1]]],
    [2, 0, 0, [[0, 0, 5], [2, 0, -5]]],
    [1, 30, 0, [[0, 10, -10], [1, 10, 20], [2, 10, -10]]]]);
  assert.equal(g.t.staked, 33); assert.equal(g.p[0].played, 11);
  assert.deepEqual(G.restore(JSON.parse(JSON.stringify(G.backup(g.t)))).rounds, g.t.rounds);
  g.do(0, 'undo'); assert.equal(g.t.rounds.length, 2); assert.equal(g.t.staked, 30); assert.equal(g.p[0].played, 10);
});
