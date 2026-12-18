import {
  TILE, MAP, W, H, POSTS, LEGEND, ROUTES, STAGE, LABELS, SOLID, FUN, VILLAGE, ZONES,
  tileAt, postAt, zoneAt, inRect, AVATARS, COLORS,
} from './world.js';

// ====================================================================
// Hjælpere
// ====================================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, body) {
  const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(path, opts);
  let data = {};
  try { data = await res.json(); } catch { /* tom */ }
  if (!res.ok) throw new Error(data.error || `Fejl (${res.status})`);
  return data;
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) {
  $(id).classList.add('hidden');
  if (id === 'qModal') { G.currentPost = null; }
}
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
document.querySelectorAll('.modal').forEach((m) => m.addEventListener('pointerdown', (e) => { if (e.target === m) closeModal(m.id); }));

function toast(html, ms = 3500) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html;
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => el.remove(), ms);
  return el;
}

// Spilleridentitet gemmes pr. fane (sessionStorage): en genindlæsning fortsætter som samme
// spiller, mens en ny fane eller en anden enhed med samme kode bliver en ny spiller.
const tabStore = (() => { try { return window.sessionStorage; } catch { return null; } })();
const credsKey = (code) => `festival:${code}`;
const loadCreds = (code) => { try { return JSON.parse(tabStore.getItem(credsKey(code))); } catch { return null; } };
const saveCreds = (code, c) => { try { tabStore.setItem(credsKey(code), JSON.stringify(c)); tabStore.setItem('festival:last', code); } catch {} };

