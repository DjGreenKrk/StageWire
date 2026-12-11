// Test: Rack Designer (#21) — kolizja głębokości w panelu, bilans z ciepłem i brakami, zestawienie z zaślepkami i akcesoriami,
// duplikowanie racka z potwierdzeniem, elewacja 1:1 (PDF z etykietą drzwi).
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-rackdesign-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5254, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5254/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

const dev = (key, model, depth, extra = {}) => ({ key, manufacturer: 'Fikcyjny', model, category: 'sieć', ...(depth ? { dimensionsMm: { width: 440, depth, height: 44 } } : {}), rackUnits: { heightU: 1, widthFraction: 1 }, ...extra,
  ports: [{ key: 'lan', label: 'LAN', connector: 'std/rj45', signals: ['std/ethernet'], direction: 'io' }], source: { kind: 'custom' } });
await E(async ([cu, ru, p]) => {
  const c = await import(cu), r = await import(ru), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  c.installPack(p);
  d('a', c.addFromCatalog('rd-ui/f', 'Wzmacniacz', 'eqi_f')); d('a', c.addFromCatalog('rd-ui/r', 'Switch tył', 'eqi_r')); d('a', c.addFromCatalog('rd-ui/n', 'Bez danych', 'eqi_n'));
  d('rack', r.rackCmd.addRack('rck_t', { name: 'Rack T', units: 8, depthMm: 600 }));
  d('m', r.rackCmd.mount('eqi_f', { rackId: 'rck_t', uStart: 1, face: 'front', slot: 'full' }));
  d('m', r.rackCmd.mount('eqi_r', { rackId: 'rck_t', uStart: 1, face: 'rear', slot: 'full' }));
  d('m', r.rackCmd.mount('eqi_n', { rackId: 'rck_t', uStart: 3, face: 'front', slot: 'full' }));
}, [u('catalog/index.ts'), u('racks.ts'), { format: 'stagewire-pack/1', id: 'rd-ui', name: 'RD UI', version: '1.0.0', license: 'własne', devices: [dev('f', 'Amp', 450, { weightKg: 10, powerW: 300 }), dev('r', 'Switch', 250, { weightKg: 2, powerW: 40 }), dev('n', 'Nieznany', 0)] }]);
await E(() => window.__editor.refresh());
await page.click('#b-rack'); await page.waitForSelector('#rackview', { state: 'visible' });

const depthTxt = await page.textContent('#rk-depth');
check('panel pokazuje kolizję głębokości (450 + 250 > 600 mm)', depthTxt.includes('Kolizje głębokości: 1') && depthTxt.includes('700 mm'), depthTxt);
const tot = await page.textContent('#rk-tot');
check('bilans: masa i moc ze znanych wartości z liczbą braków, ciepło w BTU/h', tot.includes('12 kg (+1 bez danych)') && tot.includes('340 W (+1 bez danych)') && tot.includes(`${Math.round(340 * 3.412)} BTU/h (+1 bez danych)`), tot);
check('walidacja zgłasza V-061', await E(async (vu) => (await import(vu)).validate(window.__editor.store.state).some((i) => i.ruleId === 'V-061'), u('validation.ts')));

// zestawienie
await page.click('#rk-bom'); await page.waitForSelector('#rackbom');
let bom = await page.textContent('#bom-rows');
check('zestawienie: urządzenia i zaślepki wolnych U (U2 = 1 U, U4–8 = 4 U + 1 U)', bom.includes('Fikcyjny Amp') && bom.includes('Zaślepka 19″ 1 U') && bom.includes('Zaślepka 19″ 4 U'), bom);
await page.selectOption('#bom-kind', 'shelf'); await page.fill('#bom-name', 'Półka 1U'); await page.fill('#bom-qty', '2'); await page.click('#bom-add');
bom = await page.textContent('#bom-rows');
check('dodane akcesorium jest w zestawieniu i w projekcie', bom.includes('Półka 1U') && (await E(() => window.__editor.store.state.racks.rck_t.accessories?.[0]?.qty)) === 2, bom);
await page.uncheck('#bom-blanks');
check('wyłączenie zaślepek usuwa je z zestawienia', !(await page.textContent('#bom-rows')).includes('Zaślepka'));
await page.screenshot({ path: path.join(out, 'sw-rack-bom.png') });
await page.click('#bom-close');

// duplikowanie z potwierdzeniem
const nRacks = () => E(() => Object.keys(window.__editor.store.state.racks).length);
await page.click('#rk-dup'); await page.waitForSelector('#dialog');
check('potwierdzenie duplikowania mówi o 3 urządzeniach', (await page.textContent('#dialog')).includes('3 urządzeniami'), await page.textContent('#dialog'));
await page.click('#dialog [data-id="no"]');
check('Anuluj nie tworzy kopii', (await nRacks()) === 1);
await page.click('#rk-dup'); await page.waitForSelector('#dialog'); await page.click('#dialog [data-id="go"]');
const dup = await E(() => { const s = window.__editor.store.state, id = Object.keys(s.racks).find((k) => k !== 'rck_t'); return { name: s.racks[id]?.name, n: Object.values(s.equipment).filter((e) => e.mount?.rackId === id).length, cur: window.__editor.rack.rackId() === id }; });
check('kopia „Rack T (2)” z 3 urządzeniami, wybrana w widoku', dup.name === 'Rack T (2)' && dup.n === 3 && dup.cur, dup);
await page.keyboard.press('Control+z');
check('Ctrl+Z cofa duplikowanie jednym krokiem', (await nRacks()) === 1 && (await E(() => Object.keys(window.__editor.store.state.equipment).length)) === 3);

// elewacja 1:1 (zapis przez Tauri nie działa w przeglądarce; sprawdzamy wygenerowany PDF)
await E(() => window.__editor.rack.setRack('rck_t'));
await page.click('#rk-elev');
await page.waitForFunction(() => window.__lastRackElevation, null, { timeout: 15000 });
const el = await E(() => window.__lastRackElevation);
check('elewacja: 3 strony (przód, tył, etykieta drzwi), wysokość strony > 8 × 44,45 mm', el.pages === 3 && el.pageMm.h > 8 * 44.45, el);

check('bez błędów strony', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
