import { rgb, type PDFDocument, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
// Zastępniki znaków spoza osadzonych fontów PDF (Roboto latin + latin-ext): zamiast „?” czytelny odpowiednik ASCII.
// Nazwy z katalogu mają np. „Konwerter HDMI → SDI”, a font nie ma U+2192.
const FALLBACK: Record<string, string> = {
  '→': '->', '←': '<-', '↔': '<->', '⇄': '<->', '⇆': '<->', '⇒': '=>', '⇐': '<=', '⇔': '<=>', '↑': '^', '↓': 'v',
  '▦': '#', '⬚': '[ ]', '✕': 'x', '×': 'x', '•': '·', '≥': '>=', '≤': '<=', '≈': '~', '±': '+/-', '∅': 'fi',
};

/** Tekst gotowy do zapisu w PDF: znak, którego nie ma żaden font (`has`), zamienia na zastępnik ASCII, a w ostateczności na „?”. */
export function pdfSafe(s: string, has: (cp: number) => boolean): string {
  let out = '';
  for (const ch of s) {
    if (has(ch.codePointAt(0)!)) { out += ch; continue; }
    const f = FALLBACK[ch];
    out += f && [...f].every((c) => has(c.codePointAt(0)!)) ? f : '?';
  }
  return out;
}

/** Wspólny zestaw do tekstu w PDF (mm): osadzone Roboto latin + latin-ext, zastępniki znaków, przycinanie z wielokropkiem. */
export const PT_PER_MM = 72 / 25.4;
export async function pdfTextKit(doc: PDFDocument, fonts: { latin: Uint8Array; latinExt: Uint8Array }) {
  doc.registerFontkit(fontkit);
  const latin = await doc.embedFont(fonts.latin, { subset: true }), ext = await doc.embedFont(fonts.latinExt, { subset: true });
  const ls = new Set(latin.getCharacterSet()), es = new Set(ext.getCharacterSet());
  const has = (cp: number) => ls.has(cp) || es.has(cp);
  const fontFor = (cp: number) => (ls.has(cp) ? latin : ext);
  const width = (s: string, size: number) => { let w = 0; for (const ch of pdfSafe(s, has)) w += fontFor(ch.codePointAt(0)!).widthOfTextAtSize(ch, size); return w / PT_PER_MM; };
  const black = rgb(0, 0, 0);
  /** Tekst od (x, y) w mm, y = linia bazowa od dołu strony. */
  const text = (page: PDFPage, s: string, xMm: number, yMm: number, size: number, color = black) => {
    let x = xMm * PT_PER_MM, run = '', rf: typeof latin | null = null;
    const flush = () => { if (run && rf) { page.drawText(run, { x, y: yMm * PT_PER_MM, size, font: rf, color }); x += rf.widthOfTextAtSize(run, size); } run = ''; };
    for (const ch of pdfSafe(s, has)) { const f = fontFor(ch.codePointAt(0)!); if (rf !== f) { flush(); rf = f; } run += ch; }
    flush();
  };
  const fit = (s: string, mm: number, size: number) => { if (width(s, size) <= mm) return s; let t = s; while (t.length > 1 && width(t + '…', size) > mm) t = t.slice(0, -1); return t + '…'; };
  return { text, width, fit, rgb };
}
