// Kreator patch paneli (#3 P1, Patch Panel Designer): z listy złączy powstaje definicja urządzenia z portami przód/tył,
// przelotkami przód↔tył (gotowe dla Signal Trace) i geometrią płyty do rysunku wykonawczego (PDF/DXF w skali 1:1).
// Wymiary złączy to typowe wartości katalogowe (seria D, keystone, BNC przelotowe): przed zamówieniem płyty porównaj z kartą producenta złącza.
import type { PackDevice, PackPort, PackLink, PackSource } from './pack.ts';

export type CutoutShape = 'd' | 'keystone' | 'bnc' | 'custom';
/** Typ złącza w kreatorze: wycięcie w płycie, złącze i sygnały portów. */
export interface PanelConnector { id: string; label: string; base: string; cutout: CutoutShape; connector: string; signals: string[] }
export const PANEL_CONNECTORS: PanelConnector[] = [
  { id: 'xlr3', label: 'XLR 3-pin (seria D)', base: 'XLR', cutout: 'd', connector: 'std/xlr-3', signals: ['std/audio-analog'] },
  { id: 'xlr5', label: 'XLR 5-pin DMX (seria D)', base: 'DMX', cutout: 'd', connector: 'std/xlr-5', signals: ['std/dmx'] },
  { id: 'ethercon', label: 'etherCON RJ45 (seria D)', base: 'LAN', cutout: 'd', connector: 'std/rj45', signals: ['std/ethernet'] },
  { id: 'bnc-d', label: 'BNC 75 Ω (seria D)', base: 'SDI', cutout: 'd', connector: 'std/bnc-75', signals: ['std/sdi-3g'] },
  { id: 'powercon', label: 'powerCON (seria D)', base: 'POWER', cutout: 'd', connector: 'std/powercon', signals: ['std/power-ac'] },
  { id: 'opticalcon', label: 'opticalCON DUO (seria D)', base: 'FIBER', cutout: 'd', connector: 'std/lc-duplex', signals: ['std/fiber'] },
  { id: 'speakon', label: 'speakON (seria D)', base: 'SPK', cutout: 'd', connector: 'std/speakon', signals: ['std/audio-speaker'] },
  { id: 'keystone-rj45', label: 'Keystone RJ45', base: 'LAN', cutout: 'keystone', connector: 'std/rj45', signals: ['std/ethernet'] },
  { id: 'keystone-hdmi', label: 'Keystone HDMI', base: 'HDMI', cutout: 'keystone', connector: 'std/hdmi-a', signals: ['std/hdmi'] },
  { id: 'bnc', label: 'BNC przelotowe (otwór Ø9,7)', base: 'SDI', cutout: 'bnc', connector: 'std/bnc-75', signals: ['std/sdi-3g'] },
  { id: 'custom', label: 'Własne wycięcie (prostokąt)', base: 'PORT', cutout: 'custom', connector: 'std/rj45', signals: ['std/ethernet'] },
];

/** Wymiary wycięć w mm: otwór główny, otwory montażowe (względem środka) i obrys zajmowany na płycie (kołnierz złącza). */
interface CutoutGeom { hole: { shape: 'circle'; d: number } | { shape: 'rect'; w: number; h: number }; screws: { dx: number; dy: number; d: number }[]; footW: number; footH: number }
const D_SCREWS = [{ dx: -9.5, dy: -12, d: 3.2 }, { dx: 9.5, dy: 12, d: 3.2 }];
export function cutoutGeom(shape: CutoutShape, custom?: { w: number; h: number }): CutoutGeom {
  if (shape === 'd') return { hole: { shape: 'circle', d: 24 }, screws: D_SCREWS, footW: 26, footH: 31 };
  if (shape === 'keystone') return { hole: { shape: 'rect', w: 14.9, h: 19.3 }, screws: [], footW: 17, footH: 22 };
  if (shape === 'bnc') return { hole: { shape: 'circle', d: 9.7 }, screws: [], footW: 13, footH: 13 };
  const w = custom?.w ?? 20, h = custom?.h ?? 20;
  return { hole: { shape: 'rect', w, h }, screws: [], footW: w + 2, footH: h + 2 };
}

