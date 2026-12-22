'use strict';
const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('it-IT', { useGrouping: 'always' });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let seat = null;      // { code, id, token }
let S = null;         // stato del tavolo
let online = [], es = null, retry = null, busy = false, chipSet = '', dlgOpen = null;

/* ---------- rete ---------- */
async function post(name, data) {
  let r;
  try { r = await fetch('/api/' + name, { method: 'POST', body: JSON.stringify(data) }); }
  catch { throw new Error('Nessuna connessione. Controlla il conto prima di riprovare'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Il server non risponde'), { status: r.status });
  return j;
}
async function run(fn) {
  if (busy) return false;
  busy = true; if (S) dock();
  try { await fn(); return true; }
  catch (e) { toast(e.message); return false; }
  finally { busy = false; if (S) dock(); }
}
const act = (type, x = {}) => run(() => post('act', { ...x, type, code: seat.code, token: seat.token, hand: x.hand ?? S.hand }));

let toastTimer;
function toast(m) {
  // Dentro una finestra modale il resto della pagina è coperto: il messaggio va lì.
  ($('dlg').open ? $('dlg') : document.body).append($('toast'));
  $('toast').textContent = m; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

function sit(s) { seat = s; store.set('posto', s); history.replaceState(null, '', '/'); $('home').hidden = true; connect(); }
function connect() {
  clearTimeout(retry); es?.close();
  if (!seat) return;
  const mine = es = new EventSource(`/api/stream?code=${encodeURIComponent(seat.code)}&token=${encodeURIComponent(seat.token)}`);
  es.onmessage = e => {
    if (mine !== es) return;
    const m = JSON.parse(e.data);
    S = m.state; online = m.online;
    if (m.backup) store.set('copia-' + S.code, m.backup); else store.set('copia-' + S.code, null);
    $('offline').hidden = true; $('game').hidden = false; $('home').hidden = true;
    render();
  };
  es.onerror = () => {
    if (mine !== es) return;
    $('offline').hidden = false; es.close();
    retry = setTimeout(recover, 1500);
  };
}
async function recover() {
  const was = seat;
  try { await post('resume', was); }
  catch (e) {
    if (seat !== was) return;
    if (e.status === 401) { toast('Il tuo posto non è più valido'); store.set('posto', null); return goHome(); }
    if (e.status === 404) {
      const copy = store.get('copia-' + was.code);
      if (copy) await post('restore', { backup: copy }).catch(() => {});
      else if (!S) { toast('Il tavolo non c’è: aspetta che il cassiere riapra l’app'); return goHome(); }
    }
  }
  if (seat === was) connect();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && seat) connect(); });
addEventListener('online', () => seat && connect());

/* ---------- inizio ---------- */
function goHome() {
  clearTimeout(retry); es?.close(); es = null; seat = null; S = null; older = []; opened.clear();
  if ($('dlg').open) $('dlg').close();
  $('game').hidden = true; $('home').hidden = false;
  const last = store.get('posto');
  $('resume').hidden = !last; if (last) $('resume').textContent = `Torna al tavolo ${last.code}`;
  const n = store.get('nome') || '';
  $('joinName').value ||= n; $('newPlayer').value ||= n;
}
$('resume').onclick = () => sit(store.get('posto'));
$('leave').onclick = goHome;
$('showNew').onclick = () => { $('newForm').hidden = false; $('showNew').hidden = true; $('newPlayer').focus(); };
$('joinForm').onsubmit = e => { e.preventDefault(); run(async () => {
  const code = $('joinCode').value.trim().toUpperCase(), last = store.get('posto');
  // Stesso tavolo di prima: si torna al proprio posto invece di crearne un altro.
  if (last?.code === code && await post('resume', last).catch(() => null)) return sit(last);
  const s = await post('join', { code, player: $('joinName').value });
  store.set('nome', $('joinName').value); sit(s);
}); };
$('newForm').onsubmit = e => { e.preventDefault(); run(async () => {
  const s = await post('create', { player: $('newPlayer').value, name: $('newTable').value, start: Number($('newStart').value) });
  store.set('nome', $('newPlayer').value); sit(s); setTimeout(invite, 400);
}); };

/* ---------- tavolo ---------- */
const me = () => S.players.find(p => p.id === seat.id);
const name = id => S.players.find(p => p.id === id)?.name ?? '?';
const isHost = () => S.host === seat.id;
const seated = () => S.players.filter(p => !p.left);
const amount = () => Number($('amount').value.replace(/\D/g, '')) || 0;
const toCall = () => Math.max(0, ...S.players.map(p => p.bet)) - me().bet;

function denominations() {
  let k = 1; while (S.start >= 2000 * k) k *= 10;
  return (S.start < 200 ? [1, 2, 5, 10, 50] : [5, 10, 25, 100, 500]).map(x => x * k);
}
const short = n => n >= 1e6 ? n / 1e6 + 'M' : n >= 1e4 ? n / 1e3 + 'k' : String(n);

function render() {
  $('tName').textContent = S.name;
  $('tInfo').textContent = `${S.code} · giocata ${S.hand} · ${seated().length} al tavolo`;
  $('pot').textContent = fmt(S.pot);
  let rest = S.pot;
  $('stack').replaceChildren(...denominations().map((d, i) => [d, i]).reverse().map(([d, i]) => {
    const n = Math.floor(rest / d); rest -= n * d;
    return el('div', { className: 'c' + i }, ...Array.from({ length: Math.min(n, 6) }, () => el('i')));
  }).filter(x => x.childElementCount));
  $('hostBar').hidden = !isHost();
  $('award').disabled = !S.pot; $('undo').disabled = !S.undo;

  const list = [...S.players].sort((a, b) => a.left - b.left);
  $('players').replaceChildren(...list.map(p => {
    const role = [p.id === seat.id && 'tu', p.id === S.host && 'cassiere', p.left ? 'ha lasciato' : !online.includes(p.id) && 'non collegato'].filter(Boolean).join(', ');
    const b = el('button', { type: 'button', className: p.left || p.folded ? 'off' : '' },
      el('b', { textContent: p.name }), el('span', { className: 'n', textContent: fmt(p.balance) }),
      el('small', { textContent: role }),
      el('small', { className: p.bet && !p.folded ? 'in' : '', textContent: [p.bet && `ha messo ${fmt(p.bet)}`, p.folded && 'passa'].filter(Boolean).join(', ') }));
    b.onclick = () => playerSheet(p.id);
    return el('li', {}, b);
  }));

  $('nets').replaceChildren(...[...S.players].sort((a, b) => (b.balance - b.buyin) - (a.balance - a.buyin)).map(p => {
    const n = p.balance - p.buyin;
    return el('li', {}, el('b', { textContent: p.name }), el('strong', { className: n > 0 ? 'up' : '', textContent: (n > 0 ? '+' : '') + fmt(n) }),
      el('small', { textContent: `ha ${fmt(p.balance)}, ricevute ${fmt(p.buyin)}, giocate ${fmt(p.played + p.bet)} in tutto` }));
  }));
  const line = t => el('p', { textContent: t });
  $('settle').replaceChildren(...(!S.settle ? [line(`Nel piatto ci sono ancora ${fmt(S.pot)}: assegnalo per vedere il conto finale.`)]
    : S.settle.length ? S.settle.map(x => line(`${name(x.from)} deve ${fmt(x.amount)} a ${name(x.to)}`)) : [line('Siete tutti in pari.')]));
  $('events').replaceChildren(...S.log.map(l => el('li', {}, el('time', { textContent: new Date(l.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) }), l.msg)));

  renderRounds();
  const set = denominations().join();
  if (set !== chipSet) {
    chipSet = set;
    $('chips').replaceChildren(...denominations().map((d, i) => {
      const b = el('button', { type: 'button', className: 'chip c' + i, textContent: short(d), ariaLabel: `Aggiungi ${d}` });
      b.onclick = () => { setAmount(Math.min(amount() + d, me().balance)); };
      return b;
    }));
  }
  if (dlgOpen === 'award' && !isHost()) $('dlg').close();
  dock();
}
let older = [];            // giocate più vecchie, caricate a richiesta
const opened = new Set();  // giocate aperte: restano aperte agli aggiornamenti
function renderRounds() {
  const first = S.rounds.at(-1)?.hand ?? 0;
  // Dopo un annulla le giocate vecchie possono non valere più.
  older = older.filter(r => r.hand < first);
  const all = [...S.rounds, ...older], now = S.players.reduce((s, p) => s + p.bet, 0);
  $('staked').textContent = fmt(S.staked + now); $('roundCount').textContent = S.hand - 1;
  const sign = n => (n > 0 ? '+' : '') + fmt(n);
  const card = (r, live) => {
    const rows = [...r.rows].sort((a, b) => b[2] - a[2]), wins = rows.filter(x => x[2] > 0);
    const who = live ? 'in corso' : wins.length ? wins.slice(0, 3).map(x => S.players[x[0]].name).join(', ') + (wins.length > 3 ? ` e altri ${wins.length - 3}` : '') : 'in pari';
    const d = el('details', { open: opened.has(r.hand) },
      el('summary', {}, el('b', { textContent: `Giocata ${r.hand}` }), el('strong', { textContent: fmt(r.staked) }),
        el('small', { textContent: live ? who : wins.length ? `Vince ${who}` : r.left ? 'Piatto rimasto in tavola' : 'Finita in pari' }), el('small', { textContent: 'giocate in totale' })),
      ...rows.map(x => el('p', {}, el('span', { textContent: S.players[x[0]].name }), el('small', { textContent: x[1] ? `ha messo ${fmt(x[1])}` : '' }),
        el('b', { className: x[2] > 0 ? 'up' : '', textContent: sign(x[2]) }))));
    d.ontoggle = () => { d.open ? opened.add(r.hand) : opened.delete(r.hand); };
    return d;
  };
  const live = { hand: S.hand, staked: now, rows: S.players.map((p, i) => [i, p.bet, p.balance - p.buyin - p.base]).filter(x => x[1] || x[2]) };
  $('roundList').replaceChildren(card(live, true), ...all.map(r => card(r)));
  $('allRounds').hidden = all.length >= S.roundCount;
}
$('allRounds').onclick = () => run(async () => { older = (await post('rounds', { code: seat.code, token: seat.token })).rounds; renderRounds(); });
function setAmount(n) { $('amount').value = n || ''; dock(); }
function dock() {
  const p = me(); if (!p) return;
  const n = amount(), c = Math.min(toCall(), p.balance), out = busy || p.left || p.folded;
  $('balance').textContent = fmt(p.balance);
  $('bet').textContent = n && n === p.balance ? `Tutto: ${fmt(n)}` : n ? `Punta ${fmt(n)}` : 'Punta';
  $('bet').disabled = out || !n || n > p.balance;
  $('call').textContent = c > 0 ? `Vedo ${fmt(c)}` : 'Tutto';
  $('call').disabled = out || !p.balance;
  $('fold').disabled = out; $('fold').textContent = p.folded ? 'Hai passato' : 'Passo';
}
$('amount').oninput = () => { const v = $('amount').value.replace(/\D/g, '').slice(0, 12); if (v !== $('amount').value) $('amount').value = v; dock(); };
$('clear').onclick = () => setAmount(0);
$('bet').onclick = async () => { if (await act('bet', { amount: amount() })) setAmount(0); };
$('call').onclick = async () => {
  const c = Math.min(toCall(), me().balance);
  if (c <= 0) return setAmount(me().balance); // "Tutto" prepara la puntata, poi si conferma con Punta
  if (await act('bet', { amount: c })) setAmount(0);
};
$('fold').onclick = () => sheet('Passi questa giocata?', [], 'Passo', hand => act('fold', { hand }));
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => tab(b.dataset.tab);
function tab(t) {
  for (const b of document.querySelectorAll('[data-tab]')) { const on = b.dataset.tab === t; b.setAttribute('aria-selected', on); $(b.dataset.tab).hidden = !on; }
}

/* ---------- finestre ---------- */
function sheet(title, body, okText, onOk, kind = 'x') {
  const hand = S.hand, cancel = el('button', { type: 'button', textContent: okText ? 'Annulla' : 'Chiudi' });
  cancel.onclick = () => $('dlg').close();
  const ok = okText && el('button', { className: 'gold', textContent: okText });
  $('dlgForm').replaceChildren(el('h2', { textContent: title }), ...body, el('div', { className: 'row' }, cancel, ...(ok ? [ok] : [])));
  $('dlgForm').onsubmit = async e => { e.preventDefault(); if (onOk && await onOk(hand)) $('dlg').close(); };
  if (!$('dlg').open) $('dlg').showModal();
  dlgOpen = kind;
}
$('dlg').onclose = () => { dlgOpen = null; document.body.append($('toast')); };
const small = t => el('p', { className: 'small', textContent: t });
const numField = (label, value = '') => {
  const i = el('input', { type: 'number', inputMode: 'numeric', min: 1, step: 1, value, required: true });
  return [el('label', {}, label, i), i];
};

$('award').onclick = () => {
  const pot = S.pot, [field, n] = numField('Quante fiches', pot); n.max = pot;
  const inHand = seated().filter(p => !p.folded);
  const boxes = (inHand.length ? inHand : seated()).map(p => { const c = el('input', { type: 'checkbox', value: p.id }); return el('label', {}, c, p.name); });
  sheet(`Chi vince ${fmt(pot)}?`, [el('div', { className: 'list' }, ...boxes), small('Più vincitori si dividono la somma. Per un piatto a parte, assegna prima una quantità e poi il resto.'), field], 'Assegna', hand => {
    const winners = boxes.map(b => b.firstChild).filter(c => c.checked).map(c => c.value);
    if (!winners.length) { toast('Scegli chi vince'); return false; }
    return act('award', { hand, pot, winners, amount: Number(n.value) });
  }, 'award');
};
$('ante').onclick = () => {
  const [field, n] = numField('Fiches a testa', store.get('invito') || denominations()[1]);
  sheet('Invito', [small('Tutti quelli in gioco mettono la stessa somma nel piatto.'), field], 'Metti nel piatto', hand => { store.set('invito', Number(n.value)); return act('ante', { hand, amount: Number(n.value) }); });
};
$('undo').onclick = () => { const rev = S.rev; sheet('Annullare l’ultima mossa?', [small(`Ultima mossa: ${S.undo}.`)], 'Annulla mossa', () => act('undo', { rev })); };
$('next').onclick = () => sheet('Nuova giocata?', [small(S.pot ? `Il piatto di ${fmt(S.pot)} resta in tavola. Le puntate e i passo si azzerano.` : 'Le puntate e i passo si azzerano.')], 'Nuova giocata', hand => act('nextHand', { hand }));

function playerSheet(id) {
  const p = S.players.find(x => x.id === id), body = [];
  const btn = (t, fn) => { const b = el('button', { type: 'button', textContent: t }); b.onclick = fn; return b; };
  const done = async pr => { if (await pr) $('dlg').close(); };
  body.push(small(`Ha ${fmt(p.balance)} fiches, ne ha ricevute ${fmt(p.buyin)}.`));
  if (id !== seat.id && !p.left && !me().left) body.push(btn('Dai fiches', () => {
    const [f, n] = numField('Quante fiches', amount() || ''); n.max = me().balance;
    sheet(`Dai fiches a ${p.name}`, [small('Passano dalle tue alle sue, senza andare nel piatto. Utile quando si gioca contro il banco.'), f], 'Dai', () => act('pay', { to: id, amount: Number(n.value) }));
  }));
  if (isHost()) {
    const change = (title, ok, sign) => () => {
      const [f, n] = numField('Quante fiches', sign > 0 ? S.start : '');
      sheet(title, [f], ok, () => act('adjust', { player: id, amount: sign * Number(n.value) }));
    };
    body.push(btn('Ricarica', change(`Ricarica ${p.name}`, 'Aggiungi', 1)), btn('Restituisci alla cassa', change(`Togli fiches a ${p.name}`, 'Togli', -1)));
    if (id !== S.host) {
      body.push(btn('Link di rientro', () => run(async () => {
        const { token } = await post('act', { type: 'rejoin', code: seat.code, token: seat.token, player: id });
        const url = `${location.origin}/#${S.code}.${token}`;
        sheet(`Rientro di ${p.name}`, [small('Mandalo solo a questa persona: apre il suo posto su un altro telefono.'), small(url), share(url, 'Il tuo posto al tavolo')]);
      })));
      if (!p.left) body.push(btn('Passa la cassa', () => sheet(`${p.name} diventa cassiere?`, [], 'Passa la cassa', () => act('host', { player: id }))));
      body.push(btn(p.left ? 'Fai tornare al tavolo' : 'Togli dal tavolo', () => done(act('seat', { player: id }))));
    }
  }
  sheet(p.name, body);
}
function share(url, title) {
  const b = el('button', { type: 'button', className: 'gold', textContent: navigator.share ? 'Condividi' : 'Copia il link' });
  b.onclick = async () => {
    try { if (navigator.share) await navigator.share({ title, url }); else { await navigator.clipboard.writeText(url); toast('Link copiato'); } }
    catch (e) { if (e.name !== 'AbortError') toast('Copia il link a mano'); }
  };
  return b;
}
function invite() {
  if (!S) return;
  const url = `${location.origin}/#${S.code}`, q = qrcode(0, 'M');
  q.addData(url); q.make();
  const box = el('div', { className: 'qr' }); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  sheet('Invita al tavolo', [el('div', { className: 'code', textContent: S.code }), box, small('Inquadra il QR, oppure manda il link: il codice è già inserito.'), small(url), share(url, 'Vieni al tavolo')]);
}
$('invite').onclick = invite;

/* ---------- avvio ---------- */
function start() {
  const h = location.hash.slice(1), re = h.match(/^([A-Z2-9]{5})\.([\w-]{24})$/i);
  if (re) return run(async () => { sit(await post('resume', { code: re[1], token: re[2] })); }).then(ok => ok || goHome());
  const last = store.get('posto'), code = h.toUpperCase();
  if (/^[A-Z2-9]{5}$/.test(code) && last?.code !== code) { goHome(); $('joinCode').value = code; $('joinName').focus(); return; }
  if (last) sit(last); else goHome();
}
addEventListener('hashchange', () => { if (location.hash.length > 1) { if (seat) goHome(); start(); } });
tab('play');
start();
