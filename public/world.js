// Delt verdensdefinition – bruges af både server og browser.
// Kortet er inspireret af Vig Festivals oversigtskort: Ravnsbjergvej mod nord, Holbækvej mod øst,
// Stor Scene, Bodgade, HeartBeat, Viggos Verden og Hønsehuset på pladsen, campingpladser mod vest og syd.
// Kortet kan redigeres direkte. Tegnforklaring:
//  .  græs          ,  sti            =  vej/asfalt     :  pladsen foran hovedscenen
//  #  hegn          T  træ            ~  vand           S  scene / højttalertårn
//  B  bod/telt      K  bil            R  cykelstativ    X  telt (camping)
//  1-9 bomme (spørgsmål for at komme videre)
//  f m b t i w  festivalposter (spørgsmål giver stempler)
//  h  hus i feriebyen   O  sommerhuset (overnatningsstedet)   o  sommerhusets dør
//  p  skilt ved campingpladsen ("Kan du lide at sove i telt?")   v  låge til feriebyen (åbner ved "Nej")
// Bemærk: Rigtige svar, festivalnavn og bands ligger KUN på serveren (config/).

export const TILE = 32;

export const MAP = [
    "TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT",
    "T........................................==......T",
    "T==========================================......T",
    "T==========================================......T",
    "T.....,,.....########################....==......T",
    "T.K.K.,,.K.K.#:SS:SSSSSSSSSSSSSS:SS:#K.K.==K.K.K.T",
    "T.....,,.....#:SS:SSSSSSSSSSSSSS:SS:#.T..==......T",
    "T..T..,,..BB.#:SS:SSSSSSSSSSSSSS:SS:#....==......T",
    "T.....,,..BB.#::::::::::::::::::::::#K.K.==K.K.K.T",
    "T.....,,.....#::::::::::::::::::::::#....==......T",
    "T.T...,,...T.#::::::::::::::::::::::#....==.T....T",
    "T.....,,.....#::::::::::::::::::::::#K.K.==K.K.K.T",
    "T.....,,.....#::::::::::::::::::::::#....==......T",
    "T#####11################99###############33######T",
    "T.BBB.,,.....#.BB.BBB.TT,,TT.BBB.BB.#....==.BB..TT",
    "T.....,,,,,,,2,,,,,,,,,,,,,,,,,,,,,,4,,,,==......T",
    "T.....,,,,,,,2,,,,,,,,,,,,,,,,,,,,,,4,,,,==......T",
    "T..T..,,.....#.BB.f.BBB.,,.BB.b.BBB.#....==..T...T",
    "T#############.BB...BBB.,,.BB...BBB.#############T",
    "TX.X.X,,X.X.X#.BBBBB....,,.T..~~..T.#T...==......T",
    "T..........T.#.BBBBB..T.,,....~~..i.#....==.T....T",
    "TX.X..,,.X..X#.T.t.T....,,.T......T.#....==......T",
    "T.....,,,,,,,8,,,,,,,,,,,,,,,,,,,,,,6,,,,==......T",
    "T.....,,,,,,,8,,,,,,,,,,,,,,,,,,,,,,6,,,,==......T",
    "TX.X..,,.X.X.#.m.BBBBB..,,..BBB..w..#....==..T.T.T",
    "T........T...#...BBBBB.T,,T.BBB....T#.T..==......T",
    "TX..X.,,..X.X#T.........,,..........#....==......T",
    "T#####77################,,###############55######T",
    "T.....,,.....#TTTTTTTTTT,,.X..X..X..#....==......T",
    "T.X.X.,,.X.X.#.OOOO.hh.T,,..........#.T..==......T",
    "T.....,,.....#.OOOO.hh.T,,.X..X..X.X#....==RRRRRRT",
    "TX..X.,,..X.X#..o......T,,p.........#....==......T",
    "T.....,,.....#,,,,,,,,,v,,,.........#....==......T",
    "T..X..,,.X...#,,,,,,,,,v,,,.........#....==RRRRRRT",
    "T.....,,.....#.hh..hh.TT............#....==......T",
    "TX.X..,,.X.X.#.hh..hh..TX..X..X..X.X#....==......T",
    "T.....,,.....#.......hhT............#RRRR==.T....T",
    "T.X...,,..X.X#T..~~..hhT.X..X..X..X.#....==......T",
    "T...T.,,.T...#...~~....T............#T..T==T..T..T",
    "T.....,,.....#.........TX...X....X..#....==......T",
    "TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT",
];

