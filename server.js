// Festivalspillet – server uden eksterne afhængigheder (Node 18+).
// Real-time via Server-Sent Events (server -> browser) + almindelige POST-kald (browser -> server).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { POSTS, ROUTES, STAGE, AVATARS, COLORS, inRect, normalizeFestival } from './public/world.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- Konfiguration ----------
const MAX_PLAYERS = Math.max(1, parseInt(process.env.MAX_PLAYERS || '6', 10));
const PORT = parseInt(process.env.PORT || '3000', 10);
const SESSION_TTL_MS = parseFloat(process.env.SESSION_TTL_HOURS || '12') * 3600_000;
const MAX_SESSIONS = parseInt(process.env.MAX_SESSIONS || '500', 10);
// Festival og spørgsmål ligger i eksterne filer, som kan ændres, mens serveren kører.
// FESTIVAL_CONFIG / QUESTIONS_CONFIG kan pege på filer uden for projektet.
const FESTIVAL_FILE = path.resolve(__dirname, process.env.FESTIVAL_CONFIG || 'config/festival.json');
const QUESTIONS_FILE = path.resolve(__dirname, process.env.QUESTIONS_CONFIG || 'config/questions.json');
const MEDIA_DIR = path.resolve(__dirname, process.env.MEDIA_DIR || 'media');
let FESTIVAL, QUESTIONS, STAMPS_REQUIRED;

function loadConfig() {
  const fest = normalizeFestival(JSON.parse(fs.readFileSync(FESTIVAL_FILE, 'utf8')));
  const qraw = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8'));
  const qs = qraw.questions || qraw;
  if (!fest.festivalName) throw new Error(`festival.name mangler i ${FESTIVAL_FILE}`);
  if (!fest.headliners.length) throw new Error(`artists.headliners skal have mindst ét hovednavn i ${FESTIVAL_FILE}`);
  for (const id of Object.keys(POSTS)) {
    if (!Array.isArray(qs[id]) || qs[id].length === 0) throw new Error(`Mangler spørgsmål til posten "${id}" i ${QUESTIONS_FILE}`);
  }
  FESTIVAL = fest;
  QUESTIONS = qs;
  STAMPS_REQUIRED = Math.min(
    Object.values(POSTS).filter((p) => p.kind === 'station').length,
    parseInt(process.env.STAMPS_REQUIRED || FESTIVAL.stampsRequired || '3', 10),
  );
}
try { loadConfig(); } catch (e) { console.error('Kunne ikke læse konfigurationen:', e.message); process.exit(1); }
// Genindlæs automatisk, når filerne ændres (en fejl i filen beholder den gamle udgave)
for (const f of [FESTIVAL_FILE, QUESTIONS_FILE]) {
  fs.watchFile(f, { interval: 1500 }, () => {
    try { loadConfig(); console.log(`🔄 Genindlæste ${path.basename(f)}`); }
    catch (e) { console.error(`⚠️  ${path.basename(f)} kunne ikke læses – beholder den gamle udgave:`, e.message); }
  });
}

// Musik og band til browseren (ikke hemmeligt)
// media/finale-video.(mp4|webm|mov|m4v) bruges automatisk, hvis den findes og finaleVideo ikke er sat
// Alle varianter sendes, så browseren kan vælge et format, den kan afspille (fx mp4 til Safari, webm til andre)
function autoFinaleVideos() {
  return ['mp4', 'webm', 'mov', 'm4v'].map((ext) => `finale-video.${ext}`).filter((f) => fs.existsSync(path.join(MEDIA_DIR, f)));
}
function publicMedia() {
  const m = FESTIVAL.music || {}, b = FESTIVAL.band || {};
  return {
    music: { background: m.background || null, backgroundVolume: m.backgroundVolume ?? 0.35, finale: m.finale || null, finaleVolume: m.finaleVolume ?? 0.8, night: m.night || null, nightVolume: m.nightVolume ?? 0.4, finaleVideo: m.finaleVideo || null, finaleVideoFirst: m.finaleVideoFirst !== false, finaleVideoReveals: !!m.finaleVideoReveals, finaleVideoFiles: autoFinaleVideos(), noVideoProbe: true },
    band: { members: Array.isArray(b.members) ? b.members.slice(0, 6) : [], image: b.image || null },
    stay: (FESTIVAL.stay && typeof FESTIVAL.stay === 'object') ? FESTIVAL.stay : null,
  };
}
const WRONG_BEFORE_HELP = 2; // forkerte svar før man kan spørge holdet (alternativt: brug alle hints)
const SKIP_AFTER_WRONG = parseInt(process.env.SKIP_AFTER_WRONG || '5', 10); // nødudgang så ingen sidder fast for evigt
const ANSWER_COOLDOWN_MS = 1200;
const ONLINE_GRACE_MS = 15_000;


