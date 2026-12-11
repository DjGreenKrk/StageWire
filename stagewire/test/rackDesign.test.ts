import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { installPack, unloadPack, addFromCatalog } from '../src/catalog/index.ts';
import { rackCmd, type Mount } from '../src/racks.ts';
import { depthCheck, rackBalance, blankPanels, rackBom, bomCsv, rackDesignCmd, duplicatePlan, duplicateRack, fmtKnown } from '../src/rackDesign.ts';
import { rackElevationPdf, elevationPage } from '../src/rackElevationPdf.ts';
import { validate } from '../src/validation.ts';
import { schemaErrors } from '../src/format.ts';
import { Store } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { syntheticProject } from '../src/synthetic.ts';

const dev = (key: string, model: string, heightU: number, depth: number | undefined, extra: object = {}) => ({
  key, manufacturer: 'Fikcyjny', model, category: 'sieć', ...(depth !== undefined ? { dimensionsMm: { width: 440, depth, height: 44 * heightU } } : {}), rackUnits: { heightU, widthFraction: 1 }, ...extra,
  ports: [{ key: 'lan', label: 'LAN', connector: 'std/rj45', signals: ['std/ethernet'], direction: 'io' }], source: { kind: 'custom' },
});
const pack = { format: 'stagewire-pack/1', id: 'rd-test', name: 'RD test', version: '1.0.0', license: 'własne', devices: [
  dev('front', 'Przedni', 1, 400, { weightKg: 5, powerW: 100 }), dev('rear', 'Tylny', 1, 300, { weightKg: 3, powerW: 50 }),
  dev('short', 'Krótki', 2, 150, { weightKg: 2 }), dev('nodepth', 'Bez głębokości', 1, undefined, { powerW: 20 }), dev('huge', 'Wielki', 1, 900),
] };
beforeAll(() => { const r = installPack(pack); expect(r.errors).toEqual([]); });
afterAll(() => unloadPack('rd-test'));
const font = (f: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url))));
const fonts = { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') };

function setup(depthMm = 600) {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.equipment = {}; p.connections = {}; p.cables = {};
  const s = new Store(p, { invariants: 'both' });
  const add = (key: string, id: string) => s.dispatch('a', addFromCatalog('rd-test/' + key, id, id));
  add('front', 'eqi_f'); add('rear', 'eqi_r'); add('short', 'eqi_s'); add('nodepth', 'eqi_n'); add('huge', 'eqi_h');
  s.dispatch('rack', rackCmd.addRack('rck_a', { name: 'Rack A', units: 10, ...(depthMm ? { depthMm } : {}) }));
  return s;
}
const M = (uStart: number, face: Mount['face'] = 'front'): Mount => ({ rackId: 'rck_a', uStart, face, slot: 'full' });

describe('kolizje głębokości', () => {
  it('przód 400 + tył 300 > 600 mm to kolizja i ostrzeżenie V-061', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_r', M(1, 'rear')));
    const d = depthCheck(s.state, 'rck_a');
    expect(d.issues).toHaveLength(1); expect(d.issues[0]).toMatchObject({ kind: 'collision', needMm: 700, rackMm: 600 });
    expect(validate(s.state).filter((i) => i.ruleId === 'V-061')).toHaveLength(1);
  });
  it('mieści się: brak kolizji; inne U: para nie jest sprawdzana', () => {
    const s = setup(800); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_r', M(1, 'rear')));
    expect(depthCheck(s.state, 'rck_a')).toMatchObject({ issues: [], unknown: [], checkedPairs: 1 });
    const t = setup(); t.dispatch('m', rackCmd.mount('eqi_f', M(1))); t.dispatch('m', rackCmd.mount('eqi_r', M(2, 'rear')));
    expect(depthCheck(t.state, 'rck_a').checkedPairs).toBe(0);
  });
  it('brak głębokości urządzenia albo racka = „nie da się ocenić” (V-062), nie „brak kolizji”', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_n', M(1, 'rear')));
    const d = depthCheck(s.state, 'rck_a'); expect(d.issues).toEqual([]); expect(d.unknown).toHaveLength(1); expect(d.unknown[0].text).toContain('brak głębokości „eqi_n”');
    expect(validate(s.state).some((i) => i.ruleId === 'V-062')).toBe(true);
    const t = setup(0); t.dispatch('m', rackCmd.mount('eqi_f', M(1))); t.dispatch('m', rackCmd.mount('eqi_r', M(1, 'rear')));
    expect(depthCheck(t.state, 'rck_a').unknown[0].text).toContain('brak głębokości racka');
  });
  it('urządzenie głębsze niż rack', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_h', M(5)));
    expect(depthCheck(s.state, 'rck_a').issues[0]).toMatchObject({ kind: 'too-deep', needMm: 900 });
  });
});

describe('bilanse', () => {
  it('suma ze znanych wartości i liczba braków; ciepło = W × 3,412', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_s', M(2))); s.dispatch('m', rackCmd.mount('eqi_n', M(4)));
    const b = rackBalance(s.state, 'rck_a');
    expect(b).toMatchObject({ weightKg: 7, weightUnknown: 1, powerW: 120, powerUnknown: 1, heatBtuH: Math.round(120 * 3.412), heatUnknown: 1 });
    expect(fmtKnown(b.weightKg, b.weightUnknown, b.devices, 'kg')).toBe('7 kg (+1 bez danych)');
    expect(fmtKnown(0, 2, 2, 'W')).toBe('brak danych');
  });
});