export type PanelStandard = '19' | '10' | 'custom';
export interface PanelGroup { type: string; count: number; label?: string; customMm?: { w: number; h: number } }
export interface PanelSpec {
  manufacturer?: string; model: string; standard: PanelStandard; heightU: number;
  /** Tylko dla `custom`: wymiary płyty. */
  sizeMm?: { width: number; height: number };
  depthMm?: number;
  groups: PanelGroup[];
  /** Rozstaw złączy w mm (środek–środek); brak = automatycznie (szerokość kołnierza + 1 mm). */
  pitchMm?: number;
  /** Liczba rzędów; brak = najmniej, ile się mieści. */
  rows?: number;
}

export const U_MM = 44.45;
const RACK: Record<'19' | '10', { width: number; earHoleX: number }> = { '19': { width: 482.6, earHoleX: 8.75 }, '10': { width: 254, earHoleX: 8.75 } };
/** Szerokość pasa uszu (otwory montażowe), w który nie wchodzą złącza. */
const EAR_MM = 20, EDGE_MM = 5;

export interface Slot { index: number; group: number; type: PanelConnector; label: string; cx: number; cy: number; geom: CutoutGeom }
export interface PanelLayout {
  width: number; height: number;
  /** Otwory montażowe (uszy racka): środki i średnica. */
  mountHoles: { cx: number; cy: number; d: number }[];
  usable: { x0: number; x1: number; y0: number; y1: number };
  slots: Slot[]; rows: number; pitch: number;
  errors: string[]; warnings: string[];
}

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
export const connectorOf = (id: string) => PANEL_CONNECTORS.find((c) => c.id === id);