// Link der åbner spillet direkte med koden (GitHub Pages bruger #KODE, Node-serveren ?s=KODE).
// I claude.ai-artifacten findes der ikke et delbart link (window.__NO_LINK__).
function shareLink(code) {
  if (window.__NO_LINK__) return null;
  if (window.__PAGES__) return `${location.origin}${location.pathname}#${code}`;
  return `${location.origin}/?s=${code}`;
}
// QR-kode som andre i nærheden kan scanne for at komme direkte ind i spillet
function renderQr(el, code) {
  const url = shareLink(code);
  if (!el) return;
  if (!url || typeof qrcode === 'undefined') { el.hidden = true; return; }
  try {
    const q = qrcode(0, 'M');
    q.addData(url);
    q.make();
    el.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) + '<small>Scan for at være med</small>';
    el.hidden = false;
  } catch { el.hidden = true; }
}
async function share(code) {
  const url = shareLink(code);
  const text = `Kom med til festivalen! 🎪 Brug koden ${code}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'Festivalspillet', text, url }); return; } catch { /* annulleret */ }
  }
  try { await navigator.clipboard.writeText(url); toast('🔗 Link kopieret – send det til dit hold'); }
  catch { prompt('Kopiér linket:', url); }
}

// ====================================================================
// Global tilstand
// ====================================================================
const G = {
  code: null, pid: null, token: null,
  me: null,                 // min spiller (lokal position)
  players: new Map(),       // id -> spiller fra server (+ rx/ry til glat bevægelse)
  config: { stampsRequired: 3, maxPlayers: 6 },
  poster: null,
  helps: new Map(),         // rid -> hjælpeanmodning
  chat: [],
  unreadChat: 0,
  finale: null,
  currentPost: null,        // post der vises i spørgsmålsvinduet
  myHelpRid: {},            // post -> rid
  explored: new Uint8Array(W * H),
  es: null,
};
// Admin, der ser med (tilskuer): følger én spiller (follow = id) eller ser hele banen (follow = null)
const SPEC = { follow: null, last: null, watch: {}, watchAt: 0, infoOpen: true, barSig: '', infoAt: 0 };
// "Min" spiller – eller den spiller, tilskueren følger
const viewPid = () => (G.spectator ? SPEC.follow : G.pid);
const specOverview = () => !!G.spectator && !SPEC.follow;
const mySolved = () => {
  if (specOverview()) { const all = new Set(); for (const p of G.players.values()) for (const k of p.solved || []) all.add(k); return all; }
  return new Set(G.players.get(viewPid())?.solved || []);
};
// Ægte 3D (prøveversion): ?3d=1 slår til, ?3d=0 slår fra – se start3D()
const USE3D = (() => {
  let q = null;
  try { q = new URLSearchParams(location.search).get('3d'); } catch {}
  try { if (q !== null) localStorage.setItem('festival:3d', q === '0' ? '0' : '1'); return localStorage.getItem('festival:3d') === '1'; }
  catch { return q === '1'; }
})();
let G3D = null;
// Kamera i 3D: 'top' (oppefra), 'shoulder' (bag skulderen) eller 'fp' (førsteperson). ?cam=top|skulder|fp
const CAM_MODES = ['shoulder', 'fp', 'top'];
const CAM_INFO = { top: { e: '🛰️', name: 'Oppefra' }, shoulder: { e: '🧍', name: 'Bag skulderen' }, fp: { e: '👀', name: 'Førsteperson' } };
const CAM = (() => {
  let m = null;
  try { const q = new URLSearchParams(location.search).get('cam'); if (q) m = { skulder: 'shoulder', foerste: 'fp', oppefra: 'top' }[q] || q; } catch {}
  try { if (m && CAM_MODES.includes(m)) localStorage.setItem('festival:cam3d', m); m = localStorage.getItem('festival:cam3d'); } catch {}
  return { mode: CAM_MODES.includes(m) ? m : 'fp', yaw: 0, pitch: -0.06, faced: false };
})();
const personCam = () => !!G3D && CAM.mode !== 'top';

// ====================================================================
// Profilbilleder (selfie-avatar)
// ====================================================================
G.photos = new Map(); // spiller-id -> { src, img }
function setPhoto(pid, data) {
  if (!data || typeof data !== 'string' || !data.startsWith('data:image/')) { G.photos.delete(pid); return; }
  if (G.photos.get(pid)?.src === data) return;
  const img = new Image();
  img.onload = () => { G.photos.set(pid, { src: data, img }); if (!$('teamModal').classList.contains('hidden')) renderTeam(); };
  img.src = data;
}
const photoOf = (pid) => G.photos.get(pid)?.img || null;
// Gør et billede/kamerabillede til en lille kvadratisk JPEG (ca. 3-8 KB); ansigtet sidder typisk i øverste del
function toAvatarData(source, sw, sh, mirror = false) {
  const side = Math.min(sw, sh), size = 112;
  const sx = (sw - side) / 2, sy = Math.max(0, (sh - side) * 0.3);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const c = cv.getContext('2d');
  if (mirror) { c.translate(size, 0); c.scale(-1, 1); }
  c.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  for (const q of [0.78, 0.62, 0.48, 0.35]) { const d = cv.toDataURL('image/jpeg', q); if (d.length <= 14000) return d; }
  return null;
}
// Gør et foto til en tegning: bløde farveflader (Kuwahara-filter), færre toner, lidt kraftigere farver og mørke konturer
function toonify(cv, passes = 2) {
  const N = cv.width, M = cv.height, c = cv.getContext('2d');
  const img = c.getImageData(0, 0, N, M), P = N * M;
  let d = img.data;
  for (let pass = 0; pass < passes; pass++) {
  const W1 = N + 1, I = (x, y) => y * W1 + x;
  // summerede tabeller, så hvert felts gennemsnit og varians kan slås op hurtigt
  const SR = new Float64Array(W1 * (M + 1)), SG = new Float64Array(SR.length), SB = new Float64Array(SR.length), SL = new Float64Array(SR.length), SQ = new Float64Array(SR.length);
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2], l = 0.299 * r + 0.587 * g + 0.114 * b;
    const a = I(x + 1, y + 1), up = I(x + 1, y), lf = I(x, y + 1), ul = I(x, y);
    SR[a] = r + SR[up] + SR[lf] - SR[ul]; SG[a] = g + SG[up] + SG[lf] - SG[ul]; SB[a] = b + SB[up] + SB[lf] - SB[ul];
    SL[a] = l + SL[up] + SL[lf] - SL[ul]; SQ[a] = l * l + SQ[up] + SQ[lf] - SQ[ul];
  }
  const sum = (S, x0, y0, x1, y1) => S[I(x1 + 1, y1 + 1)] - S[I(x0, y1 + 1)] - S[I(x1 + 1, y0)] + S[I(x0, y0)];
  const out = new Uint8ClampedArray(d.length), R = Math.max(2, Math.round(N / 110));
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    let best = Infinity, br = 0, bg = 0, bb = 0;
    for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x0 = Math.max(0, qx < 0 ? x - R : x), x1 = Math.min(N - 1, qx < 0 ? x : x + R);
      const y0 = Math.max(0, qy < 0 ? y - R : y), y1 = Math.min(M - 1, qy < 0 ? y : y + R);
      const n = (x1 - x0 + 1) * (y1 - y0 + 1), m = sum(SL, x0, y0, x1, y1) / n, v = sum(SQ, x0, y0, x1, y1) / n - m * m;
      if (v < best) { best = v; br = sum(SR, x0, y0, x1, y1) / n; bg = sum(SG, x0, y0, x1, y1) / n; bb = sum(SB, x0, y0, x1, y1) / n; }
    }
    // færre lystoner og lidt mere farve (kun i sidste gennemløb)
    if (pass < passes - 1) { const o = (y * N + x) * 4; out[o] = br; out[o + 1] = bg; out[o + 2] = bb; out[o + 3] = 255; continue; }
    const l = 0.299 * br + 0.587 * bg + 0.114 * bb, lq = Math.round((l / 255) * 7) / 7 * 255, k = l > 1 ? (0.65 * l + 0.35 * lq) / l : 1;
    let r = br * k, g = bg * k, b = bb * k; const gray = (r + g + b) / 3;
    r = gray + (r - gray) * 1.25 + 6; g = gray + (g - gray) * 1.25 + 4; b = gray + (b - gray) * 1.25;
    const o = (y * N + x) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
  }
  d = out;
  }
  const out = d;
  // konturer (Sobel på det udglattede billede)
  const lum = new Float32Array(P);
  for (let i = 0; i < P; i++) lum[i] = 0.299 * out[i * 4] + 0.587 * out[i * 4 + 1] + 0.114 * out[i * 4 + 2];
  const L = (x, y) => lum[Math.min(M - 1, Math.max(0, y)) * N + Math.min(N - 1, Math.max(0, x))];
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const gx = L(x + 1, y - 1) + 2 * L(x + 1, y) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x - 1, y) - L(x - 1, y + 1);
    const gy = L(x - 1, y + 1) + 2 * L(x, y + 1) + L(x + 1, y + 1) - L(x - 1, y - 1) - 2 * L(x, y - 1) - L(x + 1, y - 1);
    const a = Math.max(0, Math.min(1, (Math.hypot(gx, gy) - 90) / 110)) * 0.82;
    if (a > 0) { const o = (y * N + x) * 4; out[o] = out[o] * (1 - a) + 38 * a; out[o + 1] = out[o + 1] * (1 - a) + 24 * a; out[o + 2] = out[o + 2] * (1 - a) + 36 * a; }
  }
  img.data.set(out); c.putImageData(img, 0, 0);
  return cv;
}
// Billed-editor: man trækker og zoomer selv ansigtet på plads i cirklen
function openCropper(source, sw, sh, mirror, onDone) {
  const cv = $('cropCanvas'), c = cv.getContext('2d'), N = cv.width, R = N * 0.46;
  const st = { zoom: 1, cx: sw / 2, cy: sh * 0.42 };
  const base = N / Math.min(sw, sh);
  const clamp = () => {
    const half = N / 2 / (base * st.zoom);
    st.cx = Math.max(half, Math.min(sw - half, st.cx));
    st.cy = Math.max(half, Math.min(sh - half, st.cy));
  };
  const drawTo = (ctx2, size) => {
    const k = (base * st.zoom) * (size / N);
    ctx2.save();
    if (mirror) { ctx2.translate(size, 0); ctx2.scale(-1, 1); }
    ctx2.drawImage(source, size / 2 - st.cx * k, size / 2 - st.cy * k, sw * k, sh * k);
    ctx2.restore();
  };
  const paint = () => {
    clamp();
    c.clearRect(0, 0, N, N);
    drawTo(c, N);
    c.fillStyle = 'rgba(10,6,24,0.55)'; c.beginPath(); c.rect(0, 0, N, N); c.arc(N / 2, N / 2, R, 0, Math.PI * 2, true); c.fill('evenodd');
    c.strokeStyle = '#fff'; c.lineWidth = 4; c.beginPath(); c.arc(N / 2, N / 2, R, 0, Math.PI * 2); c.stroke();
  };
  let drag = null;
  cv.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = (e) => {
    if (!drag) return;
    const scaleCss = N / cv.getBoundingClientRect().width, k = base * st.zoom;
    st.cx -= ((e.clientX - drag.x) * scaleCss / k) * (mirror ? -1 : 1);
    st.cy -= (e.clientY - drag.y) * scaleCss / k;
    drag = { x: e.clientX, y: e.clientY }; paint();
  };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; };
  cv.onwheel = (e) => { e.preventDefault(); st.zoom = Math.max(1, Math.min(4, st.zoom * (e.deltaY < 0 ? 1.08 : 0.93))); $('cropZoom').value = st.zoom; paint(); };
  $('cropZoom').value = 1;
  try { $('cropToon').checked = localStorage.getItem('festival:toon') !== '0'; } catch {}
  $('cropZoom').oninput = () => { st.zoom = Number($('cropZoom').value); paint(); };
  $('cropOk').onclick = () => {
    const toon = $('cropToon').checked;
    try { localStorage.setItem('festival:toon', toon ? '1' : '0'); } catch {}
    const out = document.createElement('canvas'); out.width = out.height = 160;
    if (toon) { // tegnes i dobbelt størrelse og skaleres ned, så stregerne bliver fine
      const big = document.createElement('canvas'); big.width = big.height = 320;
      drawTo(big.getContext('2d'), 320); toonify(big);
      const oc = out.getContext('2d'); oc.imageSmoothingQuality = 'high'; oc.drawImage(big, 0, 0, 160, 160);
    } else drawTo(out.getContext('2d'), 160);
    let d = null;
    for (const q of [0.8, 0.66, 0.52, 0.4]) { const x = out.toDataURL('image/jpeg', q); if (x.length <= 14000) { d = x; break; } }
    $('cropBox').hidden = true;
    onDone(d);
  };
  $('cropCancel').onclick = () => { $('cropBox').hidden = true; };
  $('cropBox').hidden = false;
  paint();
  $('cropBox').scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

// ====================================================================
// Lobby
// ====================================================================
const params = new URLSearchParams(location.search);
const urlCode = (params.get('s') || location.pathname.split('/s/')[1] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
if (urlCode) $('codeInput').value = urlCode;
// Lobbyen startes først, når julegaven er pakket op (se giftGate nederst)
function startLobby() {
  showScreen('lobby');
  updateSpectateButtons();
  // Kommer man fra et delt link eller en QR-kode, går man direkte til karaktervalg
  if (urlCode && !loadCreds(urlCode)) {
    $('lobbyError').textContent = '⏳ Forbinder til spillet…';
    gotoCharacter(urlCode).catch((e) => { showScreen('lobby'); $('lobbyError').textContent = e.message; });
  }
  checkResume();
}

function checkResume() {
  const code = urlCode || (() => { try { return tabStore.getItem('festival:last'); } catch { return null; } })();
  if (!code) return;
  const c = loadCreds(code);
  if (!c) return;
  api(`/api/s/${code}`).then(() => {
    $('resumeBox').classList.remove('hidden');
    $('resumeCode').textContent = code;
    $('resumeBtn').onclick = () => startGame(code, c);
  }).catch(() => {});
}

$('createBtn').onclick = async () => {
  $('lobbyError').textContent = '';
  try {
    const { id } = await api('/api/sessions', {});
    history.replaceState(null, '', `/?s=${id}`);
    await gotoCharacter(id);
  } catch (e) { $('lobbyError').textContent = e.message; }
};

$('joinForm').onsubmit = async (e) => {
  e.preventDefault();
  $('lobbyError').textContent = '';
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length < 4) { $('lobbyError').textContent = 'Skriv koden fra din medspiller'; return; }
  $('lobbyError').textContent = '⏳ Forbinder til spillet…';
  try {
    const c = loadCreds(code);
    if (c) {
      await api(`/api/s/${code}`);
      history.replaceState(null, '', `/?s=${code}`);
      return startGame(code, c);
    }
    history.replaceState(null, '', `/?s=${code}`);
    await gotoCharacter(code);
  } catch (err) { $('lobbyError').textContent = err.message; }
};

// ====================================================================
// Karaktervalg
// ====================================================================
async function gotoCharacter(code) {
  const info = await api(`/api/s/${code}`);
  $('lobbyError').textContent = '';
  G.code = code;
  $('charCode').textContent = code;
  $('charShare').onclick = () => share(code);
  renderQr($('charQr'), code);
  if (info.players >= info.maxPlayers) throw new Error(`Spillet er fuldt (maks ${info.maxPlayers} spillere).`);
  $('charInfo').textContent = info.players === 0
    ? `Du er den første! Del koden, så op til ${info.maxPlayers - 1} andre kan spille med.`
    : `${info.players} af ${info.maxPlayers} spillere er allerede med: ${info.taken.map((t) => t.avatar + ' ' + t.name).join(', ')}`;

  const takenAv = new Set(info.taken.map((t) => t.avatar));
  let avatar = AVATARS.find((a) => !takenAv.has(a)) || AVATARS[0];
  let color = COLORS[info.players % COLORS.length];

  let photo = null;
  try { photo = localStorage.getItem('festival:photo') || null; } catch {}
  const setMyPhoto = (d) => {
    photo = d;
    try { if (d) localStorage.setItem('festival:photo', d); else localStorage.removeItem('festival:photo'); } catch {}
    render();
  };
  $('photoInput').value = '';
  $('photoInput').onchange = async () => {
    const f = $('photoInput').files?.[0];
    if (!f) return;
    try {
      const url = URL.createObjectURL(f);
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = url; });
      openCropper(img, img.naturalWidth, img.naturalHeight, false, (d) => {
        URL.revokeObjectURL(url);
        if (d) setMyPhoto(d); else $('charError').textContent = 'Billedet kunne ikke bruges – prøv et andet';
      });
    } catch { $('charError').textContent = 'Billedet kunne ikke læses – prøv et andet (JPEG eller PNG)'; }
  };
  $('photoRemove').onclick = () => setMyPhoto(null);
  // Computer med webkamera: tag billedet direkte (på mobil åbner "Tag et billede" selv kameraet)
  let stream = null;
  const stopCam = () => { stream?.getTracks().forEach((tr) => tr.stop()); stream = null; $('webcamBox').hidden = true; };
  const touch = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } })();
  $('webcamBtn').hidden = touch || !navigator.mediaDevices?.getUserMedia;
  $('webcamBtn').onclick = async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      $('webcamVideo').srcObject = stream; $('webcamBox').hidden = false;
    } catch { $('charError').textContent = 'Kameraet kunne ikke startes – tillad kamera i browseren, eller vælg et billede i stedet'; }
  };
  $('webcamSnap').onclick = () => {
    const v = $('webcamVideo');
    if (v.videoWidth) {
      const snap = document.createElement('canvas'); snap.width = v.videoWidth; snap.height = v.videoHeight;
      snap.getContext('2d').drawImage(v, 0, 0);
      openCropper(snap, snap.width, snap.height, true, (d) => { if (d) setMyPhoto(d); });
    }
    stopCam();
  };
  $('webcamCancel').onclick = stopCam;

  const render = () => {
    $('photoRemove').hidden = !photo;
    $('preview').classList.toggle('photo', !!photo);
    $('preview').style.backgroundImage = photo ? `url("${photo}")` : '';
    $('avatarGrid').innerHTML = AVATARS.map((a) => `<button type="button" class="${a === avatar ? 'sel' : ''} ${takenAv.has(a) ? 'taken' : ''}" data-a="${a}">${a}</button>`).join('');
    $('colorGrid').innerHTML = COLORS.map((c) => `<button type="button" class="${c === color ? 'sel' : ''}" data-c="${c}" style="background:${c}"></button>`).join('');
    $('preview').textContent = avatar;
    $('preview').style.borderColor = color;
  };
  $('avatarGrid').onclick = (e) => { const b = e.target.closest('[data-a]'); if (b) { avatar = b.dataset.a; render(); } };
  $('colorGrid').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { color = b.dataset.c; render(); } };
  render();
  try { $('nameInput').value = localStorage.getItem('festival:name') || ''; } catch {}
  updateSpectateButtons();
  showScreen('character');

  $('joinBtn').onclick = async () => {
    $('charError').textContent = '';
    const name = $('nameInput').value.trim();
    if (!name) { $('charError').textContent = 'Skriv dit navn først'; $('nameInput').focus(); return; }
    try {
      localStorage.setItem('festival:name', name);
    } catch {}
    try {
      stopCam();
      const r = await api(`/api/s/${code}/join`, { name, avatar, color, photo });
      saveCreds(code, { pid: r.pid, token: r.token });
      startGame(code, { pid: r.pid, token: r.token });
    } catch (e) { $('charError').textContent = e.message; }
  };
}

// ====================================================================
// Start spil + forbindelse
// ====================================================================
function startGame(code, creds) {
  G.code = code; G.pid = creds.pid; G.token = creds.token;
  G.spectator = !!creds.spec;
  $('hudCode').textContent = code;
  $('teamCode').textContent = code;
  if (G.spectator) startSpectating(); else loadExplored();
  showScreen('game');
  applyTilt();
  resize();
  connect();
  if (USE3D && !G.spectator) start3D(); // tilskuere starter i overblikket (2D)
  requestAnimationFrame(loop);
  setTimeout(() => { $('controlsHint').style.opacity = '0'; }, 9000);
}

function connect() {
  if (G.es) G.es.close();
  const es = new EventSource(`/api/s/${G.code}/events?pid=${G.pid}&token=${G.token}`);
  G.es = es;
  es.addEventListener('init', (e) => {
    const d = JSON.parse(e.data);
    G.config = d.config;
    if (d.spectator && !G.spectator) { G.spectator = true; startSpectating(); }
    if (d.watch) { SPEC.watch = d.watch; SPEC.watchAt = Date.now(); }
    // har man allerede trykket på siden, må musikken starte med det samme
    setTimeout(() => { try { if (navigator.userActivation?.hasBeenActive) unlockMusic(); } catch {} }, 0); // efter finale-tjekket herunder
    setPlayers(d.players, true);
    G.poster = d.poster;
    G.chat = d.chat;
    for (const [pid, data] of Object.entries(d.photos || {})) setPhoto(pid, data);
    G.helps = new Map(d.help.map((h) => [h.rid, h]));
    for (const h of d.help) if (h.pid === G.pid) G.myHelpRid[h.post] = h.rid;
    renderChat(); renderHelps(); renderPoster(); updateHud();
    if (G.spectator) { // admin ser med: ingen nat, finaleshow eller video på denne enhed
      G.admin = true; $('adminBtn').classList.remove('hidden');
      if (d.finale) G.finale = d.finale;
      renderSpec(); updateHud();
      return;
    }
    setTimeout(() => preloadFinaleVideo(), 4000); // når spillet er kommet i gang
    activateAdmin();
    loadNight();
    if (isNight()) cricketsStart();
    if (NIGHT.stage === 'asleep' || NIGHT.stage === 'morning') { NIGHT.overlayClosed = NIGHT.stage === 'morning' && !G.players.get(G.pid)?.sleep; renderNight(); }
    if (d.finale && !G.finale) {
      // Finalen er allerede i gang (fx genindlæst side): vis showet, hvis denne fane ikke har set det
      G.finale = d.finale;
      let seen = false;
      try { seen = tabStore.getItem(`festival:povseen:${G.code}`) === '1'; } catch {}
      if (!seen) startFinale(d.finale);
    }
  });
  es.addEventListener('players', (e) => { setPlayers(JSON.parse(e.data).players, false); });
  es.addEventListener('photo', (e) => { const d = JSON.parse(e.data); setPhoto(d.pid, d.data); });
  es.addEventListener('emote', (e) => { const d = JSON.parse(e.data); if (d.pid !== G.pid) showEmote(d.pid, d.e); });
  es.addEventListener('poster', (e) => { G.poster = JSON.parse(e.data); renderPoster(); updateHud(); });
  es.addEventListener('toast', (e) => { const d = JSON.parse(e.data); toast(esc(d.text)); });
  es.addEventListener('solved', (e) => {
    const d = JSON.parse(e.data);
    if (d.pid !== G.pid) toast(`🎉 ${esc(d.avatar)} ${esc(d.name)} klarede ${esc(d.postName)}`);
    const p = G.players.get(d.pid);
    if (p && !p.solved.includes(d.post)) p.solved.push(d.post);
    updateHud();
  });
  es.addEventListener('chat', (e) => {
    const m = JSON.parse(e.data);
    G.chat.push(m);
    if ($('chatModal').classList.contains('hidden') && m.pid !== G.pid) {
      G.unreadChat++;
      toast(`💬 <b>${esc(m.avatar)} ${esc(m.from)}:</b> ${esc(m.text)}`);
    }
    renderChat(); updateHud();
  });
  es.addEventListener('help', (e) => {
    const h = JSON.parse(e.data);
    G.helps.set(h.rid, h);
    if (h.pid !== G.pid) {
      const t = toast(`🆘 <b>${esc(h.avatar)} ${esc(h.name)}</b> har brug for hjælp ved ${esc(h.postName)} <button class="btn small primary">Hjælp</button>`, 9000);
      t.querySelector('button').onclick = () => { t.remove(); openModal('helpModal'); };
      beep(660, 0.12);
    }
    renderHelps(); updateHud();
  });
  es.addEventListener('suggest', (e) => {
    const d = JSON.parse(e.data);
    const h = G.helps.get(d.rid);
    if (h) { h.suggestions.push(d); }
    if (h && h.pid === G.pid && d.pid !== G.pid) {
      toast(`💡 ${esc(d.avatar)} ${esc(d.from)} foreslår: <b>${esc(d.text)}</b>`, 6000);
      beep(880, 0.1);
    }
    renderHelps();
    if (G.currentPost && h && h.post === G.currentPost && h.pid === G.pid) renderSuggestions();
  });
  es.addEventListener('helpdone', (e) => {
    const d = JSON.parse(e.data);
    const h = G.helps.get(d.rid);
    if (h) { h.done = true; h.answer = d.answer; if (h.pid !== G.pid) toast(`✅ ${esc(h.name)} kom forbi ${esc(h.postName)} – tak for hjælpen!`); }
    renderHelps(); updateHud();
  });
  es.addEventListener('finale', (e) => {
    const d = JSON.parse(e.data);
    G.finale = d;
    G.poster = d.poster;
    renderPoster();
    if (G.spectator) { toast('🎬 Finalen er gået i gang for holdet! Plakaten ligger under 🎤', 6000); cheer(0.6); updateHud(); return; }
    startFinale(d);
  });
  es.addEventListener('watch', (e) => { SPEC.watch = JSON.parse(e.data); SPEC.watchAt = Date.now(); renderSpecInfo(); });
  es.onerror = () => {
    // EventSource genforbinder selv. Hvis serveren ikke kender os længere, gå tilbage til lobby.
    setTimeout(async () => {
      if (es.readyState === EventSource.CLOSED) {
        try { await api(`/api/s/${G.code}`); connect(); }
        catch { toast('Forbindelsen til spillet blev afbrudt'); }
      }
    }, 3000);
  };
}

function setPlayers(list, isInit) {
  const seen = new Set();
  for (const sp of list) {
    seen.add(sp.id);
    const ex = G.players.get(sp.id);
    if (sp.id === G.pid) {
      if (!G.me || isInit) {
        G.me = { x: sp.x, y: sp.y, dir: sp.dir, moving: false };
        revealAround(G.me.x, G.me.y);
      }
      G.players.set(sp.id, { ...sp, rx: G.me.x, ry: G.me.y });
    } else {
      G.players.set(sp.id, { ...sp, rx: ex ? ex.rx : sp.x, ry: ex ? ex.ry : sp.y });
    }
  }
  for (const id of [...G.players.keys()]) if (!seen.has(id)) G.players.delete(id);
  if (G.spectator) { if (SPEC.follow && !G.players.has(SPEC.follow)) specFollow(null); renderSpecBar(); }
  updateHud();
  if (!$('teamModal').classList.contains('hidden')) renderTeam();
}

// ====================================================================
// Admin / dev: ?admin=NØGLE i adressen (nøglen fra ADMIN_KEY eller festival.json → adminKey)
// ====================================================================
G.admin = false;
(function captureAdminKey() {
  try {
    const u = new URL(location.href);
    const key = u.searchParams.get('admin');
    if (!key) return;
    tabStore.setItem('festival:adminkey', key);
    u.searchParams.delete('admin'); // nøglen skal ikke stå i adressen, hvis man deler den
    history.replaceState(null, '', u.pathname + u.search + u.hash);
  } catch {}
})();
async function activateAdmin() {
  let key = null;
  try { key = tabStore.getItem('festival:adminkey'); } catch {}
  if (!key || G.admin) return;
  try {
    await api(`/api/s/${G.code}/admin`, auth({ key }));
    G.admin = true;
    $('adminBtn').classList.remove('hidden');
    toast('🛠️ Admin-tilstand er slået til');
  } catch (e) {
    try { tabStore.removeItem('festival:adminkey'); } catch {}
    toast(`🛠️ ${esc(e.message)}`);
  }
}
async function adminGoto(to) {
  try {
    const r = await api(`/api/s/${G.code}/adminGoto`, auth({ to }));
    G.me.x = r.x; G.me.y = r.y;
    const me = G.players.get(G.pid);
    if (me) { me.solved = r.solved; me.x = me.rx = r.x; me.y = me.ry = r.y; }
    revealAround(r.x, r.y);
    lastSent.t = 0; // send den nye position med det samme
    closeModal('adminModal');
    updateHud();
    toast(to === 'stage' ? '🎤 Du står foran scenen' : '🎡 Du er på festivalpladsen');
  } catch (e) { toast(esc(e.message)); }
}
async function adminSkipPost(post) {
  try {
    await api(`/api/s/${G.code}/adminSkip`, auth({ post }));
    const me = G.players.get(G.pid);
    if (me && !me.solved.includes(post)) me.solved.push(post);
    closeModal('qModal');
    toast(`⏭ ${esc(POSTS[post].name)} sprunget over`);
    chime();
    updateHud();
  } catch (e) { toast(esc(e.message)); }
}
$('adminBtn').onclick = () => { $('admFinale').dataset.armed = ''; $('admFinale').firstChild.textContent = '🎬 Start finalen for alle nu'; openModal('adminModal'); };
// Lydtest: alle afspilninger startes i SAMME tryk (iPhone-regel) og testes derefter én ad gangen
$('admSoundTest').onclick = async () => {
  const out = $('soundTest');
  const rows = [];
  const add = (ok, text) => {
    rows.push(`<div>${ok === true ? '✅' : ok === false ? '❌' : 'ℹ️'} ${text}</div>`);
    const v = out.querySelector('video');
    out.innerHTML = rows.join('');
    if (v) out.appendChild(v);
  };
  out.hidden = false; out.innerHTML = '<div>⏳ Tester …</div>';
  const m = musicCfg();
  const name = (src) => esc(String(src).split('/').pop());
  // 1) start alt i trykket
  initAudio();
  const acResume = AC ? AC.resume().catch(() => {}) : Promise.resolve();
  tone(880, 0.3, 'sine', 0.25);
  const mk = (src) => { if (!src) return null; const a = new Audio(src); a.preload = 'auto'; return a; };
  const bgA = mk(m.background), finA = mk(m.finale), nightA = mk(m.night);
  if (finaleVideoSource.value === undefined) finaleVideoSource(); // normalt allerede afklaret, når spillet er i gang
  const vsrc = finaleVideoSource.value || null;
  let vid = null;
  if (vsrc?.type === 'file') { vid = document.createElement('video'); vid.src = PRELOAD.url || vsrc.src; vid.playsInline = true; vid.setAttribute('playsinline', ''); }
  const started = new Map();
  for (const el of [bgA, finA, nightA, vid]) if (el) started.set(el, el.play().then(() => (el === bgA ? 'ok' : (el.pause(), 'ok'))).catch((e) => e?.name || 'fejl'));
  // 2) resultater
  await acResume;
  rows.length = 0;
  add(AC?.state === 'running', `Lydsystem (Web Audio): ${AC ? AC.state : 'findes ikke'} – du skulle gerne have hørt et bip`);
  add(navigator.audioSession ? true : null, navigator.audioSession
    ? 'Lyden spiller, selv om iPhonens lydløs-knap er slået til'
    : 'Er det en iPhone, så tjek at lydløs-knappen på siden er slået fra (ældre iOS end 16.4)');
  if (MUSIC.muted) add(null, 'Spillets lyd er slået fra med 🔇 – testen spiller alligevel');
  const playFor = async (el, label, src, ms = 1800) => {
    if (!src) return add(null, `${label}: ikke sat op i festival.json`);
    const res = await started.get(el);
    if (res !== 'ok') return add(false, `${label} (${name(src)}): ${res === 'NotAllowedError' ? 'blokeret af browseren – prøv at trykke på testen igen' : res === 'NotSupportedError' ? 'filformatet kan ikke afspilles her' : esc(res)}`);
    try { el.currentTime = 0; await el.play(); await sleep(ms); el.pause(); add(true, `${label} spiller (${name(src)})`); }
    catch (e) { add(false, `${label} (${name(src)}): ${esc(e?.name || 'fejl')}`); }
  };
  await playFor(bgA, 'Baggrundsmusik', m.background);
  await playFor(finA, 'Finalemusik', m.finale);
  if (m.night) await playFor(nightA, 'Natmusik', m.night); else add(null, 'Natmusik: ikke sat op – fårekyllinger bruges om natten');
  if (vsrc?.type === 'youtube') add(null, 'Finalevideo fra YouTube: på iPhone kan det kræve et tryk på afspil-knappen i finalen');
  else if (vsrc?.type === 'file') {
    out.appendChild(vid);
    await playFor(vid, 'Finalevideo', vsrc.src, 2500);
    add(null, PRELOAD.state === 'ready' ? 'Finalevideoen er allerede hentet til denne enhed' : PRELOAD.state === 'loading' ? 'Finalevideoen er ved at blive hentet' : 'Finalevideoen hentes, når den skal bruges');
  } else add(null, 'Ingen finalevideo – bandet og finalemusikken bruges');
};
$('admPlaza').onclick = () => adminGoto('plaza');
$('admStage').onclick = () => adminGoto('stage');
$('admNight').onclick = () => {
  if (!G.finale) { toast('🌙 Natten kommer efter finalen – start finalen først'); return; }
  if (NIGHT.stage !== 'day') { toast('🌙 Det er allerede nat'); return; }
  closeModal('adminModal');
  NIGHT.showAt = Date.now() - tiredAfterMs(); saveNight();
  nightTick();
};
$('admFinale').onclick = async () => {
  const b = $('admFinale');
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.firstChild.textContent = '🎬 Tryk igen for at starte finalen for alle'; return; }
  try { await api(`/api/s/${G.code}/adminFinale`, auth({})); closeModal('adminModal'); } catch (e) { toast(esc(e.message)); }
};

// ====================================================================
// Admin ser med (tilskuer): joiner et spil uden at spille med. Overblik over hele banen,
// eller følg én spiller ad gangen (også i 3D). Tæller ikke med på holdet.
// ====================================================================
const storedAdminKey = () => { try { return tabStore.getItem('festival:adminkey'); } catch { return null; } };
function updateSpectateButtons() {
  const on = !!storedAdminKey();
  $('spectateBtn').classList.toggle('hidden', !on);
  $('charSpectate').classList.toggle('hidden', !on);
}
async function spectate(code) {
  let name = 'Admin';
  try { name = localStorage.getItem('festival:name') || 'Admin'; } catch {}
  const r = await api(`/api/s/${code}/join`, { spectate: true, key: storedAdminKey(), name });
  const creds = { pid: r.pid, token: r.token, spec: true };
  saveCreds(code, creds);
  startGame(code, creds);
}
$('spectateBtn').onclick = async () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length < 4) { $('lobbyError').textContent = 'Skriv spillets kode først'; $('codeInput').focus(); return; }
  $('lobbyError').textContent = '⏳ Forbinder til spillet…';
  try {
    await api(`/api/s/${code}`);
    history.replaceState(null, '', `/?s=${code}`);
    $('lobbyError').textContent = '';
    await spectate(code);
  } catch (e) { $('lobbyError').textContent = e.message; }
};
$('charSpectate').onclick = async () => {
  $('charError').textContent = '';
  try { await spectate(G.code); } catch (e) { $('charError').textContent = e.message; }
};
function startSpectating() {
  document.body.classList.add('spectating', 'spec-overview');
  G.explored.fill(1); // admin ser hele banen
  G.me = { x: W / 2, y: H / 2, dir: 'down', moving: false }; // kameraets punkt (ikke en spiller)
  SPEC.follow = null;
  $('specBar').classList.remove('hidden'); $('specInfo').classList.remove('hidden');
}
function specUpdate(dt) {
  for (const p of G.players.values()) { const k = Math.min(1, dt * 10); p.rx += (p.x - p.rx) * k; p.ry += (p.y - p.ry) * k; }
  const f = SPEC.follow && G.players.get(SPEC.follow);
  if (f) {
    const px = f.sleep ? f.sleep.x : f.rx, py = f.sleep ? f.sleep.y : f.ry;
    // i 3D drejer kameraet med den retning, spilleren går
    const L = SPEC.last;
    if (L && dt > 0 && look.id === null) {
      const vx = (px - L.x) / dt, vy = (py - L.y) / dt;
      if (Math.hypot(vx, vy) > 0.8) { let d = Math.atan2(vx, -vy) - CAM.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); CAM.yaw += d * Math.min(1, dt * 3.5); }
    }
    SPEC.last = { x: px, y: py };
    G.me.x = px; G.me.y = py; G.me.dir = f.dir; G.me.moving = f.moving;
  } else { SPEC.last = null; G.me.x = W / 2; G.me.y = H / 2; G.me.moving = false; }
  updateNpcs(dt);
  updateAmbient(dt, performance.now());
  spatialAudio();
  if (performance.now() - SPEC.infoAt > 1000) { SPEC.infoAt = performance.now(); renderSpecInfo(); }
}
function specFollow(id) {
  const next = id && G.players.has(id) ? id : null;
  const changed = next !== SPEC.follow;
  SPEC.follow = next; SPEC.last = null;
  document.body.classList.toggle('spec-overview', !next);
  if (!next && G3D) stop3D(); // overblikket er altid hele banen i 2D
  if (next) {
    const p = G.players.get(next);
    G.me.x = p.sleep ? p.sleep.x : p.rx; G.me.y = p.sleep ? p.sleep.y : p.ry;
    CAM.yaw = { up: 0, right: Math.PI / 2, down: Math.PI, left: -Math.PI / 2 }[p.dir] ?? CAM.yaw; CAM.pitch = -0.06;
    if (changed) toast(`👁️ Du følger ${esc(p.avatar)} ${esc(p.name)}`, 1600);
  }
  cam.init = false; // kameraet hopper direkte hen
  applyTilt();
  SPEC.barSig = ''; renderSpec(); updateHud();
}
function specTap(w) {
  const lift = !G3D && specOverview() ? 16 / (TILE * view.scale) : 0.4; // markøren i overblikket sidder over figuren
  let best = null, bd = G3D ? 1.3 : Math.max(1.3, 26 / (TILE * view.scale));
  for (const p of G.players.values()) {
    const x = p.sleep ? p.sleep.x : p.rx, y = (p.sleep ? p.sleep.y : p.ry) - lift;
    const d = Math.hypot(w.x - x, w.y - y);
    if (d < bd) { bd = d; best = p; }
  }
  if (best) specFollow(best.id);
}
const specAv = (p) => { const ph = G.photos.get(p.id); return `<span class="spec-av" style="--c:${esc(p.color)}">${ph ? `<img src="${esc(ph.src)}" alt="">` : esc(p.avatar)}</span>`; };
const openHelp = (pid) => [...G.helps.values()].some((h) => h.pid === pid && !h.done);
function specStatus(p) {
  if (p.sleep) return p.sleep.w === 'tent' ? '😴 Sover i telt' : '😴 Sover i sommerhuset';
  if (p.atStage) return '🎤 Ved hovedscenen';
  return `📍 ${zoneAt(p.x, p.y)}`;
}
const agoText = (ms) => { const s = Math.round(ms / 1000); return s < 20 ? 'lige nu' : s < 60 ? `for ${Math.round(s / 10) * 10} sek. siden` : `for ${Math.round(s / 60)} min. siden`; };
function curOf(pid) { const c = SPEC.watch?.[pid]?.cur; return c ? { ...c, ago: (c.age || 0) + (Date.now() - SPEC.watchAt) } : null; }
function renderSpec() { renderSpecBar(); renderSpecInfo(); }
function renderSpecBar() {
  if (!G.spectator) return;
  const list = [...G.players.values()];
  const sig = SPEC.follow + '|' + list.map((p) => [p.id, p.name, p.online, p.color, !!G.photos.get(p.id), openHelp(p.id), !!p.sleep].join(',')).join(';');
  if (sig === SPEC.barSig) return;
  SPEC.barSig = sig;
  $('specBar').innerHTML = `<button type="button" data-f="" class="${SPEC.follow ? '' : 'sel'}">🗺️ Overblik</button>` +
    list.map((p) => `<button type="button" data-f="${esc(p.id)}" class="${SPEC.follow === p.id ? 'sel' : ''} ${p.online ? '' : 'off'}" title="Følg ${esc(p.name)}">${specAv(p)}${esc(p.name)}${p.sleep ? ' 😴' : ''}${openHelp(p.id) ? ' 🆘' : ''}</button>`).join('');
}
function renderSpecInfo() {
  if (!G.spectator) return;
  const el = $('specInfo');
  const f = SPEC.follow && G.players.get(SPEC.follow);
  const tg = (open) => `<button type="button" class="si-toggle" data-t="1" aria-label="${open ? 'Skjul detaljer' : 'Vis detaljer'}">${open ? '▾' : '▴'}</button>`;
  let html;
  if (!SPEC.infoOpen) html = `<div class="si-head">${f ? specAv(f) + esc(f.name) : '👥 Holdet'}${tg(false)}</div>`;
  else if (f) {
    const gates = Object.keys(POSTS).filter((k) => POSTS[k].route === f.route);
    const mark = (k, dim) => `<span title="${esc(POSTS[k].name)}" style="opacity:${f.solved.includes(k) ? 1 : dim}">${POSTS[k].emoji}</span>`;
    const c = curOf(f.id);
    const help = [...G.helps.values()].find((h) => h.pid === f.id && !h.done);
    html = `<div class="si-head">${specAv(f)}<span>${esc(f.name)}${f.online ? '' : ' <span class="si-mute">(offline)</span>'}</span>${tg(true)}</div>
      <div class="si-row">${esc(specStatus(f))}</div>
      <div class="si-row">🚧 ${gates.map((k) => mark(k, 0.35)).join(' ')} · 🎟️ ${stationIds().map((k) => mark(k, 0.3)).join('')} · ${esc(POSTS.finale?.name || 'Scenevagten')} ${f.solved.includes('finale') ? '✅' : '–'}</div>
      ${c ? `<div class="si-q">${esc(c.emoji)} <b>${esc(c.postName)}</b> <span class="si-mute">${agoText(c.ago)}</span><br><i>“${esc(c.q)}”</i><br><span class="si-ans">Svar: ${esc(c.answer)}</span> <span class="si-mute">· ${c.wrong} forkerte · ${c.hints}/${c.hintsTotal} hints</span></div>` : ''}
      ${help ? `<div class="si-row si-help">🆘 Beder holdet om hjælp ved ${esc(help.postName)}</div>` : ''}`;
  } else {
    const list = [...G.players.values()];
    html = `<div class="si-head">👥 Holdet <span class="si-mute">· tryk for at følge</span>${tg(true)}</div>` + (list.length
      ? list.map((p) => {
        const c = curOf(p.id);
        return `<div class="si-p" data-f="${esc(p.id)}">${specAv(p)}<div><b>${esc(p.name)}</b>${p.online ? '' : ' <span class="si-mute">offline</span>'}${openHelp(p.id) ? ' 🆘' : ''}<small>${esc(specStatus(p))}${c ? ` · ${esc(c.emoji)} ${esc(c.postName)} (${c.wrong} forkerte)` : ''}</small></div></div>`;
      }).join('')
      : '<div class="si-row si-mute">Ingen spillere endnu – del koden 🔑</div>');
  }
  if (html !== el._html) { el._html = html; el.innerHTML = html; }
  el.classList.toggle('min', !SPEC.infoOpen);
}
$('specInfo').addEventListener('click', (e) => {
  if (e.target.closest('[data-t]')) { SPEC.infoOpen = !SPEC.infoOpen; renderSpecInfo(); return; }
  const r = e.target.closest('[data-f]'); if (r) specFollow(r.dataset.f);
});
$('specBar').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) specFollow(b.dataset.f || null); };
$('teamList').addEventListener('click', (e) => { const b = e.target.closest('[data-follow]'); if (b) { closeModal('teamModal'); specFollow(b.dataset.follow); } });
// Overblikket: hver spiller som et tydeligt mærke med navn (figurerne er små, når hele banen vises)
function drawSpecMarkers(ps) {
  const { w, h, scale } = view;
  ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const p of ps) {
    const x = p.sleep ? p.sleep.x : p.rx, y = p.sleep ? p.sleep.y : p.ry;
    const sx = (x - cam.x) * TILE * scale + w / 2, sy = (y - cam.y) * TILE * scale + h / 2 - 16;
    ctx.globalAlpha = p.online ? 1 : 0.5;
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(sx + 1, sy + 2, 15, 0, 7); ctx.fill();
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(sx, sy, 15, 0, 7); ctx.fill();
    drawHead(p, sx, sy, 12);
    if (p.sleep) emoji('😴', sx + 14, sy - 12, 14);
    if (openHelp(p.id)) emoji('🆘', sx - 15, sy - 12, 14);
    ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(p.name).width + 10;
    ctx.fillStyle = 'rgba(27,16,55,.88)'; roundRect(sx - tw / 2, sy + 18, tw, 16, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(p.name, sx, sy + 26.5);
  }
  ctx.globalAlpha = 1;
}

// ====================================================================
// HUD
// ====================================================================
function stationIds() { return Object.keys(POSTS).filter((k) => POSTS[k].kind === 'station'); }
// Når I er flere: Scenevagten åbner først, når holdet tilsammen har klaret alle stande
const teamMode = () => G.players.size > 1;
function teamStationSet() {
  const got = new Set();
  for (const p of G.players.values()) for (const k of p.solved || []) if (POSTS[k]?.kind === 'station') got.add(k);
  return got;
}

function updateHud() {
  const solved = mySolved();
  const team = teamMode();
  const got = team ? teamStationSet() : solved;   // på hold tæller alles stempler sammen
  const stamps = stationIds().filter((k) => got.has(k));
  const need = team ? stationIds().length : G.config.stampsRequired;
  $('stampBar').innerHTML = `🎟️ ${team ? 'Holdet ' : ''}${Math.min(stamps.length, need)}/${need} ` +
    stationIds().map((k) => `<span class="st ${got.has(k) ? 'got' : ''}" title="${esc(POSTS[k].name)}">${POSTS[k].emoji}</span>`).join('');
  $('teamCount').textContent = G.players.size;
  if (NIGHT.stage === 'asleep' || NIGHT.stage === 'morning') renderNight();
  // plakaten (🎤) vises først, når finalen er i gang
  $('posterBtn').classList.toggle('hidden', !(G.finale || G.poster?.final));
  const openHelps = [...G.helps.values()].filter((h) => !h.done && h.pid !== G.pid);
  $('helpBtn').classList.toggle('hidden', openHelps.length === 0);
  $('helpCount').textContent = openHelps.length;
  $('chatBadge').textContent = G.unreadChat;
  $('chatBadge').classList.toggle('hidden', G.unreadChat === 0);

  // Mål / objective (tilskuer: målet for den, man følger)
  const me = G.players.get(viewPid());
  let obj = '';
  if (!me) obj = '';
  else if (NIGHT.stage === 'morning') obj = '☀️ Godmorgen! Tak for i går – vi ses på festivalen 🎪';
  else if (NIGHT.stage === 'asleep') obj = '😴 Godnat…';
  else if (NIGHT.stage === 'pitch') obj = inRect(CAMPING, G.me?.x ?? 0, G.me?.y ?? 0) ? '⛺ Find en ledig plads på campingpladsen og tryk på ⛺' : '⛺ Gå ned på campingpladsen og find en plads til dit telt';
  else if (NIGHT.stage === 'tired') obj = villageOpen() ? '🥱 Følg stien mod vest til sommerhuset i feriebyen 🏡' : '🥱 Du er træt! Find et sted at sove – gå til skiltet ved campingpladsen 🏕️';
  else if (G.finale) obj = G.me && inRect(STAGE, G.me.x, G.me.y) ? '🎶 Koncerten er i gang! Når du er træt, så gå ud gennem lågen 🥱' : '🎶 Koncerten er i gang!';
  else if (solved.has('finale')) obj = G.me && inRect(STAGE.crowd, G.me.x, G.me.y) ? '🎶 Du er ved scenen – venter på holdet' : '🎤 Gå helt op foran scenen!';
  else {
    const route = ROUTES.find((r) => r.id === me.route);
    const routeGates = Object.keys(POSTS).filter((k) => POSTS[k].route === me.route);
    const left = routeGates.filter((k) => !solved.has(k));
    if (left.length) obj = `🚶 Find vej ind på festivalen – ${POSTS[left[0]].emoji} ${POSTS[left[0]].name} venter`;
    else if (team && stamps.length < need) obj = `🎡 Holdet mangler ${need - stamps.length} ${need - stamps.length > 1 ? 'stande' : 'stand'}: ${stationIds().filter((k) => !got.has(k)).map((k) => POSTS[k].emoji).join(' ')} – del jer op!`;
    else if (stamps.length < need) obj = `🎡 Saml ${need - stamps.length} ${need - stamps.length > 1 ? 'stempler' : 'stempel'} mere fra standene på festivalpladsen`;
    else obj = team ? '🎟️ Holdet har alle stande! Find Scenevagten ved det store hegn mod nord' : '🎟️ Du har stemplerne! Find Scenevagten ved det store hegn mod nord';
    if (!route) obj = '';
  }
  if (G.spectator) obj = me ? `👁️ ${me.avatar} ${me.name}: ${me.sleep ? '😴 Sover' : obj.replace(/\bDu\b/g, me.name).replace(/\bdu\b/g, me.name)}` : `👁️ Du ser med som admin · ${G.players.size} ${G.players.size === 1 ? 'spiller' : 'spillere'} – tryk på en figur for at følge den`;
  $('objective').textContent = obj;
  if (G.spectator) renderSpec();
  updateStageBanner();
}

function updateStageBanner() {
  const me = G.players.get(G.pid);
  if (!G3D && !G.finale && !G.spectator && mySolved().has('finale')) prefetch3D();
  const el = $('stageBanner');
  if (!me || G.finale || !G.me || !(mySolved().has('finale') && inRect(STAGE.crowd, G.me.x, G.me.y))) {
    el.classList.add('hidden');
    return;
  }
  const waiting = [...G.players.values()].filter((p) => p.online && !p.atStage && p.id !== G.pid);
  el.classList.remove('hidden');
  if (waiting.length === 0) el.innerHTML = '🎶 Alle er her… lyset dæmpes…';
  else el.innerHTML = `🎶 Du er ved scenen! Koncerten starter, når hele holdet er her.<br>Venter på: ${waiting.map((p) => `${esc(p.avatar)} ${esc(p.name)} <small>(${esc(zoneAt(p.x, p.y))})</small>`).join(', ')}<br><small>Tjek 🆘 og 💬 – måske kan du hjælpe dem!</small>`;
}

$('codeChip').onclick = () => { renderTeam(); renderQr($('teamQr'), G.code); openModal('teamModal'); };
$('teamShare').onclick = () => share(G.code);
$('posterBtn').onclick = () => { renderPoster(); openModal('posterModal'); };
$('tiltToggle').onchange = () => { try { localStorage.setItem(TILT_KEY, $('tiltToggle').checked ? '1' : '0'); } catch {} applyTilt(); };
$('teamBtn').onclick = () => { renderTeam(); renderQr($('teamQr'), G.code); openModal('teamModal'); };
$('helpBtn').onclick = () => { renderHelps(); openModal('helpModal'); };
$('chatBtn').onclick = () => {
  G.unreadChat = 0; updateHud(); renderChat(); openModal('chatModal');
  setTimeout(() => $('chatInput').focus(), 50);
};

// ---- Emoji-reaktioner ----
G.emotes = new Map(); // spiller-id -> { e, at, until }
function showEmote(pid, e) { const now = performance.now(); G.emotes.set(pid, { e, at: now, until: now + 3200 }); }
$('emoteBtn').onclick = () => { $('emoteBar').hidden = !$('emoteBar').hidden; };
$('emoteBar').onclick = async (ev) => {
  const b = ev.target.closest('[data-e]');
  if (!b) return;
  $('emoteBar').hidden = true;
  showEmote(G.pid, b.dataset.e);
  try { await api(`/api/s/${G.code}/emote`, auth({ e: b.dataset.e })); } catch { /* for hurtigt – vises bare lokalt */ }
};

// ====================================================================
// Hold, chat, plakat
// ====================================================================
function renderTeam() {
  const team = teamMode();
  const need = team ? stationIds().length : G.config.stampsRequired;
  const teamGot = team ? teamStationSet() : null;
  const head = team ? `<div class="note">🎟️ Holdet har ${teamGot.size}/${need} stande: ${stationIds().map((k) => `<span style="opacity:${teamGot.has(k) ? 1 : 0.3}">${POSTS[k].emoji}</span>`).join(' ')} – alle skal klares, før Scenevagten lukker jer ind.</div>` : '';
  $('teamList').innerHTML = head + [...G.players.values()].map((p) => {
    const stamps = p.solved.filter((k) => POSTS[k]?.kind === 'station').length;
    const status = p.atStage ? '🎤 Ved hovedscenen' : `📍 ${zoneAt(p.x, p.y)}`;
    return `<div class="member">
      <div class="av" style="border-color:${esc(p.color)}">${G.photos.get(p.id) ? `<img src="${esc(G.photos.get(p.id).src)}" alt="">` : esc(p.avatar)}</div>
      <div class="info"><b>${esc(p.name)}${p.id === G.pid ? ' (dig)' : ''}${p.admin ? ' 🛠️' : ''}</b>
        <small>${esc(status)} · 🎟️ ${team ? stamps : Math.min(stamps, need)}${team ? '' : '/' + need}</small></div>
      ${G.spectator ? `<button class="btn small follow" data-follow="${esc(p.id)}">👁️ Følg</button>` : ''}
      <div class="dot ${p.online ? 'on' : ''}" title="${p.online ? 'Online' : 'Offline'}"></div>
    </div>`;
  }).join('');
}

function renderChat() {
  $('chatList').innerHTML = G.chat.map((m) => `<div class="msg ${m.pid === G.pid ? 'me' : ''}">
    <div class="who" style="color:${esc(m.color || '#555')}">${esc(m.avatar)} ${esc(m.from)}</div>
    <div class="txt">${esc(m.text)}</div></div>`).join('') || '<p class="muted">Ingen beskeder endnu. Sig hej til holdet! 👋</p>';
  $('chatList').scrollTop = 1e9;
}
$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('chatInput').value.trim();
  if (!text) return;
  $('chatInput').value = '';
  try { await api(`/api/s/${G.code}/chat`, auth({ text })); } catch (err) { toast(esc(err.message)); }
};

function posterHtml(p, big = false) {
  if (!p) return '';
  // et kunstnernavn som bogstaver; null = endnu ikke afsløret
  const band = (chars) => chars.map((c) => (c === null ? '<span class="hl">_</span>' : c === ' ' ? '<span class="sp"></span>' : `<span class="sl">${esc(c)}</span>`)).join('');
  const lineup = `<div class="lineup">${p.lineup.map((ch) => `<div>${band(ch)}</div>`).join('')}</div>`;
  if (!p.final) {
    const pct = Math.round((p.progress?.ratio || 0) * 100);
    return `<div class="poster locked">
      <div class="lock-title">🔒 ? ? ?</div>
      <div class="lock-sub">Festivalens navn, dato og sted afsløres først, når hele holdet står samlet foran scenen.</div>
      <div class="headliner-box">🔒 ${(p.headlinerCount || 1) > 1 ? `${p.headlinerCount} HEMMELIGE HOVEDNAVNE` : 'HEMMELIGT HOVEDNAVN'}</div>
      <div class="lineup-label">Kunstnerne – afsløres bogstav for bogstav</div>
      ${lineup}
      ${big ? '' : `<div class="poster-progress"><div class="bar"><div style="width:${pct}%"></div></div>
      <p>Holdet har afsløret ${p.revealed} af ${p.total} bogstaver. Hver post, nogen på holdet klarer, afslører flere.</p></div>`}
    </div>`;
  }
  const size = Math.max(20, Math.min(40, Math.floor(560 / Math.max(8, (p.name || '').length))));
  return `<div class="poster">
    <div style="font-size:14px;opacity:.8">✨ VELKOMMEN TIL ✨</div>
    <div class="pname" style="font-size:${size}px">${esc(p.name)}</div>
    <div class="tagline">${esc(p.tagline || '')}</div>
    <div class="meta"><span>📅 ${esc(p.date || '')}</span><span>📍 ${esc(p.place || '')}</span></div>
    <div class="headliner-box revealed">${(p.headliners || [p.headliner]).filter(Boolean).map((h) => `<div>⭐ ${esc(h)} ⭐</div>`).join('')}</div>
    ${lineup}
  </div>`;
}
function renderPoster() {
  if (!G.poster) return;
  $('poster').innerHTML = posterHtml(G.poster);
  updateHud();
}

// ====================================================================
// Hjælp til medspillere
// ====================================================================
function renderHelps() {
  const list = [...G.helps.values()].filter((h) => h.pid !== G.pid).sort((a, b) => a.done - b.done || b.at - a.at);
  if (list.length === 0) { $('helpList').innerHTML = '<p class="muted">Ingen har brug for hjælp lige nu. 👍</p>'; return; }
  $('helpList').innerHTML = list.map((h) => `<div class="help-item ${h.done ? 'done' : ''}" data-rid="${h.rid}">
    <h4>${esc(h.avatar)} ${esc(h.name)} ved ${esc(h.postName)} ${h.done ? '✅' : ''}</h4>
    <p class="qtext">${esc(h.q)}</p>
    ${h.hints?.length ? `<ul class="hints">${h.hints.map((x) => `<li>💡 ${esc(x)}</li>`).join('')}</ul>` : ''}
    ${h.done ? `<p class="feedback good">Løst! Svaret var: ${esc(h.answer || '')}</p>` : `
      ${h.options ? `<div class="options">${h.options.map((o, i) => `<button class="btn" data-opt="${i}">Foreslå: ${esc(o)}</button>`).join('')}</div>` : ''}
      <form class="row suggest-form"><input placeholder="${h.options ? 'Eller skriv en besked…' : 'Skriv dit forslag…'}" maxlength="140" /><button class="btn primary">Send</button></form>`}
    ${h.suggestions.length ? `<div class="suggestions">${h.suggestions.map((s) => `<div class="s">${esc(s.avatar)} <b>${esc(s.from)}:</b> ${esc(s.text)}</div>`).join('')}</div>` : ''}
  </div>`).join('');
  $('helpList').querySelectorAll('.help-item').forEach((el) => {
    const rid = el.dataset.rid;
    el.querySelectorAll('[data-opt]').forEach((b) => b.onclick = () => suggest(rid, { option: Number(b.dataset.opt) }));
    const f = el.querySelector('.suggest-form');
    if (f) f.onsubmit = (e) => { e.preventDefault(); const v = f.querySelector('input').value.trim(); if (v) suggest(rid, { text: v }); };
  });
}
async function suggest(rid, payload) {
  try { await api(`/api/s/${G.code}/suggest`, auth({ rid, ...payload })); toast('📨 Forslag sendt'); }
  catch (e) { toast(esc(e.message)); }
}

// ====================================================================
// Poster / spørgsmål
// ====================================================================
const auth = (o) => ({ pid: G.pid, token: G.token, ...o });
let qState = null; // { post, question, canAskTeam, canSkip, wrongOptions:Set }

// ====================================================================
// Feriebyen: "Kan du lide at sove i telt?" – Nej åbner stien til et sommerhus
// ====================================================================
const VREV = { start: null, lastX: null }; // animation af stien, der bygges ud
const vKey = (k) => `festival:${k}:${G.code}`;
function villageOpen() { if (!nightStarted()) return false; try { return tabStore.getItem(vKey('village')) === 'open'; } catch { return false; } }
function stayCfg() {
  return {
    question: 'Kan du lide at sove i telt?',
    yes: 'Fedt! Så er du det rette sted – find en god plads til dit telt her på campingpladsen. 🏕️',
    tiredTitle: 'Natten falder på',
    tiredText: 'Puha, sikke en fest! Koncerten er slut, og du er blevet godt træt. Nu skal du finde et sted at sove.',
    tiredCaption: '🥱 Puha… sikke en fest! Du er godt træt nu…',
    morningText: 'Alle har sovet godt efter en fantastisk aften. Tak fordi I spillede med – vi ses på festivalen!',
    no: 'Helt i orden – vi har noget andet til dig. Stien til feriebyen er nu åben. Følg den mod vest! 🏡',
    title: 'Sommerhuset',
    text: 'Et hyggeligt sommerhus med rigtige senge, varmt bad og kaffe på kanden. Her kan du overnatte under festivalen.',
    image: null, link: null, button: 'Overnat her',
    ...(G.config?.stay || {}),
  };
}
const safeUrl = (u) => (u && /^(https:\/\/|media\/|\/media\/)/i.test(String(u)) ? String(u) : null);
function openFun(id) {
  if (G.currentPost) return;
  if (id === 'fun:pitch') return pitchTent();
  const c = stayCfg();
  if (id === 'fun:tentSign' || id === 'fun:villageGate') {
    G.currentPost = id;
    $('qEmoji').textContent = '🏕️';
    $('qTitle').textContent = 'Campingpladsen';
    if (!isNight()) { // overnatning først efter koncerten
      $('qBody').innerHTML = NIGHT.stage === 'morning'
        ? '<p class="qtext">☀️ Godmorgen! Campingpladsen vågner langsomt…</p>'
        : `<p class="qtext">🌙 Overnatning? Det finder du ud af, når koncerten er slut!</p><p class="muted">Først skal du ind på festivalen og helt op til den store scene.</p>`;
      openModal('qModal');
      return;
    }
    if (NIGHT.stage === 'pitch') {
      $('qBody').innerHTML = `<p class="qtext">⛺ Find en god plads på campingpladsen, og tryk på ⛺-knappen for at slå dit telt op.</p>`;
      openModal('qModal');
      return;
    }
    if (villageOpen()) {
      $('qBody').innerHTML = `<p class="qtext">Stien til feriebyen er åben 🏡</p><p class="muted">Følg den mod vest – sommerhuset ligger for enden.</p>`;
      openModal('qModal');
      return;
    }
    $('qBody').innerHTML = `<p class="qtext">${esc(c.question)}</p>
      <div class="options tent-answers"><button class="btn" id="tentYes">👍 Ja, telt er hyggeligt</button><button class="btn" id="tentNo">👎 Nej tak</button></div>
      <div class="feedback" id="tentFeedback"></div>`;
    $('tentYes').onclick = () => {
      $('tentFeedback').className = 'feedback good';
      $('tentFeedback').textContent = c.yes;
      $('tentYes').disabled = $('tentNo').disabled = true;
      chime();
      NIGHT.stage = 'pitch'; saveNight(); updateHud();
      setTimeout(() => { closeModal('qModal'); toast('⛺ Gå hen på en ledig plads på campingpladsen og tryk på ⛺', 4500); }, 1800);
    };
    $('tentNo').onclick = () => {
      $('tentFeedback').className = 'feedback good';
      $('tentFeedback').textContent = c.no;
      $('tentYes').disabled = $('tentNo').disabled = true;
      setTimeout(() => { closeModal('qModal'); openVillage(); }, 1600);
    };
    openModal('qModal');
    return;
  }
  if (id === 'fun:stayHouse') {
    G.currentPost = id;
    const chosen = NIGHT.where === 'house';
    const img = safeUrl(c.image), link = safeUrl(c.link);
    $('qEmoji').textContent = '🏡';
    $('qTitle').textContent = c.title;
    $('qBody').innerHTML = `<div class="stay">
      ${img ? `<img class="stay-img" src="${esc(img)}" alt="${esc(c.title)}">` : `<div class="stay-img stay-ph" aria-hidden="true"><span>🏡</span></div>`}
      <p class="qtext">${esc(c.text)}</p>
      ${link ? `<p><a class="btn" href="${esc(link)}" target="_blank" rel="noopener">Se mere ↗</a></p>` : ''}
      ${isNight() ? `<button id="stayBtn" class="btn primary big" ${chosen ? 'disabled' : ''}>${chosen ? '✅ Du overnatter her' : `🛏️ ${esc(c.button)}`}</button>` : ''}
    </div>`;
    const im = $('qBody').querySelector('img.stay-img');
    if (im) im.onerror = () => im.replaceWith(Object.assign(document.createElement('div'), { className: 'stay-img stay-ph', innerHTML: '<span>🏡</span>' }));
    if ($('stayBtn')) $('stayBtn').onclick = async () => {
      $('stayBtn').disabled = true; $('stayBtn').textContent = '✅ Du overnatter her';
      chime(); burst(DOOR_POS.x, DOOR_POS.y - 1, 40);
      await sleep(1200);
      closeModal('qModal');
      goToSleep('house', DOOR_POS.x, DOOR_POS.y);
    };
    openModal('qModal');
  }
}
function openVillage() {
  try { tabStore.setItem(vKey('village'), 'open'); } catch {}
  VREV.start = performance.now(); VREV.lastX = null;
  toast('🏡 Stien til feriebyen bygges ud – følg den mod vest!', 4000);
  updateHud();
  tone(523, 0.2, 'triangle', 0.1); tone(659, 0.2, 'triangle', 0.1, 0.15); tone(784, 0.35, 'triangle', 0.1, 0.3);
}
// Er stien/lågen ved x synlig endnu? (bygges ud fra skiltet mod vest)
function villageRevealedAt(x, t) {
  if (!villageOpen()) return false;
  if (VREV.start === null) return true;
  return t - VREV.start >= (VILLAGE.pathFromX - x) * 70;
}
function villageHidden(x, y, t) {
  return VILLAGE.pathRows.includes(y) && x >= VILLAGE.pathToX && x <= VILLAGE.pathFromX && !villageRevealedAt(x, t);
}

// ====================================================================
// Natten efter koncerten: når showet (videoen/bandet) har kørt i
// stay.tiredAfterSeconds sekunder (standard 120), bliver alle trætte og skal
// finde et sted at sove – i telt på campingpladsen eller i sommerhuset i feriebyen.
// Når alle på holdet sover, går solen op, og spillet slutter med "Godmorgen".
// ====================================================================
const CAMPING = ZONES.find((z) => z.camping) || ZONES[ZONES.length - 1];
const SIGN_POS = (() => { for (let y = 0; y < H; y++) { const x = MAP[y].indexOf('p'); if (x >= 0) return { x: x + 0.5, y: y + 0.5 }; } return { x: 41.5, y: 30.5 }; })();
const DOOR_POS = (() => { for (let y = 0; y < H; y++) { const x = MAP[y].indexOf('o'); if (x >= 0) return { x: x + 0.5, y: y + 0.5 }; } return { x: 17.5, y: 30.5 }; })();
// stage: 'day' → 'tired' (find et sted) → 'pitch' (find en plads til teltet) → 'asleep' → 'morning'
const NIGHT = { showAt: 0, stage: 'day', where: null, allAsleepAt: 0, yawnAt: 0, overlayClosed: false };
const nightKey = () => `festival:night:${G.code}`;
function loadNight() {
  try { Object.assign(NIGHT, { showAt: 0, stage: 'day', where: null }, JSON.parse(tabStore.getItem(nightKey()) || '{}')); } catch {}
}
function saveNight() { try { tabStore.setItem(nightKey(), JSON.stringify({ showAt: NIGHT.showAt, stage: NIGHT.stage, where: NIGHT.where })); } catch {} }
// Om natten står alle bomme åbne, så alle kan nå campingpladsen og feriebyen
const gateOpen = (k) => mySolved().has(k) || nightStarted();
const isNight = () => NIGHT.stage !== 'day' && NIGHT.stage !== 'morning';
const nightStarted = () => NIGHT.stage !== 'day';
function tiredAfterMs() {
  const v = Number(G.config?.stay?.tiredAfterSeconds);
  return (Number.isFinite(v) && v >= 0 ? Math.max(5, v) : 120) * 1000;
}
// Kaldes, når bandet/videoen går på scenen (og ved genindlæsning under finalen)
function markShowStart() {
  if (NIGHT.showAt) return;
  NIGHT.showAt = Date.now(); saveNight();
}
function nightTick() {
  if (!G.code || !G.finale || NIGHT.stage !== 'day' || G.spectator) return;
  if (!NIGHT.showAt) { if (POV.active) return; markShowStart(); } // under showet starter uret først, når bandet går på
  if (Date.now() - NIGHT.showAt >= tiredAfterMs()) goTired();
}
setInterval(nightTick, 1000);

function stopFinaleTrack(ms = 2500) {
  const a = MUSIC.fin;
  if (a) {
    a._live = false;
    if (a._node && AC) { a._node.g.gain.setTargetAtTime(0, AC.currentTime, ms / 3000); setTimeout(() => { if (!a._live) a.pause(); }, ms); }
    else fade(a, 0, ms, () => { if (!a._live) a.pause(); });
  }
  musicOn = false;
}

// Går man ud fra koncertpladsen, mens koncerten spiller, er festen slut for én: det bliver nat med det samme
let wasAtConcert = null;
function concertLeaveCheck() {
  if (!G.me || !G.finale || NIGHT.stage !== 'day' || POV.active || tiredRunning) { wasAtConcert = null; return; }
  // koncertpladsen inkl. hegnet og lågen (Scenevagten) – man er først ude, når man er gået helt igennem lågen
  const inside = G.me.x >= STAGE.x - 1 && G.me.x < STAGE.x + STAGE.w + 1 && G.me.y < STAGE.y + STAGE.h + 1;
  if (wasAtConcert === null) { wasAtConcert = inside; return; }
  if (wasAtConcert && !inside) goTired(true);
  wasAtConcert = inside;
}

let tiredRunning = false;
async function goTired(leftConcert = false) {
  if (tiredRunning || NIGHT.stage !== 'day') return;
  tiredRunning = true;
  const c = stayCfg();
  if (POV.active) {
    POV.run++; // stop resten af showets tidsplan
    $('povActions').classList.remove('on');
    $('pov').classList.add('dim');
    povCaption(c.tiredCaption, 'tired');
    tone(392, 0.5, 'sine', 0.08); tone(330, 0.7, 'sine', 0.07, 0.4); // et lille gab
    await sleep(3800);
    $('pov').classList.add('fadeout');
    stopFinaleTrack(2500);
    await sleep(2200);
    stopVideo();
    hidePov();
  } else {
    stopVideo();
    stopFinaleTrack(2500);
  }
  stopBackgroundMusic(2500); // baggrundsmusikken kan spille efter en film, der afslørede det hele
  NIGHT.stage = 'tired'; saveNight();
  tiredRunning = false;
  cricketsStart();
  yawn(true);
  document.querySelectorAll('.modal:not(.hidden)').forEach((m) => closeModal(m.id));
  G.currentPost = 'fun:night';
  $('qEmoji').textContent = '🌙';
  $('qTitle').textContent = c.tiredTitle;
  $('qBody').innerHTML = `<div class="night-intro"><div class="night-yawn">🥱</div>
    ${leftConcert ? '<p class="muted">🎶 Du har forladt koncertpladsen – musikken toner ud bag dig.</p>' : ''}
    <p class="qtext">${esc(c.tiredText)}</p>
    <div class="note">🏕️ Gå ned til skiltet på Camp Sydney mod syd – pilen viser vejen.</div>
    <button id="nightGo" class="btn primary big">🔦 Find et sted at sove</button></div>`;
  $('nightGo').onclick = () => { closeModal('qModal'); nightMusicStart(); }; // et tryk: nu må lyden starte (iPhone)
  openModal('qModal');
  updateHud();
}

// Gab: vis 🥱 over hovedet (og over for holdet en gang imellem)
function yawn(share) {
  showEmote(G.pid, '🥱');
  if (share) api(`/api/s/${G.code}/emote`, auth({ e: '🥱' })).catch(() => {});
}

// Kan jeg slå mit telt op lige her?
function pitchSpot() {
  if (NIGHT.stage !== 'pitch' || !G.me) return null;
  const tx = Math.floor(G.me.x), ty = Math.floor(G.me.y);
  if (!inRect(CAMPING, tx + 0.5, ty + 0.5)) return null;
  if (!['.', ','].includes(tileAt(tx, ty))) return null;
  for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0]]) if (SOLID.has(tileAt(tx + dx, ty + dy)) && tileAt(tx + dx, ty + dy) !== 'X') return null;
  for (const p of G.players.values()) if (p.id !== G.pid && p.sleep?.w === 'tent' && Math.hypot(p.sleep.x - (tx + 0.5), p.sleep.y - (ty + 0.5)) < 1.4) return null;
  return { x: tx + 0.5, y: ty + 0.5 };
}

async function goToSleep(where, x, y) {
  NIGHT.stage = 'asleep'; NIGHT.where = where; NIGHT.overlayClosed = false; saveNight();
  const mp = G.players.get(G.pid);
  if (mp) mp.sleep = { w: where, x, y };
  try { await api(`/api/s/${G.code}/sleep`, auth({ where, x, y })); } catch (e) { toast(esc(e.message)); }
  api(`/api/s/${G.code}/emote`, auth({ e: '😴' })).catch(() => {});
  const c = stayCfg();
  api(`/api/s/${G.code}/chat`, auth({ text: where === 'tent' ? '⛺ Godnat! Jeg sover i mit telt på campingpladsen 😴' : `🏡 Godnat! Jeg sover i ${c.title.toLowerCase()} i feriebyen 😴` })).catch(() => {});
  lullaby();
  renderNight();
  updateHud();
}
async function wakeUp() {
  NIGHT.stage = NIGHT.where === 'tent' ? 'pitch' : 'tired'; NIGHT.where = null; saveNight();
  const mp = G.players.get(G.pid);
  if (mp) mp.sleep = null;
  $('night').classList.add('hidden');
  try { await api(`/api/s/${G.code}/sleep`, auth({ where: null })); } catch {}
  updateHud();
}
async function pitchTent() {
  const spot = pitchSpot();
  if (!spot) return;
  chime(); burst(spot.x, spot.y, 30);
  toast('⛺ Teltet står! Godnat…', 2500);
  G.me.x = spot.x; G.me.y = spot.y;
  await sleep(900);
  goToSleep('tent', spot.x, spot.y);
}

// Overlay: "Godnat" mens man sover – og "Godmorgen", når hele holdet sover
function renderNight() {
  const box = $('night');
  if (!(NIGHT.stage === 'asleep' || NIGHT.stage === 'morning') || NIGHT.overlayClosed) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const c = stayCfg();
  const team = [...G.players.values()].filter((p) => p.online || p.id === G.pid);
  const asleep = team.filter((p) => p.sleep);
  const morning = NIGHT.stage === 'morning';
  box.classList.toggle('morning', morning);
  const me = G.players.get(G.pid);
  if (morning) {
    const P = G.poster || {};
    const meta = [P.name, P.date, P.place].filter(Boolean).join(' · ');
    $('nightEmoji').textContent = '☀️';
    $('nightTitle').textContent = 'Godmorgen!';
    $('nightText').innerHTML = `${esc(c.morningText)}${meta ? `<br><b class="night-meta">${esc(meta)}</b>` : ''}${G.finale?.message ? `<br><span class="muted">${esc(G.finale.message)}</span>` : ''}`;
    $('nightWake').textContent = '🎪 Tilbage til festivalen';
  } else {
    $('nightEmoji').textContent = NIGHT.where === 'tent' ? '⛺' : '🏡';
    $('nightTitle').textContent = `Godnat${me ? ', ' + me.name : ''}!`;
    $('nightText').textContent = (NIGHT.where === 'tent' ? 'Du sover i dit telt på campingpladsen.' : `Du sover i ${c.title.toLowerCase()} i feriebyen.`)
      + (asleep.length < team.length ? ' Når hele holdet er gået i seng, står solen op…' : ' Hele holdet sover… 🌙');
    $('nightWake').textContent = '🔦 Stå op igen';
  }
  $('nightTeam').innerHTML = team.map((p) => `<div class="nt ${p.sleep ? 'zz' : ''}"><span class="nt-av" style="border-color:${esc(p.color)}">${G.photos.get(p.id) ? `<img src="${esc(G.photos.get(p.id).src)}" alt="">` : esc(p.avatar)}</span>
    <b>${esc(p.name)}</b><small>${morning ? '☀️ Udhvilet' : p.sleep ? (p.sleep.w === 'tent' ? '😴 Sover i telt' : '😴 Sover i sommerhuset') : '🥱 Leder efter et sted at sove'}</small></div>`).join('');
  // hele holdet sover → solopgang efter et øjeblik
  if (!morning && team.length && asleep.length === team.length) {
    if (!NIGHT.allAsleepAt) NIGHT.allAsleepAt = Date.now();
    setTimeout(() => { if (NIGHT.stage === 'asleep' && NIGHT.allAsleepAt && Date.now() - NIGHT.allAsleepAt >= 5000) goMorning(); }, 5100);
  } else NIGHT.allAsleepAt = 0;
}
function goMorning() {
  NIGHT.stage = 'morning'; saveNight();
  cricketsStop();
  [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.35, 'triangle', 0.09, i * 0.14));
  setTimeout(() => birdSong(), 900);
  renderNight();
  updateHud();
}
$('nightWake').onclick = () => {
  if (NIGHT.stage === 'morning') {
    NIGHT.overlayClosed = true; $('night').classList.add('hidden');
    api(`/api/s/${G.code}/sleep`, auth({ where: null })).catch(() => {});
    const mp = G.players.get(G.pid); if (mp) mp.sleep = null;
    updateHud();
  } else wakeUp();
};
$('nightPoster').onclick = () => { renderPoster(); openModal('posterModal'); };

// ---- lyde om natten ----
let crickets = null;
function nightMusicStart() {
  const m = musicCfg();
  if (!m.night || MUSIC.muted) return;
  if (!MUSIC.night) MUSIC.night = makeTrack(m.night, clampVol(m.nightVolume, 0.4));
  const a = MUSIC.night;
  a._live = true; a._stopping = false;
  setTrackLevel(a, a._vol, 0, 20000, 1.2);
  if (!a.paused) return;
  a.play().then(() => { a._pending = false; }).catch((e) => {
    if (e && e.name === 'NotAllowedError') { a._pending = true; soundHintShown = false; soundHint(); } // iPhone: kræver et tryk
  });
}
function nightMusicStop(ms = 3000) {
  const a = MUSIC.night;
  if (!a) return;
  a._live = false; a._stopping = true;
  if (a._node && AC) { a._node.g.gain.setTargetAtTime(0, AC.currentTime, ms / 3000); setTimeout(() => { if (!a._live) a.pause(); }, ms); }
  else fade(a, 0, ms, () => { if (!a._live) a.pause(); });
}
function cricketsStart() {
  nightMusicStart();
  if (crickets || musicCfg().night) return; // med egen natmusik: ingen syntetiske fårekyllinger
  crickets = setInterval(() => {
    if (MUSIC.muted || !AC || !isNight()) return;
    const f = 4200 + Math.random() * 600;
    for (let i = 0; i < 3; i++) tone(f, 0.04, 'sine', 0.012, i * 0.07);
  }, 900 + Math.random() * 500);
}
function cricketsStop() { clearInterval(crickets); crickets = null; nightMusicStop(); }
function lullaby() { [659, 587, 523, 494, 523].forEach((f, i) => tone(f, 0.6, 'sine', 0.06, i * 0.45)); }
function birdSong() { for (let i = 0; i < 6; i++) { const f = 2400 + Math.random() * 900; tone(f, 0.08, 'sine', 0.04, i * 0.16); tone(f * 1.25, 0.06, 'sine', 0.03, i * 0.16 + 0.07); } }

// Hvor skal man hen lige nu? (til pilen på skærmen)
function nightTarget() {
  if (!G.me) return null;
  if (NIGHT.stage === 'tired') return villageOpen() ? { ...DOOR_POS, e: '🏡' } : { ...SIGN_POS, e: '🏕️' };
  if (NIGHT.stage === 'pitch' && !inRect(CAMPING, G.me.x, G.me.y)) return { x: CAMPING.x + CAMPING.w / 2, y: CAMPING.y + CAMPING.h / 2, e: '⛺' };
  return null;
}
// Mørket: en lygte omkring én selv, varme lanterner ved teltene og ildfluer
function drawNight(w, h, t) {
  if (!isNight() || !G.me) return;
  const { scale } = view;
  const sx = (G.me.x - cam.x) * TILE * scale + w / 2, sy = (G.me.y - cam.y) * TILE * scale + h / 2;
  const r = TILE * scale * 5.5;
  const g = ctx.createRadialGradient(sx, sy, r * 0.25, sx, sy, r * 1.6);
  g.addColorStop(0, 'rgba(6,8,32,0)'); g.addColorStop(0.45, 'rgba(6,8,32,0.35)'); g.addColorStop(1, 'rgba(6,8,32,0.62)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const toScreen = (x, y) => [(x - cam.x) * TILE * scale + w / 2, (y - cam.y) * TILE * scale + h / 2];
  const glow = (x, y, rad, rgb, a) => {
    const [px, py] = toScreen(x, y);
    if (px < -rad || py < -rad || px > w + rad || py > h + rad) return;
    const gg = ctx.createRadialGradient(px, py, 0, px, py, rad);
    gg.addColorStop(0, `rgba(${rgb},${a})`); gg.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = gg; ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  };
  const flick = (k) => 0.85 + Math.sin(t / 130 + k) * 0.08 + Math.sin(t / 47 + k * 3) * 0.05;
  for (let y = CAMPING.y; y < CAMPING.y + CAMPING.h; y++) for (let x = CAMPING.x; x < CAMPING.x + CAMPING.w; x++) if (tileAt(x, y) === 'X') glow(x + 0.5, y + 0.4, TILE * scale * 1.6, '255,170,70', 0.32 * flick(x * 7 + y));
  glow(SIGN_POS.x, SIGN_POS.y - 0.3, TILE * scale * 2.2, '255,200,110', 0.4 * flick(1));
  if (villageOpen()) glow(DOOR_POS.x, DOOR_POS.y - 0.5, TILE * scale * 2.4, '255,210,120', 0.45 * flick(2));
  for (const p of G.players.values()) if (p.sleep?.w === 'tent') glow(p.sleep.x, p.sleep.y - 0.2, TILE * scale * 1.5, '255,190,90', 0.35 * flick(p.sleep.x));
  // ildfluer omkring kameraet
  for (let i = 0; i < 16; i++) {
    const fx = cam.x + Math.sin(t / 3100 + i * 7.3) * (6 + (i % 5)), fy = cam.y + Math.cos(t / 2700 + i * 3.1) * (4 + (i % 4));
    const a = Math.max(0, Math.sin(t / 400 + i * 2.1));
    glow(fx, fy, 7 * scale, '210,255,120', 0.7 * a);
  }
  ctx.globalCompositeOperation = 'source-over';
}
// Fra punkt på lærredet til skærmen (lærredet kan være vippet i 3D)
let tiltCache = { t: 0, m: null, ox: 0, oy: 0 };
function canvasToClient(x, y) {
  if (!canvas.classList.contains('tilt')) return { x, y };
  const now = performance.now();
  if (now - tiltCache.t > 500) {
    const cs = getComputedStyle(canvas);
    try { tiltCache = { t: now, m: new DOMMatrix(cs.transform), ox: parseFloat(cs.transformOrigin), oy: parseFloat(cs.transformOrigin.split(' ')[1]) }; } catch { tiltCache = { t: now, m: null }; }
  }
  const { m, ox, oy } = tiltCache;
  if (!m) return { x, y };
  const a = x - ox, b = y - oy;
  const wd = m.m14 * a + m.m24 * b + m.m44;
  if (wd <= 0.05) return null; // bag horisonten
  return { x: ox + (m.m11 * a + m.m21 * b + m.m41) / wd, y: oy + (m.m12 * a + m.m22 * b + m.m42) / wd };
}
// Pil mod næste mål (skiltet, sommerhuset eller campingpladsen)
// Retning på skærmen mod et punkt (dx, dy i felter fra spilleren). I bag-skulderen/førsteperson er "op" = fremad.
function screenAngle(dx, dy) {
  if (!personCam()) return Math.atan2(dy, dx);
  const s = Math.sin(CAM.yaw), c = Math.cos(CAM.yaw);
  const side = dx * c + dy * s, fwd = dx * s - dy * c;
  return Math.atan2(-fwd, side);
}
function drawNightGuide(w, h, t) {
  const el = $('nightGuide');
  const tg = nightTarget();
  if (!tg || anyModalOpen()) { el.hidden = true; return; }
  const { scale } = view;
  const sx = (tg.x - cam.x) * TILE * scale + w / 2, sy = (tg.y - cam.y) * TILE * scale + h / 2;
  const c = G3D ? G3D.project(tg.x, tg.y, 1.9) : canvasToClient(sx, sy);
  const vw = innerWidth, vh = innerHeight;
  if (G3D && c && c.x > 30 && c.x < vw - 30 && c.y > 100 && c.y < vh - 80) { el.hidden = true; return; } // 3D-pilen svæver over målet
  if (c && c.x > 30 && c.x < vw - 30 && c.y > 100 && c.y < vh - 80) {
    el.hidden = true;
    const bob = Math.sin(t / 220) * 5;
    ctx.fillStyle = 'rgba(255,214,102,.95)';
    ctx.beginPath(); ctx.moveTo(sx, sy - 34 * scale + bob); ctx.lineTo(sx - 10, sy - 50 * scale + bob); ctx.lineTo(sx + 10, sy - 50 * scale + bob); ctx.fill();
    return;
  }
  // uden for skærmen: pil i kanten i retning af målet
  let dx, dy;
  if (c) { dx = c.x - vw / 2; dy = c.y - vh / 2; } else { const a = screenAngle(tg.x - G.me.x, tg.y - G.me.y); dx = Math.cos(a); dy = Math.sin(a); }
  const ang = Math.atan2(dy, dx);
  const L = 54, T = 110, R = vw - 54, B = vh - 100;
  const cx = vw / 2, cy = (T + B) / 2;
  const k = Math.min(Math.abs((dx > 0 ? R - cx : L - cx) / (Math.cos(ang) || 1e-6)), Math.abs((dy > 0 ? B - cy : T - cy) / (Math.sin(ang) || 1e-6)));
  el.hidden = false;
  el.style.transform = `translate(${cx + Math.cos(ang) * k}px, ${cy + Math.sin(ang) * k}px)`;
  el.querySelector('.ng-arrow').style.transform = `rotate(${ang}rad) translateX(32px)`;
  el.querySelector('.ng-emoji').textContent = tg.e;
}
// Et telt i spillerens farve med "z z z" over
function drawSleepTent(p, t) {
  const px = p.sleep.x * TILE, py = p.sleep.y * TILE;
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(px + 3, py + 12, 17, 5, 0, 0, 7); ctx.fill();
  ctx.fillStyle = p.color; ctx.beginPath(); ctx.moveTo(px - 15, py + 12); ctx.lineTo(px, py - 16); ctx.lineTo(px + 15, py + 12); ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.moveTo(px, py - 16); ctx.lineTo(px + 15, py + 12); ctx.lineTo(px, py + 12); ctx.fill();
  ctx.fillStyle = 'rgba(20,12,40,.75)'; ctx.beginPath(); ctx.moveTo(px - 5, py + 12); ctx.lineTo(px, py - 2); ctx.lineTo(px + 5, py + 12); ctx.fill();
  drawZzz(px + 8, py - 18, t, p.id);
}
function drawZzz(x, y, t, seed = '') {
  const s = (seed.charCodeAt?.(0) || 0) * 13;
  ctx.fillStyle = '#e8e4ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i < 3; i++) {
    const k = ((t + s) / 2200 + i / 3) % 1;
    ctx.globalAlpha = Math.sin(k * Math.PI) * 0.9;
    ctx.font = `bold ${9 + k * 9}px system-ui, sans-serif`;
    ctx.fillText('z', x + k * 12 + Math.sin(k * 6) * 3, y - k * 26);
  }
  ctx.globalAlpha = 1;
}

async function openPost(postId) {
  if (String(postId).startsWith('fun:')) return openFun(postId);
  if (G.currentPost || G.finale) return;
  const post = POSTS[postId];
  G.currentPost = postId;
  try {
    const r = await api(`/api/s/${G.code}/post`, auth({ post: postId }));
    $('qEmoji').textContent = post.emoji;
    $('qTitle').textContent = post.name;
    if (r.solved) {
      G.currentPost = null;
      toast(post.kind === 'station' ? `✅ Du har allerede et stempel fra ${esc(post.name)}` : '✅ Her er du allerede kommet igennem');
      return;
    }
    if (r.locked) {
      $('qBody').innerHTML = (r.team ? `<p class="qtext">🛑 "Stop! Holdet kommer kun forbi, når I tilsammen har klaret alle ${r.total} stande på festivalpladsen."</p>
        <p>Holdet har ${r.have} af ${r.total}. Der mangler stadig:</p>
        <ul class="missing-list">${(r.missing || []).map((k) => `<li>${POSTS[k]?.emoji || '❓'} ${esc(POSTS[k]?.name || k)}</li>`).join('')}</ul>
        <div class="note">Del jer op – det er nok, at én på holdet klarer hver stand. Brug 💬 chatten til at aftale, hvem der tager hvad. Når alle stande er klaret, kan I alle komme forbi.</div>`
        : `<p class="qtext">🛑 "Stop! Kun festivalgæster med mindst ${G.config.stampsRequired} stempler fra festivalpladsens stande må komme forbi."</p>
        <p>Du har ${r.stamps} ${r.stamps === 1 ? 'stempel' : 'stempler'} – du mangler <b>${r.need}</b>.</p>
        <div class="note">Gå rundt til standene på festivalpladsen (${stationIds().map((k) => POSTS[k].emoji).join(' ')}) og svar på deres spørgsmål.</div>`) + `
        ${G.admin ? '<button id="admSkipBtn" class="btn admin-skip">⏭ Lad mig komme forbi (admin)</button>' : ''}`;
      if (G.admin) $('admSkipBtn').onclick = () => adminSkipPost(postId);
      openModal('qModal');
      return;
    }
    qState = { post: postId, question: r.question, canAskTeam: r.canAskTeam, canSkip: r.canSkip, wrongOptions: new Set() };
    renderQuestion();
    openModal('qModal');
  } catch (e) {
    G.currentPost = null;
    toast(esc(e.message));
  }
}

function renderQuestion(feedback = '', fbClass = '') {
  const q = qState.question;
  const post = POSTS[qState.post];
  const intro = post.kind === 'gate'
    ? (post.final ? '🎟️ "Vil du ind til den store scene? Så skal du lige svare på det her…"' : '🛑 "Hov, hov! Du skal svare rigtigt for at komme forbi."')
    : '🎪 "Svar rigtigt og få et stempel i dit festivalpas!"';
  const rid = G.myHelpRid[qState.post];
  const asked = rid && G.helps.get(rid) && !G.helps.get(rid).done;
  const others = [...G.players.values()].filter((p) => p.id !== G.pid && p.online).length;
  const hintsLeft = q.hintsTotal - q.hints.length;

  $('qBody').innerHTML = `
    <p class="muted">${intro}</p>
    <p class="qtext">${esc(q.q)}</p>
    ${q.type === 'choice'
      ? `<div class="options">${q.options.map((o, i) => `<button class="btn ${qState.wrongOptions.has(i) ? 'wrong' : ''}" data-i="${i}" ${qState.wrongOptions.has(i) ? 'disabled' : ''}>${String.fromCharCode(65 + i)}. ${esc(o)}${suggestTag(o)}</button>`).join('')}</div>`
      : `<form id="textAnswer" class="row" style="margin-bottom:12px"><input id="answerInput" placeholder="Dit svar" autocomplete="off" /><button class="btn primary">Svar</button></form>`}
    <div class="feedback ${fbClass}">${feedback}</div>
    ${q.hints.length ? `<ul class="hints">${q.hints.map((h) => `<li>💡 ${esc(h)}</li>`).join('')}</ul>` : ''}
    <div class="helpers">
      <button id="hintBtn" class="btn" ${hintsLeft <= 0 ? 'disabled' : ''}>💡 Hint ${hintsLeft > 0 ? `(${hintsLeft} tilbage)` : '(ingen flere)'}</button>
      <button id="askBtn" class="btn" ${!qState.canAskTeam || asked || others === 0 ? 'disabled' : ''}>
        ${asked ? '📨 Spurgt – venter på svar' : others === 0 ? '🆘 Ingen andre online' : qState.canAskTeam ? '🆘 Spørg holdet' : '🆘 Spørg holdet (brug hints først)'}
      </button>
    </div>
    ${qState.canSkip ? `<div class="note">Vagten kan se, du har kæmpet. <button id="skipBtn" class="btn small">Lad mig komme videre</button></div>` : ''}
    <div id="suggestBox" class="suggestions"></div>
    ${G.admin ? '<button id="admSkipBtn" class="btn admin-skip">⏭ Spring over (admin)</button>' : ''}`;

  $('qBody').querySelectorAll('[data-i]').forEach((b) => b.onclick = () => answer(Number(b.dataset.i)));
  const f = $('textAnswer');
  if (f) {
    f.onsubmit = (e) => { e.preventDefault(); const v = $('answerInput').value.trim(); if (v) answer(v); };
    if (!matchMedia('(hover: none)').matches) setTimeout(() => $('answerInput')?.focus(), 50);
  }
  $('hintBtn').onclick = getHint;
  $('askBtn').onclick = askTeam;
  if ($('skipBtn')) $('skipBtn').onclick = skip;
  if ($('admSkipBtn')) $('admSkipBtn').onclick = () => adminSkipPost(qState.post);
  renderSuggestions();
}

function suggestTag(option) {
  const rid = G.myHelpRid[qState?.post];
  const h = rid && G.helps.get(rid);
  if (!h) return '';
  const n = h.suggestions.filter((s) => s.text === option).length;
  return n ? `<span class="tag">👥 ${n}</span>` : '';
}

function renderSuggestions() {
  const box = $('suggestBox');
  if (!box || !qState) return;
  const rid = G.myHelpRid[qState.post];
  const h = rid && G.helps.get(rid);
  if (!h) { box.innerHTML = ''; return; }
  box.innerHTML = h.suggestions.length
    ? '<b>Forslag fra holdet:</b>' + h.suggestions.map((s) => `<div class="s">${esc(s.avatar)} <b>${esc(s.from)}:</b> ${esc(s.text)}</div>`).join('')
    : '<div class="note">📨 Dit spørgsmål er sendt til holdet. Deres forslag dukker op her.</div>';
  if (qState.question.type === 'choice') {
    // opdater 👥-mærker på svarmulighederne
    $('qBody').querySelectorAll('[data-i]').forEach((b) => {
      const i = Number(b.dataset.i);
      b.innerHTML = `${String.fromCharCode(65 + i)}. ${esc(qState.question.options[i])}${suggestTag(qState.question.options[i])}`;
    });
  }
}

async function answer(value) {
  const post = qState.post;
  try {
    const r = await api(`/api/s/${G.code}/answer`, auth({ post, answer: value }));
    if (r.correct) {
      const me = G.players.get(G.pid);
      if (me && !me.solved.includes(post)) me.solved.push(post);
      const p = POSTS[post];
      $('qBody').innerHTML = `<div class="success"><div class="big-emoji">${p.kind === 'station' ? '🎟️' : '🎉'}</div>
        <h3>Rigtigt!</h3><p>${p.kind === 'station' ? `Du fik et stempel fra ${esc(p.name)}.` : p.final ? 'Vagten løfter båndet… Gå ind og find en plads foran scenen!' : 'Bommen går op – du kan gå videre.'}</p>
        <button class="btn primary big" id="contBtn">Videre ▶</button></div>`;
      $('contBtn').onclick = () => closeModal('qModal');
      chime();
      updateHud();
      if (p.final) burst(G.me.x, G.me.y - 1, 60);
      return;
    }
    qState.question = r.question;
    qState.canAskTeam = r.canAskTeam;
    qState.canSkip = r.canSkip;
    if (typeof value === 'number') qState.wrongOptions.add(value);
    renderQuestion('❌ Det var ikke rigtigt – prøv igen!', 'bad');
    beep(200, 0.15);
  } catch (e) {
    renderQuestion(esc(e.message), 'bad');
  }
}

async function getHint() {
  try {
    const r = await api(`/api/s/${G.code}/hint`, auth({ post: qState.post }));
    qState.question = r.question; qState.canAskTeam = r.canAskTeam; qState.canSkip = r.canSkip;
    renderQuestion();
  } catch (e) { toast(esc(e.message)); }
}

async function askTeam() {
  try {
    const r = await api(`/api/s/${G.code}/help`, auth({ post: qState.post }));
    G.myHelpRid[qState.post] = r.rid;
    renderQuestion('📨 Spørgsmålet er sendt til holdet!', 'good');
  } catch (e) { toast(esc(e.message)); }
}

async function skip() {
  try {
    const r = await api(`/api/s/${G.code}/skip`, auth({ post: qState.post }));
    if (r.correct) {
      const me = G.players.get(G.pid);
      if (me && !me.solved.includes(qState.post)) me.solved.push(qState.post);
      closeModal('qModal');
      toast('🙂 Vagten blinker og lader dig gå videre');
      updateHud();
    }
  } catch (e) { toast(esc(e.message)); }
}

// ====================================================================
// Input: tastatur, joystick, tryk
// ====================================================================
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { document.querySelectorAll('.modal:not(.hidden)').forEach((m) => closeModal(m.id)); return; }
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(k)) { keys.add(k); e.preventDefault(); }
  if (G.spectator && !anyModalOpen() && $('game').classList.contains('active') && (k === 'arrowleft' || k === 'arrowright' || k === 'o')) { // ←/→ skifter spiller, O = overblik
    keys.delete(k); e.preventDefault();
    if (k === 'o') specFollow(null);
    else { const ids = [null, ...G.players.keys()]; const i = ids.indexOf(SPEC.follow); specFollow(ids[(i + (k === 'arrowright' ? 1 : ids.length - 1)) % ids.length]); }
    return;
  }
  if ((k === 'e' || k === ' ' || k === 'enter') && !anyModalOpen() && !G.spectator) { interactNearest(); e.preventDefault(); }
  if (k === 'c' && !anyModalOpen() && $('game').classList.contains('active')) $('camBtn').click(); // C = skift kamera
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
const anyModalOpen = () => !!document.querySelector('.modal:not(.hidden)') || !$('pov').classList.contains('hidden') || !$('night').classList.contains('hidden');

const joy = { id: null, sx: 0, sy: 0, dx: 0, dy: 0, active: false, t: 0 };
const canvas = $('canvas');
// Kig rundt i 3D: en finger mere end joysticket (eller højre museknap / træk med musen og shift)
const look = { id: null, x: 0, y: 0 };
canvas.addEventListener('contextmenu', (e) => { if (personCam()) e.preventDefault(); });
canvas.addEventListener('pointerdown', (e) => {
  if (personCam() && (joy.id !== null || e.button === 2 || e.shiftKey || G.spectator) && look.id === null) { // tilskuer: træk = kig rundt
    if (G.spectator) look.t = performance.now();
    look.id = e.pointerId; look.x = e.clientX; look.y = e.clientY; canvas.setPointerCapture(e.pointerId); return;
  }
  if (joy.id !== null) return;
  joy.id = e.pointerId; joy.sx = e.clientX; joy.sy = e.clientY; joy.dx = joy.dy = 0; joy.active = false; joy.t = performance.now();
  canvas.setPointerCapture(e.pointerId);
  initAudio();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId === look.id) {
    CAM.yaw += (e.clientX - look.x) * 0.0065;
    CAM.pitch = Math.max(-0.55, Math.min(0.45, CAM.pitch - (e.clientY - look.y) * 0.004));
    look.x = e.clientX; look.y = e.clientY; return;
  }
  if (e.pointerId !== joy.id) return;
  const dx = e.clientX - joy.sx, dy = e.clientY - joy.sy;
  const d = Math.hypot(dx, dy);
  if (!joy.active && d > 12) {
    joy.active = true;
    $('joystick').classList.remove('hidden');
    $('joystick').style.left = joy.sx + 'px';
    $('joystick').style.top = joy.sy + 'px';
  }
  if (joy.active) {
    const max = 50, k = Math.min(1, max / Math.max(d, 1));
    joy.dx = (dx * k) / max; joy.dy = (dy * k) / max;
    $('knob').style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  }
});
const endJoy = (e) => {
  if (e.pointerId === look.id) {
    look.id = null;
    if (G.spectator && performance.now() - (look.t || 0) < 300) handleTap(e.clientX, e.clientY);
    return;
  }
  if (e.pointerId !== joy.id) return;
  if (!joy.active && performance.now() - joy.t < 400) handleTap(e.clientX, e.clientY);
  joy.id = null; joy.active = false; joy.dx = joy.dy = 0;
  $('joystick').classList.add('hidden');
  $('knob').style.transform = '';
};
canvas.addEventListener('pointerup', endJoy);
canvas.addEventListener('pointercancel', endJoy);

// ---- 3D-kamera: hele banen vippes bagover med perspektiv (CSS 3D, udføres af grafikkortet) ----
const TILT_KEY = 'festival:tilt';
function tiltOn() { try { return localStorage.getItem(TILT_KEY) !== '0'; } catch { return true; } }
function applyTilt() { canvas.classList.toggle('tilt', tiltOn() && !G3D && !USE3D && !specOverview()); const cb = $('tiltToggle'); if (cb) cb.checked = tiltOn(); atmoCache = null; resize(); }
// Fra skærmkoordinat til punkt på det (vippede) lærred: løs perspektiv-afbildningen for planet z = 0
function clientToCanvas(cx, cy) {
  if (!canvas.classList.contains('tilt')) return { x: cx, y: cy };
  const cs = getComputedStyle(canvas);
  let m;
  try { m = new DOMMatrix(cs.transform); } catch { return { x: cx, y: cy }; }
  const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
  const a = cx - ox, b = cy - oy;
  const A1 = m.m11 - a * m.m14, B1 = m.m21 - a * m.m24, C1 = a * m.m44 - m.m41;
  const A2 = m.m12 - b * m.m14, B2 = m.m22 - b * m.m24, C2 = b * m.m44 - m.m42;
  const det = A1 * B2 - A2 * B1;
  if (Math.abs(det) < 1e-9) return { x: cx, y: cy };
  return { x: ox + (C1 * B2 - C2 * B1) / det, y: oy + (A1 * C2 - A2 * C1) / det };
}
function screenToWorld(cx, cy) {
  return { x: (cx - view.w / 2) / view.scale / TILE + cam.x, y: (cy - view.h / 2) / view.scale / TILE + cam.y };
}
function handleTap(cx, cy) {
  let w;
  if (G3D) { w = G3D.pickTile(cx, cy); if (!w) return; }
  else { const c = clientToCanvas(cx, cy); w = screenToWorld(c.x, c.y); }
  if (G.spectator) { specTap(w); return; }
  const tx = Math.floor(w.x), ty = Math.floor(w.y);
  const post = interactivePostAt(tx, ty);
  if (!post) { if (pitchSpot() && Math.hypot(w.x - G.me.x, w.y - G.me.y) < 1.6) pitchTent(); return; }
  const d = Math.hypot(tx + 0.5 - G.me.x, ty + 0.5 - G.me.y);
  if (d < 2.6) openPost(post);
  else toast(`${postInfo(post).emoji} Gå tættere på ${esc(postInfo(post).name)}`, 1800);
}
// Navn og emoji for både rigtige poster og de sjove steder (fun:…)
const FUN_INFO = {
  'fun:tentSign': { emoji: '🏕️', name: 'Skiltet' },
  'fun:villageGate': { emoji: '🌳', name: 'Hækken' },
  'fun:stayHouse': { emoji: '🛏️', name: 'Sommerhuset' },
  'fun:pitch': { emoji: '⛺', name: 'Slå teltet op' },
};
function postInfo(id) { return FUN_INFO[id] || POSTS[id]; }
function funId(tx, ty) {
  const f = FUN[tileAt(tx, ty)];
  if (!f) return null;
  if (f === 'villageGate' && villageOpen()) return null;
  return 'fun:' + f;
}
function interactivePostAt(tx, ty) {
  const fun = funId(tx, ty);
  if (fun) return fun;
  const post = postAt(tx, ty);
  if (!post) return null;
  if (POSTS[post].kind === 'gate' && gateOpen(post)) return null;
  return post;
}
function nearestPost(maxD = 1.9) {
  if (!G.me) return null;
  let best = null, bd = maxD;
  for (let y = Math.floor(G.me.y) - 2; y <= Math.floor(G.me.y) + 2; y++)
    for (let x = Math.floor(G.me.x) - 2; x <= Math.floor(G.me.x) + 2; x++) {
      const p = interactivePostAt(x, y);
      if (!p) continue;
      const d = Math.hypot(x + 0.5 - G.me.x, y + 0.5 - G.me.y);
      if (d < bd) { bd = d; best = p; }
    }
  return best || (pitchSpot() ? 'fun:pitch' : null);
}
function interactNearest() { const p = nearestPost(); if (p) openPost(p); }
$('actionBtn').onclick = interactNearest;

// ====================================================================
// Bevægelse og kollision
// ====================================================================
const SPEED = 4.2; // felter pr. sekund
const R = 0.3;
function solidTile(tx, ty) {
  const c = tileAt(tx, ty);
  if (SOLID.has(c)) return true;
  if (FUN[c]) return FUN[c] === 'villageGate' ? !villageOpen() : true;
  const post = LEGEND[c];
  if (post) return POSTS[post].kind === 'station' || !gateOpen(post);
  return false;
}
function hit(x, y) {
  for (const [cx, cy] of [[x - R, y - R], [x + R, y - R], [x - R, y + R], [x + R, y + R]]) {
    const tx = Math.floor(cx), ty = Math.floor(cy);
    if (solidTile(tx, ty)) return { post: postAt(tx, ty) || funId(tx, ty) };
  }
  return null;
}
let bump = { post: null, t: 0 };
function onBump(post) {
  if (!post) return;
  const t = performance.now();
  if (bump.post === post && t - bump.t < 600) { bump.t = t; return; }
  bump = { post, t };
  if (!anyModalOpen()) {
    if (POSTS[post]?.kind === 'gate' && gateOpen(post)) return;
    openPost(post);
  }
}

const me0 = () => G.me;
function update(dt) {
  if (G.spectator) { specUpdate(dt); return; }
  if (!G.me) return;
  let vx = 0, vy = 0;
  if (!anyModalOpen() && NIGHT.stage !== 'asleep') {
    if (personCam()) {
      // frem/tilbage og drej: piletaster/WASD eller joysticket (op = frem, til siden = drej)
      let turn = 0, fwd = 0;
      if (keys.has('arrowleft') || keys.has('a')) turn -= 1;
      if (keys.has('arrowright') || keys.has('d')) turn += 1;
      if (keys.has('arrowup') || keys.has('w')) fwd += 1;
      if (keys.has('arrowdown') || keys.has('s')) fwd -= 1;
      if (joy.active) {
        const dz = (v, z) => (Math.abs(v) < z ? 0 : (v - Math.sign(v) * z) / (1 - z));
        turn += dz(joy.dx, 0.22); fwd += dz(-joy.dy, 0.15);
      }
      turn = Math.max(-1, Math.min(1, turn)); fwd = Math.max(-1, Math.min(1, fwd));
      CAM.yaw += turn * 2.3 * dt;
      if (fwd < 0) fwd *= 0.6; // baglæns går lidt langsommere
      vx = Math.sin(CAM.yaw) * fwd; vy = -Math.cos(CAM.yaw) * fwd;
    } else {
      if (keys.has('arrowleft') || keys.has('a')) vx -= 1;
      if (keys.has('arrowright') || keys.has('d')) vx += 1;
      if (keys.has('arrowup') || keys.has('w')) vy -= 1;
      if (keys.has('arrowdown') || keys.has('s')) vy += 1;
      if (joy.active) { vx += joy.dx; vy += joy.dy; }
    }
  } else if (POV.active && POV.fp) { // finalen i førsteperson: man kan dreje hovedet med piletasterne
    let turn = 0;
    if (keys.has('arrowleft') || keys.has('a')) turn -= 1;
    if (keys.has('arrowright') || keys.has('d')) turn += 1;
    CAM.yaw += turn * 1.6 * dt;
  }
  // under koncerten vender man sig mod scenen
  if (personCam() && G.finale && inRect(STAGE, me0().x, me0().y) && !CAM.faced) { CAM.faced = true; CAM.yaw = Math.atan2(STAGE.x + STAGE.w / 2 - me0().x, me0().y - (STAGE.y + 1)); CAM.pitch = 0.08; }
  const len = Math.hypot(vx, vy);
  if (len > 1) { vx /= len; vy /= len; }
  const moving = len > 0.15;
  const me = G.me;
  const speed = SPEED * (isNight() ? 0.85 : 1); // træt efter koncerten
  if (isNight() && NIGHT.stage !== 'asleep' && performance.now() > NIGHT.yawnAt) { // gab en gang imellem
    const first = !NIGHT.yawnAt; NIGHT.yawnAt = performance.now() + 14000 + Math.random() * 8000;
    if (!first) yawn(Math.random() < 0.5);
  }
  if (moving) {
    const nx = me.x + vx * speed * dt;
    const hx = hit(nx, me.y);
    if (!hx) me.x = nx; else if (Math.abs(vx) > 0.3) onBump(hx.post);
    const ny = me.y + vy * speed * dt;
    const hy = hit(me.x, ny);
    if (!hy) me.y = ny; else if (Math.abs(vy) > 0.3) onBump(hy.post);
    me.dir = Math.abs(vx) > Math.abs(vy) ? (vx < 0 ? 'left' : 'right') : (vy < 0 ? 'up' : 'down');
    revealAround(me.x, me.y);
  }
  me.moving = moving;
  const mp = G.players.get(G.pid);
  if (mp) { mp.rx = me.x; mp.ry = me.y; mp.x = me.x; mp.y = me.y; }

  // glat bevægelse for medspillere
  for (const p of G.players.values()) {
    if (p.id === G.pid) continue;
    const k = Math.min(1, dt * 10);
    p.rx += (p.x - p.rx) * k; p.ry += (p.y - p.ry) * k;
  }

  // vis handlingsknap når man står ved en post
  const near = nearestPost();
  $('actionBtn').classList.toggle('hidden', !near || anyModalOpen());
  if (near) $('actionBtn').textContent = postInfo(near).emoji;

  sendMove();
  stageCheck();
  spatialAudio();
  updateNpcs(dt);
  updateAmbient(dt, performance.now());
  concertLeaveCheck();
}

let lastSent = { x: 0, y: 0, moving: false, t: 0 }, sending = false;
async function sendMove() {
  const me = G.me, t = performance.now();
  if (sending || t - lastSent.t < 100) return;
  const changed = Math.abs(me.x - lastSent.x) > 0.02 || Math.abs(me.y - lastSent.y) > 0.02 || me.moving !== lastSent.moving;
  if (!changed && t - lastSent.t < 5000) return; // hjerteslag hvert 5. sek.
  sending = true;
  lastSent = { x: me.x, y: me.y, moving: me.moving, t };
  try { await api(`/api/s/${G.code}/move`, auth({ x: me.x, y: me.y, dir: me.dir, moving: me.moving })); }
  catch { /* ignorer */ }
  sending = false;
}

let wasAtStage = false;
function stageCheck() {
  const at = mySolved().has('finale') && inRect(STAGE.crowd, G.me.x, G.me.y);
  if (at !== wasAtStage) { wasAtStage = at; updateStageBanner(); }
  if (at && !G.finale && Math.random() < 0.02) updateStageBanner();
}

// ====================================================================
// Tåge (udforskede områder huskes pr. spil)
// ====================================================================
const exploredKey = () => `festival:fog:${G.code}:${G.pid}`;
function loadExplored() {
  try {
    const s = tabStore.getItem(exploredKey());
    if (s) for (let i = 0; i < s.length && i < G.explored.length; i++) G.explored[i] = s.charCodeAt(i) === 49 ? 1 : 0;
  } catch {}
}
let fogDirty = false;
function revealAround(x, y) {
  const r = personCam() ? 6.5 : 4.5; // i øjenhøjde ser man længere
  for (let ty = Math.floor(y - r); ty <= Math.ceil(y + r); ty++)
    for (let tx = Math.floor(x - r); tx <= Math.ceil(x + r); tx++) {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      if (Math.hypot(tx + 0.5 - x, ty + 0.5 - y) <= r && !G.explored[ty * W + tx]) { G.explored[ty * W + tx] = 1; fogDirty = true; }
    }
}
setInterval(() => {
  if (!fogDirty || !G.code) return;
  fogDirty = false;
  try { tabStore.setItem(exploredKey(), Array.from(G.explored, (v) => (v ? '1' : '0')).join('')); } catch {}
}, 2000);

// ====================================================================
// Tegning
// ====================================================================
const ctx = canvas.getContext('2d');
const view = { w: 0, h: 0, dpr: 1, scale: 1 };
const cam = { x: 0, y: 0 };
function resize() {
  // med 3D-kameraet forstørres den nederste del af banen, så der tegnes i lidt højere opløsning
  view.dpr = Math.min((window.devicePixelRatio || 1) * (canvas.classList.contains('tilt') ? 1.3 : 1), 2.6);
  view.w = innerWidth; view.h = innerHeight;
  canvas.width = Math.round(view.w * view.dpr);
  canvas.height = Math.round(view.h * view.dpr);
  // Vis ca. 11-13 felter på den korteste led
  view.scale = Math.max(0.9, Math.min(2.4, Math.min(view.w, view.h) / (TILE * 11)));
  if (G3D) G3D.resize();
}
addEventListener('resize', resize);

const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const GRASS = ['#5da545', '#62ab4a', '#58a042'];

// Midterstribe på vejene: 'h' (øst-vest) eller 'v' (nord-syd), kun på hver anden flise og ikke i kryds.
// På en vej, der er to felter bred, tegnes stregen mellem de to vognbaner.
function laneMark(x, y) {
  const r = (dx, dy) => tileAt(x + dx, y + dy) === '=';
  const hRun = r(-1, 0) && r(1, 0), vRun = r(0, -1) && r(0, 1);
  if (hRun && !vRun) return r(0, 1) || x % 2 ? null : 'h'; // øverste vognbane: stregen tegnes af den nederste
  if (vRun && !hRun) return r(1, 0) || y % 2 ? null : 'v'; // venstre vognbane: stregen tegnes af den højre
  return null;
}
function drawGround(c, x, y, px, py, t = performance.now()) {
  const s = TILE;
  if ((c === ',' || c === 'v') && villageHidden(x, y, t)) c = '.'; // stien til feriebyen er ikke bygget endnu
  else if (c === 'v') c = ',';
  if (c === ',' || LEGEND[c] && POSTS[LEGEND[c]].kind === 'gate') { ctx.fillStyle = '#dcc394'; ctx.fillRect(px - 0.3, py - 0.3, s + 0.6, s + 0.6); if (hash(x, y) > 0.7) { ctx.fillStyle = '#cdb383'; ctx.fillRect(px + 8, py + 12, 4, 3); } return; }
  if (c === '=') {
    ctx.fillStyle = '#55575e'; ctx.fillRect(px - 0.3, py - 0.3, s + 0.6, s + 0.6);
    const m = laneMark(x, y); ctx.fillStyle = '#e8e2c8';
    if (m === 'h') ctx.fillRect(px + 4, py + (tileAt(x, y - 1) === '=' ? -1 : 15), 20, 2);
    else if (m === 'v') ctx.fillRect(px + (tileAt(x - 1, y) === '=' ? -1 : 15), py + 4, 2, 20);
    return;
  }
  if (c === ':') { ctx.fillStyle = (x + y) % 2 ? '#7a5c48' : '#836350'; ctx.fillRect(px - 0.3, py - 0.3, s + 0.6, s + 0.6); return; }
  if (c === '~') {
    ctx.fillStyle = '#3d8fd1'; ctx.fillRect(px - 0.3, py - 0.3, s + 0.6, s + 0.6);
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.beginPath();
    const o = Math.sin(performance.now() / 600 + x + y) * 3;
    ctx.moveTo(px + 4, py + 12 + o); ctx.quadraticCurveTo(px + 12, py + 7 + o, px + 20, py + 12 + o); ctx.stroke();
    return;
  }
  ctx.fillStyle = GRASS[Math.floor(hash(x, y) * 3)];
  ctx.fillRect(px - 0.3, py - 0.3, s + 0.6, s + 0.6);
  if (hash(y, x) > 0.82) { ctx.fillStyle = '#4c8f38'; ctx.fillRect(px + 6 + hash(x, x) * 16, py + 8 + hash(y, y) * 14, 3, 6); }
  if (hash(x + 99, y) > 0.96) { ctx.fillStyle = ['#fff', '#ffd23f', '#ff6fa3'][Math.floor(hash(x, y + 7) * 3)]; ctx.beginPath(); ctx.arc(px + 16, py + 16, 3, 0, 7); ctx.fill(); }
}

function emoji(e, x, y, size) {
  ctx.font = `${size}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000'; // farve-emojis arver ellers gennemsigtighed fra forrige fillStyle
  ctx.fillText(e, x, y);
}

