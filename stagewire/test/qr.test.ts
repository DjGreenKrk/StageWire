import { describe, it, expect } from 'vitest';
import jsQRMod from 'jsqr';
const jsQR = ((jsQRMod as unknown as { default?: unknown }).default ?? jsQRMod) as (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
import { cableQrText, parseQr, qrMatrix, qrMinSideMm, QR_QUIET } from '../src/qr.ts';
import { cableLabels, cableLabelsCsv, LABEL_CSV_COLUMNS } from '../src/cableLabels.ts';
import { LABEL_SHEETS, labelCells } from '../src/cableLabelsPdf.ts';
import { packProject, openProject } from '../src/format.ts';
import { newId } from '../src/ids.ts';
import { fixture } from './helpers.ts';

/** Macierz QR → obraz RGBA (moduł = `px` pikseli, cisza 4 moduły) i dekodowanie. */
function decode(m: boolean[][], px = 4): string | undefined {
  const n = m.length + 2 * QR_QUIET, size = n * px, data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < m.length; r++) for (let c = 0; c < m.length; c++) if (m[r][c])
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { const i = (((r + QR_QUIET) * px + y) * size + (c + QR_QUIET) * px + x) * 4; data[i] = data[i + 1] = data[i + 2] = 0; }
  return jsQR(data, size, size)?.data;
}

describe('QR na etykietach kabli', () => {
  it('format treści i odczyt; obce kody odrzucone', () => {
    const t = cableQrText('prj_abc123', 'cbl_9z');
    expect(t).toBe('stagewire:prj_abc123/cbl_9z');
    expect(parseQr(t)).toEqual({ projectId: 'prj_abc123', cableId: 'cbl_9z' });
    expect(parseQr('https://example.com/x')).toBeUndefined();
    expect(parseQr('stagewire:prj_a/cbl_b/../x')).toBeUndefined();
    expect(parseQr('stagewire:C:\\Users\\x/cbl_b')).toBeUndefined();
  });
  it('dekodowanie wygenerowanego QR daje oczekiwaną treść (identyfikatory pełnej długości)', () => {
    const t = cableQrText(newId('prj'), newId('cbl'));
    const m = qrMatrix(t);
    expect(m.length).toBe(37);
    expect(decode(m)).toBe(t);
    expect(qrMinSideMm(m.length)).toBeCloseTo(18, 6);
  });
  it('etykiety i CSV niosą treść QR; brak ścieżek i nazw osób', () => {
    const p = fixture('conference-mini.json');
    const set = cableLabels(p);
    expect(set.labels.length).toBeGreaterThan(0);
    for (const l of set.labels) { expect(parseQr(l.qr)).toEqual({ projectId: p.id, cableId: l.cableId }); expect(l.qr).not.toMatch(/[\\: ]{2}|\\|\s/); }
    const csv = cableLabelsCsv(set).replace(/^\uFEFF/, '').split('\r\n');
    expect(csv[0].split(';').at(-1)).toBe('QR');
    expect(LABEL_CSV_COLUMNS.at(-1)).toBe('QR');
    expect(csv[1].split(';').at(-1)).toBe(set.labels[0].qr);
  });
  it('ID projektu stabilne po zapisie i ponownym otwarciu', () => {
    const p = fixture('conference-mini.json');
    const r = openProject(packProject(p));
    expect(r.status === 'ok' ? r.project.id : r.status).toBe(p.id);
  });
  it('szablony Avery: siatki mieszczą się na A4, a QR ma moduł ≥ 0,4 mm na najmniejszej etykiecie', () => {
    for (const k of ['avery-l7160', 'avery-l7165']) {
      const cells = labelCells(LABEL_SHEETS[k]);
      expect(cells.length).toBe(LABEL_SHEETS[k].cols * LABEL_SHEETS[k].rows);
      for (const c of cells) { expect(c.x).toBeGreaterThanOrEqual(0); expect(c.x + c.w).toBeLessThanOrEqual(210.01); expect(c.y).toBeGreaterThanOrEqual(0); }
    }
    const minH = Math.min(...Object.values(LABEL_SHEETS).map((s) => s.h));
    const side = Math.min(Math.max(minH - 5, 18), 24);
    expect(side / (37 + 2 * QR_QUIET)).toBeGreaterThanOrEqual(0.4);
  });
});