/** Geometria płyty (mm, początek w lewym górnym rogu, y w dół) z rozmieszczeniem złączy rzędami od lewej i sprawdzeniem kolizji i przekroczeń. */
export function panelLayout(s: PanelSpec): PanelLayout {
  const errors: string[] = [], warnings: string[] = [];
  const width = s.standard === 'custom' ? s.sizeMm?.width ?? 0 : RACK[s.standard].width;
  const height = s.standard === 'custom' ? s.sizeMm?.height ?? 0 : Math.round((s.heightU * U_MM - 0.8) * 100) / 100; // płyta o 0,8 mm niższa od wysokości U (luz)
  if (!(width > 0) || !(height > 0)) errors.push('Podaj wymiary płyty większe od zera');
  if (s.standard !== 'custom' && (!Number.isInteger(s.heightU) || s.heightU < 1 || s.heightU > 4)) errors.push('Wysokość panelu: 1–4 U');
  const mountHoles: PanelLayout['mountHoles'] = [];
  if (s.standard !== 'custom') {
    const r = RACK[s.standard];
    for (let u = 0; u < s.heightU; u++) for (const y of [6.35, U_MM - 6.35]) for (const x of [r.earHoleX, r.width - r.earHoleX]) mountHoles.push({ cx: x, cy: Math.round((u * U_MM + y) * 100) / 100, d: 6.5 });
  }
  const side = s.standard === 'custom' ? EDGE_MM : EAR_MM;
  const usable = { x0: side, x1: width - side, y0: 2, y1: height - 2 };
  const items: { group: number; type: PanelConnector; label: string; geom: CutoutGeom }[] = [];
  s.groups.forEach((g, gi) => {
    const t = connectorOf(g.type); if (!t) { errors.push(`Grupa ${gi + 1}: nieznany typ złącza ${g.type}`); return; }
    if (!Number.isInteger(g.count) || g.count < 1) { errors.push(`Grupa ${gi + 1}: liczba złączy musi być ≥ 1`); return; }
    const base = (g.label ?? t.base).trim() || t.base;
    const geom = cutoutGeom(t.cutout, g.customMm);
    if (t.cutout === 'custom' && !(g.customMm && g.customMm.w > 0 && g.customMm.h > 0)) errors.push(`Grupa ${gi + 1}: podaj wymiary własnego wycięcia`);
    const sameBase = items.filter((x) => x.label.replace(/ \d+$/, '') === base).length;
    for (let i = 0; i < g.count; i++) items.push({ group: gi, type: t, label: `${base} ${sameBase + i + 1}`, geom });
  });
  if (!items.length) errors.push('Dodaj co najmniej jedno złącze');
  const footW = Math.max(0, ...items.map((x) => x.geom.footW)), footH = Math.max(0, ...items.map((x) => x.geom.footH));
  const pitch = s.pitchMm ?? Math.ceil((footW + 1) * 10) / 10;
  const uw = usable.x1 - usable.x0, uh = usable.y1 - usable.y0;
  const perRowFit = Math.max(1, Math.floor((uw - footW) / pitch) + 1);
  const rows = s.rows ?? Math.max(1, Math.ceil(items.length / perRowFit));
  const perRow = Math.ceil(items.length / rows);
  const rowPitch = rows > 1 ? footH + 2 : 0;
  const slots: Slot[] = [];
  items.forEach((it, i) => {
    const r = Math.floor(i / perRow), c = i % perRow, inRow = Math.min(perRow, items.length - r * perRow);
    const rowW = (inRow - 1) * pitch, cx = width / 2 - rowW / 2 + c * pitch;
    const blockH = (rows - 1) * rowPitch, cy = height / 2 - blockH / 2 + r * rowPitch;
    slots.push({ index: i, group: it.group, type: it.type, label: it.label, cx: Math.round(cx * 100) / 100, cy: Math.round(cy * 100) / 100, geom: it.geom });
  });
  // przekroczenia: obrys złącza poza polem roboczym
  const over = slots.filter((sl) => sl.cx - sl.geom.footW / 2 < usable.x0 - 1e-6 || sl.cx + sl.geom.footW / 2 > usable.x1 + 1e-6);
  if (over.length) errors.push(`Złącza nie mieszczą się na szerokości panelu (${over.length} poza polem ${fmt(uw)} mm między uszami): zmniejsz liczbę złączy, rozstaw albo dodaj rząd`);
  const tall = slots.filter((sl) => sl.cy - sl.geom.footH / 2 < usable.y0 - 1e-6 || sl.cy + sl.geom.footH / 2 > usable.y1 + 1e-6);
  if (tall.length) errors.push(`Złącza nie mieszczą się na wysokości panelu (${rows} ${rows === 1 ? 'rząd' : 'rzędy'} × ${fmt(footH)} mm w ${fmt(uh)} mm): zwiększ wysokość panelu albo zmniejsz liczbę rzędów`);
  // kolizje: nachodzące na siebie kołnierze sąsiednich złączy
  const hits: string[] = [];
  for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
    const a = slots[i], b = slots[j];
    if (Math.abs(a.cx - b.cx) < (a.geom.footW + b.geom.footW) / 2 - 1e-6 && Math.abs(a.cy - b.cy) < (a.geom.footH + b.geom.footH) / 2 - 1e-6) hits.push(`${a.label} i ${b.label}`);
  }
  if (hits.length) errors.push(`Kolizja otworów: ${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ` i ${hits.length - 3} innych` : ''} (rozstaw ${fmt(pitch)} mm jest mniejszy od kołnierza złącza)`);
  if (s.standard === '10' && s.heightU > 0) warnings.push('Panel 10″ zajmuje pół szerokości racka 19″ (potrzebna półka albo adapter)');
  return { width, height, mountHoles, usable, slots, rows, pitch, errors, warnings };
}

const slugKey = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'port';

/** Definicja urządzenia (pakiet „Moje urządzenia”): port przedni i tylny na każde złącze, przelotka `passthrough` przód↔tył. */
export function panelDevice(s: PanelSpec, key: string, source: PackSource = { kind: 'custom' }): PackDevice {
  const L = panelLayout(s);
  const ports: PackPort[] = [], links: PackLink[] = [];
  for (const sl of L.slots) {
    const k = slugKey(sl.label), f = `${k}-f`, r = `${k}-r`;
    ports.push({ key: f, label: sl.label, connector: sl.type.connector, signals: [...sl.type.signals], direction: 'io', side: 'left', group: 'przód' });
    ports.push({ key: r, label: `${sl.label} (tył)`, connector: sl.type.connector, signals: [...sl.type.signals], direction: 'io', side: 'right', group: 'tył' });
    links.push({ kind: 'passthrough', a: f, b: r });
  }
  const summary = s.groups.map((g) => `${g.count} × ${connectorOf(g.type)?.label ?? g.type}`).join(', ');
  return {
    key, manufacturer: (s.manufacturer ?? '').trim() || 'Własny', model: s.model.trim(), category: 'patch panele',
    tags: ['patch-panel', s.standard === 'custom' ? 'wymiar-wlasny' : `${s.standard}in`],
    description: `Patch panel ${s.standard === 'custom' ? `${fmt(L.width)} × ${fmt(L.height)} mm` : `${s.standard}″ ${s.heightU}U`}: ${summary}. Utworzony kreatorem patch paneli.`.slice(0, 400),
    dimensionsMm: { width: L.width, depth: s.depthMm ?? 40, height: s.standard === 'custom' ? L.height : Math.round(s.heightU * U_MM * 100) / 100 },
    ...(s.standard !== 'custom' ? { rackUnits: { heightU: s.heightU, widthFraction: s.standard === '19' ? 1 : 0.5 } } : {}),
    ports, internalLinks: links, source,
  };
}

