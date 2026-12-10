// Etykiety kabli do PDF: arkusze A4 z siatką etykiet (typowe arkusze samoprzylepne), cienkie linie pomocnicze do cięcia.
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Project } from './types.ts';
import type { PdfFonts } from './render/pdfExport.ts';
import { cableLabels, labelLength, type CableLabel, type CableLabelOptions } from './cableLabels.ts';
import { qrMatrix, QR_QUIET } from './qr.ts';

const PT = 72 / 25.4;
const A4 = { w: 210, h: 297 };

/** Układ arkusza w mm: liczba kolumn i wierszy, rozmiar etykiety, marginesy (lewy, górny) i odstępy między etykietami. */
export interface LabelSheet { name: string; cols: number; rows: number; w: number; h: number; left: number; top: number; gapX: number; gapY: number }

export const LABEL_SHEETS: Record<string, LabelSheet> = {
  'a4-3x8': { name: 'A4, 24 etykiety 70 × 37 mm', cols: 3, rows: 8, w: 70, h: 37, left: 0, top: 0.5, gapX: 0, gapY: 0 },
  'a4-2x7': { name: 'A4, 14 etykiet 99,1 × 38,1 mm (Avery L7163)', cols: 2, rows: 7, w: 99.1, h: 38.1, left: 4.65, top: 15.15, gapX: 2.5, gapY: 0 },
  'avery-l7160': { name: 'Avery L7160: A4, 21 etykiet 63,5 × 38,1 mm', cols: 3, rows: 7, w: 63.5, h: 38.1, left: 7.21, top: 15.15, gapX: 2.54, gapY: 0 },
  'avery-l7165': { name: 'Avery L7165: A4, 8 etykiet 99,1 × 67,7 mm', cols: 2, rows: 4, w: 99.1, h: 67.7, left: 4.65, top: 13.1, gapX: 2.5, gapY: 0 },
};
export const DEFAULT_LABEL_SHEET = 'a4-3x8';
export const A4_MM = A4;

/** Prostokąty etykiet na jednym arkuszu w mm (x, y = lewy dolny róg w układzie PDF, początek w lewym dolnym rogu strony), wierszami od góry. */
export function labelCells(sheet: LabelSheet): { x: number; y: number; w: number; h: number }[] {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let r = 0; r < sheet.rows; r++) for (let c = 0; c < sheet.cols; c++) {
    out.push({ x: sheet.left + c * (sheet.w + sheet.gapX), y: A4.h - sheet.top - r * (sheet.h + sheet.gapY) - sheet.h, w: sheet.w, h: sheet.h });
  }
  return out;
}

export interface CableLabelsPdf { bytes: Uint8Array; pages: number; labels: number; unnumbered: number }

