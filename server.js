const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const G = require('./game');

const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA, 'tavoli.json');
const PUBLIC = path.join(__dirname, 'public');
const MAX_TABLES = 1000, EXPIRE = 72 * 3600e3;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const tables = new Map();
const streams = new Map(); // codice -> Set di { res, id }

try { for (const t of JSON.parse(fs.readFileSync(FILE, 'utf8'))) tables.set(t.code, t); }
catch (e) { if (e.code !== 'ENOENT') console.error('Salvataggio non leggibile:', e.message); }

let timer = null;
function save() {
  timer ??= setTimeout(() => { timer = null; saveNow(); }, 500);
}
function saveNow() {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify([...tables.values()]), { mode: 0o600 });
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.error('Salvataggio non riuscito:', e.message); }
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { saveNow(); process.exit(0); });

setInterval(() => {
  const old = Date.now() - EXPIRE;
  for (const [c, t] of tables) if (t.touched < old && !streams.get(c)?.size) { tables.delete(c); save(); }
  for (const set of streams.values()) for (const s of set) s.res.write(': vivo\n\n');
}, 20e3).unref();

function push(t, s) {
  const msg = { state: G.view(t), online: [...new Set([...(streams.get(t.code) || [])].map(x => x.id))] };
  // La copia completa va solo al cassiere: serve se il server si riavvia.
  if (s.id === t.host) msg.backup = G.backup(t);
  s.res.write(`data: ${JSON.stringify(msg)}\n\n`);
}
const broadcast = t => { for (const s of streams.get(t.code) || []) push(t, s); };
function changed(t) { t.rev++; t.touched = Date.now(); save(); broadcast(t); }

const err = (m, s) => new G.GameError(m, s);
const table = code => tables.get(String(code || '').toUpperCase()) || (() => { throw err('Tavolo non trovato: controlla il codice', 404); })();
const auth = (t, token) => t.players.find(p => p.token === token) || (() => { throw err('Accesso non valido', 401); })();
const room = () => { if (tables.size >= MAX_TABLES) throw err('Troppi tavoli aperti, riprova più tardi', 503); };

const api = {
  create(b) {
    room();
    let code; do code = G.newCode(); while (tables.has(code));
    const { table: t, player } = G.createTable(b, code);
    tables.set(code, t); changed(t);
    return { code, id: player.id, token: player.token };
  },
  join(b) {
    const t = table(b.code), p = G.addPlayer(t, b.player);
    changed(t);
    return { code: t.code, id: p.id, token: p.token };
  },
  resume(b) { const t = table(b.code), p = auth(t, b.token); return { code: t.code, id: p.id, token: p.token }; },
  act(b) {
    const t = table(b.code), out = G.act(t, auth(t, b.token), b);
    if (!out) changed(t);
    return out || {};
  },
  rounds(b) { const t = table(b.code); auth(t, b.token); return { rounds: t.rounds }; },
  restore(b) {
    const t = G.restore(b.backup);
    if (!tables.has(t.code)) { room(); tables.set(t.code, t); changed(t); }
    return {};
  },
};

async function body(req) {
  let s = '';
  req.setEncoding('utf8');
  for await (const c of req) { s += c; if (s.length > 1_000_000) throw err('Richiesta troppo grande', 413); }
  try { const b = JSON.parse(s); if (b && typeof b === 'object') return b; } catch {}
  throw err('Richiesta non valida');
}

const server = http.createServer(async (req, res) => {
  const json = (code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') return json(200, { ok: true });
    if (url.pathname === '/api/stream' && req.method === 'GET') {
      const t = table(url.searchParams.get('code')), p = auth(t, url.searchParams.get('token'));
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
      const s = { res, id: p.id };
      if (!streams.has(t.code)) streams.set(t.code, new Set());
      const set = streams.get(t.code);
      set.add(s); broadcast(t);
      res.on('close', () => { set.delete(s); if (tables.has(t.code)) broadcast(t); });
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      if (req.method !== 'POST' || !Object.hasOwn(api, name)) throw err('Non trovato', 404);
      return json(200, api[name](await body(req)));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw err('Metodo non ammesso', 405);
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep)) throw err('Non trovato', 404);
    const buf = await fs.promises.readFile(file).catch(() => { throw err('Non trovato', 404); });
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  } catch (e) {
    if (!(e instanceof G.GameError) && !(e instanceof URIError)) console.error(e);
    if (!res.headersSent) json(e.status || (e instanceof URIError ? 400 : 500), { error: e.status ? e.message : 'Qualcosa è andato storto' });
    else res.end();
  }
});
server.listen(PORT, () => console.log(`Fiches in ascolto sulla porta ${PORT}`));