function drawObject(c, x, y, px, py, t) {
  const s = TILE;
  switch (c) {
    case '#': { // hegn med stolper, der har højde, top og skygge
      const horiz = tileAt(x - 1, y) === '#' || tileAt(x + 1, y) === '#' || /[0-9]/.test(tileAt(x - 1, y) + tileAt(x + 1, y));
      const post = (cx, top, bottom) => {
        ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.moveTo(cx + 2, bottom); ctx.lineTo(cx + 9, bottom + 3); ctx.lineTo(cx + 5, bottom + 4); ctx.lineTo(cx - 2, bottom + 1); ctx.fill();
        ctx.fillStyle = '#4c505a'; ctx.fillRect(cx - 2, top, 5, bottom - top);
        ctx.fillStyle = '#6f7480'; ctx.fillRect(cx - 2, top, 2, bottom - top);
        ctx.fillStyle = '#9aa0ad'; ctx.fillRect(cx - 2.5, top - 2, 6, 3);
      };
      if (horiz) {
        ctx.fillStyle = 'rgba(0,0,0,.15)'; ctx.fillRect(px, py + 27, s, 3);
        post(px + 4, py + 2, py + 27); post(px + 20, py + 2, py + 27);
        for (const ry of [py + 9, py + 18]) { ctx.fillStyle = '#7d828e'; ctx.fillRect(px, ry, s, 3); ctx.fillStyle = '#b4bac6'; ctx.fillRect(px, ry, s, 1); }
      } else {
        ctx.fillStyle = 'rgba(0,0,0,.15)'; ctx.fillRect(px + 20, py, 4, s);
        ctx.fillStyle = '#7d828e'; ctx.fillRect(px + 12, py - 6, 3, s); ctx.fillRect(px + 18, py - 6, 3, s);
        ctx.fillStyle = '#b4bac6'; ctx.fillRect(px + 12, py - 6, 1, s); ctx.fillRect(px + 18, py - 6, 1, s);
        post(px + 16, py - 8, py + 14);
      }
      break;
    }
    case 'T': { // træ: stamme og en rund krone med lys og skygge, der rager op over rækken ovenfor
      const v = hash(x, y), r0 = 12 + v * 3, cy = py + 4 - v * 5;
      ctx.fillStyle = 'rgba(0,0,0,.24)'; ctx.beginPath(); ctx.ellipse(px + 21, py + 28, r0 + 2, 5.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#563820'; ctx.fillRect(px + 13, py + 12, 6, 17);
      ctx.fillStyle = '#7d5634'; ctx.fillRect(px + 13, py + 12, 2.5, 17);
      const g = ctx.createRadialGradient(px + 10, cy - 7, 2, px + 16, cy + 2, r0 + 6);
      g.addColorStop(0, v > 0.5 ? '#7ccf5f' : '#86d46a'); g.addColorStop(0.45, v > 0.5 ? '#348a36' : '#3a8f31'); g.addColorStop(1, '#173f1b');
      ctx.fillStyle = g;
      for (const [dx, dy, k] of [[-6, 5, 0.72], [6, 5, 0.72], [0, -2, 0.88]]) { ctx.beginPath(); ctx.arc(px + 16 + dx, cy + dy, r0 * k, 0, 7); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.arc(px + 11, cy - 5, 4, 0, 7); ctx.fill();
      break;
    }
    case 'S': { // scene: mørk flade med stålgitter; forkanten har en lodret side
      ctx.fillStyle = '#26232e'; ctx.fillRect(px, py, s, s);
      ctx.strokeStyle = '#4a4656'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + s, py + s); ctx.moveTo(px + s, py); ctx.lineTo(px, py + s); ctx.stroke();
      if (tileAt(x, y + 1) !== 'S') {
        const g = ctx.createLinearGradient(0, py + s - 10, 0, py + s + 4);
        g.addColorStop(0, '#3b3846'); g.addColorStop(1, '#0d0c12');
        ctx.fillStyle = g; ctx.fillRect(px, py + s - 10, s, 14);
        ctx.fillStyle = '#6c6880'; ctx.fillRect(px, py + s - 10, s, 1.5);
      }
      break;
    }
    case 'B': { // bod/telt: stribet tag med lys fra venstre, en lodret forside og skygge på jorden
      const stripe = x % 2 === 0;
      const top = tileAt(x, y - 1) !== 'B', bottom = tileAt(x, y + 1) !== 'B', left = tileAt(x - 1, y) !== 'B', right = tileAt(x + 1, y) !== 'B';
      ctx.fillStyle = stripe ? '#e94f4f' : '#fff4e0'; ctx.fillRect(px, py - (top ? 6 : 0), s, s + (top ? 6 : 0));
      if (top) { ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(px, py - 6, s, 5); }
      if (left) { ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(px, py - (top ? 6 : 0), 4, s); }
      if (right) { ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(px + s - 5, py - (top ? 6 : 0), 5, s + (top ? 6 : 0)); ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(px + s, py + 2, 6, s); }
      if (bottom) {
        ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fillRect(px + 3, py + s, s + (right ? 4 : 0), 7);
        ctx.fillStyle = stripe ? '#c43a3d' : '#e6d8bf'; ctx.fillRect(px, py + s - 9, s, 9);
        ctx.fillStyle = '#9e2a2e'; for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(px + 4 + i * 8, py + s, 4, 0, Math.PI); ctx.fill(); }
      }
      break;
    }
    case 'K': { // bil med skygge, skinnende tag og ruder
      const col = ['#d63b3b', '#3b78d6', '#f2c232', '#eee', '#333'][Math.floor(hash(x, y) * 5)];
      ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(px + 7, py + 6, 24, 27, 7); ctx.fill();
      ctx.fillStyle = col; roundRect(px + 4, py + 2, 24, 28, 6); ctx.fill();
      const g = ctx.createLinearGradient(px + 4, 0, px + 28, 0); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.25)');
      ctx.fillStyle = g; roundRect(px + 4, py + 2, 24, 28, 6); ctx.fill();
      ctx.fillStyle = '#9fd3ff'; ctx.fillRect(px + 8, py + 6, 16, 6); ctx.fillRect(px + 8, py + 21, 16, 5);
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fillRect(px + 9, py + 7, 5, 2);
      break;
    }
    case 'R': ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(px + 19, py + 27, 12, 3.5, 0, 0, 7); ctx.fill(); emoji('🚲', px + 16, py + 15, 24); break;
    case 'v': if (!villageRevealedAt(x, t)) drawObject('T', x, y, px, py, t); break; // hæk, indtil lågen åbner
    case 'h': case 'O': { // huse i feriebyen – tegnes én gang pr. hus fra øverste venstre felt
      if (tileAt(x - 1, y) === c || tileAt(x, y - 1) === c) break;
      let w = 1, h = 1;
      while (tileAt(x + w, y) === c) w++;
      while (tileAt(x, y + h) === c) h++;
      drawHouse(px, py, w * s, h * s, c === 'O', x, y, t);
      break;
    }
    case 'o': { // sommerhusets dør og dørmåtte
      ctx.fillStyle = '#7a4a2a'; roundRect(px + 8, py, 16, 20, 3); ctx.fill();
      ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(px + 21, py + 11, 1.6, 0, 7); ctx.fill();
      ctx.fillStyle = '#b5552b'; ctx.fillRect(px + 5, py + 21, 22, 6);
      drawBubble(px + 16, py - 4 + Math.sin(t / 300) * 2, NIGHT.where === 'house' ? '💤' : '🛏️');
      break;
    }
    case 'p': { // skilt ved campingpladsen
      ctx.fillStyle = '#6b4a2b'; ctx.fillRect(px + 14, py + 10, 4, 22);
      ctx.fillStyle = '#a8703f'; roundRect(px + 2, py + 2, 28, 14, 3); ctx.fill();
      ctx.strokeStyle = '#6b4a2b'; ctx.lineWidth = 1.5; ctx.stroke();
      emoji('🏕️', px + 16, py + 9, 11);
      if (NIGHT.stage === 'day') drawBubble(px + 16, py - 10 + Math.sin(t / 300) * 2, '🌙');
      else if (NIGHT.stage === 'tired' && !villageOpen()) drawBubble(px + 16, py - 10 + Math.sin(t / 300) * 2, '❓');
      break;
    }
    case 'X': {
      const col = ['#ff9f1c', '#2ec4b6', '#e71d36', '#7b2ff7'][Math.floor(hash(x, y) * 4)];
      ctx.fillStyle = 'rgba(0,0,0,.24)'; ctx.beginPath(); ctx.moveTo(px + 16, py + 2); ctx.lineTo(px + 38, py + 30); ctx.lineTo(px + 22, py + 30); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(px + 2, py + 28); ctx.lineTo(px + 16, py + 1); ctx.lineTo(px + 16, py + 28); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(px + 16, py + 1); ctx.lineTo(px + 30, py + 28); ctx.lineTo(px + 16, py + 28); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.moveTo(px + 16, py + 1); ctx.lineTo(px + 30, py + 28); ctx.lineTo(px + 16, py + 28); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.moveTo(px + 16, py + 1); ctx.lineTo(px + 9, py + 14); ctx.lineTo(px + 16, py + 14); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.moveTo(px + 12, py + 28); ctx.lineTo(px + 16, py + 15); ctx.lineTo(px + 20, py + 28); ctx.fill();
      break;
    }
  }
  const postId = LEGEND[c];
  if (postId) drawPost(postId, c, x, y, px, py, t);
}