// Poster: bomme (kind 'gate') og stande (kind 'station').
export const POSTS = {
  billet:  { kind: 'gate',    name: 'Billetkontrollen',   emoji: '🎫', route: 'A' },
  armbaand:{ kind: 'gate',    name: 'Armbåndspåsætningen', emoji: '🔖', route: 'A' },
  parkering:{kind: 'gate',    name: 'Parkeringsvagten',   emoji: '🅿️', route: 'B' },
  taske:   { kind: 'gate',    name: 'Tasketjekket ved Holbækvej', emoji: '🎒', route: 'B' },
  cykel:   { kind: 'gate',    name: 'Cykelvagten',        emoji: '🚲', route: 'C' },
  pant:    { kind: 'gate',    name: 'ReturBoden',         emoji: '♻️', route: 'C' },
  camping: { kind: 'gate',    name: 'Campingvagten',      emoji: '⛺', route: 'D' },
  vand:    { kind: 'gate',    name: 'Vandposten',         emoji: '🚰', route: 'D' },
  finale:  { kind: 'gate',    name: 'Scenevagten',        emoji: '🎟️', final: true },
  mad:     { kind: 'station', name: 'Madboden i Bodgade', emoji: '🍔' },
  merch:   { kind: 'station', name: 'Vig Festival Merch', emoji: '👕' },
  bar:     { kind: 'station', name: 'MocktailBaren',      emoji: '🥤' },
  telt:    { kind: 'station', name: 'HeartBeat-teltet',   emoji: '🎪' },
  info:    { kind: 'station', name: 'Førstehjælp & info', emoji: '⛑️' },
  toilet:  { kind: 'station', name: 'Toiletkøen',         emoji: '🚻' },
};

// Hvilket korttegn hører til hvilken post
export const LEGEND = {
  '1': 'billet', '2': 'armbaand', '3': 'parkering', '4': 'taske',
  '5': 'cykel', '6': 'pant', '7': 'camping', '8': 'vand', '9': 'finale',
  f: 'mad', m: 'merch', b: 'bar', t: 'telt', i: 'info', w: 'toilet',
};

// Startsteder – spillerne fordeles, så de starter forskellige steder
export const ROUTES = [
  { id: 'A', name: 'Hovedindgangen',      spawn: [6.5, 9.5] },
  { id: 'C', name: 'Vig Station',         spawn: [44.5, 35.5] },
  { id: 'B', name: 'Parkering Holbækvej', spawn: [39.5, 9.5] },
  { id: 'D', name: 'Camp Rio',            spawn: [6.5, 34.5] },
];

// npc = antal festivalgæster, der går rundt i området; camping = her kan man slå sit telt op om natten
export const ZONES = [
  { name: 'Stor Scene',          x: 14, y: 5,  w: 22, h: 8 },
  { name: 'Bodgade',             x: 14, y: 14, w: 22, h: 5 },
  { name: 'HeartBeat',           x: 14, y: 19, w: 10, h: 3 },
  { name: 'Viggos Verden',       x: 26, y: 19, w: 10, h: 3 },
  { name: 'Hønsegården',         x: 14, y: 24, w: 22, h: 3 },
  { name: 'Festivalpladsen',     x: 14, y: 14, w: 22, h: 13, npc: 14 },
  { name: 'Ravnsbjergvej',       x: 1,  y: 1,  w: 40, h: 3 },
  { name: 'Hovedindgangen',      x: 1,  y: 4,  w: 12, h: 9,  npc: 3 },
  { name: 'Armbåndspladsen',     x: 1,  y: 14, w: 12, h: 4 },
  { name: 'Camp Rom',            x: 1,  y: 19, w: 12, h: 8,  npc: 2 },
  { name: 'Camp Rio',            x: 1,  y: 28, w: 12, h: 12, npc: 3 },
  { name: 'Parkering Holbækvej', x: 37, y: 1,  w: 12, h: 12, npc: 2 },
  { name: 'Indgang Holbækvej',   x: 37, y: 14, w: 12, h: 4 },
  { name: 'Holbækvej',           x: 37, y: 19, w: 12, h: 8 },
  { name: 'Vig Station',         x: 37, y: 28, w: 12, h: 12, npc: 3 },
  { name: 'Feriebyen',           x: 14, y: 28, w: 9,  h: 12 },
  { name: 'Camp Sydney',         x: 24, y: 28, w: 12, h: 12, npc: 4, camping: true },
];

