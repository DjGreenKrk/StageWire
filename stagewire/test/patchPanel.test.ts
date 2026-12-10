import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFArray, decodePDFRawStream, type PDFRawStream } from 'pdf-lib';
import { panelLayout, panelDevice, panelDxf, specFromDevice, U_MM, type PanelSpec } from '../src/patchPanel.ts';
import { patchPanelPdf, drawingOrigin } from '../src/patchPanelPdf.ts';
import { checkDevice, mergeIntoMine, MY_PACK_ID } from '../src/deviceBuild.ts';
import { starterRegistries, installPack, catalogEntries } from '../src/catalog/index.ts';
import { libraryUpdates, updateFromCatalog } from '../src/definitions.ts';
import { addFromCatalog } from '../src/catalog/index.ts';
import { Store } from '../src/store.ts';
import { syntheticProject } from '../src/synthetic.ts';
import { definitionIdOf } from '../src/pack.ts';
import { traceSignal } from '../src/signalTrace.ts';

const xlr16: PanelSpec = { model: 'PP-16XLR', standard: '19', heightU: 1, groups: [{ type: 'xlr3', count: 16 }] };
const font = (f: string) => new Uint8Array(readFileSync(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url)));

describe('Kreator patch paneli: geometria', () => {
  it('19″ 1U z 16 XLR mieści się bez kolizji, symetrycznie', () => {
    const L = panelLayout(xlr16);
    expect(L.errors).toEqual([]);
    expect(L.width).toBe(482.6); expect(L.height).toBeCloseTo(U_MM - 0.8, 1);
    expect(L.slots).toHaveLength(16); expect(L.rows).toBe(1); expect(L.pitch).toBe(27);
    expect(L.slots[0].cx + L.slots[15].cx).toBeCloseTo(482.6, 6); // symetria względem osi panelu
    expect(L.slots[0].cy).toBeCloseTo(L.height / 2, 1);
    expect(L.mountHoles.map((h) => h.cx)).toEqual([8.75, 473.85, 8.75, 473.85]);
  });
  it('ostrzega o kolizji otworów i przekroczeniu szerokości i wysokości', () => {
    expect(panelLayout({ ...xlr16, pitchMm: 20 }).errors.join()).toMatch(/Kolizja otworów: XLR 1 i XLR 2/);
    expect(panelLayout({ ...xlr16, groups: [{ type: 'xlr3', count: 17 }], rows: 1 }).errors.join()).toMatch(/nie mieszczą się na szerokości/);
    expect(panelLayout({ ...xlr16, groups: [{ type: 'xlr3', count: 20 }] }).errors.join()).toMatch(/nie mieszczą się na wysokości/);
    const two = panelLayout({ ...xlr16, heightU: 2, groups: [{ type: 'xlr3', count: 32 }] });
    expect(two.errors).toEqual([]); expect(two.rows).toBe(2);
  });
  it('mieszane złącza i numeracja grup o tej samej etykiecie', () => {
    const L = panelLayout({ model: 'Mix', standard: '19', heightU: 1, groups: [{ type: 'ethercon', count: 4 }, { type: 'keystone-rj45', count: 2 }, { type: 'bnc', count: 4 }] });
    expect(L.errors).toEqual([]);
    expect(L.slots.map((s) => s.label)).toEqual(['LAN 1', 'LAN 2', 'LAN 3', 'LAN 4', 'LAN 5', 'LAN 6', 'SDI 1', 'SDI 2', 'SDI 3', 'SDI 4']);
  });
});