function drawPost(postId, c, x, y, px, py, t) {
  const post = POSTS[postId];
  const solved = mySolved().has(postId) || (post.kind === 'gate' && nightStarted());
  if (post.kind === 'station') {
    ctx.fillStyle = 'rgba(0,0,0,.22)'; roundRect(px + 5, py + 9, 30, 24, 5); ctx.fill();
    ctx.fillStyle = '#6e4428'; roundRect(px + 1, py + 6, 30, 24, 5); ctx.fill();
    ctx.fillStyle = '#8a5a35'; roundRect(px + 1, py + 2, 30, 20, 5); ctx.fill();
    ctx.fillStyle = '#b37a46'; ctx.fillRect(px + 1, py + 2, 30, 6);
    emoji(post.emoji, px + 16, py + 18, 20);
    if (solved || (teamMode() && teamStationSet().has(postId))) emoji('✅', px + 26, py + 6, 12);
    else { const b = Math.sin(t / 300) * 2; drawBubble(px + 16, py - 6 + b, '❓'); }
    return;
  }
  // bom (to felter brede – tegn detaljer kun én gang)
  const horiz = tileAt(x - 1, y) === c || tileAt(x + 1, y) === c || tileAt(x - 1, y) === '#' || tileAt(x + 1, y) === '#';
  const first = horiz ? tileAt(x - 1, y) !== c : tileAt(x, y - 1) !== c;
  if (solved) {
    if (first) { ctx.fillStyle = '#c33'; horiz ? ctx.fillRect(px - 2, py + 4, 5, 24) : ctx.fillRect(px + 4, py - 2, 24, 5); }
    return;
  }
  ctx.save();
  if (horiz) {
    for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#e23d3d'; ctx.fillRect(px + i * 8, py + 13, 8, 6); }
  } else {
    for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#e23d3d'; ctx.fillRect(px + 13, py + i * 8, 6, 8); }
  }
  ctx.restore();
  if (first) {
    const cx = horiz ? px + s2() : px + 16, cy = horiz ? py + 16 : py + s2();
    emoji(post.final ? '💂' : '🦺', cx + (horiz ? 0 : 0), cy - 2, 22);
    const b = Math.sin(t / 300) * 2;
    drawBubble(cx, cy - 26 + b, post.emoji);
  }
}
const s2 = () => TILE; // midten af en 2-felts bom

