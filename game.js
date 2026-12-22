// Regole del tavolo: nessuna rete qui dentro, solo stato e azioni.
const crypto = require('node:crypto');

const MAX_PLAYERS = 60, MAX_CHIPS = 1_000_000_000, MAX_UNDO = 50, MAX_LOG = 100, MAX_ROUNDS = 200, VIEW_ROUNDS = 30;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

class GameError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new GameError(m, s); };
const newToken = () => crypto.randomBytes(18).toString('base64url');
const newId = () => crypto.randomBytes(5).toString('hex');
const newCode = () => Array.from({ length: 5 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

function text(v, max, label) {
  const s = String(v ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (!s) fail(`Scrivi ${label}`);
  return [...s].slice(0, max).join('');
}
function chips(v, label = 'La quantità') {
  if (!Number.isSafeInteger(v) || v < 1 || v > MAX_CHIPS) fail(`${label} deve essere un numero intero maggiore di zero`);
  return v;
}

function addPlayer(t, rawName) {
  const name = text(rawName, 20, 'il tuo nome');
  if (t.players.length >= MAX_PLAYERS) fail('Il tavolo è pieno');
  if (t.players.some(p => p.name.toLowerCase() === name.toLowerCase())) {
    fail('Questo nome è già al tavolo. Se sei tu, chiedi al cassiere il link di rientro');
  }
  const p = { id: newId(), token: newToken(), name, balance: t.start, buyin: t.start, bet: 0, base: 0, played: 0, folded: false, left: false };
  t.players.push(p);
  log(t, `${name} si siede con ${t.start}`);
  return p;
}

function createTable({ name, start, player }, code) {
  const t = { code, name: text(name || 'Tavolo', 30, 'il nome del tavolo'), start: chips(start, 'Il saldo iniziale'),
    hand: 1, pot: 0, players: [], host: null, log: [], rounds: [], staked: 0, undo: [], rev: 1, touched: Date.now() };
  const p = addPlayer(t, player);
  t.host = p.id;
  return { table: t, player: p };
}

function log(t, msg) { t.log.unshift({ at: Date.now(), hand: t.hand, msg }); t.log.length = Math.min(t.log.length, MAX_LOG); }

function remember(t, what) {
  t.undo.push({ what, hand: t.hand, pot: t.pot, staked: t.staked,
    players: t.players.map(({ id, balance, buyin, bet, base, played, folded }) => ({ id, balance, buyin, bet, base, played, folded })) });
  if (t.undo.length > MAX_UNDO) t.undo.shift();
}

const find = (t, id) => t.players.find(p => p.id === id) || fail('Giocatore non trovato');

function act(t, me, a) {
  const host = () => { if (me.id !== t.host) fail('Può farlo solo il cassiere', 403); };
  const sameHand = () => { if (a.hand !== t.hand) fail('Nel frattempo la giocata è cambiata. Riprova'); };
  if (me.left) fail('Non sei più al tavolo', 403);

  switch (a.type) {
    case 'bet': {
      sameHand();
      const n = chips(a.amount, 'La puntata');
      if (me.folded) fail('Hai passato: aspetta la prossima giocata');
      if (n > me.balance) fail('Non hai abbastanza fiches');
      remember(t, `puntata di ${me.name}`);
      me.balance -= n; me.bet += n; t.pot += n;
      log(t, `${me.name} punta ${n}${me.balance ? '' : ' (tutto)'}`);
      return;
    }
    case 'fold':
      sameHand();
      if (me.folded) fail('Hai già passato');
      remember(t, `passo di ${me.name}`);
      me.folded = true;
      log(t, `${me.name} passa`);
      return;
    case 'pay': {
      const n = chips(a.amount), to = find(t, a.to);
      if (to.id === me.id || to.left) fail('Scegli un altro giocatore');
      if (n > me.balance) fail('Non hai abbastanza fiches');
      remember(t, `pagamento di ${me.name}`);
      me.balance -= n; to.balance += n;
      log(t, `${me.name} dà ${n} a ${to.name}`);
      return;
    }
    case 'ante': {
      host(); sameHand();
      const n = chips(a.amount);
      const who = t.players.filter(p => !p.left && !p.folded && p.balance > 0);
      if (!who.length) fail('Nessuno ha fiches da mettere');
      remember(t, 'invito');
      for (const p of who) { const x = Math.min(n, p.balance); p.balance -= x; p.bet += x; t.pot += x; }
      log(t, `Invito: ${n} a testa`);
      return;
    }
    case 'award': {
      host(); sameHand();
      if (a.pot !== t.pot) fail('Il piatto è cambiato. Controlla e riprova');
      const n = chips(a.amount);
      if (n > t.pot) fail('Nel piatto non ci sono così tante fiches');
      const ids = Array.isArray(a.winners) ? [...new Set(a.winners)] : [];
      if (!ids.length) fail('Scegli chi vince');
      const winners = ids.map(id => find(t, id));
      if (winners.some(w => w.left)) fail('Un vincitore non è più al tavolo');
      if (winners.length > n) fail('Troppi vincitori per così poche fiches');
      remember(t, 'assegnazione del piatto');
      const share = Math.floor(n / winners.length); let rest = n % winners.length;
      for (const w of winners) w.balance += share + (rest-- > 0 ? 1 : 0);
      t.pot -= n;
      log(t, winners.length === 1 ? `${winners[0].name} vince ${n}` : `${winners.map(w => w.name).join(', ')} si dividono ${n}`);
      if (t.pot === 0) nextHand(t);
      return;
    }
    case 'nextHand':
      host(); sameHand();
      remember(t, 'nuova giocata');
      nextHand(t);
      return;
    case 'adjust': {
      host();
      const p = find(t, a.player), n = a.amount;
      if (!Number.isSafeInteger(n) || n === 0 || Math.abs(n) > MAX_CHIPS) fail('Scrivi una quantità valida');
      if (p.balance + n < 0) fail(`${p.name} ha solo ${p.balance}`);
      remember(t, `ricarica di ${p.name}`);
      p.balance += n; p.buyin += n;
      log(t, n > 0 ? `${p.name} compra ${n}` : `${p.name} restituisce ${-n}`);
      return;
    }
    case 'seat': {
      host();
      const p = find(t, a.player);
      if (p.id === t.host) fail('Prima passa la cassa a un altro');
      p.left = !p.left;
      log(t, p.left ? `${p.name} lascia il tavolo` : `${p.name} torna al tavolo`);
      return;
    }
    case 'host': {
      host();
      const p = find(t, a.player);
      if (p.left) fail('Questo giocatore non è al tavolo');
      t.host = p.id;
      log(t, `${p.name} è il nuovo cassiere`);
      return;
    }
    case 'rejoin': host(); return { token: find(t, a.player).token };
    case 'undo': {
      host();
      if (a.rev !== t.rev) fail('Il tavolo è cambiato. Controlla e riprova');
      const u = t.undo.pop() || fail('Niente da annullare');
      t.hand = u.hand; t.pot = u.pot; t.staked = u.staked;
      t.rounds = t.rounds.filter(r => r.hand < u.hand);
      for (const s of u.players) Object.assign(find(t, s.id), s);
      log(t, `Annullato: ${u.what}`);
      return;
    }
    default: fail('Azione sconosciuta');
  }
}

function nextHand(t) {
  // Chiude la giocata: per ogni giocatore [posizione, messo nel piatto, vinto o perso].
  // Un piatto non assegnato resta in tavola e passa alla giocata dopo.
  const rows = t.players.map((p, i) => [i, p.bet, p.balance - p.buyin - p.base]).filter(r => r[1] || r[2]);
  const staked = t.players.reduce((s, p) => s + p.bet, 0);
  if (rows.length) t.rounds.unshift({ hand: t.hand, at: Date.now(), staked, left: t.pot, rows });
  t.rounds.length = Math.min(t.rounds.length, MAX_ROUNDS);
  t.staked += staked;
  t.hand++;
  for (const p of t.players) { p.played += p.bet; p.bet = 0; p.folded = false; p.base = p.balance - p.buyin; }
}

// Chi deve quanto a chi, con pochi passaggi. null finché ci sono fiches nel piatto.
function settle(t) {
  if (t.pot) return null;
  const net = t.players.map(p => ({ id: p.id, n: p.balance - p.buyin }));
  const plus = net.filter(x => x.n > 0).sort((a, b) => b.n - a.n);
  const minus = net.filter(x => x.n < 0).sort((a, b) => a.n - b.n);
  const out = [];
  let i = 0, j = 0;
  while (i < plus.length && j < minus.length) {
    const n = Math.min(plus[i].n, -minus[j].n);
    out.push({ from: minus[j].id, to: plus[i].id, amount: n });
    if (!(plus[i].n -= n)) i++;
    if (!(minus[j].n += n)) j++;
  }
  return out;
}

const view = t => ({ code: t.code, name: t.name, start: t.start, hand: t.hand, pot: t.pot, host: t.host, rev: t.rev,
  players: t.players.map(({ token, ...p }) => p), log: t.log, staked: t.staked, rounds: t.rounds.slice(0, VIEW_ROUNDS), roundCount: t.rounds.length, settle: settle(t), undo: t.undo.at(-1)?.what ?? null });

const backup = t => { const { undo, ...rest } = t; return rest; };

// Una copia arriva da un telefono: va controllata campo per campo.
function restore(b) {
  const bad = () => fail('Copia del tavolo non valida');
  const any = v => (Number.isSafeInteger(v) ? v : bad());
  const int = v => (Number.isSafeInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER / 100 ? v : bad());
  const re = (v, r) => (typeof v === 'string' && r.test(v) ? v : bad());
  if (!b || typeof b !== 'object' || !Array.isArray(b.players) || !b.players.length || b.players.length > MAX_PLAYERS) bad();
  const t = {
    code: re(b.code, /^[A-Z2-9]{5}$/), name: text(b.name, 30, 'il nome'), start: chips(b.start), hand: int(b.hand), pot: int(b.pot),
    host: re(b.host, /^[0-9a-f]{10}$/), rev: int(b.rev) + 1, undo: [], touched: Date.now(),
    players: b.players.map(p => p && typeof p === 'object' ? ({ id: re(p.id, /^[0-9a-f]{10}$/), token: re(p.token, /^[\w-]{24}$/), name: text(p.name, 20, 'il nome'),
      balance: int(p.balance), buyin: any(p.buyin), bet: int(p.bet), base: any(p.base), played: int(p.played), folded: !!p.folded, left: !!p.left }) : bad()),
    staked: int(b.staked),
    rounds: (Array.isArray(b.rounds) ? b.rounds : bad()).slice(0, MAX_ROUNDS).map(r => ({ hand: int(r?.hand), at: int(r?.at), staked: int(r?.staked), left: int(r?.left),
      rows: (Array.isArray(r.rows) ? r.rows : bad()).map(x => (Array.isArray(x) && int(x[0]) < b.players.length ? [x[0], int(x[1]), any(x[2])] : bad())) })),
    log: (Array.isArray(b.log) ? b.log : []).slice(0, MAX_LOG).map(l => ({ at: int(l?.at), hand: int(l?.hand), msg: String(l?.msg).slice(0, 2000) })),
  };
  if (new Set(t.players.map(p => p.id)).size !== t.players.length || !t.players.some(p => p.id === t.host)) bad();
  const sum = k => t.players.reduce((s, p) => s + p[k], 0);
  if (sum('balance') + t.pot !== sum('buyin')) bad();
  return t;
}

module.exports = { GameError, createTable, addPlayer, act, settle, view, backup, restore, newCode };
