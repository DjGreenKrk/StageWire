import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Store } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { addFromCatalog } from '../src/catalog/index.ts';
import { syntheticProject } from '../src/synthetic.ts';
import { assignCmd } from '../src/location.ts';
import { cableLabels, cableLabelsCsv } from '../src/cableLabels.ts';
import { cableLabelsPdf, labelCells, LABEL_SHEETS } from '../src/cableLabelsPdf.ts';
import { PDFDocument, PDFArray, decodePDFRawStream, type PDFRawStream } from 'pdf-lib';

const PT = 72 / 25.4;
/** Ramki etykiet narysowane w PDF (mm): pdf-lib rysuje prostokąt jako przesunięcie `cm` i ścieżkę od (0,0). */
const rectsOf = async (bytes: Uint8Array, page = 0) => {
  const d = await PDFDocument.load(bytes); const pg = d.getPage(page); const c = pg.node.Contents()!;
  const txt = (c instanceof PDFArray ? c.asArray().map((r) => d.context.lookup(r)) : [c]).map((s) => new TextDecoder().decode(decodePDFRawStream(s as PDFRawStream).decode())).join('\n');
  const re = /1 0 0 1 ([\d.]+) ([\d.]+) cm\s+1 0 0 1 0 0 cm\s+1 0 0 1 0 0 cm\s+0 0 m\s+0 ([\d.]+) l\s+([\d.]+) [\d.]+ l/g;
  return { size: { w: pg.getWidth() / PT, h: pg.getHeight() / PT }, rects: [...txt.matchAll(re)].map((m) => ({ x: +m[1] / PT, y: +m[2] / PT, w: +m[4] / PT, h: +m[3] / PT })) };
};