describe('Kreator patch paneli: definicja', () => {
  it('port przód i tył na złącze, przelotka passthrough; definicja przechodzi walidację pakietu', () => {
    const d = panelDevice(xlr16, 'pp-16xlr');
    expect(d.ports).toHaveLength(32);
    expect(d.internalLinks).toHaveLength(16);
    expect(d.internalLinks![0]).toEqual({ kind: 'passthrough', a: 'xlr-1-f', b: 'xlr-1-r' });
    expect(d.rackUnits).toEqual({ heightU: 1, widthFraction: 1 });
    const rep = checkDevice(d, starterRegistries);
    expect(rep.errors).toEqual([]);
    expect(specFromDevice(d)).toMatchObject({ standard: '19', heightU: 1, groups: [{ type: 'xlr3', count: 16, label: 'XLR' }] });
  });
  it('w projekcie: Signal Trace przechodzi przez panel; ponowna edycja = nowa rewizja przez aktualizację z biblioteki', () => {
    const v1 = mergeIntoMine(undefined, [panelDevice(xlr16, 'pp-16xlr')], starterRegistries).pack;
    expect(installPack(v1).errors).toEqual([]);
    const key = `${MY_PACK_ID}/pp-16xlr`, defId = definitionIdOf(MY_PACK_ID, 'pp-16xlr');
    expect(catalogEntries.some((e) => e.key === key)).toBe(true);
    const p = syntheticProject(0, 0); p.definitions = {};
    const s = new Store(p);
    s.dispatch('panel', addFromCatalog(key, 'PP1', 'eqi_pp'));
    const t = traceSignal(s.state, { instanceId: 'eqi_pp', portId: 'prt_xlr1f' });
    expect(t.ends.map((e) => [e.kind, s.state.equipment[t.hops[e.hop].ref.instanceId].name, t.hops[e.hop].ref.portId])).toEqual([['open', 'PP1', 'prt_xlr1r']]);
    // edycja: 8 XLR + 8 DMX
    const v2 = mergeIntoMine(v1, [panelDevice({ ...xlr16, groups: [{ type: 'xlr3', count: 8 }, { type: 'xlr5', count: 8 }] }, 'pp-16xlr')], starterRegistries, () => 'replace').pack;
    expect(installPack(v2).errors).toEqual([]);
    expect(libraryUpdates(s.state).map((u) => u.defId)).toEqual([defId]);
    s.dispatch('aktualizacja', updateFromCatalog(defId, 'all'));
    expect(s.state.definitions[defId].latestRevision).toBe(2);
    expect(s.state.equipment.eqi_pp.definitionRevision).toBe(2);
  });
});

describe('Kreator patch paneli: rysunek', () => {
  it('PDF 1:1: rozmiar strony i obrys płyty zgodne co do 0,1 mm', async () => {
    const L = panelLayout(xlr16);
    const bytes = await patchPanelPdf(L, { fonts: { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') }, title: 'PP-16XLR' });
    const doc = await PDFDocument.load(bytes), page = doc.getPage(0), mm = (pt: number) => (pt * 25.4) / 72;
    const o = drawingOrigin(L);
    expect(Math.abs(mm(page.getWidth()) - o.pageW)).toBeLessThan(0.1);
    expect(Math.abs(mm(page.getHeight()) - o.pageH)).toBeLessThan(0.1);
    const c = page.node.Contents()!;
    const txt = (c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c]).map((x) => new TextDecoder().decode(decodePDFRawStream(x as PDFRawStream).decode())).join('\n');
    const m = /1 0 0 1 ([\d.]+) ([\d.]+) cm\s+1 0 0 1 0 0 cm\s+1 0 0 1 0 0 cm\s+0 0 m\s+0 ([\d.]+) l\s+([\d.]+) [\d.]+ l/.exec(txt)!;
    expect(Math.abs(mm(+m[4]) - 482.6)).toBeLessThan(0.1);
    expect(Math.abs(mm(+m[3]) - L.height)).toBeLessThan(0.1);
    expect(Math.abs(mm(+m[1]) - o.x0)).toBeLessThan(0.1);
    expect(Math.abs(mm(+m[2]) - (o.yTop - L.height))).toBeLessThan(0.1);
  });
  it('DXF: obrys i otwory w mm, y w górę', () => {
    const L = panelLayout(xlr16), dxf = panelDxf(L);
    expect(dxf.startsWith('0\nSECTION')).toBe(true); expect(dxf.trim().endsWith('EOF')).toBe(true);
    expect((dxf.match(/\nCIRCLE\n/g) ?? []).length).toBe(4 + 16 * 3);
    const s0 = L.slots[0];
    expect(dxf).toContain(`CIRCLE\n8\nWYCIECIA\n10\n${s0.cx}\n20\n${Math.round((L.height - s0.cy) * 1000) / 1000}\n40\n12\n`);
  });
});
