// Test: Obciążenia faz (#25) — fazy i prąd gniazd rozdzielnicy, wynik wspólnego silnika, przelotka zasilania, brak danych, eksport obwodów.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-power-ui.mjs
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
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5260, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5260/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/').replace(/^\//, ''); // ten sam URL modułu co w edytorze (wspólny katalog)
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sw-pwr-'));

// rozdzielnica (kategoria zasilanie), dwie lampy z przelotką zasilania, skrzynka bez danych o poborze
await E(async ([cu, cmu]) => {
  const c = await import(cu), { cmd } = await import(cmu), st = window.__editor.store, d = (n, m) => st.dispatch(n, m);
  const port = (label, order, direction) => ({ label, order, connectorKey: 'std/schuko', signalKeys: ['std/power-ac'], direction, side: 'auto', capacity: 1 });
  d('reg', (x) => { c.ensureRegistries(x, ['std/schuko', 'std/power-ac']); });
  d('r', cmd.addDefinition('eqd_r', { manufacturer: 'X', model: 'Rozdzielnica 32A', category: 'zasilanie', kind: 'physical', ports: { prt_in: port('IN', 1, 'in'), prt_o1: { ...port('OUT 1', 2, 'out'), electrical: { maxW: 3680 } }, prt_o2: port('OUT 2', 3, 'out') } }));
  d('l', cmd.addDefinition('eqd_l', { manufacturer: 'X', model: 'Lampa', category: 'oświetlenie', kind: 'physical', powerW: 1150, ports: { prt_pin: port('Power In', 1, 'in'), prt_pout: port('Power Thru', 2, 'out') }, internalLinks: [{ kind: 'loopthrough', a: 'prt_pin', b: 'prt_pout' }] }));
  d('b', cmd.addDefinition('eqd_b', { manufacturer: 'X', model: 'Skrzynka', category: 'wideo', kind: 'physical', ports: { prt_pin: port('Power In', 1, 'in') } }));
  d('i1', cmd.addInstance('eqd_r', 'R1', 'eqi_r')); d('i2', cmd.addInstance('eqd_l', 'Lampa 1', 'eqi_l1')); d('i3', cmd.addInstance('eqd_l', 'Lampa 2', 'eqi_l2')); d('i4', cmd.addInstance('eqd_b', 'Skrzynka', 'eqi_b'));
  const k = (a, ap, b, bp) => d('k', cmd.connect({ instanceId: a, portId: ap }, { instanceId: b, portId: bp }, 'std/power-ac'));
  k('eqi_r', 'prt_o1', 'eqi_l1', 'prt_pin'); k('eqi_l1', 'prt_pout', 'eqi_l2', 'prt_pin'); k('eqi_r', 'prt_o2', 'eqi_b', 'prt_pin');
  window.__editor.refresh();
}, [u('catalog/index.ts'), u('commands.ts')]);

await page.click('#b-burger'); await page.click('#b-power'); await page.waitForSelector('#powerdialog');
check('rozdzielnica rozpoznana, gniazda bez fazy zgłoszone', (await page.locator('.pw-distro').count()) === 1 && (await page.textContent('#pw-notes')).includes('bez ustawionej fazy'), await page.textContent('#pw-notes'));
check('odbiorniki z przelotką przypisane do gniazda', (await page.textContent('.pw-distro tr[data-port="prt_o1"]')).includes('Lampa 1, Lampa 2'));
check('stały dopisek o wynikach pomocniczych', (await page.textContent('#pw-disclaimer')).startsWith('Wyniki pomocnicze.'));
await page.selectOption('.pw-distro tr[data-port="prt_o1"] .pw-ph', 'l1');
await page.waitForFunction(() => window.__lastPower?.result?.outlets?.['eqi_r/prt_o1']);
const o1 = await E(() => window.__lastPower.result.outlets['eqi_r/prt_o1']);
check('L1: 2 × 1150 W / 230 V = 10 A z 16 A (z mocy portu 3680 W)', o1.l1A === 10 && o1.maxCurrentA === 16 && o1.state === 'ok', o1);
await page.fill('.pw-distro .pw-lim', '11'); await page.press('.pw-distro .pw-lim', 'Enter');
await page.waitForFunction(() => window.__lastPower?.result?.distros?.eqi_r?.inputMaxCurrentA === 11);
check('limit wejścia 11 A: blisko limitu', (await E(() => window.__lastPower.result.distros.eqi_r.state)) === 'near-limit' && (await page.locator('.pw-distro [data-state="near-limit"]').count()) >= 1);
await page.selectOption('.pw-distro tr[data-port="prt_o2"] .pw-ph', 'l2');
await page.waitForFunction(() => window.__lastPower?.noPower?.length === 1);
check('skrzynka bez danych o poborze: wymieniona, nie 0 W', (await page.textContent('#pw-notes')).includes('bez danych o poborze') && (await page.textContent('#pw-notes')).includes('Skrzynka'));
check('ustawienia zapisane w projekcie', JSON.stringify(await E(() => window.__editor.store.state.equipment.eqi_r.power)) === '{"outlets":{"prt_o1":{"phase":"l1"},"prt_o2":{"phase":"l2"}},"inputLimitA":11}', await E(() => window.__editor.store.state.equipment.eqi_r.power));
await page.screenshot({ path: path.join(out, 'sw-power.png') });
await page.click('#pw-circuits'); await page.waitForFunction(() => window.__lastCircuits);
const ci = await E(() => window.__lastCircuits);
check('obwody dla GC Measurements: stałe ID, faza, przewidywany prąd', ci.format === 'greencrew-circuits/1' && ci.circuits.length === 2 && ci.circuits[0].id === 'eqi_r/prt_o1' && ci.circuits[0].phase === 'L1' && ci.circuits[0].predictedA.l1 === 10, ci.circuits[0]);
await E(() => window.__editor.store.undo()); await page.click('#pw-close');
check('zmiana to krok cofania', JSON.stringify(await E(() => window.__editor.store.state.equipment.eqi_r.power)) === '{"outlets":{"prt_o1":{"phase":"l1"}},"inputLimitA":11}');

check('bez błędów strony', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
