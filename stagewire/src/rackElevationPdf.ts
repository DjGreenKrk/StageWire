// Rack Designer (#21): elewacja racka w skali 1:1 (przód i tył na osobnych stronach) i etykieta na drzwi.
import { PDFDocument } from 'pdf-lib';
import type { Project, Id } from './types.ts';
import { pdfTextKit, PT_PER_MM as PT } from './render/pdfText.ts';
import { locationLabel } from './location.ts';
import { rackContents, itemInfo, slotRange, U_MM, type Rack, type Face } from './racks.ts';
import { rackBalance, blankPanels, fmtKnown } from './rackDesign.ts';

/** Szerokość panelu 19″ z uszami (mm) i światło między szynami (mm). */
export const PANEL_W = 482.6, INNER_W = 450;
const MARGIN = 20, HEAD = 22;
/** Etykieta drzwi: A5 poziomo. */
const LABEL_W = 210, LABEL_H = 148;

export interface ElevationPdf { bytes: Uint8Array; pages: number; pageMm: { w: number; h: number } }

/** Wymiary strony elewacji 1:1 (mm). */
export const elevationPage = (r: Rack) => ({ w: PANEL_W + 2 * MARGIN + 16, h: r.units * U_MM + 2 * MARGIN + HEAD });

/**
 * PDF: strona przodu, strona tyłu (obie 1:1: 1 mm na rysunku = 1 mm w racku, do wydruku wielkoformatowego albo kafelkowego)
 * i etykieta drzwi (A5 poziomo: nazwa, lokalizacja, U, głębokość, bilans masy/mocy/ciepła z brakami, zawartość od góry).
 */