/** Odczyt specyfikacji z definicji utworzonej kreatorem (do ponownej edycji): zapisana w opisie nie jest, więc zgadujemy z portów. */
export function specFromDevice(d: PackDevice): PanelSpec | undefined {
  if (!d.tags?.includes('patch-panel')) return undefined;
  const front = d.ports.filter((p) => p.group === 'przód');
  const groups: PanelGroup[] = [];
  for (const p of front) {
    const t = PANEL_CONNECTORS.find((c) => c.connector === p.connector && c.signals[0] === p.signals[0]) ?? PANEL_CONNECTORS.at(-1)!;
    const base = p.label.replace(/ \d+$/, ''), last = groups.at(-1);
    if (last && last.type === t.id && (last.label ?? '') === base) last.count++; else groups.push({ type: t.id, count: 1, label: base });
  }
  const std: PanelStandard = d.tags.includes('19in') ? '19' : d.tags.includes('10in') ? '10' : 'custom';
  return { manufacturer: d.manufacturer, model: d.model, standard: std, heightU: d.rackUnits?.heightU ?? 1, depthMm: d.dimensionsMm?.depth,
    ...(std === 'custom' && d.dimensionsMm ? { sizeMm: { width: d.dimensionsMm.width, height: d.dimensionsMm.height } } : {}), groups };
}

/** DXF (AutoCAD R12, ASCII, mm, y w górę): obrys płyty, otwory montażowe, wycięcia złączy, otwory śrub. */
export function panelDxf(L: PanelLayout): string {
  const out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const n = (v: number) => (Math.round(v * 1000) / 1000).toString();
  const Y = (y: number) => L.height - y;
  const line = (x1: number, y1: number, x2: number, y2: number, layer: string) => out.push('0', 'LINE', '8', layer, '10', n(x1), '20', n(Y(y1)), '11', n(x2), '21', n(Y(y2)));
  const rect = (cx: number, cy: number, w: number, h: number, layer: string) => { const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2; line(x0, y0, x1, y0, layer); line(x1, y0, x1, y1, layer); line(x1, y1, x0, y1, layer); line(x0, y1, x0, y0, layer); };
  const circle = (cx: number, cy: number, d: number, layer: string) => out.push('0', 'CIRCLE', '8', layer, '10', n(cx), '20', n(Y(cy)), '40', n(d / 2));
  rect(L.width / 2, L.height / 2, L.width, L.height, 'OBRYS');
  for (const h of L.mountHoles) circle(h.cx, h.cy, h.d, 'MONTAZ');
  for (const s of L.slots) {
    if (s.geom.hole.shape === 'circle') circle(s.cx, s.cy, s.geom.hole.d, 'WYCIECIA'); else rect(s.cx, s.cy, s.geom.hole.w, s.geom.hole.h, 'WYCIECIA');
    for (const sc of s.geom.screws) circle(s.cx + sc.dx, s.cy + sc.dy, sc.d, 'WYCIECIA');
  }
  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n') + '\n';
}

/** Tabela otworów do rysunku: pozycje środków od lewego górnego rogu płyty. */
export function holeTable(L: PanelLayout): { label: string; x: number; y: number; hole: string }[] {
  return L.slots.map((s) => ({ label: s.label, x: s.cx, y: s.cy, hole: s.geom.hole.shape === 'circle' ? `Ø${fmt(s.geom.hole.d)}${s.geom.screws.length ? ` + ${s.geom.screws.length} × Ø${fmt(s.geom.screws[0].d)}` : ''}` : `${fmt(s.geom.hole.w)} × ${fmt(s.geom.hole.h)}` }));
}
