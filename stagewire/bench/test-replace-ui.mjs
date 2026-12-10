// Test: Replace Device (#8) — okno „Zamień urządzenie…”, mapowanie portów, potwierdzenie usunięcia połączeń, jedno Ctrl+Z.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-replace-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5244, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5244/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const state = () => E(() => JSON.parse(JSON.stringify(window.__editor.store.state)));
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

// laptop → projektor (HDMI IN), kamera → projektor (SDI IN); projektor zamieniamy na monitor HDMI (bez SDI)
await E(async ([cu, lu, mu]) => {
  const c = await import(cu), l = await import(lu), m = await import(mu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  d('l', c.addFromCatalog('laptop', 'Laptop 1', 'eqi_lap')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_cam')); d('p', c.addFromCatalog('projector', 'Projektor sala', 'eqi_prj'));
  d('lay', l.setNodePositions({ eqi_lap: { x: 0, y: 0 }, eqi_cam: { x: 0, y: 300 }, eqi_prj: { x: 420, y: 0 } }));
  const S = st.state, pid = (iid, label) => Object.entries(S.definitions[S.equipment[iid].definitionId].revisions['1'].ports).find(([, p]) => p.label === label)[0];
  d('c1', m.cmd.connect({ instanceId: 'eqi_lap', portId: pid('eqi_lap', 'HDMI OUT') }, { instanceId: 'eqi_prj', portId: pid('eqi_prj', 'HDMI IN') }, 'std/hdmi', { id: 'cnx_hdmi' }));
  d('c2', m.cmd.connect({ instanceId: 'eqi_cam', portId: pid('eqi_cam', 'SDI OUT') }, { instanceId: 'eqi_prj', portId: pid('eqi_prj', 'SDI IN') }, 'std/sdi-3g', { id: 'cnx_sdi' }));
  d('num', m.cmd.numberMissingCables());
}, [u('catalog/index.ts'), u('layout.ts'), u('commands.ts')]);
await E(() => window.__editor.refresh());
await page.keyboard.press('Escape');
const before = await state();

const s0 = await page.locator('#stage').boundingBox();
const [hx, hy] = await E(() => window.__editor.nodeScreen('eqi_prj').header);
await page.mouse.click(s0.x + hx, s0.y + hy);
check('panel urządzenia ma „Zamień urządzenie…”', await page.isVisible('#p-repl'));
await page.click('#p-repl');
check('okno zamiany otwarte', await page.isVisible('#repldialog'));
await page.fill('#rd-q', 'monitor');
await page.selectOption('#rd-model', 'cat:monitor_hdmi');
await page.waitForTimeout(50);
const rows = await page.$$eval('#rd-rows tr', (rs) => rs.map((r) => r.children[0].textContent + ':' + r.dataset.state));
check('HDMI IN zmapowany, SDI IN i LAN bez odpowiednika', rows.includes('HDMI IN:mapped') && rows.includes('SDI IN:none') && rows.includes('LAN:none'), rows);
const dropped = await page.$$eval('#rd-dropped li', (ls) => ls.map((l) => l.textContent));
check('podgląd wymienia połączenie kamery do usunięcia', dropped.length === 1 && dropped[0].includes('Kamera 1'), dropped);
check('„Zamień” zablokowane bez zgody na usunięcie', await page.isDisabled('#rd-go'));
await page.screenshot({ path: path.join(out, 'sw-replace-1.png') });
await page.check('#rd-drop');
check('po zgodzie „Zamień” aktywne', await page.isEnabled('#rd-go'));
await page.click('#rd-go');
check('okno zamknięte po zamianie', !(await page.isVisible('#repldialog')));
const after = await state();
check('ID i nazwa instancji bez zmian, nowy model', after.equipment.eqi_prj?.name === 'Projektor sala' && after.equipment.eqi_prj.definitionId !== before.equipment.eqi_prj.definitionId, after.equipment.eqi_prj);
check('połączenie HDMI zachowane z tym samym kablem i numerem', after.connections.cnx_hdmi && after.connections.cnx_hdmi.cableId === before.connections.cnx_hdmi.cableId && after.cables[after.connections.cnx_hdmi.cableId].number === before.cables[before.connections.cnx_hdmi.cableId].number);
check('połączenie SDI usunięte', !after.connections.cnx_sdi);
await page.keyboard.press('Control+z');
const undone = await state();
check('jedno Ctrl+Z przywraca stan sprzed zamiany', JSON.stringify(undone.equipment) === JSON.stringify(before.equipment) && JSON.stringify(undone.connections) === JSON.stringify(before.connections) && JSON.stringify(undone.cables) === JSON.stringify(before.cables));
await page.keyboard.press('Control+y');
check('Ctrl+Y powtarza zamianę', JSON.stringify((await state()).equipment) === JSON.stringify(after.equipment));
check('brak błędów strony', errors.length === 0, errors.slice(0, 2));

console.log(`\nreplace: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
