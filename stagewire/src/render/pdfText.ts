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