export async function cableLabelsPdf(p: Project, o: { fonts: PdfFonts; projectName: string; sheet?: string } & CableLabelOptions): Promise<CableLabelsPdf> {
  const sheet = LABEL_SHEETS[o.sheet ?? DEFAULT_LABEL_SHEET];
  if (!sheet) throw new Error(`Nieznany układ arkusza etykiet: ${o.sheet}`);
  const { labels, unnumbered } = cableLabels(p, o);

  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); doc.setTitle(`${o.projectName} — etykiety kabli`);
  const latin = await doc.embedFont(o.fonts.latin, { subset: true }), ext = await doc.embedFont(o.fonts.latinExt, { subset: true });
  const sets = new Map<PDFFont, Set<number>>([[latin, new Set(latin.getCharacterSet())], [ext, new Set(ext.getCharacterSet())]]);
  const black = rgb(0, 0, 0), grey = rgb(0.45, 0.45, 0.45), guide = rgb(0.8, 0.8, 0.8);
  const fontFor = (cp: number): PDFFont | null => (sets.get(latin)!.has(cp) ? latin : sets.get(ext)!.has(cp) ? ext : null);
  const width = (s: string, size: number) => { let w = 0; for (const ch of s) { const f = fontFor(ch.codePointAt(0)!); w += (f ?? latin).widthOfTextAtSize(f ? ch : '?', size); } return w; };
  const draw = (page: PDFPage, s: string, xMm: number, yMm: number, size: number, color = black) => {
    let x = xMm * PT, run = '', rf: PDFFont | null = null;
    const flush = () => { if (run && rf) { page.drawText(run, { x, y: yMm * PT, size, font: rf, color }); x += rf.widthOfTextAtSize(run, size); } run = ''; };
    for (const ch of s) { const f = fontFor(ch.codePointAt(0)!); const use = f ?? latin; if (rf !== use) { flush(); rf = use; } run += f ? ch : '?'; }
    flush();
  };
  const fit = (s: string, mm: number, size: number) => { if (width(s, size) <= mm * PT) return s; let t = s; while (t.length > 1 && width(t + '…', size) > mm * PT) t = t.slice(0, -1); return t + '…'; };

  // rozmiary pisma skalowane do wysokości etykiety (37 mm → numer 18 pt, opisy 8 pt)
  const k = Math.min(sheet.h / 37, sheet.w / 70, 1.4), big = 18 * k, small = 8 * k, pad = 2.5;
  const lineMm = (pt: number) => (pt / PT) * 1.3;
  const endText = (e: CableLabel['here']) => `${e.device} · ${e.port}${e.location ? ` (${e.location})` : ''}`;

  /** Kod QR w prawym dolnym rogu: bok bez ciszy = qrSide − 2 × cisza; moduł nie mniejszy niż QR_MIN_MODULE_MM (pilnują tego rozmiary arkuszy). */
  const qrSide = Math.min(Math.max(sheet.h - 2 * pad, 18), 24);
  const drawQr = (page: PDFPage, text: string, x: number, y: number) => {
    const m = qrMatrix(text), n = m.length, mod = qrSide / (n + 2 * QR_QUIET);
    // jedna ścieżka na kod (poziome odcinki ciemnych modułów), w jednostkach modułu; drawSvgPath liczy y w dół od (x, y) = lewy górny róg
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { if (!m[r][c]) continue; let e = c; while (e + 1 < n && m[r][e + 1]) e++; d += `M${c + QR_QUIET} ${r + QR_QUIET}h${e - c + 1}v1h${-(e - c + 1)}z`; c = e; }
    page.drawSvgPath(d, { x: x * PT, y: (y + qrSide) * PT, scale: mod * PT, color: black, borderWidth: 0 });
  };
  const drawLabel = (page: PDFPage, l: CableLabel, x0: number, yTop: number) => {
    drawQr(page, l.qr, x0 + sheet.w - pad - qrSide + QR_QUIET * 0.4, yTop - sheet.h + pad - QR_QUIET * 0.4);
    const inner = sheet.w - 2 * pad - qrSide + 2 * QR_QUIET * 0.4;
    let y = yTop - pad - big / PT;
    draw(page, fit(l.number, inner * 0.6, big), x0 + pad, y, big);
    if (l.end) { const t = `koniec ${l.end}`; draw(page, t, x0 + sheet.w - pad - width(t, small) / PT, y + (big - small) / PT, small, grey); }
    y -= lineMm(small) + 1;
    draw(page, fit(`Tu: ${endText(l.here)}`, inner, small), x0 + pad, y, small); y -= lineMm(small);
    draw(page, fit(`Do: ${endText(l.there)}`, inner, small), x0 + pad, y, small); y -= lineMm(small);
    const meta = [l.cableType, l.signal, labelLength(l)].filter(Boolean).join(' · ');
    draw(page, fit(meta, inner, small), x0 + pad, Math.min(y, yTop - sheet.h + pad + 0.5), small, grey); // typ, sygnał, długość przy dolnej krawędzi
  };

  const cells = labelCells(sheet), perPage = cells.length;
  let pages = 0;
  for (let i = 0; i < Math.max(labels.length, 1); i += perPage) {
    const page = doc.addPage([A4.w * PT, A4.h * PT]); pages++;
    if (!labels.length) { draw(page, `${o.projectName}: brak kabli z numerem — nadaj numery na liście kabli`, 15, A4.h - 20, 10, grey); break; }
    labels.slice(i, i + perPage).forEach((l, j) => {
      const cell = cells[j];
      page.drawRectangle({ x: cell.x * PT, y: cell.y * PT, width: cell.w * PT, height: cell.h * PT, borderColor: guide, borderWidth: 0.25 });
      drawLabel(page, l, cell.x, cell.y + cell.h);
    });
  }
  return { bytes: await doc.save(), pages, labels: labels.length, unnumbered };
}
