// Test: Kreator patch panelu — podgląd, kolizje, zapis w Moich urządzeniach i wstawienie do projektu.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-patchpanel-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5252, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5252/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const count = (sel) => page.locator(sel).count();

await page.click('#b-newpp');
check('przycisk „+ Patch panel…” otwiera kreator', await page.isVisible('#ppdialog'));
check('domyślnie 19″ 1U, 16 XLR: 16 otworów w podglądzie, bez błędów', (await count('#pp-prev svg circle[stroke]')) === 16 && (await count('#pp-msg [data-err]')) === 0);
await page.fill('#pp-pitch', '20');
check('rozstaw 20 mm: kolizja otworów, zapis zablokowany', (await page.textContent('#pp-msg')).includes('Kolizja otworów') && await page.isDisabled('#pp-saveadd'));
await page.fill('#pp-pitch', '');
await page.fill('#pp-model', 'PP Test 16');
check('po poprawce zapis możliwy', !(await page.isDisabled('#pp-saveadd')));
await page.screenshot({ path: path.join(out, 'sw-patchpanel-1.png') });
await page.click('#pp-saveadd');
await page.waitForTimeout(200);
const st = await E(() => { const S = window.__editor.store.state; const e = Object.values(S.equipment)[0]; const rev = e && S.definitions[e.definitionId].revisions[String(e.definitionRevision)]; return e ? { name: e.name, ports: Object.keys(rev.ports).length, links: rev.internalLinks?.length } : null; });
check('panel wstawiony do projektu: 32 porty i 16 przelotek', !!st && st.ports === 32 && st.links === 16, st);
check('brak błędów strony', errors.length === 0, errors.slice(0, 2));

console.log(`\npatchpanel: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