export async function rackElevationPdf(p: Project, rackId: Id, o: { fonts: { latin: Uint8Array; latinExt: Uint8Array }; projectName: string; date?: string }): Promise<ElevationPdf> {
  const r = p.racks?.[rackId] as Rack | undefined; if (!r) throw new Error(`Brak racka ${rackId}`);
  const doc = await PDFDocument.create(); doc.setTitle(`${r.name} — elewacja 1:1`);
  const { text, fit, rgb } = await pdfTextKit(doc, o.fonts);
  const black = rgb(0, 0, 0), grey = rgb(0.45, 0.45, 0.45), light = rgb(0.85, 0.85, 0.85), fill = rgb(0.85, 0.9, 0.96), blank = rgb(0.93, 0.93, 0.93);
  const items = rackContents(p, rackId), loc = locationLabel(p, rackId), bal = rackBalance(p, rackId), pg = elevationPage(r);
  const H = r.units * U_MM;

  const facePage = (face: Face) => {
    const page = doc.addPage([pg.w * PT, pg.h * PT]);
    const x0 = MARGIN + 16, y0 = MARGIN; // lewy dolny róg panelu (mm)
    const rect = (x: number, y: number, w: number, h: number, opt: { color?: ReturnType<typeof rgb>; border?: ReturnType<typeof rgb>; bw?: number }) =>
      page.drawRectangle({ x: x * PT, y: y * PT, width: w * PT, height: h * PT, ...(opt.color ? { color: opt.color } : {}), ...(opt.border ? { borderColor: opt.border, borderWidth: opt.bw ?? 0.5 } : {}) });
    text(page, `${r.name} — ${face === 'front' ? 'PRZÓD' : 'TYŁ'} · skala 1:1`, MARGIN, pg.h - MARGIN + 2, 14);
    text(page, `${loc ? loc + ' · ' : ''}${o.projectName}${o.date ? ' · ' + o.date : ''} · ${r.units} U${r.depthMm ? `, głębokość ${r.depthMm} mm` : ''} · szerokość 19″ (${PANEL_W} mm)`, MARGIN, pg.h - MARGIN - 5, 8, grey);
    rect(x0, y0, PANEL_W, H, { border: black, bw: 1 });
    const ear = (PANEL_W - INNER_W) / 2;
    for (let k = 1; k <= r.units; k++) {
      const y = y0 + (k - 1) * U_MM;
      if (k > 1) page.drawLine({ start: { x: x0 * PT, y: y * PT }, end: { x: (x0 + ear) * PT, y: y * PT }, thickness: 0.3, color: light });
      if (k > 1) page.drawLine({ start: { x: (x0 + PANEL_W - ear) * PT, y: y * PT }, end: { x: (x0 + PANEL_W) * PT, y: y * PT }, thickness: 0.3, color: light });
      text(page, String(k), x0 - 12, y + U_MM / 2 - 1.5, 9, grey);
    }
    for (const b of r.blanks === false ? [] : face === 'front' ? blankPanels(p, rackId, 'front') : []) {
      const y = y0 + (b.uStart - 1) * U_MM;
      rect(x0 + 0.5, y + 0.4, PANEL_W - 1, b.heightU * U_MM - 0.8, { color: blank, border: grey, bw: 0.3 });
      text(page, `zaślepka ${b.heightU} U`, x0 + PANEL_W / 2 - 14, y + b.heightU * U_MM / 2 - 1.5, 8, grey);
    }
    for (const it of items) {
      if (it.mount.face !== face) continue;
      const [a, bb] = slotRange(it.mount.slot, it.fit.widthFraction), full = it.fit.widthFraction >= 1;
      const x = full ? x0 : x0 + ear + a * INNER_W, w = full ? PANEL_W : (bb - a) * INNER_W, y = y0 + (it.mount.uStart - 1) * U_MM, h = it.fit.heightU * U_MM;
      rect(x + 0.4, y + 0.4, w - 0.8, h - 0.8, { color: fill, border: black, bw: 0.6 });
      const info = itemInfo(p, it.id), fs = Math.min(14, Math.max(7, h * 0.35));
      text(page, fit(info.name, w - 8, fs), x + 4, y + h / 2 + (h > 30 ? 1 : -fs * 0.12), fs);
      if (h > 30) text(page, fit(`${info.device}${info.depthMm ? ` · ${info.depthMm} mm` : ''}`, w - 8, 8), x + 4, y + h / 2 - 8, 8, grey);
    }
  };
  facePage('front'); facePage('rear');

  // etykieta drzwi
  const page = doc.addPage([LABEL_W * PT, LABEL_H * PT]);
  page.drawRectangle({ x: 4 * PT, y: 4 * PT, width: (LABEL_W - 8) * PT, height: (LABEL_H - 8) * PT, borderColor: black, borderWidth: 1.2 });
  text(page, fit(r.name, LABEL_W - 20, 26), 10, LABEL_H - 22, 26);
  text(page, fit(`${loc ? loc + ' · ' : ''}${o.projectName}`, LABEL_W - 20, 10), 10, LABEL_H - 31, 10, grey);
  let y = LABEL_H - 42;
  const line = (s: string, size = 10, color = black) => { text(page, fit(s, LABEL_W - 20, size), 10, y, size, color); y -= size * 0.5; };
  line(`${r.units} U${r.depthMm ? ` · głębokość ${r.depthMm} mm` : ' · głębokość nie podana'} · zajęte ${bal.usedU} U, wolne ${bal.freeU} U`);
  line(`Masa: ${fmtKnown(bal.weightKg, bal.weightUnknown, bal.devices, 'kg')}`);
  line(`Pobór: ${fmtKnown(bal.powerW, bal.powerUnknown, bal.devices, 'W')} · maks. ${fmtKnown(bal.powerMaxW, bal.powerUnknown, bal.devices, 'W')}`);
  line(`Ciepło: ${fmtKnown(bal.heatBtuH, bal.heatUnknown, bal.devices, 'BTU/h')}`);
  if (bal.depth.issues.length) line(`Uwaga: ${bal.depth.issues.length} kolizji głębokości`, 10, rgb(0.75, 0.1, 0.1));
  y -= 2;
  const rows = [...items].sort((a, b) => b.mount.uStart - a.mount.uStart);
  for (const it of rows) {
    if (y < 10) { text(page, `… i ${rows.length - rows.indexOf(it)} więcej`, 10, y, 8, grey); break; }
    const u = it.fit.heightU > 1 ? `${it.mount.uStart}–${it.mount.uStart + it.fit.heightU - 1}` : String(it.mount.uStart);
    text(page, `U${u}`, 10, y, 8, grey); text(page, it.mount.face === 'front' ? 'P' : 'T', 28, y, 8, grey);
    text(page, fit(itemInfo(p, it.id).name, LABEL_W - 44, 8), 34, y, 8); y -= 4.2;
  }
  if (!rows.length) text(page, 'Rack jest pusty.', 10, y, 9, grey);
  return { bytes: await doc.save(), pages: doc.getPageCount(), pageMm: pg };
}