function drawHouse(px, py, pw, ph, special, tx, ty, t) {
  const walls = special ? '#f4e1c1' : ['#f6d6d6', '#d6ecf6', '#e6f6d6', '#f6f0d0'][Math.floor(hash(tx, ty) * 4)];
  const roof = special ? '#b3162f' : ['#c0392b', '#2e6da4', '#2f8f5b', '#8e44ad'][Math.floor(hash(ty, tx) * 4)];
  const wallTop = py + ph * 0.42;
  ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(px + 6, py + ph - 3, pw - 4, 6);
  ctx.fillStyle = walls; ctx.fillRect(px + 3, wallTop, pw - 6, py + ph - wallTop - 2);
  ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(px + pw - 11, wallTop, 8, py + ph - wallTop - 2);
  ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(px + pw - 3, wallTop + 6, 7, py + ph - wallTop - 4);
  ctx.fillStyle = roof; ctx.beginPath(); ctx.moveTo(px - 2, wallTop + 3); ctx.lineTo(px + pw / 2, py + 1); ctx.lineTo(px + pw + 2, wallTop + 3); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.beginPath(); ctx.moveTo(px + pw / 2, py + 1); ctx.lineTo(px + pw + 2, wallTop + 3); ctx.lineTo(px + pw / 2, wallTop + 3); ctx.closePath(); ctx.fill();
  const n = Math.max(1, Math.round(pw / TILE));
  const glow = special ? 0.65 + 0.35 * Math.sin(t / 700) : 1;
  for (let i = 0; i < n; i++) {
    const wx = px + (pw / n) * i + (pw / n) / 2 - 6, wy = wallTop + (py + ph - wallTop) * 0.3;
    ctx.fillStyle = special ? `rgba(255,205,110,${glow})` : '#9fd3ff';
    ctx.fillRect(wx, wy, 12, 10);
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(wx + 5.5, wy, 1, 10); ctx.fillRect(wx, wy + 4.5, 12, 1);
  }
  if (special) { // skorsten med lidt røg
    ctx.fillStyle = '#7a4a2a'; ctx.fillRect(px + pw * 0.72, py + ph * 0.12, 8, 14);
    for (let i = 0; i < 3; i++) {
      const k = ((t / 2000) + i / 3) % 1;
      ctx.fillStyle = `rgba(230,230,240,${(1 - k) * 0.5})`;
      ctx.beginPath(); ctx.arc(px + pw * 0.72 + 4 + Math.sin(k * 6 + i) * 4, py + ph * 0.1 - k * 26, 3 + k * 5, 0, 7); ctx.fill();
    }
  }
}

function drawBubble(x, y, e) {
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#23183f'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 4, y + 9); ctx.lineTo(x, y + 15); ctx.lineTo(x + 4, y + 9); ctx.fill();
  emoji(e, x, y + 1, 13);
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Farvehjælpere til lys og skygge
function shade(hex, amt) { // amt > 0 lysere, < 0 mørkere
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
// Hovedet som en kugle: selfie eller emoji, med blankt højlys og mørkere kant
function drawHead(p, cx, cy, r, flip = false) {
  const img = p.photoImg !== undefined ? p.photoImg : photoOf(p.id);
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath();
  if (img) {
    // bobblehead med foto: ring i spillerens farve og kun let skygge, så ansigtet står tydeligt
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(cx, cy, r + 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath();
    ctx.fillStyle = '#ddd'; ctx.fill(); ctx.clip();
    ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
    const hl = ctx.createRadialGradient(cx - r * 0.45, cy - r * 0.55, 0, cx - r * 0.45, cy - r * 0.55, r * 0.7);
    hl.addColorStop(0, 'rgba(255,255,255,0.28)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    const sh = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.02);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.2)');
    ctx.fillStyle = sh; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    return;
  }
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.4, 1, cx, cy, r);
  g.addColorStop(0, shade(p.color, 0.55)); g.addColorStop(1, shade(p.color, 0.1));
  ctx.fillStyle = g; ctx.fill(); ctx.clip();
  if (flip) { ctx.translate(cx, 0); ctx.scale(-1, 1); ctx.translate(-cx, 0); }
  emoji(p.avatar, cx, cy + r * 0.08, r * 1.45);
  const hl = ctx.createRadialGradient(cx - r * 0.38, cy - r * 0.45, 0, cx - r * 0.38, cy - r * 0.45, r * 0.85);
  hl.addColorStop(0, 'rgba(255,255,255,0.5)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hl; ctx.fillRect(cx - r - 20, cy - r - 20, r * 2 + 40, r * 2 + 40);
  const sh = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.25, r * 0.55, cx, cy, r * 1.05);
  sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = sh; ctx.fillRect(cx - r - 20, cy - r - 20, r * 2 + 40, r * 2 + 40);
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
}
// Når kameraet er vippet, rettes figurerne op igen, så de står oprejst (som "billboards")
const uprightScale = () => (canvas.classList.contains('tilt') ? 1.12 : 1);
// Er der musik i nærheden? (teltscenen spiller altid; hovedscenen under finalen)
const TENT_STAGE = (() => { for (let y = 0; y < H; y++) { const x = MAP[y].indexOf('t'); if (x >= 0) return { x: x + 0.5, y: y + 0.5 }; } return { x: -99, y: -99 }; })();
function nearMusic(x, y) {
  return Math.hypot(x - TENT_STAGE.x, y - TENT_STAGE.y) < 4.5 || (G.finale && inRect(STAGE, x, y));
}
// Fælles figur for spillere og festivalgæster
function drawFigure(f, t) {
  const px = f.x * TILE, py = f.y * TILE, sc = f.scale || 1;
  const dancing = !f.moving && (f.dance || nearMusic(f.x, f.y));
  const beat = (t + (f.phase || 0)) * Math.PI / 470; // 128 bpm
  const bob = f.moving ? Math.abs(Math.sin(t / 110 + (f.phase || 0))) * 3 : dancing ? Math.abs(Math.sin(beat)) * 4.5 : Math.sin(t / 650 + f.x) * 0.7;
  const step = f.moving ? Math.sin(t / 110 + (f.phase || 0)) : dancing ? Math.sin(beat) * 0.6 : 0;
  const lean = f.moving ? (f.dir === 'left' ? -0.09 : f.dir === 'right' ? 0.09 : 0) : dancing ? Math.sin(beat / 2) * 0.13 : 0;
  ctx.globalAlpha = f.alpha ?? 1;
  ctx.fillStyle = 'rgba(0,0,0,.26)'; ctx.beginPath(); ctx.ellipse(px + 5 * sc, py + 13 * sc, (12 - bob * 0.6) * sc, 4.5 * sc, 0, 0, Math.PI * 2); ctx.fill();
  if (f.me) {
    ctx.strokeStyle = f.color; ctx.globalAlpha = (f.alpha ?? 1) * (0.6 + 0.3 * Math.sin(t / 300)); ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(px, py + 12, 15, 6, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = f.alpha ?? 1;
  }
  ctx.save();
  ctx.translate(px, py + 12 * sc);
  ctx.scale(sc, sc * uprightScale());
  ctx.rotate(lean);
  ctx.fillStyle = shade(f.color, -0.55);
  roundRect(-6 + step * 1.5, -7, 5, 8 - Math.max(0, step) * 2, 2.5); ctx.fill();
  roundRect(1 - step * 1.5, -7, 5, 8 - Math.max(0, -step) * 2, 2.5); ctx.fill();
  ctx.fillStyle = '#2a2230'; // sko
  roundRect(-7 + step * 1.5, -1.5 - Math.max(0, step) * 2, 6.5, 3, 1.5); ctx.fill();
  roundRect(0.5 - step * 1.5, -1.5 - Math.max(0, -step) * 2, 6.5, 3, 1.5); ctx.fill();
  ctx.translate(0, -bob);
  const g = ctx.createLinearGradient(-9, 0, 9, 0);
  g.addColorStop(0, shade(f.color, 0.35)); g.addColorStop(0.45, f.color); g.addColorStop(1, shade(f.color, -0.35));
  ctx.fillStyle = g; roundRect(-9, -21, 18, 17, 8); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.25)'; roundRect(-6, -19, 4, 9, 2); ctx.fill();
  // arme med hænder: i vejret når man danser, ellers svinger de i takt med benene
  {
    const skin = f.skin || '#eec1a0';
    let lx, ly, rx, ry;
    if (dancing) { const a = Math.sin(beat) * 0.35; lx = -13 - a * 4; ly = -31; rx = 13 - a * 4; ry = -31; }
    else { const sw = step * 3.2; lx = -11 - Math.abs(sw) * 0.2; ly = -7 + sw; rx = 11 + Math.abs(sw) * 0.2; ry = -7 - sw; }
    ctx.strokeStyle = shade(f.color, -0.15); ctx.lineWidth = 3.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-7.5, -17); ctx.lineTo(lx, ly); ctx.moveTo(7.5, -17); ctx.lineTo(rx, ry); ctx.stroke();
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(lx, ly, 2.4, 0, 7); ctx.arc(rx, ry, 2.4, 0, 7); ctx.fill();
  }
  const r = f.photoImg ? 16 : 12;
  drawHead(f, 0, -21 - r + 3, r, f.dir === 'left');
  // emoji-reaktion over hovedet
  const em = f.emote;
  if (em) {
    const k = Math.max(0.05, Math.min(1, (t - em.at) / 180)), y = -21 - r * 2 - 14 - (1 - k) * 6;
    ctx.globalAlpha = (f.alpha ?? 1) * Math.max(0, Math.min(1, (em.until - t) / 400));
    ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(35,24,63,.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, y, 12 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    emoji(em.e, 0, y + 1, 15 * k);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}
function playerBob(p, t) { return p.moving ? Math.abs(Math.sin(t / 110)) * 3 : Math.sin(t / 650 + p.rx) * 0.7; }
function drawPlayer(p, t, isMe) {
  const em = G.emotes?.get(p.id);
  const emote = em && em.until > t ? em : null;
  drawFigure({
    id: p.id, x: p.rx, y: p.ry, color: p.color, avatar: p.avatar, photoImg: photoOf(p.id),
    moving: p.moving, dir: p.dir, me: isMe, alpha: p.online || isMe ? 1 : 0.45,
    dance: emote && ['💃', '🎉', '🤘', '🙌'].includes(emote.e), emote, phase: (p.id.charCodeAt(0) || 0) * 37,
  }, t);
}
function drawPlayerTag(p, t, isMe) {
  const px = p.rx * TILE, py = p.ry * TILE, bob = playerBob(p, t);
  ctx.globalAlpha = p.online || isMe ? 1 : 0.45;
  ctx.font = 'bold 11px system-ui, sans-serif';
  const label = p.admin ? `🛠️ ${p.name}` : p.name;
  const w = ctx.measureText(label).width + 10;
  const ty = py - (photoOf(p.id) ? 58 : 50) * uprightScale() - bob;
  ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(px - w / 2 + 1.5, ty + 2, w, 15, 7); ctx.fill();
  ctx.fillStyle = isMe ? 'rgba(255,79,139,.95)' : 'rgba(27,16,55,.85)';
  roundRect(px - w / 2, ty, w, 15, 7); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, px, ty + 7.5);
  const h = [...G.helps.values()].find((x) => x.pid === p.id && !x.done);
  if (h && !isMe) emoji('🆘', px + w / 2 + 8, ty + 7, 14);
  ctx.globalAlpha = 1;
}

// ====================================================================
// Liv på festivalen: gæster, flagguirlander, lyskæder, aftenlys og små detaljer
// ====================================================================
// { område, antal } – gæster bliver i deres eget område (antallet står ved områderne i world.js)
const NPC_ZONES = ZONES.filter((z) => z.npc).map((z) => ({ r: z, n: z.npc }));
const NPC_LOOKS = ['🙂', '😎', '🤩', '😄', '🥳', '😺', '🐶', '🐵', '🐨', '🦁', '🐰', '🐷'];
const NPC_COLORS = ['#e76f51', '#2a9d8f', '#e9c46a', '#264653', '#f4a261', '#8ab17d', '#b5838d', '#6d597a', '#457b9d', '#ef476f'];
function npcWalkable(x, y, zone) {
  const tx = Math.floor(x), ty = Math.floor(y), c = tileAt(tx, ty);
  if (SOLID.has(c) || LEGEND[c] || FUN[c] || c === 'v') return false;
  return !zone || inRect(zone, x, y);
}
function randomSpot(zone, rnd = Math.random) {
  for (let i = 0; i < 60; i++) {
    const x = zone.x + 0.5 + Math.floor(rnd() * zone.w), y = zone.y + 0.5 + Math.floor(rnd() * zone.h);
    if (npcWalkable(x, y, zone) && npcWalkable(x - 0.3, y, zone) && npcWalkable(x + 0.3, y, zone)) return { x, y };
  }
  return null;
}
function makeNpcs() {
  let seed = 4242; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const npcs = [];
  const mk = (x, y, zone, extra = {}) => npcs.push({
    x, y, zone, tx: x, ty: y, wait: rnd() * 3, speed: 1.1 + rnd() * 0.9, dir: 'down', moving: false,
    color: NPC_COLORS[Math.floor(rnd() * NPC_COLORS.length)], avatar: NPC_LOOKS[Math.floor(rnd() * NPC_LOOKS.length)],
    scale: 0.82 + rnd() * 0.12, phase: rnd() * 1000, photoImg: null, ...extra,
  });
  for (const z of NPC_ZONES) for (let i = 0; i < z.n; i++) { const p = randomSpot(z.r, rnd); if (p) mk(p.x, p.y, z.r); }
  // dansere foran teltscenen og en kø ved madboden
  for (let i = 0; i < 6; i++) mk(15.6 + (i % 3) * 1.5 + rnd() * 0.4, 21.25 + Math.floor(i / 3) * 0.55, null, { fixed: true, dance: true });
  for (let i = 0; i < 3; i++) mk(16.5 + (i % 2 ? 0.25 : -0.1), 15.15 + i * 0.5, null, { fixed: true, queue: true, dir: 'up' });
  return npcs;
}
function updateNpcs(dt) {
  if (!G.npcs) G.npcs = makeNpcs();
  const now = performance.now();
  for (const n of G.npcs) {
    if (n.fixed) {
      if (Math.random() < dt * 0.04) n.emote = { e: n.dance ? ['🎵', '🤘', '😍', '🎶'][Math.floor(Math.random() * 4)] : ['🍔', '😋', '⏳'][Math.floor(Math.random() * 3)], at: now, until: now + 2200 };
      continue;
    }
    if (n.wait > 0) { n.wait -= dt; n.moving = false; continue; }
    const dx = n.tx - n.x, dy = n.ty - n.y, d = Math.hypot(dx, dy);
    if (d < 0.08) {
      n.moving = false; n.wait = 1 + Math.random() * 4;
      const p = randomSpot(n.zone); if (p) { n.tx = p.x; n.ty = p.y; }
      if (Math.random() < 0.25) n.emote = { e: ['👋', '🎉', '😄', '🎵', '❤️'][Math.floor(Math.random() * 5)], at: now, until: now + 2000 };
      continue;
    }
    const st = Math.min(d, n.speed * dt), nx = n.x + (dx / d) * st, ny = n.y + (dy / d) * st;
    if (npcWalkable(nx, ny, n.zone)) { n.x = nx; n.y = ny; n.moving = true; n.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down'); }
    else { n.wait = 0.5; const p = randomSpot(n.zone); if (p) { n.tx = p.x; n.ty = p.y; } }
  }
}
// Hvor langt er det til aften? (0 = eftermiddag, 1 = aften) – følger holdets fremskridt, finalen er om aftenen
function duskLevel() {
  if (NIGHT.stage === 'morning') return 0.42; // solopgang
  if (G.finale) return 1;
  const r = G.poster?.progress?.ratio || 0;
  return Math.max(0, Math.min(1, r * 0.95));
}
// Flagguirlander og lyskæder over festivalpladsen og campingpladsen (fliskoordinater)
const BUNTING = [[14.2, 14.3, 24, 14.9], [26, 14.9, 35.8, 14.3], [14.2, 21.4, 24, 22.1], [26, 22.1, 35.8, 21.4], [24, 13.6, 24, 26.4], [24.3, 28.4, 35.7, 29.2]];
const FLAG_COLORS = ['#ff4f6d', '#ffd166', '#06d6a0', '#118ab2', '#f78c6b', '#c77dff'];
function drawBunting(t, dusk) {
  for (const [ax, ay, bx, by] of BUNTING) {
    const x1 = ax * TILE, y1 = ay * TILE - 34, x2 = bx * TILE, y2 = by * TILE - 34;
    const len = Math.hypot(x2 - x1, y2 - y1), sag = Math.min(26, len * 0.09);
    const pt = (k) => ({ x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k + Math.sin(k * Math.PI) * sag + Math.sin(t / 900 + k * 6) * 1.5 });
    ctx.strokeStyle = 'rgba(60,40,30,.7)'; ctx.lineWidth = 1.2; ctx.beginPath();
    for (let k = 0; k <= 1.001; k += 0.05) { const p = pt(k); k === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y); }
    ctx.stroke();
    const n = Math.max(3, Math.floor(len / 15));
    for (let i = 1; i < n; i++) {
      const k = i / n, p = pt(k), sw = Math.sin(t / 380 + i * 0.9) * 2.2;
      if (i % 2) {
        ctx.fillStyle = FLAG_COLORS[i % FLAG_COLORS.length];
        ctx.beginPath(); ctx.moveTo(p.x - 5, p.y); ctx.lineTo(p.x + 5, p.y); ctx.lineTo(p.x + sw, p.y + 11); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.moveTo(p.x - 5, p.y); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x + sw * 0.5, p.y + 5); ctx.closePath(); ctx.fill();
      } else {
        const on = 0.35 + dusk * 0.65 * (0.75 + 0.25 * Math.sin(t / 260 + i * 2.1));
        ctx.fillStyle = `rgba(255,${200 + (i % 3) * 18},120,${0.45 + on * 0.55})`;
        ctx.beginPath(); ctx.arc(p.x, p.y + 2, 2.2, 0, Math.PI * 2); ctx.fill();
        if (dusk > 0.15) {
          const g = ctx.createRadialGradient(p.x, p.y + 2, 0, p.x, p.y + 2, 14);
          g.addColorStop(0, `rgba(255,214,140,${0.45 * dusk * on})`); g.addColorStop(1, 'rgba(255,214,140,0)');
          ctx.fillStyle = g; ctx.fillRect(p.x - 14, p.y - 12, 28, 28);
        }
      }
    }
  }
}
function drawBuntingGlow(t, dusk) {
  for (const [ax, ay, bx, by] of BUNTING) {
    const x1 = ax * TILE, y1 = ay * TILE - 34, x2 = bx * TILE, y2 = by * TILE - 34;
    const len = Math.hypot(x2 - x1, y2 - y1), sag = Math.min(26, len * 0.09), n = Math.max(3, Math.floor(len / 15));
    for (let i = 2; i < n; i += 2) {
      const k = i / n, x = x1 + (x2 - x1) * k, y = y1 + (y2 - y1) * k + Math.sin(k * Math.PI) * sag + Math.sin(t / 900 + k * 6) * 1.5 + 2;
      const on = 0.75 + 0.25 * Math.sin(t / 260 + i * 2.1), a = Math.min(1, (dusk - 0.2) * 1.4) * on;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 18);
      g.addColorStop(0, `rgba(255,220,150,${0.55 * a})`); g.addColorStop(0.35, `rgba(255,170,90,${0.18 * a})`); g.addColorStop(1, 'rgba(255,170,90,0)');
      ctx.fillStyle = g; ctx.fillRect(x - 18, y - 18, 36, 36);
    }
  }
}
// Småting: musiknoder fra teltscenen, grillrøg fra madboden, sommerfugle og støv under fødderne
const AMB = { last: 0, smoke: [], dust: [], flies: null, lastDust: 0 };
function updateAmbient(dt, t) {
  if (t - AMB.last > 650) {
    AMB.last = t;
    notes.push({ x: (16 + Math.random() * 3) * TILE, y: 17.6 * TILE, vy: -18 - Math.random() * 14, life: 2.2, e: ['🎵', '🎶'][Math.floor(Math.random() * 2)] });
    AMB.smoke.push({ x: 16.5 * TILE + (Math.random() - 0.5) * 10, y: 12.2 * TILE, r: 3, life: 2.4 });
  }
  for (const s of AMB.smoke) { s.y -= 10 * dt; s.x += Math.sin(t / 500 + s.r) * 4 * dt; s.r += 4 * dt; s.life -= dt; }
  AMB.smoke = AMB.smoke.filter((s) => s.life > 0);
  const me = G.me;
  if (me && me.moving && t - AMB.lastDust > 110) { AMB.lastDust = t; AMB.dust.push({ x: me.x * TILE + (Math.random() - 0.5) * 8, y: me.y * TILE + 12, r: 2, life: 0.5 }); }
  for (const d of AMB.dust) { d.r += 14 * dt; d.life -= dt; }
  AMB.dust = AMB.dust.filter((d) => d.life > 0);
  if (me) {
    if (!AMB.flies) AMB.flies = Array.from({ length: 3 }, (_, i) => ({ x: me.x + i - 1, y: me.y - 1, a: i * 2 }));
    for (const f of AMB.flies) {
      f.a += dt * (0.8 + Math.random() * 0.4);
      f.x += Math.cos(f.a) * dt * 1.2; f.y += Math.sin(f.a * 1.3) * dt * 0.9;
      if (Math.hypot(f.x - me.x, f.y - me.y) > 6) { f.x = me.x + (Math.random() - 0.5) * 6; f.y = me.y + (Math.random() - 0.5) * 6; }
    }
  }
}
function drawGroundFx() { // støv under fødderne (tegnes på jorden)
  for (const d of AMB.dust) { ctx.fillStyle = `rgba(200,180,140,${d.life * 0.9})`; ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill(); }
}
function drawSkyFx(t) { // røg og sommerfugle (over alt andet)
  for (const s of AMB.smoke) { ctx.fillStyle = `rgba(235,235,240,${Math.min(0.45, s.life * 0.25)})`; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); }
  if (AMB.flies) for (const f of AMB.flies) {
    const flap = Math.abs(Math.sin(t / 90 + f.a * 10));
    ctx.save(); ctx.translate(f.x * TILE, f.y * TILE - 26); ctx.scale(0.5 + flap * 0.5, 1); emoji('🦋', 0, 0, 12); ctx.restore();
  }
}

