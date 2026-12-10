// Test: Signal Trace — okno „Śledź sygnał…”, lista końców toru, podświetlenie na schemacie, Esc wyłącza podświetlenie.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-trace-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5251, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5251/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

// kamera → mikser (SDI IN 1); mikser jest urządzeniem aktywnym bez połączeń wewnętrznych
await E(async ([cu, lu, mu]) => {
  const c = await import(cu), l = await import(lu), m = await import(mu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  d('b', c.addFromCatalog('video_switcher', 'Mikser', 'eqi_b')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_k'));
  d('lay', l.setNodePositions({ eqi_b: { x: 420, y: 0 }, eqi_k: { x: 0, y: 0 } }));
  const S = st.state, ports = (iid) => Object.entries(S.definitions[S.equipment[iid].definitionId].revisions[String(S.equipment[iid].definitionRevision)].ports);
  const kout = ports('eqi_k').find(([, p]) => p.direction === 'out' && p.signalKeys.includes('std/sdi-3g'))[0];
  const bin = ports('eqi_b').find(([, p]) => p.label === 'SDI IN 1')[0];
  d('cam', m.cmd.connect({ instanceId: 'eqi_k', portId: kout }, { instanceId: 'eqi_b', portId: bin }, 'std/sdi-3g'));
}, [u('catalog/index.ts'), u('layout.ts'), u('commands.ts')]);
await E(() => window.__editor.refresh());
await page.keyboard.press('Escape');

const s0 = await page.locator('#stage').boundingBox();
const [hx, hy] = await E(() => window.__editor.nodeScreen('eqi_k').header);
await page.mouse.click(s0.x + hx, s0.y + hy);
check('panel urządzenia ma „Śledź sygnał…”', await page.isVisible('#p-trace'));
await page.click('#p-trace');
check('okno Signal Trace otwarte', await page.isVisible('#tracedialog'));
const ends = await page.$$eval('#tr-ends tr', (rs) => rs.map((r) => [r.dataset.end, r.cells[0].textContent]));
check('koniec toru: mikser jako urządzenie aktywne (stan nieznany)', ends.length === 1 && ends[0][0] === 'active' && ends[0][1].startsWith('Mikser'), ends);
check('podświetlono 1 połączenie', (await E(() => window.__editor.traced().length)) === 1);
await page.screenshot({ path: path.join(out, 'sw-trace-1.png') });
await page.click('#tr-close');
check('okno zamknięte, podświetlenie zostaje', !(await page.isVisible('#tracedialog')) && (await E(() => window.__editor.traced().length)) === 1);
await page.mouse.click(s0.x + 5, s0.y + s0.height - 5);
await page.keyboard.press('Escape');
check('Esc wyłącza podświetlenie', (await E(() => window.__editor.traced().length)) === 0);
check('brak błędów strony', errors.length === 0, errors.slice(0, 2));

console.log(`\ntrace: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
