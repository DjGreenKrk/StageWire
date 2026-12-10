// Uruchamia testy interfejsu z bench/ (Microsoft Edge) po kolei i podsumowuje wyniki.
// Każdy test działa w osobnym procesie z limitem czasu; kod wyjścia 1, gdy którykolwiek nie przejdzie.
// Użycie: node scripts/run-ui-tests.mjs [fragment nazwy ...]   np. `npm run test:ui -- layout pdf`
// Zmienne: UI_TEST_TIMEOUT_MS (domyślnie 240000) – limit czasu jednego testu.
import { spawn, execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bench = path.join(root, 'bench');
// test-perf-underlay to pomiar wydajności bez kryterium zaliczenia, nie test
const SKIP = new Set(['test-perf-underlay.mjs']);
const timeoutMs = Number(process.env.UI_TEST_TIMEOUT_MS ?? 240_000);
const filters = process.argv.slice(2);

const files = readdirSync(bench)
  .filter((f) => /^test-.+\.mjs$/.test(f) && !SKIP.has(f))
  .filter((f) => filters.length === 0 || filters.some((x) => f.includes(x)))
  .sort();
if (files.length === 0) { console.error('Brak testów pasujących do filtra.'); process.exit(1); }

const killTree = (child) => {
  if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* już zakończony */ } }
  else child.kill('SIGKILL');
};

const run = (file) => new Promise((resolve) => {
  const started = Date.now();
  const child = spawn(process.execPath, [path.join(bench, file)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const take = (d) => { const s = d.toString(); out += s; process.stdout.write(s); };
  child.stdout.on('data', take); child.stderr.on('data', take);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
  child.on('close', (code) => {
    clearTimeout(timer);
    const summary = [...out.matchAll(/(\d+)\/(\d+) kontroli/g)].pop();
    resolve({ file, code, timedOut, ms: Date.now() - started, checks: summary ? `${summary[1]}/${summary[2]}` : '–', fails: out.split(/\r?\n/).filter((l) => l.startsWith('FAIL')) });
  });
});

const results = [];
for (const file of files) {
  console.log(`\n=== ${file} ===`);
  const r = await run(file);
  r.ok = r.code === 0 && !r.timedOut;
  console.log(`--- ${file}: ${r.ok ? 'OK' : r.timedOut ? `PRZEKROCZONY CZAS (${timeoutMs / 1000} s)` : `BŁĄD (kod ${r.code})`}, ${(r.ms / 1000).toFixed(1)} s`);
  results.push(r);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nTesty interfejsu: ${results.length - failed.length}/${results.length} przeszło`);
for (const r of failed) console.log(`  ✗ ${r.file} (${r.timedOut ? 'czas' : `kod ${r.code}`}, kontrole ${r.checks})${r.fails.length ? '\n      ' + r.fails.join('\n      ') : ''}`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.ok ? '✅' : '❌'} | \`${r.file}\` | ${r.checks} | ${(r.ms / 1000).toFixed(1)} s |`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### Testy interfejsu (Edge): ${results.length - failed.length}/${results.length}`, '', '| | Test | Kontrole | Czas |', '|---|---|---|---|', ...rows, ''].join('\n'));
}
process.exit(failed.length ? 1 : 0);
