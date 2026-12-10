// Test: zaznaczanie wielu bloków na schemacie (Ctrl+klik, Shift+ramka), wspólne przeciąganie z jednym cofnięciem, „Przenieś do sali” dla zaznaczenia.
// Wymaga Microsoft Edge (Windows). Uruchomienie: node bench/test-multiselect-ui.mjs
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { EDGE_ARGS } from './edge-args.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5242, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: false, args: ['--window-size=1400,900', ...EDGE_ARGS] });
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
page.on('pageerror', (e) => console.log('BŁĄD STRONY', String(e).slice(0, 200)));
await page.goto('http://localhost:5242/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const state = () => E(() => JSON.parse(JSON.stringify(window.__editor.store.state)));
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');
const pos = async (id) => Object.values((await state()).views.viw_main.nodes).find((n) => n.instanceId === id);
const head = (id) => E((i) => window.__editor.nodeScreen(i).header, id);
const box = async () => (await page.locator('#stage').boundingBox());

await E(async ([cu, pu, lu]) => {
  const c = await import(cu), pl = await import(pu), l = await import(lu), st = window.__editor.store, d = (n, fn) => st.dispatch(n, fn);
  for (const [id, n] of [['eqi_c1', 'Kamera 1'], ['eqi_c2', 'Kamera 2'], ['eqi_c3', 'Kamera 3']]) d('add', c.addFromCatalog('camera_sdi', n, id));
  d('r', pl.plan.addRoom('spc_r', 'Rozdzielnia R2'));
  d('lay', l.setNodePositions({ eqi_c1: { x: 0, y: 0 }, eqi_c2: { x: 0, y: 120 }, eqi_c3: { x: 400, y: 0 } }));
}, [u('catalog/index.ts'), u('plan.ts'), u('layout.ts')]);
await E(() => window.__editor.refresh());
await page.keyboard.press('Escape');

const s0 = await box(), at = async (id) => { const [x, y] = await head(id); return [s0.x + x, s0.y + y]; };
// Ctrl+klik
let [x, y] = await at('eqi_c1'); await page.mouse.click(x, y);
[x, y] = await at('eqi_c2'); await page.keyboard.down('Control'); await page.mouse.click(x, y); await page.keyboard.up('Control');
check('Ctrl+klik: panel „Zaznaczono 2 bloków”', (await page.textContent('#props')).includes('Zaznaczono 2'));
// wspólne przeciąganie
const p1 = await pos('eqi_c1'), p2 = await pos('eqi_c2');
[x, y] = await at('eqi_c1'); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y + 40, { steps: 6 }); await page.mouse.up();
const q1 = await pos('eqi_c1'), q2 = await pos('eqi_c2');
check('przeciągnięcie przesuwa oba bloki o ten sam wektor', q1.x - p1.x === q2.x - p2.x && q1.y - p1.y === q2.y - p2.y && q1.x !== p1.x, [q1.x - p1.x, q2.x - p2.x]);
await page.keyboard.press('Control+z');
check('jedno Ctrl+Z cofa przesunięcie obu', (await pos('eqi_c1')).x === p1.x && (await pos('eqi_c2')).x === p2.x);
// Esc czyści
await page.keyboard.press('Escape'); check('Esc czyści zaznaczenie (panel zaznaczenia znika)', !(await page.isVisible('#props')) || !(await page.textContent('#props')).includes('Zaznaczono'));
// Shift+ramka wokół c1 i c2 (nie c3)
const [ax, ay] = await at('eqi_c1'), [, by] = await at('eqi_c2');
await page.keyboard.down('Shift'); await page.mouse.move(ax - 120, ay - 40); await page.mouse.down(); await page.mouse.move(ax + 140, by + 120, { steps: 6 }); await page.mouse.up(); await page.keyboard.up('Shift');
check('Shift+ramka zaznacza bloki w całości w ramce', (await page.textContent('#props')).includes('Zaznaczono 2'));
await page.screenshot({ path: path.join(out, 'sw-zaznaczenie-1.png') });
// przenieś do sali
await page.selectOption('#m-room', 'spc_r'); await page.click('#m-move'); const st = await state();
check('„Przenieś do sali” przypisuje całe zaznaczenie', st.equipment.eqi_c1.assignedSpaceId === 'spc_r' && st.equipment.eqi_c2.assignedSpaceId === 'spc_r' && !st.equipment.eqi_c3.assignedSpaceId);

console.log(`\nmultiselect: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
