// Test: Szablony systemów — zapis zaznaczenia, wstawienie dwa razy, jedno Ctrl+Z cofa wstawienie.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-templates-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5253, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5253/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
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
await E(() => localStorage.removeItem('stagewire.templates'));
const nEq = () => E(() => Object.keys(window.__editor.store.state.equipment).length);
const nCx = () => E(() => Object.keys(window.__editor.store.state.connections).length);

// zaznacz oba bloki (klik + Ctrl+klik) → „Zapisz jako szablon…”
const s0 = await page.locator('#stage').boundingBox();
const hk = await E(() => window.__editor.nodeScreen('eqi_k').header), hb = await E(() => window.__editor.nodeScreen('eqi_b').header);
await page.mouse.click(s0.x + hk[0], s0.y + hk[1]);
await page.keyboard.down('Control'); await page.mouse.click(s0.x + hb[0], s0.y + hb[1]); await page.keyboard.up('Control');
check('panel zaznaczenia ma „Zapisz jako szablon…”', await page.isVisible('#m-tpl'));
await page.click('#m-tpl');
await page.fill('#tp-name', 'Kamera i mikser');
await page.click('#tp-save');
check('szablon zapisany w bibliotece', (await E(() => JSON.parse(localStorage.getItem('stagewire.templates')).length)) === 1);

const e0 = await nEq(), c0 = await nCx();
for (let i = 0; i < 2; i++) {
  await page.click('#b-burger'); await page.click('#b-templates');
  if (i === 0) check('Menu → Szablony systemów… pokazuje szablon', (await page.textContent('#tl-rows')).includes('Kamera i mikser'));
  await page.click('#tl-rows button[data-act="ins"]');
}
check('dwa wstawienia: +4 urządzenia i +2 połączenia', (await nEq()) === e0 + 4 && (await nCx()) === c0 + 2, [await nEq(), await nCx()]);
await page.screenshot({ path: path.join(out, 'sw-templates-1.png') });
await page.mouse.click(s0.x + 5, s0.y + s0.height - 5);
await page.keyboard.press('Control+z');
check('jedno Ctrl+Z cofa całe drugie wstawienie', (await nEq()) === e0 + 2 && (await nCx()) === c0 + 1);
check('brak błędów strony', errors.length === 0, errors.slice(0, 2));

console.log(`\ntemplates: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
