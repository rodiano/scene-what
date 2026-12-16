// ====================================================================
// Ægte 3D-visning af festivalen med Babylon.js (prøveversion).
// Slås til med ?3d=1 (og fra igen med ?3d=0) eller i hold-vinduet.
//
// Filen TEGNER kun. Al spillogik, multiplayer, spørgsmål osv. ligger stadig i game.js,
// som giver os tilstanden gennem "hooks". Kortet bygges ud fra world.js:
// ét felt = én enhed. Felt (x, y) ligger i 3D på (x, 0, -y), så nord er "ind i skærmen".
// ====================================================================
(function () {
  'use strict';
  const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  function create(o) {
    const B = o.BABYLON, h = o.hooks, Wd = o.world;
    const { MAP, W, H, POSTS, LEGEND, STAGE, VILLAGE } = Wd;
    const tileAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 'T' : MAP[y][x]);
    const V3 = (x, y, z) => new B.Vector3(x, y, z);
    const P = (tx, ty, hgt = 0) => V3(tx, hgt, -ty); // fra feltkoordinater til 3D

    // ---------- motor og scene ----------
    const engine = new B.Engine(o.canvas, true, { preserveDrawingBuffer: false, stencil: true, antialias: true, powerPreference: 'high-performance' }, false);
    const dprCap = matchMedia('(pointer: coarse)').matches ? 1.6 : 2;
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, dprCap));
    const scene = new B.Scene(engine);
    scene.clearColor = new B.Color4(0.56, 0.78, 0.95, 1);
    scene.ambientColor = new B.Color3(0.35, 0.35, 0.4);
    scene.fogMode = B.Scene.FOGMODE_EXP2;
    scene.fogDensity = 0.012;
    scene.skipPointerMovePicking = true;
    scene.autoClear = true;

    const camera = new B.FreeCamera('cam', V3(25, 12, -30), scene);
    camera.minZ = 0.3; camera.maxZ = 160; camera.fov = 0.78;
    camera.inputs.clear();

    const hemi = new B.HemisphericLight('hemi', V3(0.2, 1, -0.3), scene);
    hemi.intensity = 0.95; hemi.groundColor = new B.Color3(0.35, 0.32, 0.42);
    const sun = new B.DirectionalLight('sun', V3(-0.45, -1, 0.55), scene);
    sun.intensity = 0.55;
    const lantern = new B.PointLight('lantern', V3(0, 2, 0), scene);
    lantern.diffuse = new B.Color3(1, 0.82, 0.55); lantern.specular = new B.Color3(0.2, 0.15, 0.1);
    lantern.range = 9; lantern.intensity = 0;
    const glow = new B.GlowLayer('glow', scene, { mainTextureFixedSize: 512, blurKernelSize: 32 });
    glow.intensity = 0;

    // ---------- materialer ----------
    const mats = new Map();
    function mat(hex, opt = {}) {
      const key = hex + JSON.stringify(opt);
      if (mats.has(key)) return mats.get(key);
      const m = new B.StandardMaterial('m' + mats.size, scene);
      m.diffuseColor = B.Color3.FromHexString(hex);
      m.specularColor = new B.Color3(0.08, 0.08, 0.08);
      if (opt.emissive) m.emissiveColor = B.Color3.FromHexString(opt.emissive);
      if (opt.alpha !== undefined) m.alpha = opt.alpha;
      if (opt.unlit) { m.disableLighting = true; m.emissiveColor = B.Color3.FromHexString(hex); }
      if (opt.noFog) m.fogEnabled = false;
      mats.set(key, m);
      return m;
    }
    // Tekstur tegnet med 2D-canvas (emojis, skilte, navneskilte)
    function canvasTex(w, h2, draw, name = 'ct') {
      const t = new B.DynamicTexture(name, { width: w, height: h2 }, scene, true);
      t.hasAlpha = true;
      const c = t.getContext();
      c.clearRect(0, 0, w, h2);
      draw(c, w, h2);
      t.update(true);
      return t;
    }
    function texMat(tex, { unlit = true, alpha = true, noFog = false } = {}) {
      const m = new B.StandardMaterial('tm', scene);
      m.diffuseTexture = tex;
      if (alpha) { m.useAlphaFromDiffuseTexture = true; m.diffuseTexture.hasAlpha = true; }
      m.specularColor = new B.Color3(0, 0, 0);
      if (unlit) { m.disableLighting = true; m.emissiveTexture = tex; }
      m.backFaceCulling = false;
      if (noFog) m.fogEnabled = false;
      return m;
    }
    const emojiTexCache = new Map();
    function emojiTex(e, bubble = false) {
      const key = e + (bubble ? '|b' : '');
      if (emojiTexCache.has(key)) return emojiTexCache.get(key);
      const t = canvasTex(128, 128, (c) => {
        if (bubble) {
          c.fillStyle = '#fff'; c.strokeStyle = '#23183f'; c.lineWidth = 6;
          c.beginPath(); c.arc(64, 58, 48, 0, 7); c.fill(); c.stroke();
          c.beginPath(); c.moveTo(48, 100); c.lineTo(64, 124); c.lineTo(80, 100); c.closePath(); c.fill();
          c.beginPath(); c.moveTo(48, 101); c.lineTo(64, 124); c.lineTo(80, 101); c.stroke();
          c.fillStyle = '#fff'; c.fillRect(46, 92, 36, 10);
        }
        c.font = `${bubble ? 58 : 92}px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#000';
        c.fillText(e, 64, bubble ? 62 : 70);
      }, 'e:' + e);
      const m = texMat(t);
      emojiTexCache.set(key, m);
      return m;
    }
    function billboard(name, size, material, parent, mode = B.Mesh.BILLBOARDMODE_ALL) {
      const p = B.MeshBuilder.CreatePlane(name, { size }, scene);
      p.material = material; p.billboardMode = mode; p.isPickable = false;
      if (parent) p.parent = parent;
      return p;
    }

    // ---------- jorden: én flade med et malet kort ----------
    const TEX = 2048, sx = TEX / W, sy = TEX / H;
    const hash = (x, y) => { let q = (x * 374761393 + y * 668265263) ^ 0x5bf03635; q = (q ^ (q >>> 13)) * 1274126177; return ((q ^ (q >>> 16)) >>> 0) / 4294967296; };
    const ground = B.MeshBuilder.CreateGround('ground', { width: W, height: H }, scene);
    ground.position = V3(W / 2, 0, -H / 2);
    ground.isPickable = false;
    const groundTex = new B.DynamicTexture('groundTex', { width: TEX, height: TEX }, scene, true);
    groundTex.anisotropicFilteringLevel = 8;
    const groundMat = new B.StandardMaterial('groundMat', scene);
    groundMat.diffuseTexture = groundTex;
    groundMat.specularColor = new B.Color3(0, 0, 0);
    ground.material = groundMat;
    // fliser rundt om kortet (så kanten ikke svæver i luften)
    const outer = B.MeshBuilder.CreateGround('outer', { width: W + 80, height: H + 80 }, scene);
    outer.position = V3(W / 2, -0.02, -H / 2); outer.material = mat('#2f6b2a'); outer.isPickable = false;

    const GRASS = ['#5da545', '#62ab4a', '#58a042'];
    function groundColor(c, x, y, t) {
      if ((c === ',' || c === 'v') && h.villageHidden(x, y, t)) c = '.';
      else if (c === 'v') c = ',';
      if (c === ',' || (LEGEND[c] && POSTS[LEGEND[c]].kind === 'gate')) return hash(x, y) > 0.7 ? '#d6bd8d' : '#dcc394';
      if (c === '=') return '#55575e';
      if (c === ':') return (x + y) % 2 ? '#7a5c48' : '#836350';
      if (c === '~') return '#3d8fd1';
      if (c === 'S') return '#3a3346';
      return GRASS[Math.floor(hash(x, y) * 3)];
    }
    function paintGround(t) {
      const c = groundTex.getContext(), ex = h.explored(), stageOpen = h.stageOpen();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const ch = MAP[y][x];
        const hiddenStage = !stageOpen && x >= STAGE.x && x < STAGE.x + STAGE.w && y >= STAGE.y && y < STAGE.y + STAGE.h;
        c.fillStyle = groundColor(ch, x, y, t);
        c.fillRect(Math.floor(x * sx), Math.floor(y * sy), Math.ceil(sx) + 1, Math.ceil(sy) + 1);
        if (ch === '=') { // midterstribe mellem vognbanerne (samme regel som i 2D)
          const r = (dx, dy) => tileAt(x + dx, y + dy) === '=', hRun = r(-1, 0) && r(1, 0), vRun = r(0, -1) && r(0, 1);
          c.fillStyle = '#e8e2c8';
          if (hRun && !vRun && !r(0, 1) && x % 2 === 0) c.fillRect(x * sx + sx * 0.15, y * sy + (r(0, -1) ? -sy * 0.035 : sy * 0.46), sx * 0.6, sy * 0.07);
          if (vRun && !hRun && !r(1, 0) && y % 2 === 0) c.fillRect(x * sx + (r(-1, 0) ? -sx * 0.035 : sx * 0.46), y * sy + sy * 0.15, sx * 0.07, sy * 0.6);
        }
        if (ch === '.' && hash(x + 99, y) > 0.95) { c.fillStyle = ['#fff', '#ffd23f', '#ff6fa3'][Math.floor(hash(x, y + 7) * 3)]; c.beginPath(); c.arc(x * sx + sx / 2, y * sy + sy / 2, sx * 0.09, 0, 7); c.fill(); }
        if (ch === '.' && hash(y, x) > 0.8) { c.fillStyle = '#4c8f38'; c.fillRect(x * sx + sx * (0.2 + hash(x, x) * 0.5), y * sy + sy * (0.3 + hash(y, y) * 0.4), sx * 0.07, sy * 0.16); }
        if (!ex[y * W + x] && !hiddenStage) { c.fillStyle = '#10131c'; c.fillRect(Math.floor(x * sx) - 1, Math.floor(y * sy) - 1, Math.ceil(sx) + 2, Math.ceil(sy) + 2); }
      }
      groundTex.update(true);
    }

    // ---------- genstande på kortet ----------
    // Hver genstand hører til et felt, så den kan skjules, indtil feltet er udforsket
    const byTile = new Map(); // felt-indeks -> meshes
    const addTo = (x, y, m) => { const k = y * W + x; if (!byTile.has(k)) byTile.set(k, []); byTile.get(k).push(m); m.isPickable = false; return m; };
    const freeze = (m) => { m.freezeWorldMatrix(); return m; };

    // skabeloner (instanser er billige)
    const trunkT = B.MeshBuilder.CreateCylinder('trunkT', { height: 0.6, diameterTop: 0.14, diameterBottom: 0.2, tessellation: 7 }, scene);
    trunkT.material = mat('#6b4a2b'); trunkT.isVisible = false;
    const crownT = ['#3f8f3a', '#4a9e43', '#357f33'].map((col, i) => { const s = B.MeshBuilder.CreateSphere('crownT' + i, { diameter: 1, segments: 7 }, scene); s.material = mat(col); s.isVisible = false; return s; });
    const postT = B.MeshBuilder.CreateBox('postT', { width: 0.09, depth: 0.09, height: 0.75 }, scene); postT.material = mat('#5a5f6b'); postT.isVisible = false;
    const railXT = B.MeshBuilder.CreateBox('railXT', { width: 1.02, depth: 0.05, height: 0.06 }, scene); railXT.material = mat('#9aa0ad'); railXT.isVisible = false;
    const railZT = B.MeshBuilder.CreateBox('railZT', { width: 0.05, depth: 1.02, height: 0.06 }, scene); railZT.material = mat('#9aa0ad'); railZT.isVisible = false;
    const tentT = ['#ff9f1c', '#2ec4b6', '#e71d36', '#7b2ff7'].map((col, i) => { const s = B.MeshBuilder.CreateCylinder('tentT' + i, { height: 0.75, diameterTop: 0, diameterBottom: 1.05, tessellation: 4 }, scene); s.material = mat(col); s.isVisible = false; return s; });
    const inst = (tpl, name) => { const i = tpl.createInstance(name); i.isPickable = false; return i; };

    // grupper sammenhængende felter af samme tegn (boder, huse, scene)
    function groups(ch) {
      const seen = new Set(), out = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (MAP[y][x] !== ch || seen.has(y * W + x)) continue;
        let w = 1, hh = 1;
        while (tileAt(x + w, y) === ch) w++;
        while (tileAt(x, y + hh) === ch) hh++;
        for (let yy = y; yy < y + hh; yy++) for (let xx = x; xx < x + w; xx++) if (tileAt(xx, yy) === ch) seen.add(yy * W + xx);
        out.push({ x, y, w, h: hh });
      }
      return out;
    }
    const prism = (name, w, d, hgt, col) => { // tag: trekantet prisme langs x
      const r = B.MeshBuilder.CreateCylinder(name, { height: w, diameter: 1, tessellation: 3 }, scene);
      r.rotation.z = Math.PI / 2; r.rotation.y = 0; r.scaling = V3(1, 1, 1);
      r.bakeCurrentTransformIntoVertices();
      r.scaling = V3(1, hgt * 1.4, d * 1.15);
      r.material = mat(col);
      return r;
    };

    function stripeTex(a, b) {
      return canvasTex(64, 64, (c) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? b : a; c.fillRect(i * 8, 0, 8, 64); } }, 'stripe');
    }
    const boothCols = [['#ff4f6d', '#fff3e0'], ['#2ec4b6', '#f1fffd'], ['#ffb627', '#fffaf0'], ['#7b2ff7', '#f6f0ff']];
    const boothMats = boothCols.map(([a, b]) => { const m = texMat(stripeTex(a, b), { unlit: false, alpha: false }); return m; });

    const W2 = (x) => x + 0.5;
    // træer, hegn, telte, biler, cykler
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = MAP[y][x], cx = x + 0.5, cz = -(y + 0.5), r = hash(x, y);
      if (ch === 'T') {
        const tr = inst(trunkT, 'tr'); tr.position = V3(cx + (r - 0.5) * 0.2, 0.3, cz); freeze(addTo(x, y, tr));
        const s = 0.85 + r * 0.45;
        const cr = inst(crownT[Math.floor(r * 3)], 'cr'); cr.position = V3(cx + (r - 0.5) * 0.2, 0.62 + s * 0.42, cz); cr.scaling = V3(s, s * 1.05, s); freeze(addTo(x, y, cr));
        if (r > 0.55) { const c2 = inst(crownT[(Math.floor(r * 7)) % 3], 'cr2'); c2.position = V3(cx + 0.18, 0.9 + s * 0.5, cz + 0.1); c2.scaling = V3(s * 0.6, s * 0.6, s * 0.6); freeze(addTo(x, y, c2)); }
      } else if (ch === '#') {
        const horiz = tileAt(x - 1, y) === '#' || tileAt(x + 1, y) === '#' || /[0-9]/.test(tileAt(x - 1, y) + tileAt(x + 1, y));
        const p1 = inst(postT, 'p'); p1.position = V3(cx, 0.375, cz); freeze(addTo(x, y, p1));
        for (const hy of [0.32, 0.6]) { const rl = inst(horiz ? railXT : railZT, 'rl'); rl.position = V3(cx, hy, cz); freeze(addTo(x, y, rl)); }
      } else if (ch === 'X') {
        const tn = inst(tentT[Math.floor(r * 4)], 'tent'); tn.position = V3(cx, 0.375, cz); tn.rotation.y = Math.PI / 4 + (r - 0.5) * 0.4; freeze(addTo(x, y, tn));
      } else if (ch === 'K') {
        const col = ['#e63946', '#457b9d', '#f4a261', '#2a9d8f', '#e9e9e9'][Math.floor(r * 5)];
        const body = B.MeshBuilder.CreateBox('car', { width: 0.62, depth: 0.95, height: 0.3 }, scene); body.material = mat(col); body.position = V3(cx, 0.22, cz); freeze(addTo(x, y, body));
        const cab = B.MeshBuilder.CreateBox('cab', { width: 0.52, depth: 0.5, height: 0.24 }, scene); cab.material = mat('#cfe7ff'); cab.position = V3(cx, 0.48, cz + 0.05); freeze(addTo(x, y, cab));
      } else if (ch === 'R') {
        const b = billboard('bike', 0.75, emojiTex('🚲'), null, B.Mesh.BILLBOARDMODE_Y); b.position = V3(cx, 0.36, cz); addTo(x, y, b);
      }
    }
    // boder
    for (const g of groups('B')) {
      const cx = g.x + g.w / 2, cz = -(g.y + g.h / 2), k = Math.floor(hash(g.x, g.y) * boothMats.length);
      const body = B.MeshBuilder.CreateBox('booth', { width: g.w - 0.15, depth: g.h - 0.15, height: 0.9 }, scene);
      body.material = mat('#f4ead8'); body.position = V3(cx, 0.45, cz); freeze(body);
      const roof = B.MeshBuilder.CreateBox('broof', { width: g.w + 0.1, depth: g.h + 0.1, height: 0.18 }, scene);
      roof.material = boothMats[k]; roof.position = V3(cx, 1.0, cz); freeze(roof);
      for (let yy = g.y; yy < g.y + g.h; yy++) for (let xx = g.x; xx < g.x + g.w; xx++) { addTo(xx, yy, body); addTo(xx, yy, roof); }
    }
    // huse i feriebyen (h) og sommerhuset (O)
    const windows = [];
    for (const [ch, wall, roofCol] of [['h', '#f3efe6', '#c0504d'], ['O', '#fff6e0', '#3d6fb6']]) for (const g of groups(ch)) {
      const cx = g.x + g.w / 2, cz = -(g.y + g.h / 2);
      const body = B.MeshBuilder.CreateBox('house', { width: g.w - 0.1, depth: g.h - 0.1, height: 1.1 }, scene);
      body.material = mat(wall); body.position = V3(cx, 0.55, cz); freeze(body);
      const roof = prism('roof', g.w + 0.15, g.h, 0.55, roofCol); roof.position = V3(cx, 1.38, cz); freeze(roof);
      const parts = [body, roof];
      for (let i = 0; i < Math.max(1, g.w - 1); i++) {
        const wdw = B.MeshBuilder.CreatePlane('win', { width: 0.28, height: 0.26 }, scene);
        wdw.material = mat('#ffd98a', { emissive: '#000000' });
        wdw.position = V3(g.x + 0.65 + i * ((g.w - 1.3) / Math.max(1, g.w - 2)), 0.68, -(g.y + g.h) + 0.04);
        wdw.rotation.y = Math.PI; freeze(wdw); windows.push(wdw); parts.push(wdw);
      }
      for (let yy = g.y; yy < g.y + g.h; yy++) for (let xx = g.x; xx < g.x + g.w; xx++) for (const m of parts) addTo(xx, yy, m);
    }
    const winMat = mat('#ffd98a', { emissive: '#000000' });

    // hovedscenen: platform, bagvæg med LED-skærm, tag og højttalertårne
    const stageParts = [];
    for (const g of groups('S')) {
      const cx = g.x + g.w / 2, cz = -(g.y + g.h / 2);
      if (g.w <= 2) { // højttalertårn
        const t = B.MeshBuilder.CreateBox('tower', { width: g.w - 0.2, depth: g.h - 0.4, height: 3.2 }, scene);
        t.material = mat('#24222c'); t.position = V3(cx, 1.6, cz); freeze(t); stageParts.push(t);
        for (let i = 0; i < 3; i++) { const sp = B.MeshBuilder.CreateCylinder('spk', { diameter: 0.5, height: 0.05 }, scene); sp.rotation.x = Math.PI / 2; sp.material = mat('#111'); sp.position = V3(cx, 0.6 + i * 0.9, -(g.y + g.h) + 0.18); freeze(sp); stageParts.push(sp); }
        continue;
      }
      const deck = B.MeshBuilder.CreateBox('deck', { width: g.w, depth: g.h, height: 0.55 }, scene);
      deck.material = mat('#2d2a36'); deck.position = V3(cx, 0.275, cz); freeze(deck); stageParts.push(deck);
      const back = B.MeshBuilder.CreateBox('back', { width: g.w, depth: 0.25, height: 3.6 }, scene);
      back.material = mat('#18161f'); back.position = V3(cx, 1.8, -g.y - 0.1); freeze(back); stageParts.push(back);
      const roof = B.MeshBuilder.CreateBox('sroof', { width: g.w + 0.6, depth: g.h + 0.6, height: 0.25 }, scene);
      roof.material = mat('#3b3d49'); roof.position = V3(cx, 3.75, cz); freeze(roof); stageParts.push(roof);
      for (const px of [g.x + 0.15, g.x + g.w - 0.15]) for (const pz of [-g.y - 0.15, -(g.y + g.h) + 0.15]) {
        const pole = B.MeshBuilder.CreateBox('pole', { width: 0.14, depth: 0.14, height: 3.7 }, scene); pole.material = mat('#5a5c68'); pole.position = V3(px, 1.85, pz); freeze(pole); stageParts.push(pole);
      }
      const led = B.MeshBuilder.CreatePlane('led', { width: g.w - 1.2, height: 2.3 }, scene);
      led.position = V3(cx, 2.0, -g.y - 0.24); led.rotation.y = Math.PI; freeze(led); stageParts.push(led);
      ledMesh = led;
      ledTex = new B.DynamicTexture('ledTex', { width: 512, height: 192 }, scene, true);
      const lm = new B.StandardMaterial('ledMat', scene); lm.diffuseTexture = ledTex; lm.emissiveTexture = ledTex; lm.disableLighting = true; lm.fogEnabled = false;
      led.material = lm;
      stageBand = { x: cx, z: cz, w: g.w, y: g.y };
    }
    var ledMesh, ledTex, stageBand;
    function paintLed(t, show) {
      if (!ledTex) return;
      const c = ledTex.getContext();
      const g = c.createLinearGradient(0, 0, 512, 192);
      const k = (t / 2000) % 1;
      if (show) { g.addColorStop(0, `hsl(${(k * 360) | 0},90%,55%)`); g.addColorStop(1, `hsl(${((k * 360 + 140) % 360) | 0},90%,45%)`); }
      else { g.addColorStop(0, '#1c1a28'); g.addColorStop(1, '#2a1f3a'); }
      c.fillStyle = g; c.fillRect(0, 0, 512, 192);
      c.fillStyle = show ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.25)';
      c.font = 'bold 54px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(show ? '♪ ♫ ♪' : '…', 256, 96);
      ledTex.update(true);
    }
    // presenningen over scenen, indtil man er kommet forbi Scenevagten
    const cover = B.MeshBuilder.CreateBox('cover', { width: STAGE.w, depth: STAGE.h, height: 2.4 }, scene);
    cover.position = V3(STAGE.x + STAGE.w / 2, 1.2, -(STAGE.y + STAGE.h / 2));
    cover.material = mat('#1d2b4a'); cover.isPickable = false;
    const coverTop = B.MeshBuilder.CreatePlane('coverTop', { width: STAGE.w - 1, height: STAGE.h - 1 }, scene);
    coverTop.rotation.x = Math.PI / 2; coverTop.position = V3(STAGE.x + STAGE.w / 2, 2.42, -(STAGE.y + STAGE.h / 2));
    coverTop.material = texMat(canvasTex(1024, 420, (c, w, hh) => {
      c.fillStyle = '#1d2b4a'; c.fillRect(0, 0, w, hh);
      c.strokeStyle = 'rgba(255,255,255,.05)'; c.lineWidth = 40;
      for (let i = -hh; i < w; i += 110) { c.beginPath(); c.moveTo(i, hh); c.lineTo(i + hh, 0); c.stroke(); }
      c.fillStyle = 'rgba(255,255,255,.9)'; c.font = 'bold 64px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText('🚧  ADGANG KUN MED STEMPLER  🚧', w / 2, hh / 2 - 30);
      c.font = '40px system-ui, sans-serif'; c.fillStyle = 'rgba(255,255,255,.6)'; c.fillText('Hvad mon der gemmer sig bag hegnet…? 🎶', w / 2, hh / 2 + 50);
    }), { alpha: false });

    // ---------- poster: bomme og stande ----------
    const gates = []; // { post, pivot, axis, sign, bubble }
    const stations = []; // { post, bubble, mark }
    const barMat = texMat(canvasTex(128, 16, (c) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#e63946'; c.fillRect(i * 16, 0, 16, 16); } }), { unlit: false, alpha: false });
    for (const [ch, post] of Object.entries(LEGEND)) {
      const tiles = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (MAP[y][x] === ch) tiles.push([x, y]);
      if (!tiles.length) continue;
      const kind = POSTS[post].kind;
      if (kind === 'station') {
        const [x, y] = tiles[0], cx = x + 0.5, cz = -(y + 0.5);
        const counter = B.MeshBuilder.CreateBox('counter', { width: 0.9, depth: 0.6, height: 0.6 }, scene); counter.material = mat('#8a5a35'); counter.position = V3(cx, 0.3, cz);
        const top = B.MeshBuilder.CreateBox('ctop', { width: 1.0, depth: 0.7, height: 0.07 }, scene); top.material = mat('#b37a46'); top.position = V3(cx, 0.63, cz);
        const sign = billboard('ssign', 0.75, emojiTex(POSTS[post].emoji), null, B.Mesh.BILLBOARDMODE_Y); sign.position = V3(cx, 1.05, cz);
        const bubble = billboard('sbub', 0.55, emojiTex('❓', true)); bubble.position = V3(cx, 1.65, cz);
        const mark = billboard('smark', 0.45, emojiTex('✅')); mark.position = V3(cx + 0.35, 1.45, cz); mark.isVisible = false;
        for (const m of [counter, top, sign, bubble, mark]) addTo(x, y, m);
        stations.push({ post, bubble, mark, x, y });
        continue;
      }
      // bom: to felter brede; armen ligger på tværs af stien
      const xs = tiles.map((t) => t[0]), ys = tiles.map((t) => t[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const alongX = maxX > minX || (minY === maxY && (tileAt(minX - 1, minY) === '#' || tileAt(maxX + 1, minY) === '#'));
      const len = alongX ? maxX - minX + 1 : maxY - minY + 1;
      const pivot = new B.TransformNode('gp', scene);
      const startX = alongX ? minX : minX + 0.5, startZ = alongX ? -(minY + 0.5) : -minY;
      pivot.position = V3(startX + (alongX ? 0.08 : 0), 0.62, startZ - (alongX ? 0 : 0.08));
      const arm = B.MeshBuilder.CreateBox('arm', alongX ? { width: len - 0.15, depth: 0.08, height: 0.09 } : { width: 0.08, depth: len - 0.15, height: 0.09 }, scene);
      arm.material = barMat; arm.parent = pivot; arm.position = alongX ? V3((len - 0.15) / 2, 0, 0) : V3(0, 0, -(len - 0.15) / 2);
      const post1 = B.MeshBuilder.CreateBox('gpost', { width: 0.14, depth: 0.14, height: 0.75 }, scene); post1.material = mat('#f2c14e'); post1.position = V3(pivot.position.x, 0.37, pivot.position.z);
      const sign = billboard('gsign', 0.55, emojiTex(POSTS[post].emoji), null, B.Mesh.BILLBOARDMODE_Y);
      sign.position = V3(pivot.position.x + (alongX ? -0.25 : 0.25), 1.0, pivot.position.z);
      const bubble = billboard('gbub', 0.5, emojiTex('❓', true));
      bubble.position = V3(minX + (maxX - minX + 1) / 2, 1.25, -(minY + (maxY - minY + 1) / 2));
      for (const [x, y] of tiles) for (const m of [arm, post1, sign, bubble]) addTo(x, y, m);
      gates.push({ post, pivot, arm, alongX, bubble, open: 0 });
    }

    // sjove steder: skiltet ved campingpladsen, lågen til feriebyen og sommerhusets dør
    let tentSign = null, villageHedges = [], door = null;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = MAP[y][x], cx = x + 0.5, cz = -(y + 0.5);
      if (ch === 'p') {
        const pole = B.MeshBuilder.CreateBox('spole', { width: 0.1, depth: 0.1, height: 0.9 }, scene); pole.material = mat('#6b4a2b'); pole.position = V3(cx, 0.45, cz);
        const board = billboard('sboard', 0.7, emojiTex('🏕️'), null, B.Mesh.BILLBOARDMODE_Y); board.position = V3(cx, 1.0, cz);
        const bubble = billboard('sbubble', 0.5, emojiTex('🌙', true)); bubble.position = V3(cx, 1.6, cz);
        for (const m of [pole, board, bubble]) addTo(x, y, m);
        tentSign = { bubble, x: cx, y: y + 0.5, cur: '🌙' };
      } else if (ch === 'v') {
        const hedge = B.MeshBuilder.CreateBox('hedge', { width: 0.95, depth: 0.95, height: 0.9 }, scene); hedge.material = mat('#3f8f3a'); hedge.position = V3(cx, 0.45, cz);
        addTo(x, y, hedge); villageHedges.push({ m: hedge, x });
      } else if (ch === 'o') {
        const d = B.MeshBuilder.CreateBox('door', { width: 0.45, depth: 0.08, height: 0.75 }, scene); d.material = mat('#7a4a2a'); d.position = V3(cx, 0.38, -y + 0.04);
        const mat2 = B.MeshBuilder.CreateBox('mat', { width: 0.6, depth: 0.25, height: 0.02 }, scene); mat2.material = mat('#b5552b'); mat2.position = V3(cx, 0.01, cz + 0.25);
        const bubble = billboard('dbub', 0.5, emojiTex('🛏️', true)); bubble.position = V3(cx, 1.2, cz);
        for (const m of [d, mat2, bubble]) addTo(x, y, m);
        door = { bubble, cur: '🛏️' };
      }
    }

    // lyskæder over pladserne (tænder om aftenen)
    const bulbs = [];
    const bulbMat = mat('#fff1c1', { emissive: '#000000' });
    const bulbT = B.MeshBuilder.CreateSphere('bulbT', { diameter: 0.09, segments: 4 }, scene); bulbT.material = bulbMat; bulbT.isVisible = false;
    const flagCols = ['#ff4f6d', '#ffd166', '#06d6a0', '#118ab2', '#f78c6b', '#c77dff'];
    for (const [ax, ay, bx, by] of o.bunting || []) {
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(4, Math.floor(len * 2.2));
      for (let i = 0; i <= n; i++) {
        const k = i / n, x = ax + (bx - ax) * k, y = ay + (by - ay) * k, sag = Math.sin(k * Math.PI) * Math.min(0.6, len * 0.05);
        const b = inst(bulbT, 'bulb'); b.position = V3(x, 2.1 - sag, -y); freeze(b);
        addTo(Math.floor(x), Math.floor(y), b); bulbs.push(b);
        if (i % 2 && i < n) {
          const f = B.MeshBuilder.CreateDisc('flag', { radius: 0.12, tessellation: 3 }, scene);
          f.material = mat(flagCols[i % flagCols.length]); f.material.backFaceCulling = false;
          f.position = V3(x, 1.97 - sag, -y); f.rotation.z = -Math.PI / 2; f.rotation.y = Math.atan2(by - ay, bx - ax);
          freeze(f); addTo(Math.floor(x), Math.floor(y), f);
        }
      }
    }

    // ---------- figurer (spillere og festivalgæster) ----------
    const shadowMat = mat('#000000', { alpha: 0.25 });
    // Hovedet er en kugle med et "jordklode-kort" som tekstur: hud hele vejen rundt, hår ovenpå og bagpå
    // og ansigtet foran (fotoet/tegningen eller et tegnet ansigt). Forsiden (+Z) ligger ved u = FACE_U;
    // canvas tegnes lodret spejlet, fordi kuglens tekstur har toppen nederst.
    const FACE_U = 0.75;
    const SKINS = ['#f6d2b8', '#eec1a0', '#e0aa85', '#c68a62', '#9a6544', '#f3cdb0'];
    const HAIRS = ['#2b1b12', '#5a3a22', '#8b5a2b', '#d9b26a', '#b8532c', '#1d1d1f', '#6b4a35'];
    const PANTS = ['#34406b', '#2f3a4a', '#4a3b2f', '#3d5a40', '#25272e', '#5b4a6e'];
    const strHash = (s) => { let x = 2166136261; for (const ch of String(s)) { x ^= ch.codePointAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
    const pick = (arr, id, salt) => arr[strHash(id + salt) % arr.length];
    // gennemsnitsfarve i et område af et billede (til hud og hår, så hovedet passer til fotoet)
    function avgColor(img, fx, fy, fw, fh) {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 8;
        const x = c.getContext('2d', { willReadFrequently: true }); const w = img.naturalWidth || img.width, hh = img.naturalHeight || img.height;
        x.drawImage(img, fx * w, fy * hh, fw * w, fh * hh, 0, 0, 8, 8);
        const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4, hx = (v) => Math.round(v / n).toString(16).padStart(2, '0');
        return '#' + hx(r) + hx(g) + hx(b);
      } catch { return null; }
    }
    function paintHead(c, W2, H2, look, photo) {
      c.fillStyle = look.skin; c.fillRect(0, 0, W2, H2);
      // hår: helt foran ved panden, længere ned i nakken
      c.fillStyle = look.hair; c.beginPath(); c.moveTo(0, 0);
      for (let i = 0; i <= 64; i++) {
        const u = i / 64, back = (1 - Math.cos(2 * Math.PI * (u - FACE_U))) / 2;
        c.lineTo(u * W2, (0.26 + 0.36 * Math.pow(back, 1.4)) * H2);
      }
      c.lineTo(W2, 0); c.closePath(); c.fill();
      const cx = FACE_U * W2, cy = 0.52 * H2;
      if (photo) {
        // fotoet/tegningen som ansigt med blød kant, så det glider over i hud og hår
        const S = Math.round(0.74 * H2), tmp = document.createElement('canvas'); tmp.width = tmp.height = S;
        const t2 = tmp.getContext('2d');
        t2.drawImage(photo, 0, 0, S, S);
        const g = t2.createRadialGradient(S / 2, S / 2, S * 0.2, S / 2, S / 2, S / 2);
        g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.62, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        t2.globalCompositeOperation = 'destination-in'; t2.fillStyle = g; t2.fillRect(0, 0, S, S);
        c.drawImage(tmp, cx - S / 2, cy - S / 2 - 0.04 * H2);
        return;
      }
      // tegnet ansigt: øjne med glimt, bryn, kinder og smil
      const U = W2 / 100, V = H2 / 100; // 1 % af teksturen
      for (const s of [-1, 1]) {
        const ex = cx + s * 4.6 * U, ey = cy - 1 * V;
        c.fillStyle = '#fff'; c.beginPath(); c.ellipse(ex, ey, 2.4 * U, 6.5 * V, 0, 0, 7); c.fill();
        c.fillStyle = '#2a1d1a'; c.beginPath(); c.ellipse(ex + s * 0.2 * U, ey + 1 * V, 1.6 * U, 4.4 * V, 0, 0, 7); c.fill();
        c.fillStyle = '#fff'; c.beginPath(); c.ellipse(ex - 0.5 * U, ey - 1.4 * V, 0.55 * U, 1.4 * V, 0, 0, 7); c.fill();
        c.strokeStyle = look.hair; c.lineWidth = 1.6 * V; c.lineCap = 'round';
        c.beginPath(); c.moveTo(ex - 2.2 * U, ey - 9.5 * V); c.quadraticCurveTo(ex, ey - 11.5 * V, ex + 2.2 * U, ey - 9.8 * V); c.stroke();
        c.fillStyle = 'rgba(255,110,120,.35)'; c.beginPath(); c.ellipse(cx + s * 7.5 * U, cy + 7 * V, 2.3 * U, 3.6 * V, 0, 0, 7); c.fill();
      }
      c.strokeStyle = '#7a2e2e'; c.lineWidth = 1.5 * V; c.lineCap = 'round';
      c.beginPath(); c.moveTo(cx - 3.5 * U, cy + 10 * V); c.quadraticCurveTo(cx, cy + 16 * V, cx + 3.5 * U, cy + 10 * V); c.stroke();
    }
    const headCache = new Map();
    // lit = påvirkes af lyset (så kuglen ser rund ud); returnerer { m, owned } – owned = skal smides væk ved skift
    function headMat(id, d, photo) {
      if (photo) {
        const look = { skin: avgColor(photo, 0.38, 0.5, 0.24, 0.18) || pick(SKINS, id, 's'), hair: avgColor(photo, 0.32, 0.1, 0.36, 0.1) || pick(HAIRS, id, 'h') };
        const tex = canvasTex(512, 256, (c, w, hh) => { c.translate(0, hh); c.scale(1, -1); paintHead(c, w, hh, look, photo); }, 'head');
        return { m: texMat(tex, { unlit: false, alpha: false }), owned: true };
      }
      const look = { skin: pick(SKINS, id, 's'), hair: pick(HAIRS, id, 'h') };
      const key = look.skin + look.hair;
      if (!headCache.has(key)) headCache.set(key, texMat(canvasTex(256, 128, (c, w, hh) => { c.translate(0, hh); c.scale(1, -1); paintHead(c, w, hh, look, null); }, 'head'), { unlit: false, alpha: false }));
      return { m: headCache.get(key), owned: false };
    }
    function tagTex(label, me) {
      const c0 = document.createElement('canvas').getContext('2d');
      c0.font = 'bold 40px system-ui, sans-serif';
      const w = Math.min(512, Math.ceil(c0.measureText(label).width) + 40);
      const t = canvasTex(512, 64, (c) => {
        const x0 = (512 - w) / 2;
        c.fillStyle = me ? 'rgba(255,79,139,.95)' : 'rgba(27,16,55,.85)';
        c.beginPath(); c.roundRect ? c.roundRect(x0, 4, w, 56, 28) : c.rect(x0, 4, w, 56); c.fill();
        c.fillStyle = '#fff'; c.font = 'bold 40px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(label, 256, 34);
      }, 'tag');
      return texMat(t, { noFog: true });
    }
    function lighten(hex, amt) {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex;
      const n = parseInt(m[1], 16), f = (c) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt));
      return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
    }
    // En lille figur: ben og arme, der svinger, en krop i spillerens farve, et rundt hoved med ansigt
    // og emojien trykt på trøjen. Figuren vender den vej, den går.
    const HIP = 0.34, SHOULDER = 0.7, HEAD_Y = 0.95, HEAD_R = 0.2;
    const DIR_YAW = { down: Math.PI, up: 0, left: -Math.PI / 2, right: Math.PI / 2 };
    function limb(name, parent, x, y, radius, len, m) {
      const piv = new B.TransformNode(name + 'P', scene); piv.parent = parent; piv.position.set(x, y, 0);
      const mesh = B.MeshBuilder.CreateCapsule(name, { radius, height: len, tessellation: 8, subdivisions: 1 }, scene);
      mesh.parent = piv; mesh.position.y = -len / 2 + radius * 0.6; mesh.isPickable = false; mesh.material = m;
      return { piv, mesh };
    }
    function makeFigure(id, isPlayer) {
      const root = new B.TransformNode('fig' + id, scene);
      const turn = new B.TransformNode('turn', scene); turn.parent = root;
      const bodyN = new B.TransformNode('bodyN', scene); bodyN.parent = turn;
      const pants = mat(pick(PANTS, id, 'p'));
      const legL = limb('legL', bodyN, -0.075, HIP, 0.06, 0.36, pants), legR = limb('legR', bodyN, 0.075, HIP, 0.06, 0.36, pants);
      const body = B.MeshBuilder.CreateCapsule('body', { radius: 0.16, height: 0.46, tessellation: 12, subdivisions: 2 }, scene);
      body.parent = bodyN; body.position.y = 0.53; body.scaling.z = 0.78; body.isPickable = false;
      const skin = mat(pick(SKINS, id, 's'));
      const armL = limb('armL', bodyN, -0.2, SHOULDER, 0.048, 0.34, skin), armR = limb('armR', bodyN, 0.2, SHOULDER, 0.048, 0.34, skin);
      const headN = new B.TransformNode('headN', scene); headN.parent = bodyN; headN.position.y = HEAD_Y;
      const head = B.MeshBuilder.CreateSphere('head', { diameter: HEAD_R * 2, segments: 14 }, scene);
      head.parent = headN; head.isPickable = false;
      let chest = null;
      if (isPlayer) { // emojien på trøjen (vender fremad)
        chest = B.MeshBuilder.CreatePlane('chest', { size: 0.15 }, scene);
        chest.parent = bodyN; chest.position.set(0, 0.57, 0.128); chest.rotation.y = Math.PI; chest.isPickable = false;
      }
      const shadow = B.MeshBuilder.CreateDisc('shadow', { radius: 0.24, tessellation: 18 }, scene);
      shadow.rotation.x = Math.PI / 2; shadow.position.y = 0.01; shadow.material = shadowMat; shadow.parent = root; shadow.isPickable = false;
      const emote = billboard('emote', 0.42, null, root); emote.position.y = 1.5; emote.isVisible = false;
      let tag = null;
      if (isPlayer) { tag = billboard('tag', 1, null, root); tag.scaling = V3(1.6, 0.2, 1); tag.position.y = 1.3; }
      const parts = [legL.mesh, legR.mesh, armL.mesh, armR.mesh, body, head, chest, tag].filter(Boolean);
      return { id, root, turn, bodyN, legL, legR, armL, armR, body, head, headN, chest, shadow, emote, tag, parts, key: '', tagKey: '', emoteKey: '', headOwned: false, yaw: null, lx: null, ly: null, lt: 0 };
    }
    const figs = new Map();
    const tents = new Map(); // sovende spillere i telt
    let meRing = B.MeshBuilder.CreateTorus('meRing', { diameter: 0.6, thickness: 0.04, tessellation: 28 }, scene);
    meRing.material = mat('#ff4f8b', { emissive: '#ff4f8b' }); meRing.isPickable = false;

    function updateFigure(f, d, t, isMe) {
      const photo = d.photo || null;
      const key = (photo ? photo.src.length + ':' + photo.src.slice(-24) : '') + '|' + d.avatar + '|' + d.color;
      if (f.key !== key) {
        f.key = key;
        if (f.headOwned && f.head.material) { f.head.material.diffuseTexture?.dispose(); f.head.material.dispose(); }
        const hm = headMat(f.id, d, photo); f.head.material = hm.m; f.headOwned = hm.owned;
        // forsiden (u = FACE_U) skal pege fremad (+Z)
        f.head.rotation.y = Math.PI / 2 - FACE_U * 2 * Math.PI + Math.PI;
        f.body.material = mat(d.color);
        if (f.chest) f.chest.material = emojiTex(d.avatar || '🙂');
      }
      if (f.tag) {
        const label = (d.admin ? '🛠️ ' : '') + d.name;
        const tk = label + (isMe ? '|me' : '');
        if (f.tagKey !== tk) { f.tagKey = tk; if (f.tag.material) { f.tag.material.diffuseTexture?.dispose(); f.tag.material.dispose(); } f.tag.material = tagTex(label, isMe); }
      }
      // retning: følg bevægelsen (blødt), ellers den vej man sidst gik
      if (f.yaw === null) f.yaw = DIR_YAW[d.dir] ?? Math.PI;
      const dts = f.lt ? Math.min(0.25, (t - f.lt) / 1000) : 0.016; f.lt = t;
      if (f.lx !== null) {
        const dx = d.x - f.lx, dy = d.y - f.ly;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1e-6 && d2 < 2.25) { // store hop (fx teleport) drejer ikke figuren
          let target = Math.atan2(dx, -dy), diff = target - f.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
          f.yaw += diff * (1 - Math.exp(-dts * 14)); // samme drejehastighed uanset billeder pr. sekund
        }
      }
      f.lx = d.x; f.ly = d.y;
      f.turn.rotation.y = f.yaw;

      const sc = d.scale || 1, ph = d.phase || 0;
      const dancing = !d.moving && d.dance;
      const beat = (t + ph) * Math.PI / 470; // 128 bpm
      f.root.position.set(d.x, 0, -d.y);
      f.root.scaling.set(sc, sc, sc);
      let bob, legA = 0, armA = 0, armUp = 0, headTilt = 0, headTurn = 0, lean = 0;
      if (d.moving) {
        const s = Math.sin(t / 120 + ph);
        bob = Math.abs(Math.cos(t / 120 + ph)) * 0.045; legA = s * 0.7; armA = -s * 0.6; lean = 0.08;
      } else if (dancing) {
        bob = Math.abs(Math.sin(beat)) * 0.11; armUp = 2.5 + Math.sin(beat) * 0.35; headTilt = Math.sin(beat / 2) * 0.18; legA = Math.sin(beat) * 0.12;
      } else { // står stille: trækker vejret og kigger lidt rundt
        bob = Math.sin(t / 650 + ph) * 0.008; armA = Math.sin(t / 900 + ph) * 0.05; headTurn = Math.sin(t / 2300 + ph) * 0.35 + Math.sin(t / 900 + ph * 2) * 0.08;
      }
      f.bodyN.position.y = bob;
      f.bodyN.rotation.x = lean;
      f.legL.piv.rotation.x = legA; f.legR.piv.rotation.x = -legA;
      f.armL.piv.rotation.x = armA; f.armR.piv.rotation.x = -armA;
      f.armL.piv.rotation.z = -(0.12 + armUp); f.armR.piv.rotation.z = 0.12 + armUp;
      f.headN.rotation.z = headTilt; f.headN.rotation.y = headTurn;
      f.body.scaling.y = 1 + Math.sin(t / 650 + ph) * 0.012;
      if (f.tag) f.tag.position.y = 1.3 + bob;
      const vis = d.alpha ?? 1;
      for (const m of f.parts) m.visibility = vis;
      const em = d.emote;
      if (em && em.until > t) {
        if (f.emoteKey !== em.e) { f.emoteKey = em.e; f.emote.material = emojiTex(em.e, true); }
        const k = Math.max(0.05, Math.min(1, (t - em.at) / 180));
        f.emote.isVisible = true; f.emote.scaling.set(k, k, k);
        f.emote.position.y = 1.55 + bob;
        f.emote.visibility = Math.max(0, Math.min(1, (em.until - t) / 400));
      } else f.emote.isVisible = false;
    }
    function setFigVisible(f, v) { f.root.setEnabled(v); }

    // ---------- koncertlys ----------
    const beams = [];
    const beamCols = ['#ff4f8b', '#ffb627', '#7b2ff7', '#2ec4b6', '#50a0ff', '#ffffff'];
    if (stageBand) {
      for (let i = 0; i < 6; i++) {
        const piv = new B.TransformNode('beamPiv', scene);
        piv.position = V3(stageBand.x - stageBand.w / 2 + 1 + i * ((stageBand.w - 2) / 5), 3.6, -(stageBand.y + 1.5));
        const cone = B.MeshBuilder.CreateCylinder('beam', { height: 7, diameterTop: 0.15, diameterBottom: 2.2, tessellation: 16 }, scene);
        cone.parent = piv; cone.position.y = -3.5; cone.isPickable = false;
        const m = new B.StandardMaterial('beamMat', scene);
        m.emissiveColor = B.Color3.FromHexString(beamCols[i]); m.disableLighting = true; m.alpha = 0.16; m.backFaceCulling = false; m.fogEnabled = false;
        cone.material = m; piv.rotation.x = -0.45;
        piv.setEnabled(false);
        beams.push(piv);
      }
    }
    const band = ['🎸', '🥁', '🎤', '🎹', '🎷'].map((e, i) => {
      const b = billboard('band', 1.0, emojiTex(e), null, B.Mesh.BILLBOARDMODE_Y);
      if (stageBand) b.position = V3(stageBand.x - stageBand.w / 2 + 2 + i * ((stageBand.w - 4) / 4), 1.1, -(stageBand.y + 1.4));
      b.setEnabled(false);
      return b;
    });

    // ---------- pil mod natmålet ----------
    const guide = B.MeshBuilder.CreateCylinder('guide', { height: 0.45, diameterTop: 0.34, diameterBottom: 0, tessellation: 4 }, scene);
    guide.material = mat('#ffd666', { emissive: '#c99a2e' }); guide.isPickable = false; guide.setEnabled(false);

    // ---------- tilstand, der ændrer sig ----------
    let lastSig = '';
    function syncWorld(t) {
      const ex = h.explored();
      let n = 0; for (let i = 0; i < ex.length; i++) n += ex[i];
      const vRev = h.villageAnimating();
      const sig = [n, h.stageOpen() ? 1 : 0, h.villageOpen() ? 1 : 0, vRev ? Math.floor(t / 80) : 0].join('|');
      if (sig === lastSig) return;
      lastSig = sig;
      paintGround(t);
      for (const [k, ms] of byTile) { const on = !!ex[k]; for (const m of ms) if (m._fogOn !== on) { m._fogOn = on; m.setEnabled(on); } }
      const so = h.stageOpen();
      cover.setEnabled(!so); coverTop.setEnabled(!so);
      for (const m of stageParts) m.setEnabled(so && m._fogOn !== false);
      for (const hd of villageHedges) { const open = !h.villageHidden(hd.x, VILLAGE.pathRows[0], t) && h.villageOpen(); if (open) hd.m.setEnabled(false); }
    }

    // ---------- kamera ----------
    const camState = { x: 25, y: 20, init: false };
    function placeCamera(dt) {
      const me = h.me();
      if (!me) return;
      const atShow = h.concert() && me.x >= STAGE.x && me.x < STAGE.x + STAGE.w && me.y < STAGE.y + STAGE.h;
      const tx = atShow ? STAGE.x + STAGE.w / 2 : me.x, ty = atShow ? Math.min(me.y, STAGE.y + 5) : me.y;
      const k = camState.init ? Math.min(1, dt * (atShow ? 2 : 6)) : 1;
      camState.x += (tx - camState.x) * k; camState.y += (ty - camState.y) * k; camState.init = true;
      const mode = h.camMode ? h.camMode() : 'top';
      if (mode !== 'top') { personCamera(me, mode, dt); return; }
      camera.fov = 0.78; camera.minZ = 0.3;
      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
      const dist = aspect < 1 ? 9.5 + (1 - aspect) * 6 : 9.5; // smalle skærme: lidt længere væk
      camera.position.set(camState.x, dist * 0.92, -camState.y - dist * 0.78);
      camera.setTarget(V3(camState.x, 0.4, -camState.y - 0.4));
    }
    // Førsteperson ('fp') og bag skulderen ('shoulder'): kameraet følger spillerens retning (yaw, 0 = mod nord)
    const TALL = new Set(['T', 'B', 'h', 'O', 'S', 'K', 'X', 'R']);
    const pcam = { yaw: 0, init: false };
    function personCamera(me, mode, dt) {
      const yaw = h.yaw(), pitch = h.pitch();
      // drej blødt, men aldrig den lange vej rundt
      let d = yaw - pcam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      pcam.yaw = pcam.init ? pcam.yaw + d * Math.min(1, dt * 14) : yaw; pcam.init = true;
      const fx = Math.sin(pcam.yaw), fz = Math.cos(pcam.yaw); // fremad i verden (tile y peger mod -z)
      if (mode === 'fp') {
        camera.fov = 1.05; camera.minZ = 0.05;
        const eye = 0.92;
        camera.position.set(me.x + fx * 0.12, eye, -me.y + fz * 0.12);
        camera.setTarget(V3(me.x + fx * 3, eye + Math.tan(pitch) * 3, -me.y + fz * 3));
        return;
      }
      camera.fov = 0.95; camera.minZ = 0.1;
      // bag skulderen: træk kameraet tættere på, hvis et træ, en bod eller et hus står i vejen
      let back = 3.2;
      for (let k = 0.6; k <= 3.2; k += 0.2) {
        const tx = Math.floor(me.x - fx * k), ty = Math.floor(me.y + fz * k);
        if (TALL.has(tileAt(tx, ty))) { back = Math.max(0.9, k - 0.45); break; }
      }
      const up = 1.15 + back * 0.32 - pitch * 2.2;
      camera.position.set(me.x - fx * back, up, -me.y - fz * back);
      camera.setTarget(V3(me.x + fx * 2.2, 0.75 + Math.tan(pitch) * 2.2, -me.y + fz * 2.2));
    }

    // ---------- lys og stemning ----------
    const sky = { day: new B.Color3(0.56, 0.78, 0.95), dusk: new B.Color3(0.98, 0.62, 0.42), eve: new B.Color3(0.2, 0.17, 0.42), night: new B.Color3(0.03, 0.04, 0.12), morning: new B.Color3(0.98, 0.78, 0.55) };
    function atmosphere(t) {
      const d = h.dusk(), night = h.night();
      let col, hemiI, sunI, glowI;
      if (night === 'morning') { col = sky.morning; hemiI = 0.85; sunI = 0.5; glowI = 0.2; }
      else if (night !== 'day') { col = sky.night; hemiI = 0.18; sunI = 0.0; glowI = 0.9; }
      else if (d < 0.5) { col = B.Color3.Lerp(sky.day, sky.dusk, d * 2); hemiI = 0.95 - d * 0.3; sunI = 0.55 - d * 0.2; glowI = d * 0.6; }
      else { col = B.Color3.Lerp(sky.dusk, sky.eve, (d - 0.5) * 2); hemiI = 0.8 - (d - 0.5) * 0.7; sunI = 0.45 - (d - 0.5) * 0.7; glowI = 0.3 + (d - 0.5) * 1.2; }
      scene.clearColor.set(col.r, col.g, col.b, 1);
      scene.fogColor = col;
      scene.fogDensity = night !== 'day' && night !== 'morning' ? 0.03 : 0.012;
      hemi.intensity = hemiI; sun.intensity = Math.max(0, sunI);
      hemi.diffuse = night !== 'day' && night !== 'morning' ? new B.Color3(0.55, 0.6, 1) : B.Color3.Lerp(new B.Color3(1, 1, 1), new B.Color3(1, 0.75, 0.6), Math.min(1, d));
      glow.intensity = glowI;
      const lit = glowI > 0.25;
      bulbMat.emissiveColor = lit ? new B.Color3(1, 0.85, 0.5) : new B.Color3(0, 0, 0);
      winMat.emissiveColor = lit ? new B.Color3(1, 0.8, 0.45) : new B.Color3(0, 0, 0);
      for (const w of windows) w.material = winMat;
      const me = h.me();
      const isN = night !== 'day' && night !== 'morning';
      lantern.intensity = isN ? 1.3 + Math.sin(t / 130) * 0.06 : 0;
      if (me) lantern.position.set(me.x, 1.6, -me.y + 0.3);
    }

    // ---------- én frame ----------
    function frame(t, dt) {
      syncWorld(t);
      placeCamera(dt);
      atmosphere(t);
      const meId = h.meId();
      const seen = new Set();
      for (const d of h.players()) {
        seen.add(d.id);
        let f = figs.get(d.id);
        if (!f) { f = makeFigure(d.id, true); figs.set(d.id, f); }
        if (d.sleep) {
          setFigVisible(f, false);
          if (d.sleep.w === 'tent') {
            let tn = tents.get(d.id);
            if (!tn) {
              const c = B.MeshBuilder.CreateCylinder('ptent', { height: 0.8, diameterTop: 0, diameterBottom: 1.1, tessellation: 4 }, scene);
              c.material = mat(d.color); c.rotation.y = Math.PI / 4;
              const zz = billboard('zz', 0.45, emojiTex('💤'), c); zz.position.y = 0.75;
              tn = { c, zz }; tents.set(d.id, tn);
            }
            tn.c.position.set(d.sleep.x, 0.4, -d.sleep.y);
            tn.zz.position.y = 0.7 + Math.sin(t / 500) * 0.06;
            tn.c.setEnabled(true);
          }
          continue;
        }
        const tn = tents.get(d.id); if (tn) tn.c.setEnabled(false);
        setFigVisible(f, true);
        updateFigure(f, { ...d, x: d.rx, y: d.ry, photo: h.photo(d.id), emote: h.emote(d.id), alpha: d.online || d.id === meId ? 1 : 0.45, phase: (d.id.charCodeAt(0) || 0) * 37 }, t, d.id === meId);
        if (d.id === meId && h.camMode && h.camMode() === 'fp') setFigVisible(f, false); // man ser ikke sig selv i førsteperson
      }
      for (const [id, f] of figs) if (!seen.has(id) && !String(id).startsWith('npc')) { f.root.dispose(); figs.delete(id); }
      // festivalgæster
      const ex = h.explored();
      (h.npcs() || []).forEach((n, i) => {
        const id = 'npc' + i;
        let f = figs.get(id);
        if (!f) { f = makeFigure(id, false); figs.set(id, f); }
        const vis = !!ex[Math.floor(n.y) * W + Math.floor(n.x)] && h.night() === 'day';
        setFigVisible(f, vis);
        if (vis) updateFigure(f, { ...n, emote: n.emote }, t, false);
      });
      // min ring
      const me = h.me();
      if (me) { meRing.position.set(me.x, 0.03, -me.y); meRing.scaling.setAll(1 + Math.sin(t / 300) * 0.06); meRing.setEnabled(!h.mySleep() && !(h.camMode && h.camMode() === 'fp')); }
      // bomme åbner, stande får ✅
      const personMode = !!(h.camMode && h.camMode() !== 'top');
      for (const g of gates) {
        const open = h.gateOpen(g.post) ? 1 : 0;
        g.open += (open - g.open) * Math.min(1, dt * 4);
        const a = g.open * 1.35;
        if (g.alongX) g.pivot.rotation.z = a; else g.pivot.rotation.x = -a;
        // bag skulderen/førsteperson: en åben bom tæt på kameraet skygger ikke for udsynet
        const near = personMode && Math.hypot(camera.position.x - g.pivot.position.x, camera.position.z - g.pivot.position.z) < 2.4;
        g.arm.visibility = near && g.open > 0.3 ? 0.12 : 1;
        g.bubble.isVisible = !open && g.bubble._fogOn !== false;
        g.bubble.position.y = 1.25 + Math.sin(t / 300) * 0.05;
      }
      for (const s of stations) {
        const done = h.stationDone(s.post);
        s.bubble.isVisible = !done; s.mark.isVisible = done;
        s.bubble.position.y = 1.65 + Math.sin(t / 300 + s.x) * 0.05;
      }
      if (tentSign) {
        const e = h.night() === 'day' ? '🌙' : h.night() === 'tired' && !h.villageOpen() ? '❓' : '';
        if (e !== tentSign.cur) { tentSign.cur = e; if (e) tentSign.bubble.material = emojiTex(e, true); }
        tentSign.bubble.isVisible = !!e; tentSign.bubble.position.y = 1.6 + Math.sin(t / 300) * 0.05;
      }
      if (door) {
        const e = h.sleepWhere() === 'house' ? '💤' : '🛏️';
        if (e !== door.cur) { door.cur = e; door.bubble.material = emojiTex(e, true); }
        door.bubble.position.y = 1.2 + Math.sin(t / 300) * 0.05;
      }
      // koncert
      const concert = h.concert();
      for (const [i, b] of beams.entries()) { b.setEnabled(concert); if (concert) { b.rotation.z = Math.sin(t / 900 + i) * 0.5; b.rotation.x = -0.45 + Math.sin(t / 1300 + i * 2) * 0.2; } }
      for (const [i, b] of band.entries()) { b.setEnabled(concert); if (concert) b.position.y = 1.1 + Math.abs(Math.sin(t / 180 + i)) * 0.18; }
      if (ledTex && (concert || !ledTex._painted)) { if (!concert || Math.floor(t / 120) !== ledTex._f) { ledTex._f = Math.floor(t / 120); paintLed(t, concert); ledTex._painted = true; } }
      // pil mod natmålet
      const tg = h.guide();
      if (tg) { guide.setEnabled(true); guide.position.set(tg.x, 1.9 + Math.sin(t / 220) * 0.12, -tg.y); guide.rotation.y = t / 600; }
      else guide.setEnabled(false);
      scene.render();
    }

    // ---------- skærm <-> kort ----------
    function renderPx(cx, cy) {
      // Babylon omregner selv CSS-pixels til render-pixels (hardware scaling)
      const r = o.canvas.getBoundingClientRect();
      return { x: cx - r.left, y: cy - r.top };
    }
    function pickTile(cx, cy) {
      const p = renderPx(cx, cy);
      const ray = scene.createPickingRay(p.x, p.y, B.Matrix.Identity(), camera);
      if (Math.abs(ray.direction.y) < 1e-4) return null;
      const k = -ray.origin.y / ray.direction.y;
      if (k < 0) return null;
      return { x: ray.origin.x + ray.direction.x * k, y: -(ray.origin.z + ray.direction.z * k) };
    }
    function project(x, y, hgt = 0) {
      const p = V3(x, hgt, -y), cf = camera.getDirection(B.Vector3.Forward());
      if (B.Vector3.Dot(p.subtract(camera.position), cf) <= 0.05) return null; // bag kameraet
      const w = engine.getRenderWidth(), hh = engine.getRenderHeight();
      const v = B.Vector3.Project(V3(x, hgt, -y), B.Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(w, hh));
      if (v.z < 0 || v.z > 1) return null;
      const r = o.canvas.getBoundingClientRect(), s = engine.getHardwareScalingLevel();
      return { x: r.left + v.x * s, y: r.top + v.y * s };
    }
    function resize() { engine.resize(); }
    paintGround(performance.now());
    return { frame, pickTile, project, resize, engine, scene, dispose: () => engine.dispose() };
  }

  window.Festival3D = { create, supported: () => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } } };
})();
