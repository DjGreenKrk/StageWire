// Rysunek wykonawczy patch panelu: PDF w skali 1:1 (strona dopasowana do płyty z marginesem), wymiary i tabela otworów.
import { PDFDocument } from 'pdf-lib';
import type { PdfFonts } from './render/pdfExport.ts';
import { pdfTextKit, PT_PER_MM as PT } from './render/pdfText.ts';
import { holeTable, type PanelLayout } from './patchPanel.ts';

/** Margines strony wokół rysunku (mm) i wysokość części z opisem i tabelą. */
export const DRAWING_MARGIN = 20;
const ROW = 4.6;
const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** Położenie lewego górnego rogu płyty na stronie (mm od lewego dolnego rogu strony). */
export function drawingOrigin(L: PanelLayout): { pageW: number; pageH: number; x0: number; yTop: number } {
  const tableH = 30 + Math.ceil(L.slots.length / 3) * ROW;
  const pageW = Math.max(L.width + 2 * DRAWING_MARGIN, 210), pageH = L.height + 2 * DRAWING_MARGIN + tableH;
  return { pageW, pageH, x0: (pageW - L.width) / 2, yTop: pageH - DRAWING_MARGIN };
}

export async function patchPanelPdf(L: PanelLayout, o: { fonts: PdfFonts; title: string; subtitle?: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.create(); doc.setTitle(`${o.title} — rysunek wykonawczy`);
  const { text, width, rgb } = await pdfTextKit(doc, o.fonts);
  const { pageW, pageH, x0, yTop } = drawingOrigin(L);
  const page = doc.addPage([pageW * PT, pageH * PT]);
  const black = rgb(0, 0, 0), grey = rgb(0.45, 0.45, 0.45), blue = rgb(0.1, 0.3, 0.7);
  const X = (x: number) => (x0 + x) * PT, Y = (y: number) => (yTop - y) * PT;
  // płyta (obrys) i otwory: linie 0,25 mm
  page.drawRectangle({ x: X(0), y: Y(L.height), width: L.width * PT, height: L.height * PT, borderColor: black, borderWidth: 0.25 * PT });
  const circle = (cx: number, cy: number, d: number) => page.drawEllipse({ x: X(cx), y: Y(cy), xScale: (d / 2) * PT, yScale: (d / 2) * PT, borderColor: black, borderWidth: 0.2 * PT });
  for (const h of L.mountHoles) circle(h.cx, h.cy, h.d);
  for (const s of L.slots) {
    if (s.geom.hole.shape === 'circle') circle(s.cx, s.cy, s.geom.hole.d);
    else page.drawRectangle({ x: X(s.cx - s.geom.hole.w / 2), y: Y(s.cy + s.geom.hole.h / 2), width: s.geom.hole.w * PT, height: s.geom.hole.h * PT, borderColor: black, borderWidth: 0.2 * PT });
    for (const sc of s.geom.screws) circle(s.cx + sc.dx, s.cy + sc.dy, sc.d);
    // krzyżyk środka
    page.drawLine({ start: { x: X(s.cx - 1.5), y: Y(s.cy) }, end: { x: X(s.cx + 1.5), y: Y(s.cy) }, thickness: 0.1 * PT, color: grey });
    page.drawLine({ start: { x: X(s.cx), y: Y(s.cy - 1.5) }, end: { x: X(s.cx), y: Y(s.cy + 1.5) }, thickness: 0.1 * PT, color: grey });
  }
  // wymiary całkowite
  const dimY = -8;
  page.drawLine({ start: { x: X(0), y: Y(dimY) }, end: { x: X(L.width), y: Y(dimY) }, thickness: 0.15 * PT, color: blue });
  for (const x of [0, L.width]) page.drawLine({ start: { x: X(x), y: Y(dimY - 2) }, end: { x: X(x), y: Y(-1) }, thickness: 0.15 * PT, color: blue });
  const wt = `${fmt(L.width)} mm`; text(page, wt, x0 + L.width / 2 - width(wt, 8) / 2, yTop - dimY + 1, 8, blue);
  page.drawLine({ start: { x: X(-8), y: Y(0) }, end: { x: X(-8), y: Y(L.height) }, thickness: 0.15 * PT, color: blue });
  text(page, `${fmt(L.height)} mm`, x0 - 19, yTop - L.height / 2, 7, blue);
  if (L.slots.length > 1) {
    const a = L.slots[0], b = L.slots[1];
    if (a.cy === b.cy) text(page, `rozstaw ${fmt(b.cx - a.cx)} mm`, x0 + a.cx, yTop - L.height - 6, 7, blue);
  }
  // opis i tabela otworów (współrzędne środków od lewego górnego rogu płyty)
  let y = yTop - L.height - 14;
  text(page, o.title, DRAWING_MARGIN, y, 12); y -= 5;
  text(page, `${o.subtitle ? o.subtitle + ' · ' : ''}skala 1:1 — drukuj w rozmiarze rzeczywistym (100%), strona ${fmt(pageW)} × ${fmt(pageH)} mm · wymiary w mm`, DRAWING_MARGIN, y, 7, grey); y -= 6;
  text(page, 'Pozycje środków otworów od lewego górnego rogu płyty. Wymiary złączy wg typowych kart katalogowych: sprawdź z kartą producenta przed wykonaniem.', DRAWING_MARGIN, y, 7, grey); y -= 6;
  const rows = holeTable(L), colW = (pageW - 2 * DRAWING_MARGIN) / 3;
  rows.forEach((r, i) => { const c = i % 3, ry = y - Math.floor(i / 3) * ROW; text(page, `${r.label}: x ${fmt(r.x)}, y ${fmt(r.y)} — ${r.hole}`, DRAWING_MARGIN + c * colW, ry, 7); });
  return doc.save();
}
