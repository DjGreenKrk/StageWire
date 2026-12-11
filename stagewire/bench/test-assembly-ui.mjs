// Test: Dokumentacja montażowa (#23) — raporty, status w wierszu, ekipa dla widocznych, filtr ekipy, packlista, demontaż, PDF.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-assembly-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5256, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5256/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

// dwie kamery → mikser (2 kable)
await E(async ([cu, mu]) => {
  const c = await import(cu), m = await import(mu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  d('b', c.addFromCatalog('video_switcher', 'Mikser', 'eqi_b')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_k1')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 2', 'eqi_k2'));
  const S = st.state, ports = (iid) => Object.entries(S.definitions[S.equipment[iid].definitionId].revisions[String(S.equipment[iid].definitionRevision)].ports);
  const out = (iid) => ports(iid).find(([, p]) => p.direction === 'out' && p.signalKeys.includes('std/sdi-3g'))[0];
  d('c', m.cmd.connect({ instanceId: 'eqi_k1', portId: out('eqi_k1') }, { instanceId: 'eqi_b', portId: ports('eqi_b').find(([, p]) => p.label === 'SDI IN 1')[0] }, 'std/sdi-3g'));
  d('c', m.cmd.connect({ instanceId: 'eqi_k2', portId: out('eqi_k2') }, { instanceId: 'eqi_b', portId: ports('eqi_b').find(([, p]) => p.label === 'SDI IN 2')[0] }, 'std/sdi-3g'));
}, [u('catalog/index.ts'), u('commands.ts')]);
await E(() => window.__editor.refresh());

await page.click('#b-burger'); await page.click('#b-assembly'); await page.waitForSelector('#asmdialog');
check('karty kabli: 2 kable', (await E(() => window.__asm)).rows === 2, await E(() => window.__asm));
const cables = () => E(() => Object.values(window.__editor.store.state.cables).map((c) => [c.workStatus ?? null, c.crew ?? null]));
await page.selectOption('.as-st[data-r="0"]', 'laid');
check('status w wierszu zapisany w projekcie', (await cables()).filter(([s]) => s === 'laid').length === 1, await cables());
await page.fill('#as-crewin', 'Wizja'); await page.click('#as-crew-go');
check('ekipa dla wszystkich widocznych', (await cables()).every(([, c]) => c === 'Wizja'), await cables());
await page.selectOption('#as-allst', 'tested'); await page.click('#as-allst-go');
check('status dla wszystkich widocznych', (await cables()).every(([s]) => s === 'tested'), await cables());
check('cofnięcie statusu jednym krokiem', await E(() => { window.__editor.store.undo(); return Object.values(window.__editor.store.state.cables).every((c) => c.workStatus !== 'tested'); }));
await E(() => window.__editor.store.redo());
await page.selectOption('#as-kind', 'device-cards'); await page.selectOption('#as-crew', 'Wizja');
check('filtr ekipy na kartach urządzeń: urządzenia bez ekipy odfiltrowane', (await E(() => window.__asm)).rows === 0);
await page.selectOption('#as-crew', '');
await page.selectOption('#as-kind', 'pack');
const pack = await page.textContent('#as-rows');
check('packlista: 2 kamery w jednym wierszu', pack.includes('Generic Kamera SDI2'), pack);
await page.selectOption('#as-kind', 'teardown');
await page.selectOption('.as-ret[data-r="0"]', 'missing');
check('demontaż: brakujące na górze i w podsumowaniu', (await page.textContent('#as-info')).includes('Brakujące urządzenia: 1.') && (await page.locator('.as-ret').first().inputValue()) === 'missing', await page.textContent('#as-info'));
await page.screenshot({ path: path.join(out, 'sw-assembly.png') });
await page.click('#as-pdf'); await page.waitForFunction(() => window.__asmPdf, null, { timeout: 15000 });
check('PDF raportu', (await E(() => window.__asmPdf.pages)) >= 1);
check('bez błędów strony', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