// Lys og dybde over hele billedet: varmt sollys fra øverst til venstre, dis mod "horisonten" og en vignet
let atmoCache = null;
function drawAtmosphere(w, h) {
  if (!atmoCache || atmoCache.w !== w || atmoCache.h !== h) {
    const sun = ctx.createRadialGradient(w * 0.15, -h * 0.1, 10, w * 0.15, -h * 0.1, Math.max(w, h) * 1.1);
    sun.addColorStop(0, 'rgba(255,236,190,0.22)'); sun.addColorStop(0.5, 'rgba(255,236,190,0.06)'); sun.addColorStop(1, 'rgba(255,236,190,0)');
    const haze = ctx.createLinearGradient(0, 0, 0, h);
    haze.addColorStop(0, 'rgba(190,215,255,0.16)'); haze.addColorStop(0.3, 'rgba(190,215,255,0)'); haze.addColorStop(1, 'rgba(10,8,30,0.12)');
    const vig = ctx.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.35, w / 2, h * 0.55, Math.max(w, h) * 0.8);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(8,6,24,0.45)');
    atmoCache = { w, h, sun, haze, vig };
  }
  for (const g of [atmoCache.sun, atmoCache.haze, atmoCache.vig]) { ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }
  // fra eftermiddag til solnedgang (varm orange) til aften (blå-lilla)
  const d = duskLevel();
  if (d > 0.02) {
    const warm = Math.max(0, 1 - Math.abs(d - 0.5) * 2.2), night = Math.max(0, (d - 0.55) / 0.45);
    if (warm > 0) { ctx.fillStyle = `rgba(255,128,50,${0.2 * warm})`; ctx.fillRect(0, 0, w, h); }
    if (night > 0) { ctx.fillStyle = `rgba(24,20,78,${0.45 * night})`; ctx.fillRect(0, 0, w, h); }
  }
}

