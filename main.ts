// Token Launch Radar entry: reads the sealed snapshot, ranks pre-token
// protocols by implied value, writes board.json + dashboard data, copies
// dashboard/ and screenshots/, and seals dossier.json last.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}
const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  console.error(`token radar: no snapshot at ${inputFile}`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const { rows, stats } = buildBoard(snap);
if (rows.length < 100) { console.error('token radar: board under 100 rows'); process.exit(1); }
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
if (missing.length) { console.error(`token radar: watchlist missing ${missing}`); process.exit(1); }

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows }, null, 1) + '\n');
writeFileSync(join(out, 'data.js'),
  `window.RADAR=${JSON.stringify({ stats, rows })};\n`);

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const done: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const p = join(from, name);
    if (!statSync(p).isFile()) continue;
    copyFileSync(p, join(to, name));
    done.push(name);
  }
  return done;
}
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) { console.error('token radar: need 3 screenshots'); process.exit(1); }
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));
console.log(`token radar: ${rows.length} rows, top=${rows[0]!.name} $${rows[0]!.implied_value_usd}, wrote ${out}`);
