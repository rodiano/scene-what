// Henter kunstnerne fra en festivals line-up-side og skriver dem i config/festival.json.
//
//   npm run lineup                                  (henter fra vigfestival.dk og beholder hovednavnet)
//   npm run lineup -- --hovednavn "Scarlet Pleasure"   (vælg hovednavn; kan gentages for flere)
//   npm run lineup -- --url https://… --vis         (en anden side / vis kun listen uden at gemme)
//
// Kun blokken "artists" i filen ændres – resten (og dens opsætning) bliver, som den er.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../config/festival.json', import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const url = opt('--url') || 'https://vigfestival.dk/lineup/';
const only = args.includes('--vis');
const chosen = args.flatMap((a, i) => (a === '--hovednavn' && args[i + 1] ? [args[i + 1]] : []));

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&#8217;/g, '’').replace(/&quot;/g, '"')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (festivalspillet)' } });
if (!res.ok) throw new Error(`${url} svarede HTTP ${res.status}`);
const html = await res.text();
// Hver kunstner er et link til /lineup/<navn>/ med navnet som tekst
const names = [];
const base = new URL(url).pathname.replace(/\/$/, '');
const re = new RegExp(`<a[^>]+href="[^"]*${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^"/]+/?"[^>]*>([\\s\\S]*?)</a>`, 'g');
for (const m of html.matchAll(re)) {
  const n = decode(m[1]);
  if (n && n.length < 80 && !names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
}
if (!names.length) throw new Error('Fandt ingen kunstnere på siden – er opbygningen ændret?');

const src = readFileSync(FILE, 'utf8');
const cfg = JSON.parse(src);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
let headliners = chosen.length ? chosen : (cfg.artists?.headliners || []);
// brug sidens stavemåde, hvis hovednavnet står der
headliners = headliners.map((h) => names.find((n) => same(n, h)) || h);
const lineup = names.filter((n) => !headliners.some((h) => same(h, n)));

console.log(`Fandt ${names.length} kunstnere på ${url}:`);
names.forEach((n, i) => console.log(`${String(i + 1).padStart(3)}. ${n}${headliners.some((h) => same(h, n)) ? '   ⭐ hovednavn' : ''}`));
const missing = headliners.filter((h) => !names.some((n) => same(n, h)));
if (missing.length) console.log(`OBS: hovednavnet ${missing.join(', ')} står ikke på siden (beholdes alligevel).`);
if (only) process.exit(0);

// Skift kun "artists"-blokken ud, med samme indrykning som før
const start = src.indexOf('"artists"');
if (start < 0) throw new Error('festival.json har ingen "artists"-blok');
const open = src.indexOf('{', start);
let depth = 0, end = open, inStr = false;
for (; end < src.length; end++) {
  const c = src[end];
  if (inStr) { if (c === '\\') end++; else if (c === '"') inStr = false; continue; }
  if (c === '"') inStr = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) break;
}
const indent = src.slice(src.lastIndexOf('\n', start) + 1, start);
const block = JSON.stringify({ ...(cfg.artists || {}), headliners, lineup }, null, 2).replace(/\n/g, '\n' + indent);
writeFileSync(FILE, src.slice(0, start) + '"artists": ' + block + src.slice(end + 1));
console.log(`\nGemt i config/festival.json: ${headliners.length} hovednavn(e) og ${lineup.length} kunstnere på plakaten.`);