const font = (f: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url))));
const fonts = { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') };
const textOf = async (bytes: Uint8Array) => { const d = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: false }).promise; let t = ''; for (let i = 1; i <= d.numPages; i++) t += (await (await d.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(' '); return { pages: d.numPages, flat: t.replace(/\s+/g, '') }; };

const mk = (n: number) => {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {};
  const s = new Store(p);
  s.dispatch('m', addFromCatalog('video_switcher', 'Mikser', 'eqi_m'));
  for (let i = 0; i < n; i++) {
    s.dispatch('k', addFromCatalog('camera_sdi', `Kamera żółta ${i}`, `eqi_k${i}`));
    s.dispatch('c', cmd.connect({ instanceId: `eqi_k${i}`, portId: 'prt_sdiout' }, { instanceId: 'eqi_m', portId: `prt_sdiin${(i % 8) + 1}` }, 'std/sdi-3g'));
  }
  return s;
};

describe('etykiety kabli', () => {
  it('dwie etykiety na kabel (koniec A i B), końce zamienione miejscami, sortowanie naturalne po numerze', () => {
    const s = mk(3); s.dispatch('n', cmd.numberMissingCables());
    const ids = Object.keys(s.state.cables);
    s.dispatch('a', cmd.setCableNumber(ids[0], 'V10')); s.dispatch('b', cmd.setCableNumber(ids[1], 'V2'));
    const { labels, unnumbered } = cableLabels(s.state);
    expect(unnumbered).toBe(0); expect(labels).toHaveLength(6);
    const nums = labels.map((l) => l.number + l.end);
    expect(nums.indexOf('V2A')).toBeLessThan(nums.indexOf('V10A'));
    expect(nums.indexOf('V2A') + 1).toBe(nums.indexOf('V2B'));
    const [a, b] = labels.filter((l) => l.cableId === ids[0]);
    expect(a.here).toEqual(b.there); expect(a.there).toEqual(b.here);
    expect(a.there.device).toBe('Mikser');
  });
  it('numery równe liczbowo („V2” i „V002”): etykiety A i B każdego kabla obok siebie', () => {
    const s = mk(2); const ids = Object.keys(s.state.cables);
    s.dispatch('a', cmd.setCableNumber(ids[0], 'V2')); s.dispatch('b', cmd.setCableNumber(ids[1], 'V002'));
    const { labels } = cableLabels(s.state);
    expect(labels[0].cableId).toBe(labels[1].cableId); expect(labels[2].cableId).toBe(labels[3].cableId);
    expect(labels.map((l) => l.end)).toEqual(['A', 'B', 'A', 'B']);
  });
  it('jedna etykieta na kabel; kable bez numeru pomijane i policzone', () => {
    const s = mk(3); const ids = Object.keys(s.state.cables);
    s.dispatch('a', cmd.setCableNumber(ids[0], 'X1'));
    const r = cableLabels(s.state, { perEnd: false });
    expect(r.labels).toHaveLength(1); expect(r.labels[0].end).toBeUndefined(); expect(r.unnumbered).toBe(2);
  });
  it('lokalizacja (sala) trafia na etykietę', () => {
    const s = mk(1); s.dispatch('n', cmd.numberMissingCables());
    s.dispatch('s', assignCmd.assign(['eqi_m'], 'spc_hall'));
    const [a] = cableLabels(s.state).labels;
    expect(a.there.location).toBe('Hall'); expect(a.here.location).toBeUndefined();
  });
  it('CSV: BOM, średniki, jeden wiersz na etykietę, polskie znaki i cudzysłowy', () => {
    const s = mk(1); s.dispatch('n', cmd.numberMissingCables());
    s.dispatch('r', (d) => { d.equipment.eqi_m.name = 'Mikser "główny"; reżyserka'; });
    const csv = cableLabelsCsv(cableLabels(s.state));
    expect(csv.startsWith('﻿Numer;Koniec;')).toBe(true);
    const lines = csv.trimEnd().split('\r\n'); expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('Kamera żółta 0'); expect(lines[1]).toContain('"Mikser ""główny""; reżyserka"');
  });
});

describe('etykiety kabli do PDF', () => {
  it('arkusz A4 3×8: polskie znaki, numer, oba końce, oznaczenie końca', async () => {
    const s = mk(2); s.dispatch('n', cmd.numberMissingCables());
    const r = await cableLabelsPdf(s.state, { fonts, projectName: 'Próba' }); const t = await textOf(r.bytes);
    expect(r.labels).toBe(4); expect(r.pages).toBe(1); expect(t.pages).toBe(1);
    for (const w of ['V001', 'V002', 'koniecA', 'koniecB', 'Tu:Kamerażółta0', 'Do:Mikser']) expect(t.flat).toContain(w);
  });
  it('więcej etykiet niż mieści arkusz → kolejne strony; inny układ arkusza', async () => {
    const s = mk(20); s.dispatch('n', cmd.numberMissingCables());
    const a = await cableLabelsPdf(s.state, { fonts, projectName: 'X' });
    expect(a.labels).toBe(40); expect(a.pages).toBe(Math.ceil(40 / 24));
    const b = await cableLabelsPdf(s.state, { fonts, projectName: 'X', sheet: 'a4-2x7' });
    expect(b.pages).toBe(Math.ceil(40 / 14)); expect((await textOf(b.bytes)).pages).toBe(b.pages);
  });
  it('siatka etykiet mieści się na A4, bez nakładania; A4 3×8 = 70 × 37 mm od lewej krawędzi, 0,5 mm od góry', () => {
    for (const s of Object.values(LABEL_SHEETS)) {
      const cells = labelCells(s); expect(cells).toHaveLength(s.cols * s.rows);
      for (const c of cells) { expect(c.x).toBeGreaterThanOrEqual(0); expect(c.y).toBeGreaterThanOrEqual(0); expect(c.x + c.w).toBeLessThanOrEqual(210.01); expect(c.y + c.h).toBeLessThanOrEqual(297); }
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i], b = cells[j];
        expect(a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6).toBe(true);
      }
    }
    const [first] = labelCells(LABEL_SHEETS['a4-3x8']);
    expect(first).toEqual({ x: 0, y: 297 - 0.5 - 37, w: 70, h: 37 });
  });
  it('PDF: strona A4 i ramki etykiet w wymiarach szablonu (mm)', async () => {
    const s = mk(4); s.dispatch('n', cmd.numberMissingCables());
    for (const key of Object.keys(LABEL_SHEETS)) {
      const r = await rectsOf((await cableLabelsPdf(s.state, { fonts, projectName: 'X', sheet: key })).bytes);
      expect(r.size.w).toBeCloseTo(210, 1); expect(r.size.h).toBeCloseTo(297, 1);
      const want = labelCells(LABEL_SHEETS[key]).slice(0, 8);
      expect(r.rects).toHaveLength(8);
      r.rects.forEach((g, i) => { for (const k of ['x', 'y', 'w', 'h'] as const) expect(g[k]).toBeCloseTo(want[i][k], 2); });
    }
  });
  it('filtr: tylko kable zaznaczonych urządzeń', () => {
    const s = mk(3); s.dispatch('n', cmd.numberMissingCables());
    expect(cableLabels(s.state, { only: ['eqi_k1'] }).labels.map((l) => l.here.device)).toEqual(['Kamera żółta 1', 'Mikser']);
    expect(cableLabels(s.state, { only: ['eqi_m'] }).labels).toHaveLength(6);
    expect(cableLabels(s.state, { only: [] }).labels).toHaveLength(0);
  });
  it('bez numerów: jedna strona z podpowiedzią, liczba pominiętych', async () => {
    const s = mk(2); const r = await cableLabelsPdf(s.state, { fonts, projectName: 'Pusty' });
    expect(r.labels).toBe(0); expect(r.unnumbered).toBe(2); expect((await textOf(r.bytes)).flat).toContain('brakkabliznumerem');
  });
});
