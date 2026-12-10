// Test: Rewizje projektu (#22) — „Porównaj z plikiem…”: zmiana nazwy jako zmiana, dodane urządzenie, plik w starszym formacie, filtr, PDF.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-diff-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import os from 'node:os';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5255, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5255/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sw-diff-'));

// stan „stary”: kamera i mikser; zapis do pliku JSON
await E(async (cu) => { const c = await import(cu), d = (n, fn) => window.__editor.store.dispatch(n, fn); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_k')); d('m', c.addFromCatalog('video_switcher', 'Mikser', 'eqi_m')); }, u('catalog/index.ts'));
const oldFile = path.join(tmp, 'stary.json');
writeFileSync(oldFile, await E(() => JSON.stringify(window.__editor.store.state)));
// zmiany: nazwa kamery, nowe urządzenie
await E(async (cu) => { const c = await import(cu), st = window.__editor.store; st.dispatch('n', (d) => { d.equipment.eqi_k.name = 'Kamera FOH'; }); st.dispatch('k2', c.addFromCatalog('camera_sdi', 'Kamera 2', 'eqi_k2')); }, u('catalog/index.ts'));
await E(() => window.__editor.refresh());

await page.click('#b-burger'); await page.click('#b-diff'); await page.waitForSelector('#diffdialog');
await page.setInputFiles('#df-file', oldFile);
await page.waitForFunction(() => window.__lastDiff);
const rows = await page.textContent('#df-rows');
check('zmiana nazwy pokazana jako zmiana (Kamera 1 → Kamera FOH)', rows.includes('nazwa: Kamera 1 → Kamera FOH'), rows);
check('nowe urządzenie jako dodane', (await page.locator('#df-rows tr[data-kind="dodane"]').count()) === 1);
check('brak usunięć', (await page.locator('#df-rows tr[data-kind="usunięte"]').count()) === 0);
check('podsumowanie', (await page.textContent('#df-sum')).startsWith('urządzenia: +1 ~1'), await page.textContent('#df-sum'));
await page.selectOption('#df-cat', 'kable');
check('filtr kategorii bez wyników zostawia pustą tabelę', (await page.locator('#df-rows tr').count()) === 0);
await page.selectOption('#df-cat', '');
await page.screenshot({ path: path.join(out, 'sw-diff.png') });
await page.click('#df-pdf'); await page.waitForFunction(() => window.__lastDiffPdf, null, { timeout: 15000 });
check('PDF raportu zmian wygenerowany', (await E(() => window.__lastDiffPdf.pages)) >= 1);

// ten sam stan: jednoznaczny komunikat
const sameFile = path.join(tmp, 'ten-sam.json');
writeFileSync(sameFile, await E(() => JSON.stringify(window.__editor.store.state)));
await E(() => { window.__lastDiff = undefined; });
await page.setInputFiles('#df-file', sameFile); await page.waitForFunction(() => window.__lastDiff);
check('brak zmian: komunikat', (await page.textContent('#df-sum')) === 'Brak zmian między projektami.' && (await page.isDisabled('#df-pdf')));

// plik w starszym formacie (1.1): migracja przed porównaniem
await E(() => { window.__lastDiff = undefined; });
await page.setInputFiles('#df-file', path.join(root, 'fixtures', 'routes-v1-1.json')); await page.waitForFunction(() => window.__lastDiff);
check('plik 1.1 zmigrowany przed porównaniem', (await page.textContent('#df-sum')).includes('v1.1-to-v1.2'), await page.textContent('#df-sum'));

check('bez błędów strony', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