// Området bag hegnet med hovedscenen (skjult indtil man er igennem Scenevagten)
export const STAGE = { x: 14, y: 5, w: 22, h: 8, crowd: { x: 14, y: 8, w: 22, h: 5 } };

export const LABELS = [
  { text: '🚕 Ravnsbjergvej', x: 20, y: 1.6 },
  { text: '🎫 Hovedindgangen', x: 3.8, y: 11.6 },
  { text: '🚗 Parkering Holbækvej', x: 45.6, y: 6.7 },
  { text: '🚌 Holbækvej', x: 45.8, y: 22.5 },
  { text: '🚂 Vig Station', x: 45.6, y: 31.6 },
  { text: '⛺ Camp Rom', x: 4, y: 20.4 },
  { text: '⛺ Camp Rio', x: 3.6, y: 30.4 },
  { text: '⛺ Camp Sydney', x: 30.5, y: 38.5 },
  { text: '🍔 Bodgade', x: 20, y: 16.2 },
  { text: '🎵 HeartBeat', x: 17, y: 18.9 },
  { text: '🧸 Viggos Verden', x: 31, y: 21.7 },
  { text: '🐔 Hønsehuset', x: 19.5, y: 26.6 },
  { text: '🏡 Feriebyen', x: 18.5, y: 36.6, village: true },
];

export const SOLID = new Set(['#', 'T', '~', 'S', 'B', 'K', 'R', 'X', 'h', 'O']);

// Sjove steder uden spørgsmål: skiltet ved campingpladsen, lågen til feriebyen og sommerhusets dør
export const FUN = { p: 'tentSign', v: 'villageGate', o: 'stayHouse' };
// Stien fra skiltet til feriebyen (bygges ud flise for flise, når man svarer "Nej")
export const VILLAGE = { x: 14, y: 28, w: 9, h: 12, pathRows: [32, 33], pathFromX: 26, pathToX: 14 };

export const W = MAP[0].length;
export const H = MAP.length;

export function tileAt(x, y) {
  if (x < 0 || y < 0 || x >= W || y >= H) return 'T';
  return MAP[y][x];
}

export function postAt(x, y) {
  return LEGEND[tileAt(x, y)] || null;
}

export function zoneAt(x, y) {
  for (const z of ZONES) if (x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h) return z.name;
  return 'Festivalområdet';
}

export function inRect(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

export const AVATARS = ['🧑‍🎤', '🦄', '🐻', '🤠', '👽', '🐸', '🧙', '🦊', '🐼', '🤖', '🐯', '🧚'];
export const COLORS = ['#e63946', '#f4a261', '#e9c46a', '#2a9d8f', '#457b9d', '#8338ec', '#ff006e', '#06d6a0'];

// ====================================================================
// Festivalfilen (config/festival.json) læses ens af server, Pages og artifact.
// Ny struktur: { festival: {...}, artists: { headliners: [...], lineup: [...] }, game: {...}, ... }
// Den gamle flade struktur (festivalName, lineup, headliner …) virker stadig.
// ====================================================================
export function normalizeFestival(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const fe = (f.festival && typeof f.festival === 'object') ? f.festival : {};
  const ar = (f.artists && typeof f.artists === 'object') ? f.artists : {};
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : [])
    .map((x) => (x && typeof x === 'object' ? x.name : x))
    .map((x) => String(x ?? '').trim()).filter(Boolean);
  const headliners = list(ar.headliners ?? f.headliners ?? f.headliner);
  const str = (...v) => { for (const x of v) if (x !== undefined && x !== null) return String(x); return ''; };
  return {
    ...f,
    festivalName: str(fe.name, f.festivalName).trim(),
    tagline: str(fe.tagline, f.tagline),
    date: str(fe.date, f.date),
    place: str(fe.place, f.place),
    lineup: list(ar.lineup ?? f.lineup),
    headliners,
    headliner: headliners.join(' · '),
    headlinerTeaser: (() => {
      const t = str(fe.headlinerTeaser, f.headlinerTeaser).trim();
      const plural = headliners.length > 1;
      if (!t || /^Aftenens hemmelige hovednavne? er/i.test(t)) return plural ? 'Aftenens hemmelige hovednavne er...' : 'Aftenens hemmelige hovednavn er...';
      return t;
    })(),
    finaleMessage: str(fe.finaleMessage, f.finaleMessage),
    stampsRequired: Number(f.game?.stampsRequired ?? f.stampsRequired ?? 3) || 3,
  };
}
