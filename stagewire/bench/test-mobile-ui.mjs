// Test: Podgląd mobilny (#24) — eksport HTML z edytora, otwarcie offline na emulowanym telefonie (Pixel 7 i iPhone 14),
// lista kabli, wyszukiwanie, karta kabla, kod QR z etykiety (własny, z innego projektu, obcy), zdjęcie etykiety przez jsQR, schemat.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-mobile-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium, devices } from 'playwright-core';
import path from 'node:path';
import os from 'node:os';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5257, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5257/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

await E(async ([cu, mu]) => {
  const c = await import(cu), m = await import(mu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  d('b', c.addFromCatalog('video_switcher', 'Mikser', 'eqi_b')); d('k', c.addFromCatalog('camera_sdi', 'Kamera 1', 'eqi_k1'));
  const S = st.state, ports = (iid) => Object.entries(S.definitions[S.equipment[iid].definitionId].revisions[String(S.equipment[iid].definitionRevision)].ports);
  d('c', m.cmd.connect({ instanceId: 'eqi_k1', portId: ports('eqi_k1').find(([, p]) => p.direction === 'out' && p.signalKeys.includes('std/sdi-3g'))[0] }, { instanceId: 'eqi_b', portId: ports('eqi_b').find(([, p]) => p.label === 'SDI IN 1')[0] }, 'std/sdi-3g'));
  d('n', m.cmd.numberMissingCables());
}, [u('catalog/index.ts'), u('commands.ts')]);
await E(() => window.__editor.refresh());
await page.click('#b-burger'); await page.click('#b-mobile');
await page.waitForFunction(() => window.__mobileHtml, null, { timeout: 15000 });
const html = await E(() => window.__mobileHtml);
const info = await E(() => { const s = window.__editor.store.state, [id, c] = Object.entries(s.cables)[0]; return { pid: s.id, cid: id, num: c.number }; });
check('eksport HTML z menu z wbudowanym jsQR', html.includes('<!doctype html>') && html.includes('jsQR'), html.length);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sw-mobile-')), file = path.join(tmp, 'podglad.html'); writeFileSync(file, html);
const url = pathToFileURL(file).href;
// kod QR do testu zdjęcia: generowany przez qrcode-generator na stronie edytora
const qrPng = await E(async ([qu, text]) => {
  const q = await import(qu), mtx = q.qrMatrix(text), n = mtx.length, k = 8, quiet = 4, cv = document.createElement('canvas'); cv.width = cv.height = (n + 2 * quiet) * k;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
  mtx.forEach((row, y) => row.forEach((on, x) => { if (on) g.fillRect((x + quiet) * k, (y + quiet) * k, k, k); }));
  return cv.toDataURL('image/png');
}, [u('qr.ts'), `stagewire:${info.pid}/${info.cid}`]);
const pngFile = path.join(tmp, 'etykieta.png'); writeFileSync(pngFile, Buffer.from(qrPng.split(',')[1], 'base64'));

for (const name of ['Pixel 7', 'iPhone 14']) {
  const { defaultBrowserType, ...dev } = devices[name];
  const ctx = await browser.newContext({ ...dev }); await ctx.setOffline(true);
  const m = await ctx.newPage(); const errs = []; m.on('pageerror', (e) => errs.push(String(e)));
  await m.goto(url);
  check(`${name}: działa bez sieci, lista kabli`, (await m.locator('#clist .it').count()) === 1 && (await m.textContent('#h-meta')).includes('Tylko odczyt'));
  await m.fill('#q', 'mikser'); check(`${name}: wyszukiwanie`, (await m.locator('#clist .it').count()) === 1);
  await m.fill('#q', 'zzz'); check(`${name}: wyszukiwanie bez wyników`, (await m.locator('#clist .it').count()) === 0); await m.fill('#q', '');
  await m.click('#clist .it'); check(`${name}: karta kabla z końcami`, (await m.textContent('#card')).includes('Koniec A') && m.url().includes('#cable='));
  await m.goBack(); check(`${name}: Wróć do listy`, await m.isVisible('#clist'));
  const r1 = await m.evaluate((t) => window.__handleCode(t), `stagewire:${info.pid}/${info.cid}`);
  check(`${name}: kod z etykiety otwiera właściwy kabel`, r1 === 'ok' && (await m.getAttribute('#card', 'data-cable')) === info.cid);
  const r2 = await m.evaluate(() => window.__handleCode('stagewire:prj_inny/cbl_1'));
  check(`${name}: kod z innego projektu daje jasny komunikat`, r2 === 'other-project' && (await m.textContent('#card')).includes('innego projektu'));
  const r3 = await m.evaluate(() => window.__handleCode('https://example.com'));
  check(`${name}: obcy kod`, r3 === 'foreign');
  await m.click('nav [data-tab="cables"]');
  await m.click('#scan'); await m.setInputFiles('#photo', pngFile);
  await m.waitForFunction(() => window.__lastScan, null, { timeout: 10000 }).catch(() => {});
  check(`${name}: zdjęcie etykiety dekodowane (jsQR) i otwiera kartę`, (await m.getAttribute('#card', 'data-cable')) === info.cid && !(await m.isVisible('#scanner')), await m.evaluate(() => window.__lastScan));
  await m.click('nav [data-tab="diagram"]'); check(`${name}: schemat SVG z blokami`, (await m.locator('#svgwrap svg [data-id="eqi_b"]').count()) > 0);
  await m.click('nav [data-tab="devices"]'); await m.click('#dlist .it >> text=Mikser'); check(`${name}: karta urządzenia z kablem`, (await m.locator('#card .it').count()) === 1);
  await m.screenshot({ path: path.join(out, `sw-mobile-${name.replace(' ', '')}.png`) });
  check(`${name}: bez błędów strony`, errs.length === 0, errs);
  await ctx.close();
}
check('bez błędów edytora', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