// ---------- Hjælpere ----------
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode(len = 6) {
  let s = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return s;
}
const newId = () => crypto.randomBytes(8).toString('hex');
const now = () => Date.now();

function normalize(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[.,!?'"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Deterministisk "tilfældig" rækkefølge pr. session (så plakaten afsløres i samme orden for alle)
function seededShuffle(arr, seedStr) {
  let seed = 0;
  for (const c of seedStr) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Sessioner ----------
/** @type {Map<string, any>} */
const sessions = new Map();

function createSession() {
  let id;
  do id = newCode(); while (sessions.has(id));
  const s = {
    id,
    created: now(),
    lastActive: now(),
    players: new Map(),
    clients: new Set(), // { res, pid }
    chat: [],
    help: new Map(), // rid -> request
    spectators: new Map(), // admin der ser med (tæller ikke med på holdet)
    finale: null,
    dirty: false,
    revealOrder: null,
  };
  s.revealOrder = lineupRevealOrder(id);
  sessions.set(id, s);
  return s;
}

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    route: p.route,
    x: Math.round(p.x * 100) / 100,
    y: Math.round(p.y * 100) / 100,
    dir: p.dir,
    moving: p.moving,
    online: isOnline(p),
    solved: [...p.solved],
    atStage: atStage(p),
    admin: !!p.admin,
    sleep: p.sleep || null, // natten efter koncerten: { w: 'tent'|'house', x, y }
  };
}

function isOnline(p) {
  return p.conns > 0 || now() - p.lastSeen < ONLINE_GRACE_MS;
}
function atStage(p) {
  return p.solved.has('finale') && inRect(STAGE.crowd, p.x, p.y);
}

function stampsOf(p) {
  let n = 0;
  for (const id of p.solved) if (POSTS[id]?.kind === 'station') n++;
  return n;
}

function perPlayerRequired() {
  return 2 + STAMPS_REQUIRED + 1; // to bomme på ruten + stempler + Scenevagten
}

// Holdregel: er I flere, skal ALLE stande være klaret af mindst én på holdet, før Scenevagten lukker op.
// Spiller man alene, skal man selv have STAMPS_REQUIRED stempler.
const STATION_IDS = Object.keys(POSTS).filter((k) => POSTS[k].kind === 'station');
const teamMode = (s) => s.players.size > 1;
function teamStations(s) {
  const got = new Set();
  for (const p of s.players.values()) for (const id of p.solved) if (POSTS[id]?.kind === 'station') got.add(id);
  return got;
}
function teamProgress(s) {
  let solved = 0;
  if (teamMode(s)) {
    for (const p of s.players.values()) for (const id of p.solved) if (POSTS[id]?.kind === 'gate') solved++;
    solved += teamStations(s).size;
    const required = s.players.size * 3 + STATION_IDS.length; // 2 bomme + Scenevagten pr. spiller + alle stande
    return { solved, required, ratio: Math.min(1, solved / required) };
  }
  for (const p of s.players.values()) {
    let gates = 0;
    for (const id of p.solved) if (POSTS[id]?.kind === 'gate') gates++;
    solved += gates + Math.min(stampsOf(p), STAMPS_REQUIRED);
  }
  const required = Math.max(1, s.players.size * perPlayerRequired());
  return { solved, required, ratio: Math.min(1, solved / required) };
}

// Rækkefølgen kunstnernes bogstaver afsløres i (ens for hele holdet):
// først forbogstavet i hvert navn, derefter resten i tilfældig orden.
function lineupRevealOrder(seed) {
  const firsts = [], rest = [];
  FESTIVAL.lineup.forEach((name, b) => {
    let first = true;
    [...name].forEach((c, i) => {
      if (!/[\p{L}\p{N}]/u.test(c)) return; // mellemrum og tegn vises altid
      (first ? firsts : rest).push(`${b}:${i}`);
      first = false;
    });
  });
  return [...seededShuffle(firsts, seed), ...seededShuffle(rest, seed + 'x')];
}

// Plakaten – kun de afslørede dele sendes til browseren.
// Under spillet afsløres KUN kunstnerne, bogstav for bogstav (højst 80 %).
// Festivalnavn, dato, sted og hovednavn sendes først, når finalen er i gang.
function posterView(s) {
  const prog = teamProgress(s);
  const full = !!s.finale;
  const order = s.revealOrder;
  const shown = full ? order.length : Math.floor(prog.ratio * 0.8 * order.length);
  const set = new Set(order.slice(0, shown));
  return {
    final: full,
    lineup: FESTIVAL.lineup.map((name, b) =>
      [...name].map((c, i) => (!/[\p{L}\p{N}]/u.test(c) || full || set.has(`${b}:${i}`) ? c : null))),
    name: full ? FESTIVAL.festivalName : null,
    tagline: full ? FESTIVAL.tagline : null,
    date: full ? FESTIVAL.date : null,
    place: full ? FESTIVAL.place : null,
    headliner: full ? FESTIVAL.headliner : null,
    headliners: full ? FESTIVAL.headliners : null,
    headlinerCount: FESTIVAL.headliners.length,
    revealed: shown,
    total: order.length,
    progress: prog,
  };
}


function send(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(s, event, data, exceptPid = null) {
  for (const c of s.clients) if (c.pid !== exceptPid) send(c.res, event, data);
}
function broadcastPlayers(s) {
  broadcast(s, 'players', { players: [...s.players.values()].map(publicPlayer) });
}

// ---------- Tilskuer (admin ser med) ----------
// Kun til tilskuere: hvor hver spiller er i gang, og med hvilket spørgsmål (inkl. svaret, så admin kan hjælpe)
function watchView(s) {
  const out = {};
  for (const p of s.players.values()) {
    let cur = null;
    if (p.cur && !p.solved.has(p.cur.post) && p.assigned[p.cur.post]) {
      const a = p.assigned[p.cur.post];
      const q = QUESTIONS[p.cur.post]?.[a.qi];
      if (q) cur = {
        post: p.cur.post, postName: POSTS[p.cur.post].name, emoji: POSTS[p.cur.post].emoji, q: q.q,
        answer: answerText(q, q.type === 'choice' ? q.answer : q.answers?.[0]),
        wrong: a.wrong, hints: a.hintsUsed, hintsTotal: q.hints?.length || 0, age: now() - p.cur.at,
      };
    }
    out[p.id] = { cur };
  }
  return out;
}
function broadcastWatch(s) {
  if (!s.spectators.size) return;
  const w = watchView(s);
  for (const c of s.clients) if (c.spec) send(c.res, 'watch', w);
}
const SPECTATOR_ACTIONS = new Set(['chat', 'suggest', 'adminFinale', 'admin']);
const specTries = new Map(); // ip -> { n, t }

function checkFinale(s, force = false) {
  if (s.finale) return;
  const online = [...s.players.values()].filter(isOnline);
  if (online.length === 0) return;
  if (force || online.every(atStage)) {
    s.finale = { at: now() };
    broadcast(s, 'finale', {
      poster: posterView(s),
      teaser: FESTIVAL.headlinerTeaser,
      message: FESTIVAL.finaleMessage,
      players: online.map((p) => p.name),
    });
  }
}

// ---------- Spørgsmål ----------
function publicQuestion(q, a) {
  return {
    q: q.q,
    type: q.type,
    options: q.type === 'choice' ? q.options : undefined,
    hintsTotal: q.hints?.length || 0,
    hints: (q.hints || []).slice(0, a.hintsUsed),
    wrong: a.wrong,
  };
}
function canSkip(q, a) {
  return SKIP_AFTER_WRONG > 0 && a.wrong >= SKIP_AFTER_WRONG && a.hintsUsed >= (q.hints?.length || 0);
}
function canAskTeam(q, a) {
  return a.hintsUsed >= (q.hints?.length || 0) || a.wrong >= WRONG_BEFORE_HELP;
}

function assignQuestion(s, p, postId) {
  if (p.assigned[postId] && QUESTIONS[postId][p.assigned[postId].qi]) return p.assigned[postId];
  delete p.assigned[postId];
  const pool = QUESTIONS[postId];
  // Undgå at give samme spørgsmål som holdkammerater ved samme post, så alle får noget nyt
  const taken = new Set();
  for (const o of s.players.values()) if (o.assigned[postId]) taken.add(o.assigned[postId].qi);
  const free = pool.map((_, i) => i).filter((i) => !taken.has(i));
  const choices = free.length ? free : pool.map((_, i) => i);
  const qi = choices[Math.floor(Math.random() * choices.length)];
  p.assigned[postId] = { qi, hintsUsed: 0, wrong: 0, lastAnswer: 0 };
  return p.assigned[postId];
}

function checkAnswer(q, answer) {
  if (q.type === 'choice') return Number(answer) === q.answer;
  const a = normalize(answer);
  return (q.answers || []).some((x) => normalize(x) === a);
}

function answerText(q, answer) {
  if (q.type === 'choice') return q.options[Number(answer)] ?? '';
  return String(answer ?? '').slice(0, 80);
}

function markSolved(s, p, postId, answerShown) {
  if (p.solved.has(postId)) return;
  p.solved.add(postId);
  s.dirty = true;
  const post = POSTS[postId];
  broadcast(s, 'solved', { pid: p.id, name: p.name, avatar: p.avatar, post: postId, postName: post.name });
  broadcast(s, 'poster', posterView(s));
  broadcastWatch(s);
  for (const h of s.help.values()) {
    if (h.pid === p.id && h.post === postId && !h.done) {
      h.done = true;
      broadcast(s, 'helpdone', { rid: h.rid, answer: answerShown });
    }
  }
}

// ---------- Julegaven ----------
// Koden sendes aldrig til browseren; kun teksterne og et "versionsnummer" (hash), så en ny kode låser gaven igen.
const normGift = (c) => String(c ?? '').toUpperCase().replace(/\s+/g, '');
function giftInfo() {
  const g = FESTIVAL.gift;
  if (!g || typeof g !== 'object') return { enabled: false };
  const code = normGift(g.code);
  return {
    enabled: true,
    needsCode: !!code,
    version: crypto.createHash('sha256').update('gift:' + code).digest('hex').slice(0, 12),
    intro: g.intro || 'Du har fået en julegave! 🎁',
    hint: g.hint || 'Indtast koden for at pakke den op',
    title: g.title || 'Glædelig jul! 🎄',
    message: g.message || '',
    button: g.button || 'Start spillet',
  };
}
const giftTries = new Map(); // ip -> { n, t }

// ---------- Admin / dev ----------
// Nøglen sættes med ADMIN_KEY (miljøvariabel) eller adminKey i festival.json. Tom = admin slået fra.
function adminKey() {
  const k = String(process.env.ADMIN_KEY || FESTIVAL.adminKey || '').trim();
  return k.length >= 6 ? k : null;
}
const ADMIN_STAGE = { x: STAGE.x + STAGE.w / 2 - 0.5, y: STAGE.crowd.y + 3.5 };
const ADMIN_PLAZA = { x: 24.5, y: 18.5 };
// Marker poster som løst uden at spamme holdet med en besked pr. post
function adminSolve(s, p, ids) {
  for (const id of ids) {
    if (!POSTS[id] || p.solved.has(id)) continue;
    p.solved.add(id);
    for (const h of s.help.values()) if (h.pid === p.id && h.post === id && !h.done) { h.done = true; broadcast(s, 'helpdone', { rid: h.rid, answer: '(sprunget over)' }); }
  }
  s.dirty = true;
  broadcast(s, 'poster', posterView(s));
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 40_000) { // plads til et lille profilbillede
        reject(new Error('for stor'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel.startsWith('/media/')) return serveMedia(req, res, rel.slice('/media/'.length));
  if (rel === '/' || rel.startsWith('/s/')) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'Nej' });
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'Ikke fundet' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

function authPlayer(s, body) {
  const id = String(body.pid || '');
  const p = s.players.get(id) || s.spectators.get(id);
  if (!p || p.token !== body.token) return null;
  p.lastSeen = now();
  s.lastActive = now();
  return p;
}

// Musik og billeder fra media-mappen (med Range-understøttelse, så lyd kan spoles og loope i alle browsere)
const MEDIA_MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
function serveMedia(req, res, rel) {
  const file = path.normalize(path.join(MEDIA_DIR, rel));
  if (!file.startsWith(MEDIA_DIR + path.sep)) return json(res, 403, { error: 'Nej' });
  const type = MEDIA_MIME[path.extname(file).toLowerCase()];
  if (!type) return json(res, 415, { error: 'Filtypen understøttes ikke' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { error: 'Ikke fundet' });
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), st.size - 1) : st.size - 1;
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const postIdOf = (body) => String(body.post || '');
// Profilbilleder: lille JPEG/PNG/WebP som data-URL (ca. 3-8 KB). Alt andet afvises.
const validPhoto = (d) => (typeof d === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d) && d.length <= 20000 ? d : null);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);

  if (parts[0] !== 'api') return serveStatic(req, res, url.pathname);

  try {
    // POST /api/sessions -> ny session
    if (req.method === 'POST' && parts[1] === 'sessions' && parts.length === 2) {
      if (sessions.size >= MAX_SESSIONS) return json(res, 503, { error: 'Serveren er fuld lige nu. Prøv igen senere.' });
      const s = createSession();
      return json(res, 200, { id: s.id, maxPlayers: MAX_PLAYERS });
    }

    // GET /api/gift -> tekster   POST /api/gift {code} -> åbn gaven
    if (parts[1] === 'gift') {
      if (req.method === 'GET') return json(res, 200, giftInfo());
      if (req.method !== 'POST') return json(res, 405, { error: 'Metode ikke tilladt' });
      const ip = req.socket.remoteAddress || '';
      const tr = giftTries.get(ip) || { n: 0, t: now() };
      if (now() - tr.t > 60_000) { tr.n = 0; tr.t = now(); }
      tr.n++; giftTries.set(ip, tr);
      if (tr.n > 20) return json(res, 429, { error: 'For mange forsøg – vent et minut' });
      const body = await readBody(req);
      const info = giftInfo();
      if (!info.enabled || !info.needsCode || normGift(body.code) === normGift(FESTIVAL.gift.code)) return json(res, 200, { ok: true, version: info.version });
      return json(res, 403, { error: 'Det var ikke den rigtige kode – prøv igen' });
    }

    if (parts[1] !== 's' || !parts[2]) return json(res, 404, { error: 'Ukendt' });
    const s = sessions.get(parts[2].toUpperCase());
    if (!s) return json(res, 404, { error: 'Spillet findes ikke (eller er udløbet). Tjek koden.' });
    const action = parts[3] || '';

    // GET /api/s/:id -> info
    if (req.method === 'GET' && action === '') {
      return json(res, 200, {
        id: s.id,
        players: s.players.size,
        maxPlayers: MAX_PLAYERS,
        avatars: AVATARS,
        colors: COLORS,
        taken: [...s.players.values()].map((p) => ({ name: p.name, avatar: p.avatar })),
      });
    }

    // GET /api/s/:id/events?pid&token -> SSE
    if (req.method === 'GET' && action === 'events') {
      const p = authPlayer(s, { pid: url.searchParams.get('pid'), token: url.searchParams.get('token') });
      if (!p) return json(res, 401, { error: 'Ukendt spiller' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 2000\n\n');
      const client = { res, pid: p.id, spec: !!p.spectator };
      s.clients.add(client);
      p.conns++;
      send(res, 'init', {
        me: p.id,
        spectator: !!p.spectator,
        watch: p.spectator ? watchView(s) : undefined,
        config: { maxPlayers: MAX_PLAYERS, stampsRequired: STAMPS_REQUIRED, ...publicMedia() },
        players: [...s.players.values()].map(publicPlayer),
        poster: posterView(s),
        chat: s.chat.slice(-50),
        help: [...s.help.values()].filter((h) => !h.done),
        photos: Object.fromEntries([...s.players.values()].filter((x) => x.photo).map((x) => [x.id, x.photo])),
        finale: s.finale
          ? { poster: posterView(s), teaser: FESTIVAL.headlinerTeaser, message: FESTIVAL.finaleMessage, players: [] }
          : null,
      });
      s.dirty = true;
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => {
        clearInterval(keepAlive);
        s.clients.delete(client);
        p.conns = Math.max(0, p.conns - 1);
        p.lastSeen = now();
        s.dirty = true;
      });
      return;
    }

    if (req.method !== 'POST') return json(res, 405, { error: 'Metode ikke tilladt' });
    const body = await readBody(req);

    // POST /api/s/:id/join {spectate:true, key} -> se med som admin (tæller ikke med på holdet)
    if (action === 'join' && body.spectate) {
      const old = s.spectators.get(String(body.pid || ''));
      if (old && old.token === body.token) return json(res, 200, { pid: old.id, token: old.token, spectator: true, rejoined: true });
      const ip = req.socket.remoteAddress || '';
      const tr = specTries.get(ip) || { n: 0, t: now() };
      if (now() - tr.t > 60_000) { tr.n = 0; tr.t = now(); }
      tr.n++; specTries.set(ip, tr);
      const key = adminKey();
      if (!key || tr.n > 10 || String(body.key || '') !== key) return json(res, 403, { error: 'Forkert admin-nøgle' });
      if (s.spectators.size >= 4) return json(res, 403, { error: 'Der er allerede 4, der ser med' });
      const sp = {
        id: newId(), token: newId() + newId(),
        name: String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 16) || 'Admin',
        avatar: '👁️', color: '#6b7280', spectator: true, admin: true, conns: 0, lastSeen: now(),
      };
      s.spectators.set(sp.id, sp);
      s.lastActive = now();
      console.log(`👁️  ${sp.name} ser med i spil ${s.id}`);
      broadcast(s, 'toast', { text: `👁️ ${sp.name} (admin) ser med` });
      return json(res, 200, { pid: sp.id, token: sp.token, spectator: true });
    }

    // POST /api/s/:id/join
    if (action === 'join') {
      const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
      const avatar = AVATARS.includes(body.avatar) ? body.avatar : AVATARS[0];
      const color = COLORS.includes(body.color) ? body.color : COLORS[0];
      const photo = validPhoto(body.photo);
      const existing = s.players.get(String(body.pid || ''));
      if (existing && existing.token === body.token) {
        if (name) existing.name = name;
        existing.avatar = avatar;
        existing.color = color;
        if (body.photo !== undefined && existing.photo !== photo) { existing.photo = photo; broadcast(s, 'photo', { pid: existing.id, data: photo }); }
        existing.lastSeen = now();
        s.dirty = true;
        return json(res, 200, { pid: existing.id, token: existing.token, rejoined: true });
      }
      if (!name) return json(res, 400, { error: 'Skriv dit navn' });
      if (s.players.size >= MAX_PLAYERS)
        return json(res, 403, { error: `Spillet er fuldt (maks ${MAX_PLAYERS} spillere).` });
      // Fordel spillerne på startstederne, så man starter forskellige steder
      const counts = ROUTES.map((r) => [...s.players.values()].filter((p) => p.route === r.id).length);
      const min = Math.min(...counts);
      const ri = counts.indexOf(min);
      const route = ROUTES[ri];
      const off = min * 0.8;
      const p = {
        id: newId(),
        token: newId() + newId(),
        name,
        avatar,
        color,
        route: route.id,
        x: route.spawn[0] + (min % 2 ? off : -off) * 0.5,
        y: route.spawn[1],
        dir: 'down',
        moving: false,
        solved: new Set(),
        assigned: {},
        conns: 0,
        lastSeen: now(),
        photo,
      };
      s.players.set(p.id, p);
      if (photo) broadcast(s, 'photo', { pid: p.id, data: photo });
      s.lastActive = now();
      s.dirty = true;
      broadcast(s, 'toast', { text: `${avatar} ${name} er ankommet til ${route.name}` });
      broadcast(s, 'poster', posterView(s));
      return json(res, 200, { pid: p.id, token: p.token });
    }

    const p = authPlayer(s, body);
    if (!p) return json(res, 401, { error: 'Ukendt spiller – deltag igen.' });
    if (p.spectator && !SPECTATOR_ACTIONS.has(action)) return json(res, 403, { error: 'Du ser med som admin og kan ikke spille med' });

    switch (action) {
      case 'move': {
        const x = Number(body.x), y = Number(body.y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          p.x = Math.max(0, Math.min(60, x));
          p.y = Math.max(0, Math.min(60, y));
          p.dir = ['up', 'down', 'left', 'right'].includes(body.dir) ? body.dir : p.dir;
          p.moving = !!body.moving;
          s.dirty = true;
          checkFinale(s);
        }
        return json(res, 200, { ok: true });
      }

      case 'post': {
        const postId = String(body.post);
        const post = POSTS[postId];
        if (!post) return json(res, 400, { error: 'Ukendt post' });
        if (p.solved.has(postId)) return json(res, 200, { solved: true, post: postId });
        if (post.final && teamMode(s)) {
          const got = teamStations(s), missing = STATION_IDS.filter((k) => !got.has(k));
          if (missing.length) return json(res, 200, { locked: true, team: true, post: postId, missing, have: got.size, total: STATION_IDS.length });
        } else if (post.final && stampsOf(p) < STAMPS_REQUIRED) {
          return json(res, 200, { locked: true, post: postId, need: STAMPS_REQUIRED - stampsOf(p), stamps: stampsOf(p) });
        }
        const a = assignQuestion(s, p, postId);
        const q = QUESTIONS[postId][a.qi] || QUESTIONS[postId][(a.qi = 0)];
        p.cur = { post: postId, at: now() };
        broadcastWatch(s);
        return json(res, 200, { post: postId, question: publicQuestion(q, a), canAskTeam: canAskTeam(q, a), canSkip: canSkip(q, a) });
      }

      case 'hint': {
        const postId = String(body.post);
        const a = p.assigned[postId];
        if (!a) return json(res, 400, { error: 'Intet spørgsmål' });
        const q = QUESTIONS[postId][a.qi] || QUESTIONS[postId][(a.qi = 0)];
        a.hintsUsed = Math.min((q.hints || []).length, a.hintsUsed + 1);
        broadcastWatch(s);
        return json(res, 200, { question: publicQuestion(q, a), canAskTeam: canAskTeam(q, a), canSkip: canSkip(q, a) });
      }

      case 'answer': {
        const postId = String(body.post);
        const a = p.assigned[postId];
        if (!a) return json(res, 400, { error: 'Intet spørgsmål' });
        if (p.solved.has(postId)) return json(res, 200, { correct: true });
        if (now() - a.lastAnswer < ANSWER_COOLDOWN_MS) return json(res, 429, { error: 'Vent lige et øjeblik…' });
        a.lastAnswer = now();
        const q = QUESTIONS[postId][a.qi] || QUESTIONS[postId][(a.qi = 0)];
        if (checkAnswer(q, body.answer)) {
          markSolved(s, p, postId, answerText(q, body.answer));
          return json(res, 200, { correct: true, stamps: stampsOf(p) });
        }
        a.wrong++;
        broadcastWatch(s);
        return json(res, 200, { correct: false, question: publicQuestion(q, a), canAskTeam: canAskTeam(q, a), canSkip: canSkip(q, a) });
      }

      case 'admin': {
        if (p.spectator) return json(res, 200, { admin: true });
        const key = adminKey();
        p.adminTries = (p.adminTries || 0) + 1;
        if (!key || p.adminTries > 10 || String(body.key || '') !== key) return json(res, 403, { error: 'Forkert admin-nøgle' });
        p.admin = true; s.dirty = true;
        console.log(`🛠️  ${p.name} er admin i spil ${s.id}`);
        return json(res, 200, { admin: true });
      }
      case 'adminSkip': {
        if (!p.admin) return json(res, 403, { error: 'Kun for admin' });
        if (!POSTS[postIdOf(body)]) return json(res, 400, { error: 'Ukendt post' });
        markSolved(s, p, postIdOf(body), '(sprunget over af admin)');
        return json(res, 200, { correct: true, skipped: true });
      }
      case 'adminGoto': {
        if (!p.admin) return json(res, 403, { error: 'Kun for admin' });
        const routeGates = Object.keys(POSTS).filter((k) => POSTS[k].route === p.route);
        const ids = [...routeGates];
        let pos = ADMIN_PLAZA;
        if (body.to === 'stage') {
          const stations = Object.keys(POSTS).filter((k) => POSTS[k].kind === 'station');
          const missing = Math.max(0, STAMPS_REQUIRED - stampsOf(p));
          ids.push(...stations.filter((k) => !p.solved.has(k)).slice(0, missing), 'finale');
          pos = ADMIN_STAGE;
        }
        adminSolve(s, p, ids);
        p.x = pos.x; p.y = pos.y;
        broadcast(s, 'toast', { text: `🛠️ ${p.name} sprang frem til ${body.to === 'stage' ? 'scenen' : 'festivalpladsen'}` });
        checkFinale(s);
        return json(res, 200, { x: pos.x, y: pos.y, solved: [...p.solved] });
      }
      case 'adminFinale': {
        if (!p.admin) return json(res, 403, { error: 'Kun for admin' });
        checkFinale(s, true);
        return json(res, 200, { ok: true });
      }

      case 'skip': {
        const postId = String(body.post);
        const a = p.assigned[postId];
        if (!a) return json(res, 400, { error: 'Intet spørgsmål' });
        const q = QUESTIONS[postId][a.qi] || QUESTIONS[postId][(a.qi = 0)];
        if (!canSkip(q, a)) return json(res, 400, { error: 'Prøv lidt mere først 🙂' });
        markSolved(s, p, postId, answerText(q, q.type === 'choice' ? q.answer : q.answers[0]));
        return json(res, 200, { correct: true, skipped: true });
      }

      case 'help': {
        const postId = String(body.post);
        const a = p.assigned[postId];
        if (!a) return json(res, 400, { error: 'Intet spørgsmål' });
        const q = QUESTIONS[postId][a.qi] || QUESTIONS[postId][(a.qi = 0)];
        if (!canAskTeam(q, a)) return json(res, 400, { error: 'Brug dine hints først' });
        const open = [...s.help.values()].find((h) => h.pid === p.id && h.post === postId && !h.done);
        if (open) return json(res, 200, { rid: open.rid });
        const h = {
          rid: newId(),
          pid: p.id,
          name: p.name,
          avatar: p.avatar,
          post: postId,
          postName: POSTS[postId].name,
          q: q.q,
          type: q.type,
          options: q.type === 'choice' ? q.options : undefined,
          hints: q.hints || [],
          suggestions: [],
          done: false,
          at: now(),
        };
        s.help.set(h.rid, h);
        broadcast(s, 'help', h);
        return json(res, 200, { rid: h.rid });
      }

      case 'suggest': {
        const h = s.help.get(String(body.rid));
        if (!h || h.done) return json(res, 400, { error: 'Spørgsmålet er allerede løst' });
        let text = String(body.text || '').trim().slice(0, 140);
        if (body.option !== undefined && h.options) text = h.options[Number(body.option)] ?? text;
        if (!text) return json(res, 400, { error: 'Tom besked' });
        const sug = { from: p.name, avatar: p.avatar, pid: p.id, text, at: now() };
        h.suggestions.push(sug);
        broadcast(s, 'suggest', { rid: h.rid, ...sug });
        return json(res, 200, { ok: true });
      }

      case 'emote': { // emoji-reaktion over hovedet (højst én i sekundet)
        const e = String(body.e || '');
        if (!['👋', '💃', '🎉', '❤️', '😂', '🤘', '👍', '🙌', '🥱', '😴'].includes(e)) return json(res, 400, { error: 'Ukendt reaktion' });
        if (now() - (p.lastEmote || 0) < 900) return json(res, 429, { error: 'Lige et øjeblik' });
        p.lastEmote = now();
        broadcast(s, 'emote', { pid: p.id, e });
        return json(res, 200, { ok: true });
      }
      case 'sleep': { // natten efter koncerten: man går i seng i sit telt eller i sommerhuset (where: null = står op igen)
        const w = body.where;
        if (w === null || w === undefined || w === '') p.sleep = null;
        else if (w === 'tent' || w === 'house') {
          const x = Number(body.x), y = Number(body.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return json(res, 400, { error: 'Ugyldig plads' });
          p.sleep = { w, x: Math.round(Math.max(0, Math.min(60, x)) * 100) / 100, y: Math.round(Math.max(0, Math.min(60, y)) * 100) / 100 };
        } else return json(res, 400, { error: 'Ukendt sted' });
        s.dirty = true;
        return json(res, 200, { ok: true });
      }
      case 'chat': {
        const text = String(body.text || '').trim().slice(0, 200);
        if (!text) return json(res, 400, { error: 'Tom besked' });
        const msg = { from: p.name, avatar: p.avatar, color: p.color, pid: p.id, text, at: now() };
        s.chat.push(msg);
        if (s.chat.length > 200) s.chat.shift();
        broadcast(s, 'chat', msg);
        return json(res, 200, { ok: true });
      }

      default:
        return json(res, 404, { error: 'Ukendt handling' });
    }
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: 'Serverfejl' });
  }
});

// Udsend positioner ~10 gange i sekundet, når noget har ændret sig
setInterval(() => {
  for (const s of sessions.values()) {
    if (s.dirty) {
      s.dirty = false;
      broadcastPlayers(s);
      checkFinale(s);
    }
  }
}, 100);

// Online-status og oprydning
setInterval(() => {
  const t = now();
  for (const s of sessions.values()) {
    s.dirty = true; // opdater online-status
    if (s.clients.size === 0 && t - s.lastActive > SESSION_TTL_MS) sessions.delete(s.id);
  }
}, 5_000);

server.listen(PORT, () => {
  console.log(`🎪 Festivalspillet kører på http://localhost:${PORT}  (maks ${MAX_PLAYERS} spillere pr. session, ${STAMPS_REQUIRED} stempler kræves)`);
});
