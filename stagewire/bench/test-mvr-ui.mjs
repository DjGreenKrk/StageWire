// Test: MVR i GDTF (#26) — import pliku .gdtf do katalogu, adres DMX we właściwościach, eksport MVR i import tej sceny (round-trip), obca scena z elementami nieobsługiwanymi.
// Domyślnie Microsoft Edge (Windows). Uruchomienie: node bench/test-mvr-ui.mjs
// Inna przeglądarka: PW_CHANNEL=chromium (Chromium z Playwright) lub PW_EXECUTABLE=/ścieżka/do/chrome; PW_HEADLESS=1 bez okna.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import path from 'node:path';
import os from 'node:os';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8 } from 'fflate';
import { EDGE_ARGS } from './edge-args.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.env.SHOTS || process.env.TEMP || '.';
const server = await createServer({ root: path.join(root, 'web'), configFile: false, logLevel: 'error', server: { port: 5258, strictPort: true, fs: { allow: [root] } } });
await server.listen();
const launch = { headless: !!process.env.PW_HEADLESS, args: ['--window-size=1400,900', ...EDGE_ARGS] };
if (process.env.PW_EXECUTABLE) { launch.executablePath = process.env.PW_EXECUTABLE; launch.args.push('--no-sandbox'); } else if (process.env.PW_CHANNEL !== 'chromium') launch.channel = process.env.PW_CHANNEL || 'msedge';
const browser = await chromium.launch(launch);
const checks = []; const check = (n, ok, i) => { checks.push({ name: n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n}${i !== undefined ? ' — ' + JSON.stringify(i) : ''}`); };
const page = await (await browser.newContext({ viewport: { width: 1366, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => { errors.push(String(e)); console.log('BŁĄD STRONY', String(e).slice(0, 200)); });
await page.goto('http://localhost:5258/editor.html?new=1'); await page.waitForFunction(() => window.__editor?.ready);
const E = (fn, arg) => page.evaluate(fn, arg);
const u = (f) => '/@fs/' + path.join(root, 'src', f).split(path.sep).join('/').replace(/^\//, ''); // ten sam URL modułu co w edytorze (wspólny katalog)
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sw-mvr-'));

// syntetyczny GDTF (bez danych producenta)
const gdtfXml = `<GDTF DataVersion="1.2"><FixtureType Name="Spot T" LongName="Spot Testowy" Manufacturer="Fikcyjna" FixtureTypeID="00000000-0000-4000-8000-0000000000AA">
<PhysicalDescriptions><Properties><Weight Value="12"/></Properties><Connectors><Connector Name="DMX In" Type="XLR5"/><Connector Name="DMX Out" Type="XLR5"/><Connector Name="Power In" Type="PowerCon"/></Connectors></PhysicalDescriptions>
<Models><Model Name="B" Length="0.3" Width="0.3" Height="0.5"/></Models><Geometries><Geometry Name="B" Model="B"><WiringObject Name="PSU" ComponentType="Consumer" ElectricalPayLoad="300"/></Geometry></Geometries>
<DMXModes><DMXMode Name="Ext"><DMXChannels><DMXChannel DMXBreak="1" Offset="20"/></DMXChannels></DMXMode><DMXMode Name="Basic"><DMXChannels><DMXChannel DMXBreak="1" Offset="8"/></DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>`;
const gdtfFile = path.join(tmp, 'Fikcyjna@SpotT.gdtf');
writeFileSync(gdtfFile, zipSync({ 'description.xml': strToU8(gdtfXml) }));

await page.click('#b-burger'); await page.click('#b-mvr'); await page.waitForSelector('#mvrdialog');
await page.setInputFiles('#gd-file', gdtfFile); await page.waitForFunction(() => window.__lastGdtf);
check('GDTF zaimportowany do katalogu', (await E(() => window.__lastGdtf.ok)) === 1 && (await page.textContent('#gd-sum')).includes('Dodano do katalogu'), await page.textContent('#gd-sum'));
check('pakiet GDTF można zapisać', !(await page.isDisabled('#gd-save')));
await page.click('#mv-close');

// urządzenie z katalogu na planie
await E(async ([cu, pu]) => {
  const c = await import(cu), p = await import(pu), st = window.__editor.store;
  const e = c.catalogEntries.find((x) => x.packId === 'user-gdtf');
  st.dispatch('s', p.plan.addSpace('spc_a', 'Sala A', 20000, 15000));
  st.dispatch('d', c.addFromCatalog(e.key, 'Spot 1', 'eqi_s1'));
  st.dispatch('pl', p.plan.place('eqi_s1', 'spc_a', 4000, 6000, 90, 5000));
  window.__editor.refresh();
}, [u('catalog/index.ts'), u('plan.ts')]);
await E(() => window.__editor.selectNode('eqi_s1'));
await page.waitForSelector('#p-dmx-u');
check('pole adresu DMX z trybami z GDTF', (await page.locator('#p-dmx-mode option').allTextContents()).join('|') === 'Ext (20 kan.)|Basic (8 kan.)');
await page.fill('#p-dmx-u', '2'); await page.fill('#p-dmx-a', '101'); await page.press('#p-dmx-a', 'Enter');
await page.waitForFunction(() => window.__editor.store.state.equipment.eqi_s1.dmx?.address === 101);
await page.selectOption('#p-dmx-mode', 'Basic');
await page.waitForFunction(() => window.__editor.store.state.equipment.eqi_s1.dmx?.mode === 'Basic');
check('adres i tryb zapisane w projekcie', JSON.stringify(await E(() => window.__editor.store.state.equipment.eqi_s1.dmx)) === '{"universe":2,"address":101,"mode":"Basic"}');
check('zakres adresów we właściwościach', (await page.textContent('#p-dmx-info')).includes('2.101–108'), await page.textContent('#p-dmx-info'));
await page.fill('#p-dmx-a', '600'); await page.press('#p-dmx-a', 'Enter');
check('adres poza 1–512 odrzucony', (await E(() => window.__editor.store.state.equipment.eqi_s1.dmx.address)) === 101);
await page.screenshot({ path: path.join(out, 'sw-mvr-props.png') });

// eksport MVR
await page.click('#b-burger'); await page.click('#b-mvr'); await page.waitForSelector('#mvrdialog');
await page.click('#mv-export'); await page.waitForFunction(() => window.__lastMvr);
check('eksport: 1 oprawa', (await E(() => window.__lastMvr.report.exported)) === 1, await page.textContent('#mv-exsum'));
const mvrFile = path.join(tmp, 'scena.mvr');
writeFileSync(mvrFile, Buffer.from(await E(() => Array.from(window.__lastMvr.bytes))));
await page.click('#mv-close');

// zmiana położenia i adresu, potem import tej samej sceny przywraca stan
await E(() => { const st = window.__editor.store; st.dispatch('mv', (d) => { d.placements.plc_s1.position = { x: 100, y: 100, z: 0 }; d.placements.plc_s1.rotationDeg = 0; delete d.equipment.eqi_s1.dmx; }); });
await page.click('#b-burger'); await page.click('#b-mvr'); await page.waitForSelector('#mvrdialog');
await page.setInputFiles('#mv-file', mvrFile); await page.waitForFunction(() => window.__lastMvrPlan);
check('import własnej sceny: 1 aktualizacja, 0 nowych', JSON.stringify(await E(() => window.__lastMvrPlan)) === '{"update":1,"create":0,"missing":0,"unsupported":[]}', await E(() => window.__lastMvrPlan));
await page.click('#mv-apply');
const st = await E(() => ({ pl: window.__editor.store.state.placements.plc_s1, dmx: window.__editor.store.state.equipment.eqi_s1.dmx }));
check('round-trip: położenie, wysokość i obrót', st.pl.position.x === 4000 && st.pl.position.y === 6000 && st.pl.position.z === 5000 && st.pl.rotationDeg === 90, st.pl);
check('round-trip: adres i tryb', JSON.stringify(st.dmx) === '{"universe":2,"address":101,"mode":"Basic"}', st.dmx);
await E(() => { window.__editor.store.undo(); });
check('import to jeden krok cofania', (await E(() => window.__editor.store.state.placements.plc_s1.position.x)) === 100);

// obca scena: nowa oprawa z tym samym GDTF, druga bez definicji, elementy nieobsługiwane
const foreign = `<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="L" uuid="L1"><ChildList>
<Fixture name="Spot X" uuid="AAAAAAAA-0000-4000-8000-000000000001"><Matrix>{1,0,0}{0,1,0}{0,0,1}{2000,3000,4000}</Matrix><GDTFSpec>Fikcyjna@SpotT.gdtf</GDTFSpec><GDTFMode>Ext</GDTFMode><Addresses><Address break="0">1</Address></Addresses><FixtureID>7</FixtureID></Fixture>
<Fixture name="Wash" uuid="AAAAAAAA-0000-4000-8000-000000000002"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix><GDTFSpec>Inna@Wash.gdtf</GDTFSpec><GDTFMode>M</GDTFMode><Addresses/><FixtureID>8</FixtureID></Fixture>
<Truss name="T" uuid="T1"/></ChildList></Layer></Layers></Scene></GeneralSceneDescription>`;
const fFile = path.join(tmp, 'obca.mvr'); writeFileSync(fFile, zipSync({ 'GeneralSceneDescription.xml': strToU8(foreign) }));
await E(() => { window.__lastMvrPlan = undefined; });
await page.setInputFiles('#mv-file', fFile); await page.waitForFunction(() => window.__lastMvrPlan);
const fp = await E(() => window.__lastMvrPlan);
check('obca scena: 1 nowa, 1 bez definicji, Truss nieobsługiwany', fp.create === 1 && fp.missing === 1 && fp.unsupported.includes('Truss'), fp);
check('raport pokazuje nieobsługiwane elementy', (await page.textContent('#mv-sum')).includes('Truss ×1'));
await page.screenshot({ path: path.join(out, 'sw-mvr-import.png') });
await page.click('#mv-apply');
const nw = await E(() => Object.entries(window.__editor.store.state.equipment).filter(([, e]) => e.name === 'Spot X').map(([id, e]) => ({ id, e, pl: window.__editor.store.state.placements['plc_' + id.slice(id.indexOf('_') + 1)] })));
check('nowa oprawa: tag, adres, położenie', nw.length === 1 && nw[0].e.tag === '7' && nw[0].e.dmx?.address === 1 && nw[0].e.dmx?.mode === 'Ext' && nw[0].pl?.position.x === 2000, nw[0]);

check('bez błędów strony', errors.length === 0, errors);
await browser.close(); await server.close();
console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} kontroli`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