describe('zaślepki i BOM', () => {
  it('wolne U na przodzie dzielone na 4/3/2/1 U; tył nie zasłania przodu', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_s', M(4))); s.dispatch('m', rackCmd.mount('eqi_r', M(2, 'rear')));
    // zajęte z przodu: 1, 4–5; wolne 2–3 (2 U) i 6–10 (5 U = 4 + 1)
    expect(blankPanels(s.state, 'rck_a')).toEqual([{ uStart: 2, heightU: 2 }, { uStart: 6, heightU: 4 }, { uStart: 10, heightU: 1 }]);
  });
  it('BOM: urządzenia, zaślepki, akcesoria, nakrętki; CSV', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_r', M(2)));
    s.dispatch('acc', rackDesignCmd.setAccessories('rck_a', [{ kind: 'shelf', name: 'Półka 1U wentylowana', qty: 2 }, { kind: 'power', name: 'Listwa 8× Schuko', qty: 1 }]));
    const bom = rackBom(s.state, 'rck_a');
    expect(bom.filter((r) => r.group === 'urządzenie').map((r) => r.name)).toEqual(['Fikcyjny Przedni', 'Fikcyjny Tylny']);
    expect(bom.filter((r) => r.group === 'zaślepka')).toEqual([{ group: 'zaślepka', name: 'Zaślepka 19″ 4 U', qty: 2, note: 'przód, wolne U' }]);
    expect(bom.find((r) => r.name === 'Półka 1U wentylowana')?.qty).toBe(2);
    expect(bom.find((r) => r.group === 'montaż')?.qty).toBe((2 + 2) * 4);
    expect(bomCsv(bom)).toContain('zaślepka;Zaślepka 19″ 4 U;2;przód, wolne U');
    expect(schemaErrors(s.state)).toEqual([]);
    s.dispatch('nb', rackDesignCmd.setBlanks('rck_a', false)); expect(rackBom(s.state, 'rck_a').some((r) => r.group === 'zaślepka')).toBe(false);
    expect(() => s.dispatch('bad', rackDesignCmd.setAccessories('rck_a', [{ kind: 'shelf', name: 'x', qty: 0 }]))).toThrow();
  });
});

describe('duplikowanie', () => {
  it('nowe ID i nazwy, te same U, połączenia wewnętrzne kopiowane bez numerów kabli, zewnętrzne nie', () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_r', M(2)));
    const port = (iid: string) => Object.keys(s.state.definitions[s.state.equipment[iid].definitionId].revisions[String(s.state.equipment[iid].definitionRevision)].ports)[0];
    s.dispatch('c', cmd.connect({ instanceId: 'eqi_f', portId: port('eqi_f') }, { instanceId: 'eqi_r', portId: port('eqi_r') }, 'std/ethernet'));
    const cab = Object.values(s.state.connections)[0].cableId; if (cab) s.dispatch('n', cmd.setCableNumber(cab, 'K-1'));
    s.dispatch('c2', cmd.connect({ instanceId: 'eqi_s', portId: port('eqi_s') }, { instanceId: 'eqi_h', portId: port('eqi_h') }, 'std/ethernet'));
    s.dispatch('m', rackCmd.mount('eqi_s', M(3)));
    expect(duplicatePlan(s.state, 'rck_a')).toEqual({ devices: 3, cabinetsSkipped: 0, internal: 1, external: 1 });
    let ids: Record<string, string> = {};
    const before = { eq: Object.keys(s.state.equipment).length, cx: Object.keys(s.state.connections).length };
    s.dispatch('dup', duplicateRack('rck_a', 'rck_b', (m) => { ids = m; }));
    const S = s.state;
    expect(S.racks!.rck_b.name).toBe('Rack A (2)');
    expect(Object.keys(S.equipment).length).toBe(before.eq + 3);
    expect(Object.keys(S.connections).length).toBe(before.cx + 1);
    expect(S.equipment[ids.eqi_f]).toMatchObject({ name: 'eqi_f (2)', mount: { rackId: 'rck_b', uStart: 1 } });
    const nc = Object.values(S.connections).find((c) => c.from.instanceId === ids.eqi_f)!;
    expect(nc.to.instanceId).toBe(ids.eqi_r);
    if (nc.cableId) { expect(nc.cableId).not.toBe(cab); expect(S.cables[nc.cableId].number).toBeUndefined(); }
    expect(Object.values(S.connections).some((c) => c.from.instanceId === ids.eqi_s || c.to.instanceId === ids.eqi_s)).toBe(false);
    expect(schemaErrors(S)).toEqual([]);
    expect(validate(S).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('elewacja 1:1', () => {
  it('strony przód i tył w skali 1:1 oraz etykieta drzwi A5', async () => {
    const s = setup(); s.dispatch('m', rackCmd.mount('eqi_f', M(1))); s.dispatch('m', rackCmd.mount('eqi_r', M(2, 'rear')));
    const r = await rackElevationPdf(s.state, 'rck_a', { fonts, projectName: 'Próba', date: '2026-12-10' });
    expect(r.pages).toBe(3);
    const doc = await PDFDocument.load(r.bytes), pg = elevationPage(s.state.racks!.rck_a as any);
    const [w, h] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
    expect(w / (72 / 25.4)).toBeCloseTo(pg.w, 1); expect(h / (72 / 25.4)).toBeCloseTo(pg.h, 1);
    expect(pg.h).toBeGreaterThan(10 * 44.45);
    expect(doc.getPage(2).getWidth() / (72 / 25.4)).toBeCloseTo(210, 1);
  });
});
