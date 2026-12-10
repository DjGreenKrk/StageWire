// Test: okno „Sale i piętra” (ADR-067): piętra, sale bez obrysu, przypisanie urządzeń z listy, pole „Sala”, przełącznik ramek.
// Wymaga Microsoft Edge (Windows). Uruchomienie: node bench/test-rooms-ui.mjs
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { EDGE_ARGS } from './edge-args.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5241, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const browser = await chromium.launch({ channel: 'msedge', headless: false, args: ['--window-size=1400,900', ...EDGE_ARGS] });
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
page.on('pageerror', (e) => console.log('BŁĄD STRONY', String(e).slice(0, 200)));
await page.goto('http://localhost:5241/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const state = () => E(() => JSON.parse(JSON.stringify(window.__editor.store.state)));
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/');

await E(async ([cu, mu]) => {
  const c = await import(cu), m = await import(mu), st = window.__editor.store, d = (l, fn) => st.dispatch(l, fn);
  for (const [id, n] of [['eqi_c1', 'Kamera 1'], ['eqi_c2', 'Kamera 2']]) d('add', c.addFromCatalog('camera_sdi', n, id));
  d('add', c.addFromCatalog('video_switcher', 'Mikser', 'eqi_m'));
  d('c1', m.cmd.connect({ instanceId: 'eqi_c1', portId: 'prt_sdiout' }, { instanceId: 'eqi_m', portId: 'prt_sdiin1' }, 'std/sdi-3g'));
}, [u('catalog/index.ts'), u('commands.ts')]);

check('nowy projekt: ramki sal włączone', (await page.textContent('#b-rframes')).includes('wł.'));
await page.click('#b-rooms'); await page.waitForSelector('#roomsdialog');
await page.click('#r-floor'); await page.click('#r-floor');
let st = await state(); check('„+ Piętro” dodaje piętra Parter i Piętro 1', Object.values(st.floors ?? {}).map((f) => f.name).join('|') === 'Parter|Piętro 1');
await page.click('#r-room'); st = await state();
const room = Object.entries(st.spaces ?? {})[0];
check('„+ Sala” dodaje salę bez obrysu na ostatnim piętrze', !!room && !room[1].boundary && st.floors[room[1].floorId]?.name === 'Piętro 1');
await page.fill(`.r-sname[data-id="${room[0]}"]`, 'Rozdzielnia R2'); await page.press(`.r-sname[data-id="${room[0]}"]`, 'Tab');
await page.check('.r-obj[data-id="eqi_c1"]'); await page.check('.r-obj[data-id="eqi_m"]');
await page.selectOption('#r-target', room[0]); await page.click('#r-move'); st = await state();
check('„Przenieś zaznaczone do sali” przypisuje oba urządzenia', st.equipment.eqi_c1.assignedSpaceId === room[0] && st.equipment.eqi_m.assignedSpaceId === room[0]);
check('lista pokazuje lokalizację „P1 · Rozdzielnia R2” (Parter = P0)', (await page.textContent('#r-objs')).includes('P1 · Rozdzielnia R2'));
await page.screenshot({ path: path.join(out, 'sw-sale-1-okno.png') });
await page.click('#r-close');
await E(() => window.__editor.selectNode('eqi_m'));
check('panel właściwości: pole „Sala” z wybraną salą', (await page.$eval('#p-room', (e) => e.value)) === room[0]);
await page.selectOption('#p-room', ''); st = await state();
check('pole „Sala” → „Bez sali” usuwa przypisanie', st.equipment.eqi_m.assignedSpaceId === undefined);
await E(() => window.__editor.store.undo()); st = await state();
check('Ctrl+Z przywraca przypisanie', st.equipment.eqi_m.assignedSpaceId === room[0]);
await page.click('#b-rframes'); check('przełącznik wyłącza ramki', (await page.textContent('#b-rframes')).includes('wył.') && !(await state()).settings.roomFrames);
await page.click('#b-rframes'); check('przełącznik włącza ramki', (await state()).settings.roomFrames === true);
await page.click('#b-layout'); await page.screenshot({ path: path.join(out, 'sw-sale-2-schemat.png') });
await page.click('#b-groups'); await page.waitForSelector('#grpdialog');
check('przy ramkach sal przycisk „Grupy wg sal” jest ukryty', !(await page.isVisible('#g-rooms')));

console.log(`\nrooms: ${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
await browser.close(); await server.close(); process.exit(checks.every((c) => c.ok) ? 0 : 1);