// Bløde lydbølger fra scenen, når musikken spiller – viser, hvor lyden kommer fra
function drawSoundWaves(t) {
  const playing = [MUSIC.bg, MUSIC.fin].some((a) => a && !a.paused && !a._stopping && (a !== MUSIC.fin || a._live));
  if (!playing || MUSIC.muted) return;
  const cx = SOUND_SOURCE.x * TILE, cy = (STAGE.y + STAGE.h) * TILE;
  ctx.save();
  ctx.lineWidth = 3;
  for (let i = 0; i < 4; i++) {
    const k = ((t / 2600) + i / 4) % 1;
    ctx.strokeStyle = `rgba(255, 210, 122, ${(1 - k) * 0.35})`;
    ctx.beginPath(); ctx.arc(cx, cy, TILE * (1 + k * 9), 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  }
  ctx.restore();
}

function drawStageCover(t) {
  const x = STAGE.x * TILE, y = STAGE.y * TILE, w = STAGE.w * TILE, h = STAGE.h * TILE;
  ctx.fillStyle = '#1d2b4a'; ctx.fillRect(x, y, w, h);
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 14;
  for (let i = -h; i < w; i += 40) { ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke(); }
  ctx.restore();
  // lyskegler der lækker op over hegnet
  for (let i = 0; i < 3; i++) {
    const a = Math.sin(t / 900 + i * 2) * 0.5;
    ctx.save(); ctx.translate(x + w * (0.25 + i * 0.25), y + h * 0.4); ctx.rotate(a);
    const g = ctx.createLinearGradient(0, 0, 0, -h);
    g.addColorStop(0, 'rgba(255,220,120,.25)'); g.addColorStop(1, 'rgba(255,220,120,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(-30, -h); ctx.lineTo(30, -h); ctx.lineTo(6, 0); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = 'bold 22px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('🚧  ADGANG KUN MED STEMPLER  🚧', x + w / 2, y + h / 2 - 8);
  ctx.font = '15px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.6)';
  ctx.fillText('Hvad mon der gemmer sig bag hegnet…? 🎶', x + w / 2, y + h / 2 + 18);
  const pulse = (Math.sin(t / 250) + 1) / 2;
  ctx.globalAlpha = 0.3 + pulse * 0.4; emoji('🔊', x + 40, y + 40, 26); emoji('🔊', x + w - 40, y + 40, 26); ctx.globalAlpha = 1;
}

function drawConcert(t) {
  const sx = 18 * TILE, sw = 14 * TILE, sy = 1 * TILE;
  // lys
  const cols = ['255,79,139', '255,182,39', '123,47,247', '46,196,182'];
  for (let i = 0; i < 6; i++) {
    const a = Math.sin(t / 500 + i) * 0.6;
    ctx.save(); ctx.translate(sx + (sw / 5) * i, sy + 6); ctx.rotate(a);
    const g = ctx.createLinearGradient(0, 0, 0, 260);
    g.addColorStop(0, `rgba(${cols[i % 4]},.55)`); g.addColorStop(1, `rgba(${cols[i % 4]},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(-50, 260); ctx.lineTo(50, 260); ctx.lineTo(4, 0); ctx.fill();
    ctx.restore();
  }
  const band = ['🎸', '🥁', '🎤', '🎹', '🎷'];
  band.forEach((b, i) => emoji(b, sx + 40 + i * ((sw - 80) / 4), sy + 52 + Math.abs(Math.sin(t / 180 + i)) * -8, 30));
  if (Math.random() < 0.15) notes.push({ x: sx + Math.random() * sw, y: sy + 70, vy: -20 - Math.random() * 20, life: 2, e: ['🎵', '🎶', '✨'][Math.floor(Math.random() * 3)] });
}

// partikler
const notes = [];
const confetti = [];
function burst(x, y, n) {
  for (let i = 0; i < n; i++) confetti.push({ x: x * TILE, y: y * TILE, vx: (Math.random() - 0.5) * 300, vy: -Math.random() * 300, life: 2 + Math.random(), c: `hsl(${Math.random() * 360},90%,60%)` });
}
function drawParticles(dt) {
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i]; n.y += n.vy * dt; n.life -= dt;
    ctx.globalAlpha = Math.max(0, n.life / 2); emoji(n.e, n.x, n.y, 16);
    if (n.life <= 0) notes.splice(i, 1);
  }
  for (let i = confetti.length - 1; i >= 0; i--) {
    const c = confetti[i]; c.vy += 400 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.life -= dt;
    ctx.globalAlpha = Math.max(0, Math.min(1, c.life)); ctx.fillStyle = c.c; ctx.fillRect(c.x, c.y, 5, 8);
    if (c.life <= 0) confetti.splice(i, 1);
  }
  ctx.globalAlpha = 1;
}

let lastT = performance.now();
function loop(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000);
  lastT = t;
  update(dt);
  render(t, dt);
  requestAnimationFrame(loop);
}

function render(t, dt) {
  if (G3D) { render3D(t, dt); return; }
  const { w, h, dpr, scale } = view;
  if (G.me) {
    // blødt kamera, der følger spilleren
    // under finalen panorerer kameraet op til bandet
    const atShow = G.finale && inRect(STAGE, G.me.x, G.me.y);
    const tx = atShow ? STAGE.x + STAGE.w / 2 : G.me.x, ty = atShow ? Math.min(G.me.y, STAGE.y + 4) : G.me.y;
    const k = cam.init ? Math.min(1, dt * (atShow ? 2 : 8)) : 1;
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k; cam.init = true;
  }
  if (view.overview) { cam.x = W / 2; cam.y = H / 2; view.scale = Math.min(view.w / (W * TILE), view.h / (H * TILE)); } // kun ?debug=1: hele kortet
  else if (specOverview()) { // admin ser med: hele banen på én gang (lidt luft til knapperne øverst og nederst)
    const top = 96, bottom = 64;
    view.scale = Math.min(view.w / (W * TILE), (view.h - top - bottom) / (H * TILE));
    // kortet lægges lige under knapperne øverst, så holdlisten nederst ikke dækker det
    // og på brede skærme til venstre for holdlisten, der står i højre side
    const mapW = W * TILE * view.scale, panel = SPEC.infoOpen ? 390 : 0;
    const left = view.w - mapW >= panel + 20 && panel ? (view.w - panel - mapW) / 2 : (view.w - mapW) / 2;
    cam.x = (view.w / 2 - left) / (TILE * view.scale); cam.y = (view.h / 2 - top) / (TILE * view.scale);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#10131c'; ctx.fillRect(0, 0, w, h);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (w / 2 - cam.x * TILE * scale), dpr * (h / 2 - cam.y * TILE * scale));

  const x0 = Math.max(0, Math.floor(cam.x - w / 2 / scale / TILE) - 1), x1 = Math.min(W - 1, Math.ceil(cam.x + w / 2 / scale / TILE) + 1);
  const y0 = Math.max(0, Math.floor(cam.y - h / 2 / scale / TILE) - 1), y1 = Math.min(H - 1, Math.ceil(cam.y + h / 2 / scale / TILE) + 1);

  const stageOpen = mySolved().has('finale') || !!G.finale;
  const hiddenStage = (x, y) => !stageOpen && inRect(STAGE, x + 0.5, y + 0.5);
  if (stageOpen && !G.stageRevealed) { // vis hele sceneområdet, når man er kommet ind
    G.stageRevealed = true;
    for (let y = STAGE.y; y < STAGE.y + STAGE.h; y++) for (let x = STAGE.x; x < STAGE.x + STAGE.w; x++) G.explored[y * W + x] = 1;
  }

  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!hiddenStage(x, y)) drawGround(MAP[y][x], x, y, x * TILE, y * TILE, t);
  if (VREV.start !== null) { // glimmer, mens stien til feriebyen bygges ud
    const x = Math.ceil(VILLAGE.pathFromX - (t - VREV.start) / 70);
    if (x !== VREV.lastX && x >= VILLAGE.pathToX) { VREV.lastX = x; burst(x + 0.5, VILLAGE.pathRows[1], 5); }
    if (x < VILLAGE.pathToX - 1) VREV.start = null;
  }
  if (!stageOpen) drawStageCover(t); // presenningen ses altid – som et mysterium
  drawSoundWaves(t);
  // 2,5D: objekter og spillere tegnes række for række oppefra og ned,
  // så man går BAG træer, boder og huse (de har højde og rager op over rækken ovenfor)
  const ps = [...G.players.values()].sort((a, b) => a.ry - b.ry);
  drawGroundFx();
  // spillere og festivalgæster i én liste, sorteret efter hvor fødderne står
  const npcView = (G.npcs || []).filter((n) => n.x > x0 - 1 && n.x < x1 + 2 && n.y > y0 - 1 && n.y < y1 + 2)
    .map((n) => ({ npc: n, ry: n.y }));
  const actors = [...ps.map((p) => ({ p, ry: p.sleep ? p.sleep.y : p.ry })), ...npcView].sort((a, b) => a.ry - b.ry);
  const feet = (a) => a.ry + 0.35;
  const vp = viewPid();
  const drawActor = (a) => (a.p ? (a.p.sleep ? (a.p.sleep.w === 'tent' && drawSleepTent(a.p, t)) : drawPlayer(a.p, t, a.p.id === vp)) : drawFigure({ ...a.npc, emote: a.npc.emote && a.npc.emote.until > t ? a.npc.emote : null }, t));
  let pi = 0;
  while (pi < actors.length && feet(actors[pi]) < y0) drawActor(actors[pi++]);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (!hiddenStage(x, y)) drawObject(MAP[y][x], x, y, x * TILE, y * TILE, t);
    while (pi < actors.length && feet(actors[pi]) < y + 1) drawActor(actors[pi++]);
  }
  while (pi < actors.length) drawActor(actors[pi++]);
  drawBunting(t, duskLevel());
  drawSkyFx(t);
  if (G.finale && !nightStarted()) drawConcert(t);
  if (ps.some((p) => p.sleep?.w === 'house')) drawZzz(DOOR_POS.x * TILE + 26, (DOOR_POS.y - 2.2) * TILE, t, 'h');

  // navneskilte og skilte øverst, så de altid kan læses
  if (!specOverview()) for (const p of ps) if (!p.sleep) drawPlayerTag(p, t, p.id === vp);
  for (const l of LABELS) {
    if (l.village && !villageOpen()) continue;
    ctx.font = 'bold 13px system-ui, sans-serif';
    const tw = ctx.measureText(l.text).width + 14;
    ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(l.x * TILE - tw / 2 + 2, l.y * TILE - 7, tw, 20, 8); ctx.fill();
    ctx.fillStyle = 'rgba(255,250,240,.95)'; roundRect(l.x * TILE - tw / 2, l.y * TILE - 10, tw, 20, 8); ctx.fill();
    ctx.fillStyle = '#23183f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(l.text, l.x * TILE, l.y * TILE + 1);
  }
  drawParticles(dt);

  // tåge – samlet i én figur pr. slags, så der ikke opstår streger mellem fliserne
  const fogDark = new Path2D(), fogDim = new Path2D();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (hiddenStage(x, y) || (G.finale && inRect(STAGE, x + 0.5, y + 0.5))) continue;
    if (!G.explored[y * W + x]) fogDark.rect(x * TILE - 0.5, y * TILE - 0.5, TILE + 1, TILE + 1);
    else if (G.me && !specOverview() && Math.hypot(x + 0.5 - G.me.x, y + 0.5 - G.me.y) > 6) fogDim.rect(x * TILE, y * TILE, TILE, TILE);
  }
  ctx.fillStyle = 'rgba(16,19,28,.28)'; ctx.fill(fogDim);
  ctx.fillStyle = '#10131c'; ctx.fill(fogDark);
  // vis medspillere selv i tågen, så man kan finde hinanden
  for (const p of ps) {
    if (p.id === vp || p.sleep) continue;
    const tx = Math.floor(p.rx), ty = Math.floor(p.ry);
    if (tx >= 0 && ty >= 0 && tx < W && ty < H && !G.explored[ty * W + tx]) {
      ctx.globalAlpha = 0.75; drawHead(p, p.rx * TILE, p.ry * TILE - 4, 10); ctx.globalAlpha = 1;
    }
  }

  // pile mod medspillere uden for skærmen
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawAtmosphere(w, h);
  drawNight(w, h, t);
  // lyskæderne lyser oven på aftenmørket
  const dusk = duskLevel();
  if (dusk > 0.2) {
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (w / 2 - cam.x * TILE * scale), dpr * (h / 2 - cam.y * TILE * scale));
    ctx.globalCompositeOperation = 'lighter';
    drawBuntingGlow(t, dusk);
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (specOverview()) drawSpecMarkers(ps);
  for (const p of ps) {
    if (p.id === vp || !p.online || p.sleep) continue;
    const sx = (p.rx - cam.x) * TILE * scale + w / 2, sy = (p.ry - cam.y) * TILE * scale + h / 2;
    if (sx > 0 && sx < w && sy > 0 && sy < h) continue;
    const ang = Math.atan2(sy - h / 2, sx - w / 2);
    const m = 28;
    const ex = Math.max(m, Math.min(w - m, w / 2 + Math.cos(ang) * w)), ey = Math.max(m + 70, Math.min(h * (canvas.classList.contains('tilt') ? 0.8 : 1) - m - 40, h / 2 + Math.sin(ang) * h));
    ctx.fillStyle = p.color; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(ex, ey, 15, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    drawHead(p, ex, ey, 11);
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(14, -6); ctx.lineTo(14, 6); ctx.fill(); ctx.restore();
  }
  drawNightGuide(w, h, t);
}

// ====================================================================
// Ægte 3D med Babylon.js (prøveversion): ?3d=1 slår til, ?3d=0 slår fra
// Selve tegningen ligger i game3d.js. Her hentes den, og den får spillets tilstand.
// Det almindelige 2D-lærred ligger gennemsigtigt ovenpå og tager imod tryk og viser pile.
// ====================================================================
function loadScript(src) {
  return new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = () => rej(new Error('kunne ikke hente ' + src)); document.head.appendChild(el); });
}
async function load3D() {
  if (!window.BABYLON && window.__loadBabylon) window.__loadBabylon(); // artifact-versionen har den indbygget
  const base = window.__PAGES__ ? '' : '/';
  if (!window.BABYLON) await loadScript(base + 'vendor/babylon-lite.js');
  if (!window.Festival3D) await loadScript(base + 'game3d.js');
}
async function start3D() {
  if (G3D) return;
  try {
    toast('🧊 Henter 3D…', 2500);
    await load3D();
    if (!window.Festival3D.supported()) throw new Error('denne enhed kan ikke vise 3D (WebGL)');
    const c3 = $('canvas3d'); c3.hidden = false;
    G3D = window.Festival3D.create({
      BABYLON: window.BABYLON, canvas: c3, bunting: BUNTING,
      world: { MAP, W, H, POSTS, LEGEND, STAGE, VILLAGE },
      hooks: {
        me: () => G.me, meId: () => viewPid(),
        players: () => [...G.players.values()].map((p) => {
          const em = G.emotes?.get(p.id);
          return { ...p, dance: (em && em.until > performance.now() && ['💃', '🎉', '🤘', '🙌'].includes(em.e)) || nearMusic(p.rx, p.ry) };
        }),
        npcs: () => (G.npcs || []).map((n) => ({ ...n, dance: n.dance || nearMusic(n.x, n.y) })),
        photo: (id) => photoOf(id),
        emote: (id) => { const em = G.emotes?.get(id); return em && em.until > performance.now() ? em : null; },
        explored: () => G.explored,
        stageOpen: () => mySolved().has('finale') || !!G.finale,
        camMode: () => CAM.mode, yaw: () => CAM.yaw, pitch: () => CAM.pitch,
        villageOpen: () => villageOpen(), villageHidden: (x, y, t) => villageHidden(x, y, t), villageAnimating: () => VREV.start !== null,
        night: () => NIGHT.stage, sleepWhere: () => NIGHT.where, mySleep: () => NIGHT.stage === 'asleep' || (G.spectator && !!G.players.get(SPEC.follow)?.sleep),
        dusk: () => duskLevel(),
        concert: () => !!G.finale && !nightStarted(),
        finale: () => (POV.active && POV.fp ? POV : null), // førsteperson-finalen: tæppe, lys og tekst på skærmen
        band: () => bandMembers().map((m) => ({ role: m.role || '', color: m.color || '#ffffff' })),
        ledText: () => headlinerText(),
        gateOpen: (k) => gateOpen(k),
        stationDone: (k) => (teamMode() ? teamStationSet().has(k) : mySolved().has(k)),
        guide: () => nightTarget(),
      },
    });
    canvas.classList.add('overlay3d');
    applyTilt();
    resize();
    setCamMode(CAM.mode);
    const tr = $('tiltToggle')?.closest('label'); if (tr) tr.hidden = true; // det vippede 2D-kamera giver ikke mening i 3D
  } catch (e) {
    console.error(e);
    G3D = null; $('canvas3d').hidden = true; canvas.classList.remove('overlay3d');
    toast(`🧊 3D kunne ikke starte (${esc(e.message || e)}) – spiller videre i 2D`, 5000);
  }
}
// Kameraknappen skifter direkte mellem førsteperson (👀) og oppefra (🛰️) og viser det, man skifter TIL.
// I 2D starter et tryk 3D i førsteperson. Bag skulderen kan vælges med ?cam=skulder.
const camTarget = () => (!G3D || CAM.mode === 'top' ? 'fp' : 'top');
function updateCamBtn() {
  const tg = CAM_INFO[camTarget()], btn = $('camBtn');
  btn.textContent = tg.e; btn.title = `Skift til ${tg.name.toLowerCase()}`; btn.setAttribute('aria-label', btn.title);
}
function setCamMode(m, announce) {
  CAM.mode = CAM_MODES.includes(m) ? m : 'fp';
  try { localStorage.setItem('festival:cam3d', CAM.mode); } catch {}
  const info = CAM_INFO[CAM.mode];
  updateCamBtn();
  $('controlsHint').innerHTML = CAM.mode === 'top' || !G3D
    ? 'Træk på skærmen for at gå · Tryk på en post for at åbne den<br /><span class="desktop">Tastatur: piletaster/WASD · E = interagér · C = skift kamera</span>'
    : 'Træk op for at gå, til siden for at dreje · To fingre: kig rundt<br /><span class="desktop">Piletaster/WASD: gå og drej · Shift + træk: kig rundt · E = interagér · C = skift kamera</span>';
  if (announce) {
    toast(`${info.e} ${info.name}`, 1600);
    const hint = $('controlsHint'); hint.style.opacity = '1'; clearTimeout(setCamMode.t); setCamMode.t = setTimeout(() => { hint.style.opacity = '0'; }, 5000);
    if (G.me) revealAround(G.me.x, G.me.y);
  }
}
$('camBtn').onclick = async () => {
  if (G3D) { setCamMode(camTarget(), true); return; }
  if (start3D.busy) return;
  start3D.busy = true;
  CAM.mode = 'fp';
  try { localStorage.setItem('festival:3d', '1'); } catch {}
  try { const u = new URL(location.href); if (u.searchParams.has('3d')) { u.searchParams.delete('3d'); history.replaceState(history.state, '', u); } } catch {} // ellers slår ?3d=0 det fra igen ved genindlæsning
  $('toggle3d').checked = true;
  try { await start3D(); } finally { start3D.busy = false; }
  if (G3D) setCamMode('fp', true);
};
updateCamBtn();
function render3D(t, dt) {
  // samme sideeffekter som 2D-tegningen
  const stageOpen = mySolved().has('finale') || !!G.finale;
  if (stageOpen && !G.stageRevealed) {
    G.stageRevealed = true;
    for (let y = STAGE.y; y < STAGE.y + STAGE.h; y++) for (let x = STAGE.x; x < STAGE.x + STAGE.w; x++) G.explored[y * W + x] = 1;
  }
  if (VREV.start !== null && Math.ceil(VILLAGE.pathFromX - (t - VREV.start) / 70) < VILLAGE.pathToX - 1) VREV.start = null;
  confetti.length = 0; notes.length = 0;
  G3D.frame(t, dt);
  // gennemsigtigt lag ovenpå: pile mod medspillere uden for skærmen og natpilen
  const { w, h, dpr } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  for (const p of G.players.values()) {
    if (p.id === viewPid() || !p.online || p.sleep || !G.me) continue;
    const c = G3D.project(p.rx, p.ry, 0.8);
    if (c && c.x > 0 && c.x < w && c.y > 60 && c.y < h) continue;
    const ang = c ? Math.atan2(c.y - h / 2, c.x - w / 2) : screenAngle(p.rx - G.me.x, p.ry - G.me.y);
    const m = 28;
    const ex = Math.max(m, Math.min(w - m, w / 2 + Math.cos(ang) * w)), ey = Math.max(m + 70, Math.min(h - m - 40, h / 2 + Math.sin(ang) * h));
    ctx.fillStyle = p.color; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(ex, ey, 15, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    drawHead(p, ex, ey, 11);
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang); ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(14, -6); ctx.lineTo(14, 6); ctx.fill(); ctx.restore();
  }
  drawNightGuide(w, h, t);
  drawMinimap(t);
}
// ====================================================================
// Minikort (3D bag skulderen/førsteperson): drejer med én, så "op" altid er fremad.
// Viser kun det, man har udforsket, plus næste mål og holdet. Tryk på det = stort kort.
// ====================================================================
const POST_POS = (() => {
  const acc = {};
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = LEGEND[MAP[y][x]]; if (!k) continue;
    const a = acc[k] || (acc[k] = { x: 0, y: 0, n: 0 }); a.x += x + 0.5; a.y += y + 0.5; a.n++;
  }
  for (const k in acc) { acc[k].x /= acc[k].n; acc[k].y /= acc[k].n; }
  return acc;
})();
// Næste sted man skal hen (samme logik som målteksten øverst)
function goalPoint() {
  const me = G.players.get(G.pid);
  if (!me || !G.me) return null;
  const nt = nightTarget(); if (nt) return nt;
  if (isNight() || NIGHT.stage === 'morning' || G.finale) return null;
  const solved = mySolved();
  if (solved.has('finale')) return { x: STAGE.crowd.x + STAGE.crowd.w / 2, y: STAGE.crowd.y + STAGE.crowd.h / 2, e: '🎤' };
  const left = Object.keys(POSTS).filter((k) => POSTS[k].route === me.route && !solved.has(k));
  if (left.length) return POST_POS[left[0]] ? { ...POST_POS[left[0]], e: POSTS[left[0]].emoji } : null;
  const team = teamMode(), got = team ? teamStationSet() : solved;
  const need = team ? stationIds().length : G.config.stampsRequired;
  if (stationIds().filter((k) => got.has(k)).length < need) return null; // standene vises hver for sig
  return POST_POS.finale ? { ...POST_POS.finale, e: POSTS.finale.emoji } : null;
}
const MINI_FOG = '#1b1430';
const MINI_COL = { '.': '#5da545', T: '#2f7a2c', '=': '#5b5d66', ',': '#dcc394', '#': '#8a6a4a', ':': '#7a5c48', S: '#2a2733', B: '#e9635f', K: '#9fb2c6', X: '#f2a541', R: '#a5abb8', '~': '#3d8fd1', h: '#c0623a', O: '#c0623a', o: '#c0623a', p: '#dcc394' };
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
let miniImg = null, miniAt = -1e9;
// Ét pixel pr. felt; tegnes forfra et par gange i sekundet (tågen, bommene og stien til feriebyen ændrer sig)
function miniBase(t) {
  if (miniImg && t - miniAt < 300) return miniImg;
  miniAt = t;
  if (!miniImg) { miniImg = document.createElement('canvas'); miniImg.width = W; miniImg.height = H; }
  const c = miniImg.getContext('2d'), img = c.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let ch = MAP[y][x], col;
    if (!G.explored[y * W + x]) col = MINI_FOG;
    else {
      if (ch === ',' || ch === 'v') ch = villageHidden(x, y, t) ? (ch === 'v' ? 'T' : '.') : ',';
      const k = LEGEND[ch];
      if (k) col = POSTS[k].kind === 'gate' ? (gateOpen(k) ? MINI_COL[','] : '#e63946') : '#ffd23f';
      else col = MINI_COL[ch] || MINI_COL['.'];
    }
    const [r, g, b] = rgbOf(col), i = (y * W + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return miniImg;
}
const EMOJI_FONT = 'system-ui, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
function miniEmoji(c, e, x, y, size) {
  c.fillStyle = '#000'; c.font = `${size}px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(e, x, y);
}
function miniDot(c, x, y, r, fill) {
  c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#fff'; c.stroke();
}
function miniArrow(c, x, y, ang, size) {
  c.save(); c.translate(x, y); c.rotate(ang);
  c.beginPath(); c.moveTo(0, -size); c.lineTo(size * 0.72, size * 0.75); c.lineTo(0, size * 0.35); c.lineTo(-size * 0.72, size * 0.75); c.closePath();
  c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#1b1030'; c.stroke(); c.restore();
}
// Stande, der mangler (kun dem man har set)
function missingStations() {
  const got = teamMode() ? teamStationSet() : mySolved();
  return stationIds().filter((k) => !got.has(k) && POST_POS[k] && G.explored[Math.floor(POST_POS[k].y) * W + Math.floor(POST_POS[k].x)]);
}
function drawMinimap(t) {
  const box = $('minimap');
  const show = !!G3D && personCam() && !!G.me && !anyModalOpen() && NIGHT.stage !== 'asleep';
  if (box.classList.contains('hidden') === show) box.classList.toggle('hidden', !show);
  if (!$('mapModal').classList.contains('hidden') && t - (drawMinimap.big || 0) > 250) { drawMinimap.big = t; drawBigMap(t); }
  if (!show) return;
  const cv = $('miniCanvas'), S = box.clientWidth || 108, dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== Math.round(S * dpr)) { cv.width = cv.height = Math.round(S * dpr); }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const R = S / 2, k = S / 16; // ca. 16 felter på tværs
  const th = -CAM.yaw, cs = Math.cos(th), sn = Math.sin(th);
  const to = (x, y) => { const dx = x - G.me.x, dy = y - G.me.y; return [R + (dx * cs - dy * sn) * k, R + (dx * sn + dy * cs) * k]; };
  const clampRim = ([x, y], m) => { const dx = x - R, dy = y - R, d = Math.hypot(dx, dy), max = R - m; return d > max ? [R + (dx / d) * max, R + (dy / d) * max, true] : [x, y, false]; };
  c.fillStyle = MINI_FOG; c.fillRect(0, 0, S, S);
  c.save();
  c.translate(R, R); c.rotate(th); c.scale(k, k); c.translate(-G.me.x, -G.me.y);
  c.imageSmoothingEnabled = false;
  c.drawImage(miniBase(t), 0, 0);
  c.restore();
  if (isNight()) { c.fillStyle = 'rgba(6,8,32,.35)'; c.fillRect(0, 0, S, S); }
  for (const key of missingStations()) { const [x, y] = to(POST_POS[key].x, POST_POS[key].y); if (Math.hypot(x - R, y - R) < R - 6) miniEmoji(c, POSTS[key].emoji, x, y, 13); }
  // holdet (i kanten, hvis de er langt væk)
  for (const p of G.players.values()) {
    if (p.id === G.pid || !p.online) continue;
    const [x, y, out] = clampRim(to(p.rx, p.ry), 7);
    c.globalAlpha = out ? 0.75 : 1; miniDot(c, x, y, out ? 4.5 : 5, p.color); c.globalAlpha = 1;
  }
  // næste mål (pulserer; i kanten med en lille pil, hvis det er langt væk)
  const g = goalPoint();
  if (g) {
    const [x, y, out] = clampRim(to(g.x, g.y), 11);
    c.beginPath(); c.arc(x, y, 9 + Math.sin(t / 250) * 1.5, 0, 7); c.fillStyle = 'rgba(255,209,102,.9)'; c.fill();
    miniEmoji(c, g.e, x, y + 0.5, 11);
    if (out) { const a = Math.atan2(y - R, x - R); c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = '#ffd166'; c.beginPath(); c.moveTo(14, 0); c.lineTo(9, -4); c.lineTo(9, 4); c.fill(); c.restore(); }
  }
  miniArrow(c, R, R, 0, 7);
  // nord på kanten
  const [nx, ny] = clampRim(to(G.me.x, G.me.y - 100), 8);
  c.beginPath(); c.arc(nx, ny, 7, 0, 7); c.fillStyle = 'rgba(27,16,48,.85)'; c.fill();
  c.fillStyle = '#fff'; c.font = 'bold 9px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', nx, ny + 0.5);
}
// Det store kort: hele pladsen med nord opad
function drawBigMap(t = performance.now()) {
  const cv = $('bigMap'), dpr = Math.min(2, devicePixelRatio || 1);
  const cw = cv.clientWidth || 300, k = cw / W, ch = H * k;
  if (cv.width !== Math.round(cw * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.imageSmoothingEnabled = false;
  c.drawImage(miniBase(t), 0, 0, cw, ch);
  if (isNight()) { c.fillStyle = 'rgba(6,8,32,.3)'; c.fillRect(0, 0, cw, ch); }
  const seen = (x, y) => !!G.explored[Math.floor(y) * W + Math.floor(x)];
  c.font = `bold ${Math.max(9, k * 0.95)}px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const l of LABELS) {
    if ((l.village && !villageOpen()) || !seen(l.x, l.y)) continue;
    const hw = c.measureText(l.text).width / 2 + 3, lx = Math.max(hw, Math.min(cw - hw, l.x * k)); // hold navnet inde på kortet
    c.lineWidth = 3; c.strokeStyle = 'rgba(20,10,40,.75)'; c.strokeText(l.text, lx, l.y * k); c.fillStyle = '#fff'; c.fillText(l.text, lx, l.y * k);
  }
  for (const key of missingStations()) miniEmoji(c, POSTS[key].emoji, POST_POS[key].x * k, POST_POS[key].y * k, Math.max(12, k * 1.3));
  const g = goalPoint();
  if (g) { c.beginPath(); c.arc(g.x * k, g.y * k, Math.max(9, k * 0.9) + Math.sin(t / 250) * 1.5, 0, 7); c.fillStyle = 'rgba(255,209,102,.9)'; c.fill(); miniEmoji(c, g.e, g.x * k, g.y * k + 0.5, Math.max(11, k)); }
  for (const p of G.players.values()) {
    if (p.id === G.pid || !p.online) continue;
    miniDot(c, p.rx * k, p.ry * k, Math.max(4, k * 0.4), p.color);
  }
  if (G.me) miniArrow(c, G.me.x * k, G.me.y * k, personCam() ? CAM.yaw : 0, Math.max(6, k * 0.7));
}
$('minimap').addEventListener('pointerdown', (e) => e.stopPropagation());
$('minimap').onclick = () => { openModal('mapModal'); requestAnimationFrame(() => drawBigMap()); };
$('toggle3d').checked = USE3D;
$('toggle3d').onchange = () => {
  try { localStorage.setItem('festival:3d', $('toggle3d').checked ? '1' : '0'); } catch {}
  const u = new URL(location.href); u.searchParams.delete('3d');
  location.href = u.toString();
};
if (USE3D) { const tr = $('tiltToggle')?.closest('label'); if (tr) tr.hidden = true; }

// ====================================================================
// Finale
// ====================================================================
// Man ser scenen fra publikum (POV). Lyset dæmpes, der tælles ned, scenetæppet
// falder, og først DÉR afsløres festivalens navn, dato, sted og hovednavn.
let finaleShown = false;
const POV = { run: 0, active: false, mode: 'house', conf: [], lasers: false, t0: 0 };
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

function buildCrowd() {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const hands = ['🙌', '✋', '🤘', '👐', '✌️'];
  const head = (left, bottom, size, opacity, extra = '', inner = '') =>
    `<div class="crowd-head ${extra.cls || ''}" style="left:${left}%;bottom:${bottom}vh;width:${size * 0.95}vh;height:${size}vh;font-size:${size * 0.32}vh;opacity:${opacity};${extra.style || ''}">
      <div class="body"></div><div class="hand" style="animation-delay:${(rnd() * 0.7).toFixed(2)}s">${hands[Math.floor(rnd() * hands.length)]}</div>${inner}</div>`;
  const parts = [];
  // baggrundsrækker – mindre og længere væk
  for (let i = 0; i < 18; i++) parts.push(head(i * 6 + rnd() * 4 - 2, 11 + rnd() * 3, 7 + rnd() * 2, 0.75));
  for (let i = 0; i < 13; i++) parts.push(head(i * 8.5 + rnd() * 4 - 1, 5 + rnd() * 2, 10 + rnd() * 3, 0.9));
  // holdet står forrest i midten, set bagfra
  const team = [...G.players.values()].filter((p) => p.online || p.id === G.pid);
  // størrelse og afstand efter skærmbredden, så figurer og navneskilte ikke overlapper
  const vh = innerHeight / 100;
  const slot = Math.min(innerWidth * 0.86 / Math.max(1, team.length), 15 * vh * 1.25);
  const portrait = innerHeight > innerWidth * 4 / 3;
  const size = Math.min(portrait ? 11 : 15, (slot / 1.2) / vh);
  const span = (slot * team.length) / innerWidth * 100;
  const stagger = slot < 110; // smalle skærme: skiftevis højt og lavt navneskilt
  team.forEach((p, i) => {
    const left = 50 - span / 2 + (span * (i + 0.5)) / team.length;
    parts.push(head(left, portrait ? 7 : -2, size, 1, { cls: 'team', style: `--c:${esc(p.color)};--lift:${stagger && i % 2 ? 1.9 : 0}em;z-index:2` },
      `<div class="tag">${esc(p.avatar)} ${esc(p.name)}${p.id === G.pid ? ' (dig)' : ''}</div>`));
  });
  // lidt publikum ude i siderne af forreste række
  for (const left of [4, 12, 88, 96]) parts.push(head(left + rnd() * 3, -3, 16 + rnd() * 3, 1));
  $('povCrowd').innerHTML = parts.join('');
}

// ---- Bandet på scenen ----
// Tegnede silhuetter med kantlys i hvert medlems farve, eller et billede fra festival.json (band.image).
function bandFigure(role, color) {
  const body = `<g class="bf-body"><circle cx="50" cy="38" r="13"/><rect x="36" y="52" width="28" height="56" rx="12"/>
    <rect x="38" y="104" width="10" height="60" rx="5"/><rect x="52" y="104" width="10" height="60" rx="5"/></g>`;
  const R = (role || '').toLowerCase();
  let extra = '';
  if (/trom|drum/.test(R)) {
    extra = `<g class="bf-arm bf-stick-l"><rect x="22" y="58" width="8" height="34" rx="4"/><rect x="18" y="86" width="3" height="26" rx="1.5" class="bf-stick"/></g>
      <g class="bf-arm bf-stick-r"><rect x="70" y="58" width="8" height="34" rx="4"/><rect x="79" y="86" width="3" height="26" rx="1.5" class="bf-stick"/></g>
      <ellipse cx="50" cy="132" rx="30" ry="30" class="bf-drum"/><ellipse cx="50" cy="132" rx="20" ry="20" class="bf-skin"/>
      <ellipse cx="12" cy="108" rx="16" ry="3" class="bf-cym"/><ellipse cx="88" cy="104" rx="16" ry="3" class="bf-cym"/>`;
  } else if (/vok|sang|vocal|sing/.test(R)) {
    extra = `<line x1="74" y1="40" x2="74" y2="166" class="bf-stand"/><circle cx="66" cy="44" r="4" class="bf-mic"/>
      <g class="bf-arm bf-wave"><rect x="24" y="30" width="8" height="34" rx="4"/></g><rect x="62" y="56" width="8" height="28" rx="4"/>`;
  } else if (/key|klaver|piano/.test(R)) {
    extra = `<rect x="14" y="96" width="72" height="10" rx="2" class="bf-keys"/><line x1="24" y1="106" x2="24" y2="166" class="bf-stand"/><line x1="76" y1="106" x2="76" y2="166" class="bf-stand"/>
      <g class="bf-arm bf-strum"><rect x="28" y="62" width="8" height="34" rx="4"/></g><rect x="64" y="62" width="8" height="34" rx="4"/>`;
  } else { // guitar eller bas
    const bas = /bas/.test(R);
    extra = `<g class="bf-guitar"><line x1="44" y1="92" x2="${bas ? 98 : 92}" y2="${bas ? 50 : 56}" class="bf-neck"/>
      <ellipse cx="44" cy="96" rx="${bas ? 16 : 14}" ry="${bas ? 13 : 12}" class="bf-inst"/><circle cx="44" cy="96" r="4" class="bf-hole"/></g>
      <g class="bf-arm bf-strum"><rect x="30" y="62" width="8" height="34" rx="4"/></g><rect x="66" y="58" width="8" height="30" rx="4" transform="rotate(-50 70 60)"/>`;
  }
  return `<svg viewBox="0 0 100 170" style="--c:${esc(color)}">${body}${extra}</svg>`;
}
function bandMembers() {
  const band = G.config?.band || {};
  return (band.members && band.members.length ? band.members : [
    { role: 'guitar', color: '#ff4f8b' }, { role: 'vokal', color: '#ffb627' }, { role: 'trommer', color: '#2ec4b6' }, { role: 'bas', color: '#7b2ff7' },
  ]).slice(0, 6);
}
function buildBand() {
  const band = G.config?.band || {};
  const el = $('povBand');
  if (band.image) {
    el.innerHTML = `<img class="pov-band-img" alt="Bandet" src="${esc(band.image)}">`;
    return;
  }
  const members = bandMembers();
  // trommeslageren står bagest i midten
  const drums = members.filter((m) => /trom|drum/i.test(m.role || ''));
  const front = members.filter((m) => !/trom|drum/i.test(m.role || ''));
  el.innerHTML = (drums.length ? `<div class="pov-drumriser">${drums.map((m, i) => `<div class="bm drum" style="animation-delay:${i * 0.11}s">${bandFigure(m.role, m.color || '#fff')}${m.name ? `<span>${esc(m.name)}</span>` : ''}</div>`).join('')}</div>` : '')
    + `<div class="pov-frontline">${frontHtml(front, drums.length > 0)}</div>`;
  function frontHtml(list, gap) {
    const fig = (m, i) => `<div class="bm" style="animation-delay:${((i * 0.17) % 0.47).toFixed(2)}s">${bandFigure(m.role, m.color || '#fff')}${m.name ? `<span>${esc(m.name)}</span>` : ''}</div>`;
    if (!gap) return list.map(fig).join('');
    // sangeren står tættest på midten; trommerne får plads i en åbning bag ved
    const singer = list.filter((m) => /vok|sang|vocal|sing/i.test(m.role || ''));
    const others = list.filter((m) => !singer.includes(m));
    const half = Math.ceil(others.length / 2);
    const left = [...others.slice(0, half), ...singer.slice(0, 1)];
    const right = [...singer.slice(1), ...others.slice(half)];
    return [...left.map(fig), '<div class="bm-gap"></div>', ...right.map((m, i) => fig(m, i + left.length))].join('');
  }
}
// ---- Finalevideo i stedet for bandet ----
// 1) music.finaleVideo i festival.json (YouTube-link eller fil)  2) media/finale-video.mp4|webm|mov|m4v
// 3) ellers bandet og finale-musikken. Kan videoen ikke afspilles, falder vi tilbage til bandet.
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v'];
let videoSourceP = null;
function youtubeId(url) {
  const m = String(url).match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}
// Kan browseren afspille filtypen? (Safari: mp4/mov – Chrome/Firefox/Android: mp4/webm)
function canPlayVideo(name) {
  const type = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[String(name).split('.').pop().toLowerCase()];
  if (!type) return true;
  try { return document.createElement('video').canPlayType(type) !== ''; } catch { return true; }
}
function finaleVideoSource() {
  if (videoSourceP) return videoSourceP;
  const m = musicCfg();
  videoSourceP = (async () => {
    if (m.finaleVideo) {
      const id = youtubeId(m.finaleVideo);
      return id ? { type: 'youtube', id } : { type: 'file', src: m.finaleVideo };
    }
    // Pages-bygget oplyser, hvilke filer der ligger i media/ – så skal vi ikke gætte
    // Server/Pages-bygget oplyser, hvilke filer der ligger i media/ – vælg den første, browseren kan afspille
    const listed = Array.isArray(m.finaleVideoFiles) ? m.finaleVideoFiles
      : Array.isArray(window.__MEDIA_FILES__) ? window.__MEDIA_FILES__ : null;
    if (listed) {
      const files = VIDEO_EXT.map((ext) => `finale-video.${ext}`).filter((n) => listed.includes(n));
      const f = files.find((n) => canPlayVideo(n)) || null;
      if (files.length && !f) console.warn('Ingen af finalevideoerne kan afspilles i denne browser:', files.join(', '));
      return f ? { type: 'file', src: `media/${f}` } : null;
    }
    if (m.noVideoProbe) return null;
    for (const ext of VIDEO_EXT) {
      const src = `media/finale-video.${ext}`;
      try {
        const res = await fetch(src, { method: 'HEAD', cache: 'no-cache' });
        if (res.ok && !/json|html/.test(res.headers.get('content-type') || '')) return { type: 'file', src };
      } catch { /* ingen fil */ }
    }
    return null;
  })();
  videoSourceP.then((v) => { finaleVideoSource.value = v; });
  return videoSourceP;
}
function videoElement(src) {
  const box = $('povVideo');
  let el = box.querySelector('video');
  if (!el) {
    el = document.createElement('video');
    el.playsInline = true; el.loop = true; el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.addEventListener('loadedmetadata', () => { if (el.videoWidth && el.videoHeight) box.style.setProperty('--ar', el.videoWidth / el.videoHeight); });
    el.src = PRELOAD.url || src;
    box.replaceChildren(el);
  } else if (PRELOAD.url && el.src !== PRELOAD.url && el.paused) {
    el.src = PRELOAD.url; // den færdighentede kopi er klar – brug den
  }
  el.muted = MUSIC.muted;
  return el;
}

// ---- Hent finalevideoen i baggrunden, mens spillet foregår ----
// Hele filen hentes med lav prioritet og gemmes i hukommelsen, så den starter med det samme i finalen.
// Meget store filer (eller "spar data" på mobilen) bufferes i stedet af browseren fra starten af filen.
const PRELOAD = { state: 'idle', bytes: 0, total: 0, url: null };
const PRELOAD_MAX_MB = (() => { try { return matchMedia('(pointer: coarse)').matches ? 150 : 400; } catch { return 150; } })();
function updatePreloadText() {
  const el = $('preloadText');
  if (!el) return;
  const mb = (n) => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);
  const txt = {
    loading: PRELOAD.total ? `🎬 Finale-overraskelsen hentes: ${Math.floor((PRELOAD.bytes / PRELOAD.total) * 100)} % (${mb(PRELOAD.bytes)} af ${mb(PRELOAD.total)} MB)` : `🎬 Finale-overraskelsen hentes: ${mb(PRELOAD.bytes)} MB`,
    ready: '🎬 Finale-overraskelsen er klar',
    stream: '🎬 Finale-overraskelsen gøres klar af browseren',
  }[PRELOAD.state];
  el.textContent = txt || '';
  el.hidden = !txt;
}
async function preloadFinaleVideo() {
  if (PRELOAD.state !== 'idle') return;
  PRELOAD.state = 'checking';
  const v = await finaleVideoSource();
  if (!v || G.finale) { PRELOAD.state = 'none'; return; }
  if (v.type === 'youtube') {
    for (const host of ['https://www.youtube-nocookie.com', 'https://i.ytimg.com', 'https://www.google.com']) {
      const l = document.createElement('link'); l.rel = 'preconnect'; l.href = host; document.head.appendChild(l);
    }
    PRELOAD.state = 'youtube';
    return;
  }
  const stream = () => { PRELOAD.state = 'stream'; videoElement(v.src); updatePreloadText(); };
  try {
    if (navigator.connection?.saveData) return stream();
    const res = await fetch(v.src, { priority: 'low' });
    if (!res.ok || !res.body) return stream();
    PRELOAD.total = Number(res.headers.get('content-length')) || 0;
    if (PRELOAD.total > PRELOAD_MAX_MB * 1e6) { res.body.cancel().catch(() => {}); return stream(); }
    PRELOAD.state = 'loading';
    const reader = res.body.getReader(), chunks = [];
    let lastUi = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      PRELOAD.bytes += value.length;
      if (PRELOAD.bytes > PRELOAD_MAX_MB * 1e6) { reader.cancel().catch(() => {}); return stream(); }
      if (performance.now() - lastUi > 500) { lastUi = performance.now(); updatePreloadText(); }
    }
    const blob = new Blob(chunks, { type: res.headers.get('content-type') || 'video/mp4' });
    PRELOAD.url = URL.createObjectURL(blob);
    PRELOAD.state = 'ready';
    updatePreloadText();
    const el = $('povVideo').querySelector('video');
    if (el && el.paused) el.src = PRELOAD.url;
  } catch (e) {
    console.warn('Kunne ikke forudhente finalevideoen – den streames i stedet', e);
    stream();
  }
}
// Videoen placeres lige under hovednavnet, så navnet altid kan ses
function placeVideo() {
  const box = $('povVideo'), stage = $('povStage').getBoundingClientRect(), head = $('povHead').getBoundingClientRect();
  if (!stage.height || !head.height) return;
  const top = Math.max(stage.height * 0.2, head.bottom - stage.top + stage.height * 0.03);
  box.style.top = `${(top / stage.height) * 100}%`;
}
addEventListener('resize', () => { if (POV.video) requestAnimationFrame(placeVideo); });
function showVideo(v) {
  const box = $('povVideo');
  $('pov').classList.add('band-on', 'video-on');
  fitPovText();
  placeVideo();
  POV.lasers = false; POV.video = true;
  if (POV.fp) POV.band = true; // i 3D spiller bandet på scenen bag videoen
  if (v.type === 'youtube') {
    const q = new URLSearchParams({ autoplay: '1', loop: '1', playlist: v.id, controls: '1', modestbranding: '1', rel: '0', playsinline: '1', enablejsapi: '1', mute: MUSIC.muted ? '1' : '0' });
    box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?${q}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="Finalevideo"></iframe>`;
    MUSIC.video = { type: 'youtube', el: box.querySelector('iframe') };
  } else {
    const el = videoElement(PRELOAD.url || v.src);
    MUSIC.video = { type: 'file', el };
    el.addEventListener('error', videoFailed, { once: true });
    el.currentTime = 0;
    el.play().catch((e) => {
      if (e && e.name === 'NotAllowedError') {
        // Browseren vil ikke starte video MED lyd uden et tryk (typisk iPhone/Safari):
        // start den uden lyd, og vis en stor knap til at slå lyden til
        el.muted = true;
        el.play().catch(() => { el.controls = true; });
        if (!MUSIC.muted) $('povUnmute').hidden = false;
      } else videoFailed();
    });
  }
  box.classList.add('on');
}
function videoFailed() {
  if (!MUSIC.video || MUSIC.video.failed) return;
  console.warn('Finalevideoen kunne ikke afspilles – viser bandet i stedet');
  MUSIC.video.failed = true;
  stopVideo();
  $('pov').classList.remove('video-on');
  POV.video = false; POV.lasers = true;
  bandOn();
}
$('povUnmute').onclick = () => {
  const v = MUSIC.video;
  if (v?.type === 'file') { v.el.muted = false; v.el.play().catch(() => {}); }
  $('povUnmute').hidden = true;
};
function stopVideo() {
  $('povUnmute').hidden = true;
  const v = MUSIC.video;
  if (!v) return;
  if (v.type === 'file') { try { v.el.pause(); } catch {} }
  else v.el?.remove();
  $('povVideo').classList.remove('on');
  MUSIC.video = null;
}
// Bandet – eller videoen – går på scenen
async function stageShow() {
  markShowStart();
  if (POV.filmShown) { bandOn(); return; } // filmen er allerede vist i starten: nu spiller bandet
  const v = await Promise.race([finaleVideoSource(), sleep(2500).then(() => null)]);
  if (v) showVideo(v); else bandOn();
}

function bandOn() {
  $('pov').classList.add('band-on');
  $('povBand').classList.add('on');
  fitPovText();
  POV.band = true;
  startFinaleTrack();
}

// Navn og hovednavn gøres så store som muligt uden at knække ord på skærmen
function fitPovText(scale = $('pov').classList.contains('band-on') ? 0.55 : 1) {
  const heads = Math.max(1, $('povHead').children.length);
  for (const [id, max] of [['povName', 0.075 * scale], ['povHead', (0.095 * scale) / (heads > 1 ? heads * 0.72 : 1)]]) {
    const el = $(id);
    el.classList.add('measuring'); // mål uden bogstavernes startanimation
    let size = Math.max(16, Math.min(innerWidth, innerHeight) * max);
    el.style.fontSize = size + 'px';
    let guard = 0;
    while (el.scrollWidth > el.clientWidth + 1 && size > 16 && guard++ < 80) { size -= 1; el.style.fontSize = size + 'px'; }
    el.classList.remove('measuring');
  }
}
addEventListener('resize', () => { if (POV.active) fitPovText(); });

// Lys, laser og konfetti tegnes på et lærred oven på scenen
function povFxLoop() {
  const cv = $('povFx');
  const c = cv.getContext('2d');
  const tick = (t) => {
    if (!POV.active) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = innerWidth, Hh = innerHeight;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, Hh);
    c.globalCompositeOperation = 'lighter';
    const r = $('povStage').getBoundingClientRect();
    if (POV.fp) { drawConf(); requestAnimationFrame(tick); return; } // førsteperson: lyset kommer fra 3D-scenen
    const roofY = r.top + r.height * 0.07;
    const sec = (t - POV.t0) / 1000;
    // dis foran scenen
    const haze = c.createRadialGradient(r.left + r.width / 2, r.bottom, 10, r.left + r.width / 2, r.bottom, r.width * 0.8);
    const hz = POV.mode === 'show' ? 0.22 : POV.mode === 'spots' ? 0.08 : 0.12;
    haze.addColorStop(0, `rgba(140,90,255,${hz})`); haze.addColorStop(1, 'rgba(140,90,255,0)');
    c.fillStyle = haze; c.fillRect(0, 0, W, Hh);
    const cone = (x, y, ang, len, spread, rgb, a) => {
      c.save(); c.translate(x, y); c.rotate(ang);
      const g = c.createLinearGradient(0, 0, 0, len);
      g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g; c.beginPath(); c.moveTo(-3, 0); c.lineTo(-spread, len); c.lineTo(spread, len); c.lineTo(3, 0); c.fill(); c.restore();
    };
    if (POV.mode === 'spots') {
      // to følgespots, der leder efter noget på tæppet
      for (let i = 0; i < 2; i++) {
        const tx = r.left + r.width * (0.5 + 0.28 * Math.sin(sec * 1.3 + i * 2.4)), ty = r.top + r.height * 0.5;
        const sx = i ? r.right + 40 : r.left - 40, sy = r.top - 20;
        const ang = Math.atan2(tx - sx, ty - sy);
        cone(sx, sy, -ang, Math.hypot(tx - sx, ty - sy) + 40, 70, '255,245,220', 0.35);
        c.fillStyle = 'rgba(255,245,220,0.18)'; c.beginPath(); c.ellipse(tx, ty, 80, 60, 0, 0, 7); c.fill();
      }
    }
    if (POV.mode === 'show') {
      const cols = ['255,79,139', '255,182,39', '123,47,247', '46,196,182', '80,160,255', '255,255,255'];
      for (let i = 0; i < 6; i++) {
        const x = r.left + r.width * (0.1 + i * 0.16);
        const ang = Math.sin(sec * (0.9 + i * 0.13) + i) * 0.7;
        cone(x, roofY, ang, Hh * 1.1, 90, cols[(i + Math.floor(sec / 2)) % cols.length], POV.video ? 0.1 : 0.33);
      }
      if (POV.lasers) {
        c.lineWidth = 2;
        for (let i = 0; i < 14; i++) {
          const a = -Math.PI / 2 + (i - 6.5) * 0.17 + Math.sin(sec * 1.7) * 0.35;
          const x0 = r.left + r.width / 2, y0 = r.bottom - r.height * 0.1;
          c.strokeStyle = i % 2 ? 'rgba(60,255,140,0.55)' : 'rgba(255,60,200,0.5)';
          c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + Math.cos(a) * W, y0 + Math.sin(a) * W); c.stroke();
        }
      }
    }
    drawConf();
    requestAnimationFrame(tick);
    function drawConf() {
      c.globalCompositeOperation = 'source-over';
      for (let i = POV.conf.length - 1; i >= 0; i--) {
        const p = POV.conf[i];
        p.vy += 300 / 60; p.x += p.vx / 60; p.y += p.vy / 60; p.vx *= 0.99; p.rot += p.vr; p.life -= 1 / 60;
        c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = p.col; c.globalAlpha = Math.max(0, Math.min(1, p.life));
        c.fillRect(-4, -2.5, 8, 5); c.restore();
        if (p.life <= 0 || p.y > Hh + 20) POV.conf.splice(i, 1);
      }
      c.globalAlpha = 1;
    }
  };
  requestAnimationFrame(tick);
}
function povConfetti(n) {
  if (reducedMotion()) n = Math.floor(n / 4);
  const r = $('povStage').getBoundingClientRect();
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? r.left + r.width * 0.12 : r.right - r.width * 0.12;
    POV.conf.push({ x: side, y: r.top + r.height * 0.15, vx: (side < innerWidth / 2 ? 1 : -1) * (80 + Math.random() * 380), vy: -200 - Math.random() * 380, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, life: 4 + Math.random() * 2, col: `hsl(${Math.floor(Math.random() * 360)},95%,62%)` });
  }
}
function povFlash() {
  if (reducedMotion()) return;
  const f = $('povFlash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}
function povCaption(text, cls = '') {
  const el = $('povCaption');
  el.className = 'pov-caption'; void el.offsetWidth;
  if (cls) el.classList.add(cls);
  el.textContent = text;
}

// ---- Finalen i førsteperson ----
// Kører 3D, ser man showet med egne øjne fra publikum: tæppet foran scenen, følgespots, lasere,
// bandet og de andre, der danser. Navn og hovednavn står på skærmen ovenpå (og på scenens LED-skærm).
// Spilles der i 2D, startes 3D til finalen (medmindre 3D er slået fra med ?3d=0). Kan enheden ikke, vises den tegnede scene.
function want3DFinale() {
  let pref = null;
  try { pref = localStorage.getItem('festival:3d'); } catch {}
  if (pref === '0') return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}
// hent 3D i forvejen, når scenen er åben, så finalen kan starte med det samme
function prefetch3D() {
  if (G3D || prefetch3D.done || !want3DFinale()) return;
  prefetch3D.done = true;
  load3D().catch(() => { prefetch3D.done = false; });
}
function headlinerText(P = G.finale?.poster || G.poster || {}) {
  return (P.headliners || [P.headliner]).filter(Boolean).join(' · ');
}
// holdet stiller sig på række midt i publikum med front mod scenen
function finaleSpot() {
  if (!G.me) return;
  const team = [...G.players.values()].filter((p) => p.online || p.id === G.pid).map((p) => p.id).sort();
  const n = team.length, i = Math.max(0, team.indexOf(G.pid));
  const cr = STAGE.crowd, cx = STAGE.x + STAGE.w / 2;
  const x = Math.max(cr.x + 1, Math.min(cr.x + cr.w - 1, cx + (i - (n - 1) / 2) * 1.1));
  const y = cr.y + cr.h - 0.5; // bagerst, så man ser hele scenen hen over publikum
  G.me.x = x; G.me.y = y; G.me.dir = 'up'; G.me.moving = false;
  const mp = G.players.get(G.pid); if (mp) { mp.rx = mp.x = x; mp.ry = mp.y = y; }
  revealAround(x, y);
  CAM.yaw = Math.atan2(cx - x, y - (STAGE.y + 1)); CAM.pitch = 0.1; CAM.faced = true;
}
function endFpFinale() {
  if (!POV.fp) return;
  POV.fp = false;
  document.body.classList.remove('pov-fp');
  $('pov').classList.remove('fp');
  if (POV.auto3D) { POV.auto3D = false; CAM.mode = POV.prevCam || CAM.mode; stop3D(); return; } // kom man fra 2D, spiller man videre i 2D
  if (POV.prevCam && POV.prevCam !== CAM.mode) setCamMode(POV.prevCam);
}
// 3D, der kun blev startet til finalen, slukkes igen
function stop3D() {
  if (!G3D) return;
  const g = G3D; G3D = null;
  try { g.dispose(); } catch (e) { console.warn(e); }
  $('canvas3d').hidden = true; canvas.classList.remove('overlay3d');
  $('minimap').classList.add('hidden');
  if (!USE3D) { const tr = $('tiltToggle')?.closest('label'); if (tr) tr.hidden = false; }
  applyTilt(); setCamMode(CAM.mode);
}
function hidePov() {
  $('pov').classList.add('hidden'); $('pov').classList.remove('fadeout');
  POV.active = false;
  endFpFinale();
}
// kig rundt under finalen: træk på skærmen (eller piletasterne)
(() => {
  const el = $('pov'); let lp = null;
  el.addEventListener('pointerdown', (e) => { if (!POV.fp || e.target.closest('button')) return; lp = { id: e.pointerId, x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointermove', (e) => {
    if (!lp || e.pointerId !== lp.id) return;
    CAM.yaw += (e.clientX - lp.x) * 0.005;
    CAM.pitch = Math.max(-0.5, Math.min(0.45, CAM.pitch - (e.clientY - lp.y) * 0.004));
    lp.x = e.clientX; lp.y = e.clientY;
  });
  const end = (e) => { if (lp && e.pointerId === lp.id) lp = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
})();

// ---- Filmen først ----
// Findes der en finalevideo, vises den FØRST (music.finaleVideoFirst, standard true). Når filmen er færdig
// (eller man springer den over), kommer resten: lyset dæmpes, nedtælling, tæppet falder, navn, hovednavn og bandet.
const filmFirst = () => musicCfg().finaleVideoFirst !== false || filmReveals();
// music.finaleVideoReveals: filmen afslører selv navn, sted og hovednavn. Så vises bagefter kun plakaten
// (alle kunstnere, dato og sted) med baggrundsmusikken – uden nedtælling og tæppe.
const filmReveals = () => !!musicCfg().finaleVideoReveals;
function startBackgroundMusic() {
  const m = musicCfg();
  if (!m.background || MUSIC.bg) return;
  MUSIC.bg = makeTrack(m.background, clampVol(m.backgroundVolume, 0.35));
  spatialAudio();
  MUSIC.bg.play().then(() => { MUSIC.bg && (MUSIC.bg._pending = false); }).catch(() => { if (MUSIC.bg) { MUSIC.bg._pending = true; soundHintShown = false; soundHint(); } });
}
// efter en film, der selv har afsløret det hele: til koncerten med plakaten fremme
function filmThenPoster(P) {
  POV.curtain = 'gone'; POV.led = headlinerText(P); POV.mode = 'show'; POV.band = true;
  hidePov();
  markShowStart(); // natten kommer stay.tiredAfterSeconds efter filmen
  startBackgroundMusic();
  cheer(1.1);
  burst(STAGE.x + STAGE.w / 2, STAGE.y + 1, 120);
  renderPoster(); openModal('posterModal');
  updateHud();
}
function playFilm(v) {
  return new Promise((done) => {
    const box = $('povVideo'), pov = $('pov'), btn = $('povUnmute');
    let over = false, onMsg = null;
    const finish = () => {
      if (over) return;
      over = true; POV.filmEnd = null;
      if (onMsg) removeEventListener('message', onMsg);
      pov.classList.remove('film', 'dim');
      btn.textContent = '🔊 Tryk for lyd';
      stopVideo();
      done();
    };
    POV.filmEnd = finish; POV.filmShown = true; POV.mode = 'film';
    stopBackgroundMusic(1200);
    povCaption('');
    box.style.top = '';
    pov.classList.add('film', 'dim');
    if (v.type === 'youtube') {
      const q = new URLSearchParams({ autoplay: '1', controls: '1', modestbranding: '1', rel: '0', playsinline: '1', enablejsapi: '1', mute: MUSIC.muted ? '1' : '0' });
      box.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?${q}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="Finalefilm"></iframe>`;
      const fr = box.querySelector('iframe');
      MUSIC.video = { type: 'youtube', el: fr };
      // YouTube fortæller, når filmen er slut (tilstand 0)
      onMsg = (e) => {
        if (!/youtube/.test(e.origin)) return;
        let m; try { m = JSON.parse(e.data); } catch { return; }
        const st = m.event === 'onStateChange' ? m.info : m.info?.playerState;
        if (st === 0) finish();
      };
      addEventListener('message', onMsg);
      fr.addEventListener('load', () => { try { fr.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*'); } catch {} });
    } else {
      const el = videoElement(PRELOAD.url || v.src);
      el.loop = false;
      MUSIC.video = { type: 'file', el, film: true };
      el.addEventListener('ended', finish, { once: true });
      el.addEventListener('error', finish, { once: true });
      try { el.currentTime = 0; } catch {}
      el.play().catch((e) => {
        if (e && e.name === 'NotAllowedError') {
          // browseren vil ikke starte filmen med lyd uden et tryk (typisk iPhone): vis en stor startknap
          btn.textContent = '▶️ Tryk for at se filmen';
          btn.hidden = false;
        } else finish();
      });
    }
    box.classList.add('on');
  });
}

function startFinale(d) {
  if (finaleShown) return;
  finaleShown = true;
  if (!G3D && want3DFinale()) {
    // start 3D til finalen; tager det for lang tid, vises den tegnede scene i stedet
    const go = () => { POV.auto3D = !!G3D; runFinale(d); };
    Promise.race([start3D().then(() => true), sleep(8000)]).then(go, go);
    return;
  }
  runFinale(d);
}
function runFinale(d) {
  try { tabStore.setItem(`festival:povseen:${G.code}`, '1'); } catch {}
  document.querySelectorAll('.modal:not(.hidden)').forEach((m) => closeModal(m.id));
  const P = d.poster || G.poster || {};
  const run = ++POV.run;
  const alive = () => POV.run === run;

  let li = 0;
  $('povName').innerHTML = String(P.name || '').split(' ').map((word) =>
    `<span class="w">${[...word].map((ch) => `<i style="animation-delay:${(li++ * 0.06).toFixed(2)}s">${esc(ch)}</i>`).join('')}</span>`).join(' ');
  $('povMeta').innerHTML = [P.date && `📅 <b>${esc(P.date)}</b>`, P.place && `📍 <b>${esc(P.place)}</b>`].filter(Boolean).join(' &nbsp;·&nbsp; ')
    + (P.tagline ? `<div style="font-weight:500;opacity:.85;font-size:.85em;margin-top:.3em">${esc(P.tagline)}</div>` : '');
  $('povTeaser').textContent = d.teaser || 'Aftenens hemmelige hovednavn er…';
  $('povHead').innerHTML = (P.headliners || [P.headliner]).filter(Boolean).map((h) => `<span>${esc(h)}</span>`).join('');
  $('povLineup').classList.toggle('many', (P.lineup || []).length > 10);
  $('povLineup').innerHTML = (P.lineup || []).map((ch) => `<span>${esc(Array.isArray(ch) ? ch.join('') : ch)}</span>`).join('');
  buildCrowd();
  buildBand();
  $('povBand').classList.remove('on');
  $('pov').className = 'pov';
  POV.fp = !!G3D;
  $('pov').classList.toggle('fp', POV.fp);
  document.body.classList.toggle('pov-fp', POV.fp);
  $('povScreen').classList.remove('lit');
  POV.curtain = 'up'; POV.dropAt = 0; POV.led = ''; POV.band = false;
  if (POV.fp) { POV.prevCam = CAM.mode; setCamMode('fp'); finaleSpot(); }
  $('povCurtain').className = 'pov-curtain';
  $('povCurtain').style.display = '';
  document.querySelectorAll('#povScreen > div, #povLineup span').forEach((e) => e.classList.remove('on'));
  $('povActions').classList.remove('on');
  $('povSkip').hidden = false;
  fitPovText();
  POV.active = true; POV.mode = 'house'; POV.lasers = false; POV.video = false; POV.conf = []; POV.t0 = performance.now();
  $('povVideo').classList.remove('on');
  finaleVideoSource().then((v) => { if (v && v.type === 'file') videoElement(v.src); }); // forudindlæs
  povFxLoop();
  updateHud();

  const showAll = () => {
    $('pov').classList.remove('dim', 'pulse');
    $('pov').classList.add('cheer');
    stopBackgroundMusic(300);
    $('povCurtain').style.display = 'none';
    POV.curtain = 'gone'; POV.led = headlinerText(P);
    $('povScreen').classList.add('lit');
    document.querySelectorAll('#povScreen > div, #povLineup span').forEach((e) => e.classList.add('on'));
    POV.mode = 'show'; POV.lasers = true;
    povCaption('');
    $('povMsg').textContent = d.message || '';
    $('povActions').classList.add('on');
    $('povSkip').hidden = true;
    murmurStop(0.5);
    stageShow();
  };
  // under filmen springer knappen kun filmen over; bagefter springer den resten over
  $('povSkip').onclick = () => {
    if (POV.filmStage) { POV.filmSkip = true; POV.filmEnd?.(); return; }
    POV.run++; showAll();
  };
  $('povClose').onclick = () => {
    hidePov(); burst(STAGE.x + STAGE.w / 2, STAGE.y + 1, 80);
    if (MUSIC.video) { stopVideo(); startFinaleTrack(); } // tilbage på pladsen: musikken spiller fra scenen
  };
  $('povMute').onclick = toggleMute;
  $('povPoster').onclick = () => { renderPoster(); openModal('posterModal'); };

  (async () => {
    POV.filmShown = false; POV.filmSkip = false; POV.filmEnd = null;
    if (filmFirst()) {
      POV.filmStage = true;
      const v = await Promise.race([finaleVideoSource(), sleep(2500).then(() => null)]);
      if (v && alive() && !POV.filmSkip) await playFilm(v);
      POV.filmStage = false;
      if (!alive()) return;
      if (POV.filmShown && filmReveals()) { filmThenPoster(P); return; }
      if (POV.filmShown) { POV.mode = 'house'; await sleep(600); if (!alive()) return; }
    }
    murmurStart();
    povCaption(POV.filmShown ? 'Og nu… hele holdet står klar foran scenen…' : 'Hele holdet er samlet foran scenen…');
    await sleep(2800); if (!alive()) return;
    $('pov').classList.add('dim', 'pulse');
    stopBackgroundMusic(2500);
    POV.mode = 'spots';
    povCaption('Lyset dæmpes…');
    await drumroll(); if (!alive()) return;
    for (const n of ['3', '2', '1']) {
      povCaption(n, 'count'); boom(0.3);
      await sleep(850); if (!alive()) return;
    }
    // Scenetæppet falder!
    povCaption('');
    $('povCurtain').classList.add('drop');
    POV.curtain = 'drop'; POV.dropAt = performance.now();
    setTimeout(() => { if (alive()) { $('povCurtain').style.display = 'none'; POV.curtain = 'gone'; } }, 1150);
    whoosh();
    setTimeout(() => { if (alive()) { boom(0.9); povFlash(); cheer(); } }, 380);
    murmurStop(0.4);
    await sleep(500); if (!alive()) return;
    $('pov').classList.remove('dim', 'pulse');
    POV.mode = 'show';
    povConfetti(160);
    await sleep(500); if (!alive()) return;
    $('povKicker').classList.add('on'); $('povScreen').classList.add('lit');
    await sleep(500); if (!alive()) return;
    $('povName').classList.add('on');
    POV.led = P.name || '';
    await sleep(1800); if (!alive()) return;
    $('povMeta').classList.add('on');
    await sleep(2000); if (!alive()) return;
    $('povTeaser').classList.add('on');
    drumrollShort();
    await sleep(1800); if (!alive()) return;
    $('povHead').classList.add('on');
    POV.led = headlinerText(P);
    boom(1); povFlash(); cheer(1.3);
    POV.lasers = true;
    $('pov').classList.add('cheer');
    povConfetti(220);
    burst(STAGE.x + STAGE.w / 2, STAGE.y + 1, 150);
    const chips = [...document.querySelectorAll('#povLineup span')];
    for (const [i, el] of chips.entries()) {
      await sleep(i ? Math.min(260, 4000 / chips.length) : 1400); if (!alive()) return;
      el.classList.add('on');
    }
    // Bandet (eller finalevideoen) går på scenen, og musikken starter
    await sleep(1600); if (!alive()) return;
    await stageShow(); if (!alive()) return;
    boom(0.8); povFlash(); povConfetti(120);
    await sleep(2200); if (!alive()) return;
    $('povMsg').textContent = d.message || '';
    $('povActions').classList.add('on');
    $('povSkip').hidden = true;
  })();
}

// ====================================================================
// Lyd (lille syntetiseret – ingen filer)
// ====================================================================
let AC = null, MASTER = null;
function masterOut() {
  if (!MASTER) { MASTER = AC.createGain(); MASTER.gain.value = MUSIC.muted ? 0 : 1; MASTER.connect(AC.destination); }
  return MASTER;
}

// ---- Musik fra filer (festival.json → music) ----
const MUSIC = { bg: null, fin: null, muted: false, unlocked: false };
try { MUSIC.muted = localStorage.getItem('festival:muted') === '1'; } catch {}
const clampVol = (v, d) => Math.max(0, Math.min(1, Number.isFinite(+v) ? +v : d));
function musicCfg() { return G.config?.music || {}; }
function makeTrack(src, vol) {
  if (!src) return null;
  const a = new Audio(src);
  a.loop = true; a.preload = 'auto'; a._vol = vol; a.muted = MUSIC.muted;
  a.volume = 0; // niveauet styres af spatialAudio()
  a.addEventListener('error', () => console.warn('Kunne ikke afspille', src));
  routeTrack(a);
  return a;
}
// Lyd fra samme adresse sendes gennem Web Audio: lydstyrke, diskant-dæmpning og stereo-retning.
// (Lyd fra andre adresser kan browseren ikke bearbejde uden CORS – dér styres kun lydstyrken.)
function routeTrack(a) {
  initAudio();
  if (!AC || a._node) return;
  try {
    if (new URL(a.src, location.href).origin !== location.origin) return;
    const src = AC.createMediaElementSource(a);
    const lp = AC.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.5;
    const pan = AC.createStereoPanner ? AC.createStereoPanner() : null;
    const g = AC.createGain(); g.gain.value = 0;
    src.connect(lp);
    (pan ? lp.connect(pan) : lp).connect(g);
    g.connect(masterOut());
    a._node = { g, lp, pan };
    a.volume = 1;
  } catch (e) { console.warn('Lyd uden rumklang:', e.message); }
}
function fade(a, to, ms, done) {
  if (!a) return done?.();
  const from = a.volume, t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    a.volume = Math.max(0, Math.min(1, from + (to - from) * k));
    if (k < 1) requestAnimationFrame(step); else done?.();
  };
  step();
}
function setTrackLevel(a, vol, pan = 0, lpHz = 20000, smooth = 0.25) {
  if (a._node && AC) {
    const t = AC.currentTime;
    a._node.g.gain.setTargetAtTime(vol, t, smooth);
    a._node.lp.frequency.setTargetAtTime(lpHz, t, smooth);
    if (a._node.pan) a._node.pan.pan.setTargetAtTime(pan, t, smooth);
  } else {
    a.volume = Math.max(0, Math.min(1, vol));
  }
}

// ---- Lyden kommer fra scenen ----
// Jo tættere på hovedscenen, jo højere og klarere; langt væk er den svag og dump.
// Retningen høres i stereo (scenen til venstre = lyd mest fra venstre).
const SOUND_SOURCE = { x: STAGE.x + STAGE.w / 2, y: STAGE.crowd.y + 2 }; // midt foran scenen
const SOUND_NEAR = 5, SOUND_FAR = 36, SOUND_MIN = 0.03, SOUND_CURVE = 2.2;
function stageSoundAt(x, y) {
  const dx = SOUND_SOURCE.x - x, dy = SOUND_SOURCE.y - y;
  const d = Math.hypot(dx, dy);
  const t = Math.max(0, Math.min(1, (d - SOUND_NEAR) / (SOUND_FAR - SOUND_NEAR)));
  const near = Math.pow(1 - t, SOUND_CURVE); // højere tal = hurtigere fald med afstanden
  return {
    d,
    mul: SOUND_MIN + (1 - SOUND_MIN) * near,
    pan: Math.max(-0.75, Math.min(0.75, dx / 14)) * Math.min(1, d / 6), // helt tæt på: lyd fra alle sider
    lp: 700 + (20000 - 700) * near * near,
  };
}
function spatialAudio() {
  for (const a of [MUSIC.bg, MUSIC.fin]) {
    if (!a || a._stopping || (a === MUSIC.fin && !a._live)) continue;
    if (POV.active || !G.me) { setTrackLevel(a, a._vol); continue; } // i finalen: fuld lyd lige foran
    const s = stageSoundAt(G.me.x, G.me.y);
    setTrackLevel(a, a._vol * s.mul, s.pan, s.lp);
    if (window.__lydDebug) window.__lydDebug = { d: +s.d.toFixed(1), mul: +s.mul.toFixed(2), pan: +s.pan.toFixed(2), lp: Math.round(s.lp), src: a.src.split('/').pop(), graf: !!a._node };
  }
}
try { if (new URLSearchParams(location.search).get('debug') === 'lyd') window.__lydDebug = {}; } catch {}
try { if (new URLSearchParams(location.search).get('debug')) window.__festDebug = { pos: () => (G.me ? { x: G.me.x, y: G.me.y } : null), emotes: () => [...G.emotes.entries()].map(([k, v]) => [k, v.e]), npcs: () => (G.npcs || []).length, dusk: () => duskLevel(), openPost: (k) => openPost(k), night: () => ({ ...NIGHT, pitch: pitchSpot() }), setPos: (x, y) => { G.me.x = x; G.me.y = y; revealAround(x, y); }, solid: (x, y) => solidTile(x, y), g3d: () => G3D, cam: (m, yaw) => { if (m) setCamMode(m, true); if (yaw !== undefined) CAM.yaw = yaw; return { ...CAM }; }, overview: () => { G.explored.fill(1); view.overview = true; }, spec: () => ({ on: !!G.spectator, follow: SPEC.follow, watch: SPEC.watch, watchAt: SPEC.watchAt, now: Date.now(), players: G.players.size, meX: G.me?.x, meY: G.me?.y }), nightMusic: () => (MUSIC.night ? { playing: !MUSIC.night.paused, src: MUSIC.night.src.split('/').pop() } : null) }; } catch {}

// kaldes ved første tryk/tast (browsere kræver det, før lyd må spille)
// Mobil-browsere (især iPhone/Safari) tillader kun lyd, der startes fra et tryk. Derfor:
// - unlockMusic() opretter sporene og prøver at starte baggrundsmusikken
// - gestureUnlock() kører ved HVERT tryk, indtil alt er bekræftet låst op
let soundHintShown = false;
function soundHint() {
  if (soundHintShown || MUSIC.muted) return;
  soundHintShown = true;
  toast('🔊 Tryk på skærmen for at få lyd', 4000);
}
function unlockMusic() {
  if (MUSIC.unlocked || !G.code || !G.config?.music || MUSIC.muted) return;
  const m = musicCfg();
  MUSIC.unlocked = true;
  initAudio();
  AC?.resume?.().catch(() => {});
  if (m.background && (!G.finale || (m.finaleVideoReveals && NIGHT.stage === 'day'))) {
    MUSIC.bg = makeTrack(m.background, clampVol(m.backgroundVolume, 0.35));
    spatialAudio();
    MUSIC.bg.play().then(() => { MUSIC.bg && (MUSIC.bg._pending = false); }).catch(() => { if (MUSIC.bg) MUSIC.bg._pending = true; soundHint(); });
  }
  if (m.finale && !MUSIC.fin) MUSIC.fin = makeTrack(m.finale, clampVol(m.finaleVolume, 0.8));
}
function gestureUnlock() {
  initAudio();
  if (AC && AC.state !== 'running') AC.resume().catch(() => {});
  unlockMusic();
  const bg = MUSIC.bg;
  if (bg && !bg._stopping && (bg._pending || bg.paused) && !MUSIC.muted) {
    bg.play().then(() => { bg._pending = false; }).catch(() => {});
  }
  // finale-musikken "låses op" lydløst (niveau 0 indtil bandet spiller), så den må starte senere uden tryk
  const f = MUSIC.fin;
  if (f && !f._unlocked && !f._live) {
    f.play().then(() => { f._unlocked = true; if (!f._live) { f.pause(); f.currentTime = 0; } }).catch(() => {});
  }
  if (f && f._live && f.paused && !MUSIC.muted) f.play().catch(() => {});
  const n = MUSIC.night;
  if (n && n._live && n.paused && !MUSIC.muted) n.play().then(() => { n._pending = false; }).catch(() => {});
}
addEventListener('pointerdown', gestureUnlock);
addEventListener('keydown', gestureUnlock);
// Tilbage fra skærmlås/anden app: start lyden igen (eller bed om et tryk)
function resumeAfterHidden() {
  if (document.hidden || MUSIC.muted) return;
  if (AC && AC.state !== 'running') AC.resume().catch(() => {});
  for (const a of [MUSIC.bg, MUSIC.fin, MUSIC.night]) {
    if (!a || a._stopping || ((a === MUSIC.fin || a === MUSIC.night) && !a._live) || !a.paused) continue;
    a.play().catch(() => { a._pending = true; soundHintShown = false; soundHint(); });
  }
  const v = MUSIC.video;
  if (v?.type === 'file' && POV.active && v.el.paused) v.el.play().catch(() => {});
}
document.addEventListener('visibilitychange', resumeAfterHidden);
addEventListener('pageshow', resumeAfterHidden);
function stopBackgroundMusic(ms = 1500) {
  const a = MUSIC.bg; MUSIC.bg = null;
  if (!a) return;
  a._stopping = true;
  if (a._node && AC) { a._node.g.gain.setTargetAtTime(0, AC.currentTime, ms / 3000); setTimeout(() => a.pause(), ms); }
  else fade(a, 0, ms, () => a.pause());
}
function startFinaleTrack() {
  const m = musicCfg();
  if (m.finale) {
    if (!MUSIC.fin) MUSIC.fin = makeTrack(m.finale, clampVol(m.finaleVolume, 0.8));
    MUSIC.fin._live = true;
    MUSIC.fin.currentTime = 0;
    spatialAudio();
    MUSIC.fin.play().catch((e) => {
      if (e && e.name === 'NotAllowedError') { MUSIC.fin._pending = true; soundHintShown = false; soundHint(); } // iPhone: kræver et tryk
      else startMusic(); // filen kan ikke afspilles: brug den syntetiske musik
    });
  } else startMusic(); // ingen fil: brug den indbyggede syntetiske musik
}
function toggleMute() {
  MUSIC.muted = !MUSIC.muted;
  try { localStorage.setItem('festival:muted', MUSIC.muted ? '1' : '0'); } catch {}
  for (const a of [MUSIC.bg, MUSIC.fin, MUSIC.night]) if (a) a.muted = MUSIC.muted;
  if (MUSIC.video?.type === 'file') MUSIC.video.el.muted = MUSIC.muted;
  if (MUSIC.video?.type === 'youtube') {
    try { MUSIC.video.el.contentWindow.postMessage(JSON.stringify({ event: 'command', func: MUSIC.muted ? 'mute' : 'unMute', args: [] }), '*'); } catch {}
  }
  if (AC && MASTER) MASTER.gain.value = MUSIC.muted ? 0 : 1;
  updateMuteButtons();
  if (!MUSIC.muted) { unlockMusic(); if (isNight()) nightMusicStart(); }
}
function updateMuteButtons() {
  for (const id of ['muteBtn', 'povMute']) { const b = $(id); if (b) { b.textContent = MUSIC.muted ? '🔇' : '🔊'; b.title = MUSIC.muted ? 'Slå lyd til' : 'Slå lyd fra'; } }
}
$('muteBtn').onclick = toggleMute;
updateMuteButtons();

function initAudio() {
  // iPhone: spil lyd selv om telefonens lydløs-knap er slået til (Safari 16.4+)
  try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch {}
  if (AC) return;
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { AC = null; }
}
document.addEventListener('pointerdown', initAudio, { once: true });
document.addEventListener('keydown', initAudio, { once: true });
function tone(freq, dur, type = 'sine', vol = 0.15, when = 0) {
  if (!AC) return;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.value = freq;
  const t0 = AC.currentTime + when;
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(masterOut()); o.start(t0); o.stop(t0 + dur + 0.02);
}
function beep(f, d) { tone(f, d, 'square', 0.05); }
function chime() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.09)); }
async function drumroll() {
  if (!AC) { await sleep(2200); return; }
  for (let i = 0; i < 22; i++) { noiseHit(0.05, 0.04 + i * 0.004); await sleep(100); }
  tone(80, 0.6, 'sine', 0.5); noiseHit(0.5, 0.25);
}
function noiseHit(dur, vol) {
  if (!AC) return;
  const b = AC.createBuffer(1, AC.sampleRate * dur, AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const s = AC.createBufferSource(), g = AC.createGain(); g.gain.value = vol;
  s.buffer = b; s.connect(g).connect(masterOut()); s.start();
}
// ---- lyde til finalen ----
function noiseBuffer(dur) {
  const b = AC.createBuffer(1, Math.floor(AC.sampleRate * dur), AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
let murmurNode = null;
function murmurStart() { // publikum der summer
  if (!AC || murmurNode) return;
  const s = AC.createBufferSource(); s.buffer = noiseBuffer(2); s.loop = true;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 480; f.Q.value = 0.7;
  const g = AC.createGain(); g.gain.setValueAtTime(0, AC.currentTime); g.gain.linearRampToValueAtTime(0.06, AC.currentTime + 1.5);
  s.connect(f).connect(g).connect(masterOut()); s.start();
  murmurNode = { s, g };
}
function murmurStop(fade = 1) {
  if (!AC || !murmurNode) return;
  const { s, g } = murmurNode; murmurNode = null;
  g.gain.cancelScheduledValues(AC.currentTime); g.gain.setValueAtTime(g.gain.value, AC.currentTime);
  g.gain.linearRampToValueAtTime(0, AC.currentTime + fade); s.stop(AC.currentTime + fade + 0.05);
}
function whoosh() { // tæppet suser ned
  if (!AC) return;
  const s = AC.createBufferSource(); s.buffer = noiseBuffer(1);
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
  f.frequency.setValueAtTime(300, AC.currentTime); f.frequency.exponentialRampToValueAtTime(3500, AC.currentTime + 0.7);
  const g = AC.createGain(); g.gain.setValueAtTime(0.001, AC.currentTime); g.gain.exponentialRampToValueAtTime(0.3, AC.currentTime + 0.45); g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + 0.95);
  s.connect(f).connect(g).connect(masterOut()); s.start();
}
function boom(vol = 1) { // dyb bas
  tone(48, 1.1, 'sine', 0.55 * vol); tone(96, 0.35, 'triangle', 0.15 * vol); noiseHit(0.25, 0.12 * vol);
}
function cheer(len = 1) { // publikum jubler
  if (!AC) return;
  const dur = 4.5 * len;
  const s = AC.createBufferSource(); s.buffer = noiseBuffer(dur);
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1300; f.Q.value = 0.6;
  const g = AC.createGain(); g.gain.setValueAtTime(0.001, AC.currentTime);
  g.gain.exponentialRampToValueAtTime(0.16, AC.currentTime + 0.5); g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
  s.connect(f).connect(g).connect(masterOut()); s.start();
  for (let i = 0; i < 6; i++) { // enkelte "wuhuu"-råb
    const o = AC.createOscillator(), og = AC.createGain(), t0 = AC.currentTime + 0.2 + Math.random() * 1.5;
    o.type = 'sine'; o.frequency.setValueAtTime(500 + Math.random() * 300, t0); o.frequency.exponentialRampToValueAtTime(1000 + Math.random() * 400, t0 + 0.4);
    og.gain.setValueAtTime(0.001, t0); og.gain.exponentialRampToValueAtTime(0.025, t0 + 0.1); og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
    o.connect(og).connect(masterOut()); o.start(t0); o.stop(t0 + 0.65);
  }
}
async function drumrollShort() {
  if (!AC) return;
  for (let i = 0; i < 14; i++) { noiseHit(0.04, 0.03 + i * 0.004); await sleep(85); }
}

let musicOn = false;
function startMusic() {
  if (!AC || musicOn) return;
  musicOn = true;
  const bass = [110, 110, 146.8, 130.8], mel = [440, 523, 587, 659, 587, 523, 440, 392];
  let step = 0;
  const tick = () => {
    if (step > 32 * 8 || nightStarted()) return; // ca. 32 takter
    const b = step % 8;
    if (b % 2 === 0) tone(60, 0.18, 'sine', 0.35);               // stortromme
    if (b === 2 || b === 6) noiseHit(0.12, 0.12);                  // lilletromme
    noiseHit(0.03, 0.03);                                           // hihat
    tone(bass[Math.floor(step / 8) % 4], 0.22, 'sawtooth', 0.05);
    if (step % 2 === 0) tone(mel[(step / 2) % 8], 0.2, 'triangle', 0.06);
    step++;
    setTimeout(tick, 220);
  };
  tick();
}

// ====================================================================
// Julegaven: pakkes op med en fælles kode, før spillet starter
// ====================================================================
const GIFT_KEY = 'festival:gift';
function giftSnow() {
  const cv = $('snow'), c = cv.getContext('2d');
  const flakes = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 2.6, s: 0.04 + Math.random() * 0.08, w: Math.random() * 6.3 }));
  const sparks = [];
  giftSnow.burst = (n) => {
    const r = $('giftBox').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height * 0.45;
    const cols = ['#f2c14e', '#fff1c2', '#ff4f6d', '#7fe0a1', '#ffffff'];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 120 + Math.random() * 520;
      sparks.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 200, life: 1.4 + Math.random() * 1.2, c: cols[i % cols.length], star: i % 3 === 0 });
    }
  };
  let last = performance.now();
  const tick = (t) => {
    if (!$('gift').classList.contains('active')) return;
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,0.85)';
    for (const f of flakes) {
      f.y += f.s * dt; f.x += Math.sin(t / 1400 + f.w) * 0.0004;
      if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
      c.globalAlpha = 0.4 + f.r / 5;
      c.beginPath(); c.arc(f.x * W, f.y * H, f.r, 0, 7); c.fill();
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.vy += 420 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.99; p.life -= dt;
      c.globalAlpha = Math.max(0, Math.min(1, p.life)); c.fillStyle = p.c;
      if (p.star) { c.font = '16px sans-serif'; c.fillText('✨', p.x, p.y); } else c.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
      if (p.life <= 0) sparks.splice(i, 1);
    }
    c.globalAlpha = 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function jingle() { // "Jingle Bells" (folkemelodi) på klokker
  const E = 659.3, G5 = 784, C = 523.3, D = 587.3;
  [[E, 0], [E, 0.18], [E, 0.36], [E, 0.72], [E, 0.9], [E, 1.08], [E, 1.44], [G5, 1.62], [C, 1.8], [D, 2.0], [E, 2.2]]
    .forEach(([f, t], i) => { tone(f, i === 10 ? 1.2 : 0.35, 'sine', 0.16, t); tone(f * 2, 0.25, 'triangle', 0.05, t); });
}
function unwrapGift(version) {
  try { localStorage.setItem(GIFT_KEY, version); } catch {}
  $('giftError').textContent = '';
  $('giftCode').blur();
  document.querySelector('.gift-stage').classList.add('opening');
  $('giftBox').classList.add('open');
  jingle();
  setTimeout(() => giftSnow.burst?.(160), 850);
  setTimeout(() => { $('giftCard').hidden = false; $('giftStart').focus(); }, 2000);
  $('giftStart').onclick = () => { $('giftCard').hidden = true; startLobby(); };
}
async function giftGate() {
  let info;
  try { info = await api('/api/gift'); } catch { info = { enabled: false }; }
  let opened = null;
  try { opened = localStorage.getItem(GIFT_KEY); } catch {}
  if (!info.enabled || opened === info.version) return startLobby();
  $('giftIntro').textContent = info.intro;
  $('giftHint').textContent = info.needsCode ? info.hint : 'Tryk på gaven for at pakke den op';
  $('giftTitle').textContent = info.title;
  $('giftMessage').textContent = info.message;
  $('giftStart').textContent = `${info.button} ▶`;
  if (!info.needsCode) $('giftForm').querySelector('.row').hidden = true;
  showScreen('gift');
  giftSnow();
  let busy = false;
  const tryOpen = async () => {
    if (busy || $('giftBox').classList.contains('open')) return;
    busy = true;
    initAudio();
    try {
      const r = await api('/api/gift', { code: $('giftCode').value });
      unwrapGift(r.version);
    } catch (err) {
      $('giftError').textContent = err.message;
      const box = $('giftBox'); box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
      setTimeout(() => box.classList.remove('shake'), 520);
      tone(196, 0.25, 'square', 0.05);
    }
    busy = false;
  };
  $('giftForm').onsubmit = (e) => { e.preventDefault(); tryOpen(); };
  $('giftBox').onclick = () => { if (info.needsCode && !$('giftCode').value.trim()) $('giftCode').focus(); else tryOpen(); };
}
giftGate();
