// Test: Bulk Patch — okno „Połącz zakres portów”, podgląd konfliktów, jedna transakcja = jedno Ctrl+Z.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-bulkpatch-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5243, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900'] };
if (process.env.PW_EXECUTABLE) launch.executablePath = process.env.PW_EXECUTABLE; else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5243/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const state = () => E(() => JSON.parse(JSON.stringify(window.__editor.store.state)));
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');
const nCnx = async () => Object.keys((await state()).connections).length;

// dwa miksery wizji i kamera; kamera zajmuje SDI IN 2 miksera B (konflikt w partii)
await E(async ([cu, lu, mu]) => {
  const c = await import(cu), l = await import(lu), m = await import(mu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  d('a', c.addFromCatalog('video_switcher', 'Mikser A', 'eqi_a')); d('b', c.addFromCatalog('video_switcher', 'Mikser B', 'eqi_b')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_k'));
  d('lay', l.setNodePositions({ eqi_a: { x: 0, y: 0 }, eqi_b: { x: 420, y: 0 }, eqi_k: { x: 0, y: 420 } }));
  const S = st.state, pid = (iid, label) => Object.entries(S.definitions[S.equipment[iid].definitionId].revisions[String(S.equipment[iid].definitionRevision)].ports).find(([, p]) => p.label === label)[0];
  d('cam', m.cmd.connect({ instanceId: 'eqi_k', portId: pid('eqi_k', Object.values(S.definitions[S.equipment.eqi_k.definitionId].revisions['1'].ports)[0].label) }, { instanceId: 'eqi_b', portId: pid('eqi_b', 'SDI IN 2') }, 'std/sdi-3g'));
}, [u('catalog/index.ts'), u('layout.ts'), u('commands.ts')]);
await E(() => window.__editor.refresh());
await page.keyboard.press('Escape');
const before = await nCnx();

// zaznacz Mikser A (klik w nagłówek) → przycisk w panelu
const s0 = await page.locator('#stage').boundingBox();
const [hx, hy] = await E(() => window.__editor.nodeScreen('eqi_a').header);
await page.mouse.click(s0.x + hx, s0.y + hy);
check('panel urządzenia ma „Połącz zakres portów…”', await page.isVisible('#p-bulk'));
await page.click('#p-bulk');
check('okno Bulk Patch otwarte', await page.isVisible('#bulkdialog'));
await page.selectOption('#bp-a-dev', 'eqi_a'); await page.selectOption('#bp-b-dev', 'eqi_b');
await page.waitForTimeout(50);
const maxText = await page.textContent('#bp-max');
check('domyślnie: wyjścia A → wejścia B, maks. 4 (4 wyjścia SDI)', maxText.includes('4'), maxText);
const levels = await page.$$eval('#bp-rows tr', (rs) => rs.map((r) => r.dataset.level));
check('podgląd: wiersz 2 to konflikt (SDI IN 2 zajęte przez kamerę)', levels.join() === 'ok,no,ok,ok', levels);
check('przycisk „Połącz 3”', (await page.textContent('#bp-go')).includes('3'));
await page.screenshot({ path: path.join(out, 'sw-bulkpatch-1.png') });
await page.click('#bp-go');
check('okno zamknięte po zatwierdzeniu', !(await page.isVisible('#bulkdialog')));
check('dodano 3 połączenia', (await nCnx()) === before + 3, [before, await nCnx()]);
await page.keyboard.press('Control+z');
check('jedno Ctrl+Z cofa całą partię', (await nCnx()) === before);
await page.keyboard.press('Control+y');
check('Ctrl+Y przywraca całą partię', (await nCnx()) === before + 3);

// multi-zaznaczenie dwóch urządzeń → przycisk w panelu zaznaczenia; Esc zamyka okno bez zmian
const [bx, by] = await E(() => window.__editor.nodeScreen('eqi_b').header);
await page.keyboard.down('Control'); await page.mouse.click(s0.x + bx, s0.y + by); await page.keyboard.up('Control');
check('panel zaznaczenia ma „Połącz zakres portów…”', await page.isVisible('#m-bulk'));
await page.click('#m-bulk');
const n0 = await nCnx();
await page.keyboard.press('Escape');
check('Esc zamyka okno bez zmian', !(await page.isVisible('#bulkdialog')) && (await nCnx()) === n0);
check('brak błędów strony', errors.length === 0, errors.slice(0, 2));

console.log(`\nbulkpatch: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
