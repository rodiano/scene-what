// ====================================================================
// Artifact-motor: erstatter serveren, når spillet kører som claude.ai-artifact.
// Hver spiller er "server" for sin egen tilstand og deler den via room-presence.
// Spillet kan også spilles alene, hvis room ikke er tilgængeligt.
// ====================================================================
const ENGINE = (() => {
  const FEST = normalizeFestival(FESTIVAL_DATA); // ny eller gammel struktur i festival.json
  const QS = QUESTIONS_DATA;
  const MAX_PLAYERS = 6;
  const STAMPS_REQUIRED = Math.min(6, FEST.stampsRequired || 3);
  const WRONG_BEFORE_HELP = 2, SKIP_AFTER_WRONG = 5, ANSWER_COOLDOWN_MS = 1200;
  const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rid8 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPH[b % ALPH.length]).join('');
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[.,!?'"]/g, ' ').replace(/\s+/g, ' ').trim();
  // pr. fane, så to faner i samme browser er to forskellige spillere
  const ls = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let roomApi = null;          // lobby-room (eller null)
  const photos = new Map();    // spiller-id -> profilbillede (data-URL)
  const STATION_IDS = Object.keys(POSTS).filter((k) => POSTS[k].kind === 'station');
  const EMOTES = ['👋', '💃', '🎉', '❤️', '😂', '🤘', '👍', '🙌', '🥱', '😴'];
  const lastEmote = new Map(); // spiller-id -> tidspunkt for seneste viste reaktion
  const validPhoto = (d) => (typeof d === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d) && d.length <= 20000 ? d : null);
  const sharePhoto = () => { if (me && room?.setBlob) room.setBlob('photo', { pid: me.pid, d: me.photo || null }); };
  const roomP = (async () => {
    try { roomApi = window.claude?.use ? await window.claude.use('room') : null; } catch { roomApi = null; }
    // Uden for claude.ai (fx GitHub Pages): brug peer-to-peer via PeerJS, hvis det er med i bygget
    if (!roomApi && typeof MULTI_ROOM !== 'undefined' && MULTI_ROOM) roomApi = MULTI_ROOM;
    if (!roomApi && typeof PEER_ROOM !== 'undefined' && PEER_ROOM) roomApi = PEER_ROOM;
    return roomApi;
  })();
  let room = null, roomCode = null, unsub = null;
  let me = null;               // min fulde tilstand
  let code = null;
  const listeners = new Set(); // FakeEventSource-instanser
  let prev = null;             // forrige snapshot til diff

  function seededShuffle(arr, seedStr) {
    let seed = 0;
    for (const c of seedStr) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  async function joinRoom(c) {
    await roomP;
    if (!roomApi || roomCode === c) return room;
    try {
      if (room) { try { unsub?.(); await room.leave(); } catch {} }
      room = await roomApi.join('fest-' + c.toLowerCase());
      roomCode = c;
      unsub = room.onPeers(() => onChange());
      // profilbilleder deles som "blobs" (én gang), ikke i den løbende tilstand
      room.onBlob?.((key, v) => {
        if (key !== 'photo' || !v || typeof v !== 'object') return;
        const pid = String(v.pid || ''), d = validPhoto(v.d);
        if (!pid || pid === me?.pid || photos.get(pid) === d) return;
        if (d) photos.set(pid, d); else photos.delete(pid);
        dispatch('photo', { pid, data: d });
      });
      if (me?.photo) room.setBlob?.('photo', { pid: me.pid, d: me.photo });
      // giv andre et øjeblik til at svare
      await new Promise((r) => setTimeout(r, 900));
    } catch { room = null; roomCode = null; }
    return room;
  }

  // ---------- spillere ----------
  // alle andre i rummet (også admins, der ser med)
  function peersAll() {
    if (!room) return [];
    return room.peers().filter((p) => !p.isMe && p.presence && p.presence.p).map((p) => p.presence);
  }
  // kun spillerne (tilskuere tæller ikke med på holdet)
  function peersPresence() { return peersAll().filter((pr) => !pr.p.spec); }
  // tilskuere som "afsendere" af chat og forslag
  function spectatorSenders() {
    const list = peersAll().filter((pr) => pr.p.spec);
    if (me?.spec) list.unshift(myPresence());
    return list.map((pr) => ({ id: String(pr.p.id), name: String(pr.p.n || 'Admin').slice(0, 16), avatar: '👁️', color: '#6b7280', _pr: pr }));
  }
  function toPlayer(pr, online = true) {
    const p = pr.p;
    const solved = Array.isArray(p.s) ? p.s.filter((k) => POSTS[k]) : [];
    const x = +p.x || 0, y = +p.y || 0;
    return {
      id: String(p.id), name: String(p.n || '?').slice(0, 16), avatar: String(p.a || '🙂').slice(0, 12), color: /^#[0-9a-f]{6}$/i.test(p.c) ? p.c : '#888',
      route: p.r, x, y, dir: p.d || 'down', moving: !!p.m, online, solved,
      atStage: solved.includes('finale') && inRect(STAGE.crowd, x, y),
      admin: !!p.adm,
      sleep: Array.isArray(p.z) && ['tent', 'house'].includes(p.z[0]) ? { w: p.z[0], x: +p.z[1] || 0, y: +p.z[2] || 0 } : null,
      _pr: pr,
    };
  }
  function myPresence() {
    if (me.spec) return { p: { id: me.pid, spec: 1, adm: 1, n: me.name, a: '👁️' }, g: me.sugg.slice(-8), ch: me.chat.slice(-6), f: me.finale ? 1 : 0, F: me.forceFinale ? 1 : 0 };
    return {
      p: { id: me.pid, adm: me.admin ? 1 : 0, n: me.name, a: me.avatar, c: me.color, r: me.route, x: +me.x.toFixed(2), y: +me.y.toFixed(2), d: me.dir, m: me.moving, s: me.solved, z: me.sleep || undefined, q: Object.fromEntries(Object.entries(me.assigned).map(([k, v]) => [k, v.qi])) },
      h: me.helps.slice(-4).map((h) => ({ r: h.rid, post: h.post, qi: h.qi, done: h.done, ans: h.ans || '', at: h.at })),
      g: me.sugg.slice(-8),
      ch: me.chat.slice(-6),
      f: me.finale ? 1 : 0,
      em: me.em || null, // seneste emoji-reaktion { e, t }
      F: me.forceFinale ? 1 : 0, // admin har startet finalen for alle
      k: me.cur && !me.solved.includes(me.cur.p) && me.assigned[me.cur.p] ? { p: me.cur.p, w: me.assigned[me.cur.p].wrong, h: me.assigned[me.cur.p].hintsUsed, at: me.cur.at } : undefined, // til admin, der ser med
    };
  }
  let pushT = 0, pushQueued = false;
  function push() {
    save();
    if (!room) { onChange(); return; }
    const now = performance.now();
    if (now - pushT < 80) { if (!pushQueued) { pushQueued = true; setTimeout(() => { pushQueued = false; push(); }, 90); } return; }
    pushT = now;
    room.presence(myPresence()).catch(() => {});
    onChange();
  }
  function save() { if (me && code) ls.set('fa:' + code, me); }

  function allPlayers() {
    const list = [];
    if (me && !me.spec) list.push(toPlayer(myPresence()));
    const seen = new Set([me?.pid]);
    for (const pr of peersPresence()) {
      if (seen.has(String(pr.p.id))) continue; // samme spiller i to faner
      seen.add(String(pr.p.id));
      list.push(toPlayer(pr));
    }
    return list;
  }

  // ---------- plakat ----------
  // Under spillet afsløres KUN kunstnerne, bogstav for bogstav (højst 80 %).
  // Festivalnavn, dato, sted og hovednavn vises først i finalen.
  const isChar = (c) => /[\p{L}\p{N}]/u.test(c);
  function revealOrder() {
    const firsts = [], rest = [];
    FEST.lineup.forEach((name, b) => {
      let first = true;
      [...name].forEach((c, i) => { if (!isChar(c)) return; (first ? firsts : rest).push(`${b}:${i}`); first = false; });
    });
    return [...seededShuffle(firsts, code), ...seededShuffle(rest, code + 'x')];
  }
  function posterView(players, full) {
    const order = revealOrder();
    let solved = 0, required;
    if (players.length > 1) { // holdregel: alle stande skal klares af mindst én på holdet
      const got = new Set();
      for (const p of players) for (const k of p.solved) { if (POSTS[k].kind === 'gate') solved++; else got.add(k); }
      solved += got.size;
      required = players.length * 3 + STATION_IDS.length;
    } else {
      for (const p of players) {
        const gates = p.solved.filter((k) => POSTS[k].kind === 'gate').length;
        const st = p.solved.filter((k) => POSTS[k].kind === 'station').length;
        solved += gates + Math.min(st, STAMPS_REQUIRED);
      }
      required = Math.max(1, players.length * (2 + STAMPS_REQUIRED + 1));
    }
    const ratio = Math.min(1, solved / required);
    const shown = full ? order.length : Math.floor(ratio * 0.8 * order.length);
    const set = new Set(order.slice(0, shown));
    return {
      final: !!full,
      lineup: FEST.lineup.map((name, b) => [...name].map((c, i) => (!isChar(c) || full || set.has(`${b}:${i}`) ? c : null))),
      name: full ? FEST.festivalName : null,
      tagline: full ? FEST.tagline : null,
      date: full ? FEST.date : null,
      place: full ? FEST.place : null,
      headliner: full ? FEST.headliner : null,
      headliners: full ? FEST.headliners : null,
      headlinerCount: FEST.headliners.length,
      revealed: shown, total: order.length, progress: { solved, required, ratio },
    };
  }

  // ---------- hjælp / chat samlet fra alle ----------
  function collect(players) {
    const helps = new Map(), chat = [];
    const sugg = [];
    for (const pl of players) {
      const pr = pl._pr;
      for (const g of Array.isArray(pr.g) ? pr.g : []) sugg.push({ rid: String(g.r), text: String(g.t || '').slice(0, 140), at: +g.at || 0, from: pl.name, avatar: pl.avatar, pid: pl.id });
      for (const m of Array.isArray(pr.ch) ? pr.ch : []) chat.push({ from: pl.name, avatar: pl.avatar, color: pl.color, pid: pl.id, text: String(m.t || '').slice(0, 200), at: +m.at || 0 });
    }
    for (const pl of players) {
      for (const h of Array.isArray(pl._pr.h) ? pl._pr.h : []) {
        const q = QS[h.post]?.[h.qi];
        if (!q) continue;
        helps.set(String(h.r), {
          rid: String(h.r), pid: pl.id, name: pl.name, avatar: pl.avatar, post: h.post, postName: POSTS[h.post].name,
          q: q.q, type: q.type, options: q.type === 'choice' ? q.options : undefined, hints: q.hints || [],
          suggestions: sugg.filter((s) => s.rid === String(h.r)).sort((a, b) => a.at - b.at), done: !!h.done, answer: String(h.ans || ''), at: +h.at || 0,
        });
      }
    }
    chat.sort((a, b) => a.at - b.at);
    return { helps, chat, sugg };
  }

  // Musik og band til browseren
  function publicMedia() {
    const m = FEST.music || {}, b = FEST.band || {};
    return {
      music: { background: m.background || null, backgroundVolume: m.backgroundVolume ?? 0.35, finale: m.finale || null, finaleVolume: m.finaleVolume ?? 0.8, night: m.night || null, nightVolume: m.nightVolume ?? 0.4, finaleVideo: m.finaleVideo || null, finaleVideoFirst: m.finaleVideoFirst !== false, finaleVideoReveals: !!m.finaleVideoReveals, noVideoProbe: !!m.noVideoProbe },
      band: { members: Array.isArray(b.members) ? b.members.slice(0, 6) : [], image: b.image || null },
      stay: (FEST.stay && typeof FEST.stay === 'object') ? FEST.stay : null,
    };
  }

  // ---------- events ----------
  function dispatch(type, data) { for (const l of listeners) l._emit(type, data); }

  function snapshot() {
    const players = allPlayers();
    const { helps, chat, sugg } = collect([...players, ...spectatorSenders()]);
    const finale = !!me?.finale;
    return { players, helps, chat, sugg, poster: posterView(players, finale) };
  }

  const seenSpec = new Set();
  function onChange() {
    if (!me || listeners.size === 0) return;
    const s = snapshot();
    const pub = s.players.map(({ _pr, ...p }) => p);
    dispatch('players', { players: pub });
    for (const pr of peersAll()) { // en admin begynder at se med
      if (!pr.p.spec || seenSpec.has(String(pr.p.id))) continue;
      seenSpec.add(String(pr.p.id));
      if (prev && !me.spec) dispatch('toast', { text: `👁️ ${String(pr.p.n || 'Admin').slice(0, 16)} (admin) ser med` });
    }
    if (prev) {
      const prevIds = new Set(prev.players.map((p) => p.id));
      for (const p of s.players) {
        if (!prevIds.has(p.id)) { dispatch('toast', { text: `${p.avatar} ${p.name} er med i spillet` }); continue; }
        const old = prev.players.find((o) => o.id === p.id);
        for (const k of p.solved) if (!old.solved.includes(k) && p.id !== me.pid) dispatch('solved', { pid: p.id, name: p.name, avatar: p.avatar, post: k, postName: POSTS[k].name });
      }
      for (const [rid, h] of s.helps) {
        const o = prev.helps.get(rid);
        if (!o && !h.done) dispatch('help', h);
        else if (o && !o.done && h.done) dispatch('helpdone', { rid, answer: h.answer });
      }
      const seenSug = new Set(prev.sugg.map((g) => g.pid + g.at));
      for (const g of s.sugg) if (!seenSug.has(g.pid + g.at)) dispatch('suggest', { rid: g.rid, from: g.from, avatar: g.avatar, pid: g.pid, text: g.text, at: g.at });
      const seenChat = new Set(prev.chat.map((m) => m.pid + m.at));
      for (const m of s.chat) if (!seenChat.has(m.pid + m.at)) dispatch('chat', m);
      if (s.poster.revealed !== prev.poster.revealed) dispatch('poster', s.poster);
      for (const pl of s.players) { // nye emoji-reaktioner fra medspillere
        const em = pl._pr.em;
        if (pl.id === me.pid || !em || typeof em.e !== 'string' || !Number.isFinite(em.t)) continue;
        if (lastEmote.get(pl.id) === em.t) continue;
        lastEmote.set(pl.id, em.t);
        if (Date.now() - em.t < 5000 && EMOTES.includes(em.e)) dispatch('emote', { pid: pl.id, e: em.e });
      }
    }
    prev = s;
    if (me.spec) dispatch('watch', watchView(s.players));
    checkFinale(s.players);
  }

  // Til admin, der ser med: hvilket spørgsmål hver spiller er i gang med (inkl. svaret)
  function watchView(players) {
    const out = {};
    for (const pl of players) {
      const k = pl._pr.k, qi = k && pl._pr.p.q?.[k.p];
      const q = k && POSTS[k.p] && QS[k.p]?.[qi];
      out[pl.id] = { cur: q && !pl.solved.includes(k.p) ? {
        post: k.p, postName: POSTS[k.p].name, emoji: POSTS[k.p].emoji, q: q.q, answer: ansText(q, q.type === 'choice' ? q.answer : q.answers?.[0]),
        wrong: +k.w || 0, hints: +k.h || 0, hintsTotal: q.hints?.length || 0, age: Math.max(0, Date.now() - (+k.at || Date.now())),
      } : null };
    }
    return out;
  }

  function checkFinale(players) {
    if (me.finale) return;
    // finalen starter, når alle i rummet står ved scenen (eller en anden allerede har startet den)
    const anyFinale = peersPresence().some((pr) => pr.f === 1) && (me.spec || players.find((p) => p.id === me.pid)?.atStage);
    const forced = me.forceFinale || peersAll().some((pr) => pr.F === 1);
    if ((players.length && players.every((p) => p.atStage)) || anyFinale || forced) {
      me.finale = true; push();
      const s = snapshot();
      dispatch('finale', { poster: s.poster, teaser: FEST.headlinerTeaser, message: FEST.finaleMessage, players: s.players.map((p) => p.name) });
    }
  }

  // ---------- spørgsmål ----------
  const pubQ = (q, a) => ({ q: q.q, type: q.type, options: q.type === 'choice' ? q.options : undefined, hintsTotal: q.hints?.length || 0, hints: (q.hints || []).slice(0, a.hintsUsed), wrong: a.wrong });
  const canAsk = (q, a) => a.hintsUsed >= (q.hints?.length || 0) || a.wrong >= WRONG_BEFORE_HELP;
  const canSkip = (q, a) => a.wrong >= SKIP_AFTER_WRONG && a.hintsUsed >= (q.hints?.length || 0);
  const qOut = (post, q, a) => ({ post, question: pubQ(q, a), canAskTeam: canAsk(q, a), canSkip: canSkip(q, a) });
  const stamps = () => me.solved.filter((k) => POSTS[k].kind === 'station').length;
  function assign(post) {
    if (me.assigned[post]) return me.assigned[post];
    const pool = QS[post];
    const taken = new Set(peersPresence().map((pr) => pr.p.q?.[post]).filter((v) => v !== undefined));
    const free = pool.map((_, i) => i).filter((i) => !taken.has(i));
    const ch = free.length ? free : pool.map((_, i) => i);
    me.assigned[post] = { qi: ch[Math.floor(Math.random() * ch.length)], hintsUsed: 0, wrong: 0, lastAnswer: 0 };
    push();
    return me.assigned[post];
  }
  function ansText(q, v) { return q.type === 'choice' ? (q.options[Number(v)] ?? '') : String(v ?? '').slice(0, 80); }
  function markSolved(post, shown) {
    if (me.solved.includes(post)) return;
    me.solved.push(post);
    for (const h of me.helps) if (h.post === post && !h.done) { h.done = true; h.ans = shown; }
    push();
  }

  const err = (m) => { throw new Error(m); };

  // ---------- "API" ----------
  async function api(path, body) {
    const parts = path.split('/').filter(Boolean); // api, s, CODE, action
    if (parts[1] === 'gift') { // julegaven (koden står i festival.json)
      const g = FEST.gift;
      const norm = (c) => String(c ?? '').toUpperCase().replace(/\s+/g, '');
      if (!g || typeof g !== 'object') return { enabled: false };
      const code = norm(g.code);
      let h = 5381; for (const ch of 'gift:' + code) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
      const info = { enabled: true, needsCode: !!code, version: h.toString(16), intro: g.intro || 'Du har fået en julegave! 🎁', hint: g.hint || 'Indtast koden for at pakke den op', title: g.title || 'Glædelig jul! 🎄', message: g.message || '', button: g.button || 'Start spillet' };
      if (body === undefined) return info;
      if (!code || norm(body.code) === code) return { ok: true, version: info.version };
      err('Det var ikke den rigtige kode – prøv igen');
    }
    if (parts[1] === 'sessions') { const c = newCode(); await joinRoom(c); return { id: c, maxPlayers: MAX_PLAYERS }; }
    const c = String(parts[2] || '').toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(c)) err('Ugyldig kode');
    const action = parts[3] || '';
    await joinRoom(c);
    if (code !== c) { code = c; me = null; prev = null; }

    if (body === undefined && action === '') {
      const others = peersPresence();
      const stored = ls.get('fa:' + c);
      if (!room && !stored && others.length === 0 && !creating.has(c)) {
        // uden room kan vi ikke se andre – tillad alligevel solo
      }
      return { id: c, players: others.length, maxPlayers: MAX_PLAYERS, avatars: AVATARS, colors: COLORS, taken: others.map((pr) => ({ name: String(pr.p.n), avatar: String(pr.p.a) })) };
    }

    if (action === 'join' && body.spectate) { // admin ser med uden at spille
      const stored = ls.get('fa:' + c);
      if (stored?.spec && stored.pid === body.pid && stored.token === body.token) { me = stored; push(); return { pid: me.pid, token: me.token, spectator: true, rejoined: true }; }
      const key = String(FEST.adminKey || '').trim();
      if (key.length < 6 || String(body.key || '') !== key) err('Forkert admin-nøgle');
      me = {
        pid: rid8(), token: rid8(), name: String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 16) || 'Admin', avatar: '👁️', color: '#6b7280',
        spec: true, admin: true, x: 0, y: 0, solved: [], assigned: {}, helps: [], sugg: [], chat: [], finale: false,
      };
      push();
      return { pid: me.pid, token: me.token, spectator: true };
    }
    if (action === 'join') {
      const stored = ls.get('fa:' + c);
      if (stored && stored.pid === body.pid && stored.token === body.token) {
        me = stored;
        if (body.photo !== undefined) me.photo = validPhoto(body.photo);
        push(); sharePhoto();
        return { pid: me.pid, token: me.token, rejoined: true };
      }
      const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
      if (!name) err('Skriv dit navn');
      const others = peersPresence();
      if (others.length >= MAX_PLAYERS) err(`Spillet er fuldt (maks ${MAX_PLAYERS} spillere).`);
      const counts = ROUTES.map((r) => others.filter((pr) => pr.p.r === r.id).length);
      const min = Math.min(...counts), route = ROUTES[counts.indexOf(min)];
      const off = min * 0.8;
      me = {
        pid: rid8(), token: rid8(), name, avatar: AVATARS.includes(body.avatar) ? body.avatar : AVATARS[0], color: COLORS.includes(body.color) ? body.color : COLORS[0],
        route: route.id, x: route.spawn[0] + (min % 2 ? off : -off) * 0.5, y: route.spawn[1], dir: 'down', moving: false,
        solved: [], assigned: {}, helps: [], sugg: [], chat: [], finale: false,
        photo: validPhoto(body.photo),
      };
      push(); sharePhoto();
      return { pid: me.pid, token: me.token };
    }

    if (!me) { const st = ls.get('fa:' + c); if (st && st.pid === body?.pid) me = st; }
    if (!me || me.pid !== body?.pid) err('Ukendt spiller – deltag igen.');
    if (me.spec && !['chat', 'suggest', 'adminFinale', 'admin'].includes(action)) err('Du ser med som admin og kan ikke spille med');

    const post = String(body.post || '');
    switch (action) {
      case 'move':
        me.x = +body.x; me.y = +body.y; me.dir = body.dir; me.moving = !!body.moving; push();
        return { ok: true };
      case 'post': {
        if (!POSTS[post]) err('Ukendt post');
        if (me.solved.includes(post)) return { solved: true, post };
        if (POSTS[post].final) {
          const players = allPlayers();
          if (players.length > 1) { // holdregel
            const got = new Set(players.flatMap((p) => p.solved.filter((k) => POSTS[k].kind === 'station')));
            const missing = STATION_IDS.filter((k) => !got.has(k));
            if (missing.length) return { locked: true, team: true, post, missing, have: got.size, total: STATION_IDS.length };
          } else if (stamps() < STAMPS_REQUIRED) return { locked: true, post, need: STAMPS_REQUIRED - stamps(), stamps: stamps() };
        }
        const a = assign(post);
        me.cur = { p: post, at: Date.now() }; push();
        return qOut(post, QS[post][a.qi], a);
      }
      case 'hint': {
        const a = me.assigned[post]; if (!a) err('Intet spørgsmål');
        const q = QS[post][a.qi]; a.hintsUsed = Math.min((q.hints || []).length, a.hintsUsed + 1); push();
        return qOut(post, q, a);
      }
      case 'answer': {
        const a = me.assigned[post]; if (!a) err('Intet spørgsmål');
        if (Date.now() - a.lastAnswer < ANSWER_COOLDOWN_MS) err('Vent lige et øjeblik…');
        a.lastAnswer = Date.now();
        const q = QS[post][a.qi];
        const ok = q.type === 'choice' ? Number(body.answer) === q.answer : (q.answers || []).some((x) => norm(x) === norm(body.answer));
        if (ok) { markSolved(post, ansText(q, body.answer)); return { correct: true, stamps: stamps() }; }
        a.wrong++; push();
        return { correct: false, ...qOut(post, q, a) };
      }
      case 'admin': {
        const key = String(FEST.adminKey || '').trim();
        me.adminTries = (me.adminTries || 0) + 1;
        if (key.length < 6 || me.adminTries > 10 || String(body.key || '') !== key) err('Forkert admin-nøgle');
        me.admin = true; push();
        return { admin: true };
      }
      case 'adminSkip': {
        if (!me.admin) err('Kun for admin');
        if (!POSTS[post]) err('Ukendt post');
        markSolved(post, '(sprunget over af admin)');
        return { correct: true, skipped: true };
      }
      case 'adminGoto': {
        if (!me.admin) err('Kun for admin');
        const ids = Object.keys(POSTS).filter((k) => POSTS[k].route === me.route);
        let pos = { x: 24.5, y: 18.5 };
        if (body.to === 'stage') {
          const missing = Math.max(0, STAMPS_REQUIRED - stamps());
          ids.push(...Object.keys(POSTS).filter((k) => POSTS[k].kind === 'station' && !me.solved.includes(k)).slice(0, missing), 'finale');
          pos = { x: STAGE.x + STAGE.w / 2 - 0.5, y: STAGE.crowd.y + 3.5 };
        }
        for (const id of ids) if (!me.solved.includes(id)) me.solved.push(id);
        for (const h of me.helps) if (ids.includes(h.post) && !h.done) { h.done = true; h.ans = '(sprunget over)'; }
        me.x = pos.x; me.y = pos.y; push();
        return { x: pos.x, y: pos.y, solved: [...me.solved] };
      }
      case 'adminFinale': {
        if (!me.admin) err('Kun for admin');
        me.forceFinale = true; push();
        return { ok: true };
      }
      case 'skip': {
        const a = me.assigned[post]; if (!a) err('Intet spørgsmål');
        const q = QS[post][a.qi]; if (!canSkip(q, a)) err('Prøv lidt mere først 🙂');
        markSolved(post, ansText(q, q.type === 'choice' ? q.answer : q.answers[0]));
        return { correct: true, skipped: true };
      }
      case 'help': {
        const a = me.assigned[post]; if (!a) err('Intet spørgsmål');
        const q = QS[post][a.qi]; if (!canAsk(q, a)) err('Brug dine hints først');
        let h = me.helps.find((x) => x.post === post && !x.done);
        if (!h) { h = { rid: rid8(), post, qi: a.qi, done: false, at: Date.now() }; me.helps.push(h); push(); }
        return { rid: h.rid };
      }
      case 'suggest': {
        const h = snapshot().helps.get(String(body.rid));
        if (!h || h.done) err('Spørgsmålet er allerede løst');
        let text = String(body.text || '').trim().slice(0, 140);
        if (body.option !== undefined && h.options) text = h.options[Number(body.option)] ?? text;
        if (!text) err('Tom besked');
        me.sugg.push({ r: h.rid, t: text, at: Date.now() }); me.sugg = me.sugg.slice(-8); push();
        return { ok: true };
      }
      case 'emote': {
        const e = String(body.e || '');
        if (!EMOTES.includes(e)) err('Ukendt reaktion');
        me.em = { e, t: Date.now() }; push();
        return { ok: true };
      }
      case 'sleep': {
        const w = body?.where;
        if (!w) me.sleep = null;
        else if (w === 'tent' || w === 'house') me.sleep = [w, +(+body.x || 0).toFixed(2), +(+body.y || 0).toFixed(2)];
        else err('Ukendt sted');
        push();
        return { ok: true };
      }
      case 'chat': {
        const text = String(body.text || '').trim().slice(0, 200); if (!text) err('Tom besked');
        me.chat.push({ t: text, at: Date.now() }); me.chat = me.chat.slice(-6); push();
        return { ok: true };
      }
    }
    err('Ukendt handling');
  }
  const creating = new Set();

  // ---------- EventSource-erstatning ----------
  class FakeEventSource {
    constructor(url) {
      this.readyState = 1; this.handlers = {};
      const u = new URL(url, 'http://x');
      const c = u.pathname.split('/')[3];
      listeners.add(this);
      setTimeout(async () => {
        await joinRoom(c);
        code = c;
        if (!me) { const st = ls.get('fa:' + c); if (st && st.pid === u.searchParams.get('pid')) me = st; }
        if (!me) { this.onerror?.(); return; }
        push();
        const s = snapshot();
        prev = s;
        this._emit('init', {
          me: me.pid, spectator: !!me.spec, watch: me.spec ? watchView(s.players) : undefined, config: { maxPlayers: MAX_PLAYERS, stampsRequired: STAMPS_REQUIRED, ...publicMedia() },
          players: s.players.map(({ _pr, ...p }) => p), poster: s.poster, chat: s.chat,
          help: [...s.helps.values()].filter((h) => !h.done),
          finale: me.finale ? { poster: s.poster, teaser: FEST.headlinerTeaser, message: FEST.finaleMessage, players: [] } : null,
          photos: Object.fromEntries([...photos, ...(me.photo ? [[me.pid, me.photo]] : [])]),
        });
        sharePhoto();
        if (!room) this._emit('toast', { text: 'Solo-tilstand: kunne ikke forbinde til medspillere – du kan stadig spille alene' });
      }, 0);
      // hold online-status frisk
      this._iv = setInterval(() => onChange(), 3000);
    }
    addEventListener(t, fn) { (this.handlers[t] ||= []).push(fn); }
    _emit(t, data) { for (const fn of this.handlers[t] || []) { try { fn({ data: JSON.stringify(data) }); } catch (e) { console.error(e); } } }
    close() { listeners.delete(this); clearInterval(this._iv); this.readyState = 2; }
  }
  FakeEventSource.CLOSED = 2;

  // Forbindelsesstatus til visning: { state: 'solo'|'connecting'|'connected', role?, error?, others }
  function status() {
    if (!roomApi) return { state: 'solo', others: 0 };
    if (!room) return { state: 'connecting', others: 0 };
    if (typeof room.status === 'function') return { ...room.status(), others: peersPresence().length };
    return { state: room.connected?.() ? 'connected' : 'connecting', others: peersPresence().length };
  }

  return { api, FakeEventSource, status, hasRoom: async () => !!(await roomP) };
})();
