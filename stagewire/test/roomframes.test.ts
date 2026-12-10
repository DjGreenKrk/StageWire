import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Store } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { installPack, unloadPack, addFromCatalog } from '../src/catalog/index.ts';
import { cabCmd } from '../src/cabinets.ts';
import { rackCmd } from '../src/racks.ts';
import { plan } from '../src/plan.ts';
import { floorCmd } from '../src/floors.ts';
import { assignCmd, locationOf, floorTag, locationLabelFit } from '../src/location.ts';
import { autoLayout } from '../src/groups.ts';
import { nodeSize, type DiagramView, type Prim } from '../src/render/drawlist.ts';
import { roomFrames, roomFrameIssues, locationLabel, roomFramesOn, setRoomFrames, placeBesideRoom, moveToRoom, nodesInRect } from '../src/roomFrames.ts';
import { setNodePositions } from '../src/layout.ts';
import { pendingUpgrades, upgradeCmd } from '../src/migrations.ts';
import { diagramPdf } from '../src/diagramPdf.ts';
import { rackPdf } from '../src/rackPdf.ts';
import { pdfSafe } from '../src/render/pdfText.ts';
import { syntheticProject } from '../src/synthetic.ts';

const T = (key: string, label: string, signal: string, direction: string) => ({ key, label, connector: 'std/din-terminal', signals: [signal], direction });
beforeAll(() => { expect(installPack({ format: 'stagewire-pack/1', id: 'rfr', name: 'T', version: '1.0.0', license: 'własne', devices: [
  { key: 'fuse', manufacturer: 'F', model: 'Bezpiecznik', category: 'zasilanie', dinModules: 1, ports: [T('in', 'L', 'std/power-ac', 'in')], source: { kind: 'custom' } },
  { key: 'sw', manufacturer: 'F', model: 'Switch', category: 'sieć', rackUnits: { heightU: 1, widthFraction: 1 }, dimensionsMm: { width: 440, depth: 300, height: 44 }, ports: [{ key: 'lan', label: 'LAN', connector: 'std/rj45', signals: ['std/ethernet'], direction: 'io' }], source: { kind: 'custom' } },
] }).errors).toEqual([]); });
afterAll(() => unloadPack('rfr'));

const font = (f: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../node_modules/@fontsource/roboto/files/${f}`, import.meta.url))));
const fonts = { latin: font('roboto-latin-400-normal.woff'), latinExt: font('roboto-latin-ext-400-normal.woff') };
const pdfText = async (b: Uint8Array) => { const d = await pdfjs.getDocument({ data: b.slice(), useSystemFonts: false }).promise; const pg = await d.getPage(1); return (await pg.getTextContent()).items.map((i: any) => i.str).join('').replace(/\s+/g, ''); };

/** Parter (P0): Korytarz z kamerą 1; Piętro 2 (P2): Korytarz z kamerą 2 i Rozdzielnia R2 z mikserem; kamera 3 bez lokalizacji; pusta sala Magazyn. */
const mk = () => {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.equipment = {}; p.connections = {}; p.cables = {}; p.placements = {}; p.spaces = {}; p.views = {};
  const s = new Store(p);
  s.dispatch('f', floorCmd.add('flr_a', 'Parter')); s.dispatch('f', floorCmd.add('flr_b', 'Piętro 2'));
  s.dispatch('r', plan.addRoom('spc_k1', 'Korytarz', 'flr_a')); s.dispatch('r', plan.addRoom('spc_k2', 'Korytarz', 'flr_b'));
  s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia R2', 'flr_b')); s.dispatch('r', plan.addRoom('spc_mag', 'Magazyn'));
  s.dispatch('e', addFromCatalog('video_switcher', 'Mikser', 'eqi_m'));
  for (const i of [1, 2, 3]) { s.dispatch('e', addFromCatalog('camera_sdi', `Kamera ${i}`, `eqi_k${i}`)); s.dispatch('c', cmd.connect({ instanceId: `eqi_k${i}`, portId: 'prt_sdiout' }, { instanceId: 'eqi_m', portId: `prt_sdiin${i}` }, 'std/sdi-3g')); }
  s.dispatch('a', assignCmd.assign(['eqi_k1'], 'spc_k1')); s.dispatch('a', assignCmd.assign(['eqi_k2'], 'spc_k2')); s.dispatch('a', assignCmd.assign(['eqi_m'], 'spc_r'));
  return s;
};
const on = (s: Store) => { s.dispatch('on', setRoomFrames(true)); return s; };
const viewOf = (s: Store): DiagramView => ({ nodes: autoLayout(s.state) });
type R = Extract<Prim, { t: 'rect' }>;
const rectsOf = (prims: Prim[], prefix: string) => prims.filter((q): q is R => q.t === 'rect' && q.id.startsWith(prefix));
const box = (r: R) => [r.x - r.w / 2, r.y - r.h / 2, r.x + r.w / 2, r.y + r.h / 2];
const overlap = (a: R, b: R) => { const [a0, a1, a2, a3] = box(a), [b0, b1, b2, b3] = box(b); return a0 < b2 && b0 < a2 && a1 < b3 && b1 < a3; };
const inside = (inner: R, outer: R) => { const [i0, i1, i2, i3] = box(inner), [o0, o1, o2, o3] = box(outer); return i0 >= o0 && i1 >= o1 && i2 <= o2 && i3 <= o3; };

describe('podpis lokalizacji', () => {
  it('sala z piętrem, szafa, rack, brak lokalizacji', () => {
    const s = mk();
    expect(locationLabel(s.state, 'eqi_m')).toBe('P2 · Rozdzielnia R2');
    s.dispatch('c', cabCmd.addCabinet('cab_rg2', { name: 'RG-2', widthMm: 400, heightMm: 500, rows: 2, modules: 12 }));
    s.dispatch('a', assignCmd.assign(['cab_rg2'], 'spc_r'));
    s.dispatch('e', addFromCatalog('rfr/fuse', 'F3', 'eqi_f')); s.dispatch('m', cabCmd.mount('eqi_f', { cabinetId: 'cab_rg2', row: 1, at: 1 }));
    expect(locationLabel(s.state, 'eqi_f')).toBe('P2 · Rozdzielnia R2 · RG-2');
    expect(locationLabel(s.state, 'cab_rg2')).toBe('P2 · Rozdzielnia R2');
    s.dispatch('k', rackCmd.addRack('rck_a', { name: 'Rack A', units: 20 })); s.dispatch('a', assignCmd.assign(['rck_a'], 'spc_r'));
    s.dispatch('e', addFromCatalog('rfr/sw', 'Switch', 'eqi_s')); s.dispatch('m', rackCmd.mount('eqi_s', { rackId: 'rck_a', uStart: 12, face: 'front', slot: 'full' }));
    expect(locationLabel(s.state, 'eqi_s')).toBe('P2 · Rozdzielnia R2 · Rack A, U12');
    expect(locationLabel(s.state, 'eqi_k3')).toBeUndefined();
    s.dispatch('a', assignCmd.assign(['eqi_k3'], 'spc_mag'));
    expect(locationLabel(s.state, 'eqi_k3')).toBe('Magazyn');
  });
  it('dwie sale „Korytarz” na różnych piętrach mają różne podpisy', () => {
    const s = mk();
    expect(locationLabel(s.state, 'eqi_k1')).toBe('P0 · Korytarz');
    expect(locationLabel(s.state, 'eqi_k2')).toBe('P2 · Korytarz');
  });
});

describe('ramki pięter i sal', () => {
  it('po automatycznym ułożeniu ramki sal nie nachodzą na siebie, piętro obejmuje swoje sale, pusta sala bez ramki', () => {
    const s = on(mk()), v = viewOf(s), prims = roomFrames(s.state, v), rooms = rectsOf(prims, 'rf:'), floors = rectsOf(prims, 'ff:');
    expect(rooms.map((r) => r.id).sort()).toEqual(['rf:spc_k1', 'rf:spc_k2', 'rf:spc_r']);
    for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) expect(overlap(rooms[i], rooms[j]), `${rooms[i].id} / ${rooms[j].id}`).toBe(false);
    const ff = (id: string) => floors.find((r) => r.id === id)!;
    expect(inside(rooms.find((r) => r.id === 'rf:spc_k2')!, ff('ff:flr_b'))).toBe(true);
    expect(inside(rooms.find((r) => r.id === 'rf:spc_r')!, ff('ff:flr_b'))).toBe(true);
    expect(inside(rooms.find((r) => r.id === 'rf:spc_k1')!, ff('ff:flr_a'))).toBe(true);
    expect(overlap(ff('ff:flr_a'), ff('ff:flr_b'))).toBe(false);
    expect(prims.some((q) => q.t === 'text' && q.s === 'P2 · Piętro 2')).toBe(true);
    expect(roomFrameIssues(s.state, v)).toEqual([]);
  });
  it('blok przeciągnięty ręcznie do cudzej ramki: uwaga', () => {
    const s = on(mk()), v = viewOf(s), r = rectsOf(roomFrames(s.state, v), 'rf:spc_r')[0];
    v.nodes.eqi_k1 = { x: r.x - 10, y: r.y - 10 };
    expect(roomFrameIssues(s.state, v)).toContainEqual(expect.objectContaining({ kind: 'foreign-node', spaceId: 'spc_r', otherId: 'eqi_k1' }));
  });
  it('wyłączone ramki: brak ramek, rozmiar bloku jak dotąd; włączone: dodatkowa linia tylko dla bloków z lokalizacją', () => {
    const s = mk(), before = nodeSize(s.state, 'eqi_m'), loose = nodeSize(s.state, 'eqi_k3');
    expect(roomFramesOn(s.state)).toBe(false);
    expect(roomFrames(s.state, viewOf(s))).toEqual([]);
    on(s);
    expect(nodeSize(s.state, 'eqi_m')[1]).toBeGreaterThan(before[1]);
    expect(nodeSize(s.state, 'eqi_k3')).toEqual(loose);
    s.dispatch('off', setRoomFrames(false));
    expect(nodeSize(s.state, 'eqi_m')).toEqual(before);
  });
  it('starszy projekt z salami: ulepszenie „room-frames” do włączenia', () => {
    const s = mk();
    expect(pendingUpgrades(s.state).map((u) => u.id)).toContain('room-frames');
    s.dispatch('u', upgradeCmd.apply(['room-frames']));
    expect(roomFramesOn(s.state)).toBe(true);
    expect(pendingUpgrades(s.state).map((u) => u.id)).not.toContain('room-frames');
  });
  it('PDF schematu zawiera ramki i podpisy lokalizacji', async () => {
    const s = on(mk()), r = await diagramPdf(s.state, viewOf(s), { fonts, projectName: 'Obiekt' }), t = await pdfText(r.bytes);
    for (const w of ['RozdzielniaR2', 'P2·Piętro2', 'P0·Korytarz', 'P0·Parter']) expect(t).toContain(w);
  });
});

describe('Przenieś do sali (przypisanie i przesunięcie bloków)', () => {
  const stored = (s: Store): DiagramView => ({ nodes: Object.fromEntries(Object.values<any>(s.state.views?.viw_main?.nodes ?? {}).map((n) => [n.instanceId, { x: n.x, y: n.y }])) });
  const prep = () => { const s = on(mk()); s.dispatch('lay', setNodePositions(autoLayout(s.state))); return s; };
  it('blok trafia obok ramki docelowej sali, bez kolizji ramek', () => {
    const s = prep(), v = stored(s), pos = placeBesideRoom(s.state, v, ['eqi_k3'], 'spc_r');
    s.dispatch('mv', moveToRoom(['eqi_k3'], 'spc_r', pos));
    expect(locationOf(s.state, 'eqi_k3')?.spaceId).toBe('spc_r');
    expect(roomFrameIssues(s.state, stored(s))).toEqual([]);
  });
  it('jedno cofnięcie przywraca przypisanie i położenie', () => {
    const s = prep(), before = stored(s), pos = placeBesideRoom(s.state, before, ['eqi_k3'], 'spc_r');
    s.dispatch('mv', moveToRoom(['eqi_k3'], 'spc_r', pos));
    expect(s.undo()).toBe(true);
    expect(locationOf(s.state, 'eqi_k3')).toBeUndefined();
    expect(stored(s).nodes.eqi_k3).toEqual(before.nodes.eqi_k3);
  });
  it('kilka bloków zachowuje wzajemny układ', () => {
    const s = prep(), v = stored(s), pos = placeBesideRoom(s.state, v, ['eqi_k1', 'eqi_k3'], 'spc_r');
    expect(pos.eqi_k3.x - pos.eqi_k1.x).toBe(v.nodes.eqi_k3.x - v.nodes.eqi_k1.x);
    expect(pos.eqi_k3.y - pos.eqi_k1.y).toBe(v.nodes.eqi_k3.y - v.nodes.eqi_k1.y);
    s.dispatch('mv', moveToRoom(['eqi_k1', 'eqi_k3'], 'spc_r', pos));
    expect(roomFrameIssues(s.state, stored(s))).toEqual([]);
  });
  it('sala bez bloków: pod ostatnią ramką', () => {
    const s = prep(), v = stored(s), pos = placeBesideRoom(s.state, v, ['eqi_k3'], 'spc_mag');
    const lowest = Math.max(...rectsOf(roomFrames(s.state, v), 'ff:').map((r) => r.y + r.h / 2));
    expect(pos.eqi_k3.y).toBeGreaterThan(lowest);
    s.dispatch('mv', moveToRoom(['eqi_k3'], 'spc_mag', pos));
    expect(roomFrameIssues(s.state, stored(s))).toEqual([]);
  });
});

describe('zaznaczanie ramką (nodesInRect)', () => {
  it('zwraca tylko bloki w całości w prostokącie, bez ukrytego osprzętu', () => {
    const s = mk();
    s.dispatch('c', cabCmd.addCabinet('cab_rg2', { name: 'RG-2', widthMm: 400, heightMm: 500, rows: 2, modules: 12 }));
    s.dispatch('e', addFromCatalog('rfr/fuse', 'F3', 'eqi_f')); s.dispatch('m', cabCmd.mount('eqi_f', { cabinetId: 'cab_rg2', row: 1, at: 1 }));
    s.dispatch('h', (d) => { (d.settings as any).hideMountedDin = true; });
    const v: DiagramView = { nodes: { eqi_k1: { x: 0, y: 0 }, eqi_k2: { x: 300, y: 0 }, eqi_f: { x: 10, y: 10 } } };
    const [w, h] = nodeSize(s.state, 'eqi_k1');
    expect(nodesInRect(s.state, v, { x0: -5, y0: -5, x1: w + 5, y1: h + 5 })).toEqual(['eqi_k1']);
    expect(nodesInRect(s.state, v, { x0: -5, y0: -5, x1: w - 5, y1: h + 5 })).toEqual([]);
    expect(nodesInRect(s.state, v, { x1: -5, y1: -5, x0: 400 + w, y0: h + 5 }).sort()).toEqual(['eqi_k1', 'eqi_k2']);
  });
});

describe('poprawki po teście w Tauri (#10)', () => {
  it('skrót piętra z nazwy: Parter = P0, numer z nazwy, bez numeru = sama nazwa', () => {
    const s = mk();
    for (const [id, n] of [['flr_c', 'Piętro 1'], ['flr_d', '1 piętro'], ['flr_e', 'Poziom -1'], ['flr_f', 'Antresola'], ['flr_g', 'parter wysoki']] as const) s.dispatch('f', floorCmd.add(id, n));
    expect(['flr_a', 'flr_b', 'flr_c', 'flr_d', 'flr_e', 'flr_f', 'flr_g'].map((f) => floorTag(s.state, f))).toEqual(['P0', 'P2', 'P1', 'P1', 'P-1', undefined, 'P0']);
    s.dispatch('r', plan.addRoom('spc_ant', 'Kabina', 'flr_f')); s.dispatch('a', assignCmd.assign(['eqi_k3'], 'spc_ant'));
    expect(locationLabel(s.state, 'eqi_k3')).toBe('Antresola · Kabina');
  });
  it('skrócony podpis w bloku zachowuje rack i pozycję U (skracana jest nazwa sali)', () => {
    const s = mk();
    s.dispatch('k', rackCmd.addRack('rck_a', { name: 'RG-2', units: 12 })); s.dispatch('a', assignCmd.assign(['rck_a'], 'spc_r'));
    s.dispatch('e', addFromCatalog('rfr/sw', 'Switch', 'eqi_s')); s.dispatch('m', rackCmd.mount('eqi_s', { rackId: 'rck_a', uStart: 3, face: 'front', slot: 'full' }));
    expect(locationLabel(s.state, 'eqi_s')).toBe('P2 · Rozdzielnia R2 · RG-2, U3');
    const short = locationLabelFit(s.state, 'eqi_s', 27)!;
    expect(short.length).toBeLessThanOrEqual(27); expect(short).toMatch(/^P2 · Rozdz.*… · RG-2, U3$/);
    expect(locationLabelFit(s.state, 'eqi_s', 40)).toBe('P2 · Rozdzielnia R2 · RG-2, U3');
  });
  it('sala z samym pustym rackiem ma ramkę z opisem i mieści się w ramce swojego piętra', () => {
    const s = on(mk());
    s.dispatch('r', plan.addRoom('spc_srv', 'Serwerownia', 'flr_b'));
    s.dispatch('k', rackCmd.addRack('rck_f', { name: 'RF-0', units: 12 })); s.dispatch('a', assignCmd.assign(['rck_f'], 'spc_srv'));
    const v = viewOf(s), prims = roomFrames(s.state, v), srv = rectsOf(prims, 'rf:spc_srv')[0];
    expect(srv).toBeDefined();
    expect(prims.some((q) => q.t === 'text' && q.id === 'rf:spc_srv' && q.s.includes('RF-0') && q.s.includes('pusty'))).toBe(true);
    expect(inside(srv, rectsOf(prims, 'ff:flr_b')[0])).toBe(true);
    for (const r of rectsOf(prims, 'rf:')) if (r !== srv) expect(overlap(r, srv), r.id).toBe(false);
    expect(overlap(rectsOf(prims, 'ff:flr_a')[0], rectsOf(prims, 'ff:flr_b')[0])).toBe(false);
    expect(roomFrameIssues(s.state, v)).toEqual([]);
  });
  it('PDF racka podaje lokalizację racka; strzałka z nazwy nie zamienia się na „?”', async () => {
    const s = mk();
    s.dispatch('k', rackCmd.addRack('rck_a', { name: 'RG-2', units: 12 })); s.dispatch('a', assignCmd.assign(['rck_a'], 'spc_r'));
    s.dispatch('e', addFromCatalog('rfr/sw', 'Konwerter HDMI → SDI', 'eqi_s')); s.dispatch('m', rackCmd.mount('eqi_s', { rackId: 'rck_a', uStart: 3, face: 'front', slot: 'full' }));
    const t = await pdfText((await rackPdf(s.state, { fonts, projectName: 'Próba' })).bytes);
    expect(t).toContain('P2·RozdzielniaR2·Próba');
    expect(t).toContain('KonwerterHDMI->SDI'); expect(t).not.toContain('HDMI?SDI');
  });
  it('zastępniki znaków spoza fontu', () => {
    const has = (cp: number) => cp < 0x250;
    expect(pdfSafe('A → B ← C ↔ D', has)).toBe('A -> B <- C <-> D');
    expect(pdfSafe('Ω', (cp) => cp < 0x80)).toBe('?');
  });
  it('PDF schematu: rysunek wypełnia pole arkusza i zaczyna się pod nagłówkiem', async () => {
    const s = on(mk()), r = await diagramPdf(s.state, viewOf(s), { fonts, projectName: 'Obiekt' });
    const d = await pdfjs.getDocument({ data: r.bytes.slice(), useSystemFonts: false }).promise, pg = await d.getPage(1), vp = pg.getViewport({ scale: 1 });
    const items = ((await pg.getTextContent()).items as any[]).filter((i) => i.str.trim() && !i.str.includes('schemat blokowy') && !i.str.startsWith('Urządzeń:'));
    const ys = items.map((i) => i.transform[5]), xs = items.map((i) => i.transform[4]), mm = 72 / 25.4;
    expect(Math.max(...ys)).toBeGreaterThan(vp.height - 45 * mm); // najwyższy napis rysunku tuż pod nagłówkiem, nie w połowie strony
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(vp.width * 0.5); // rysunek zajmuje co najmniej pół szerokości arkusza
  });
});

describe('Uporządkuj: sala bez rozlewania na kolumny (raport z okna Tauri, pkt 10)', () => {
  it('urządzenie bez połączeń w sali stoi w kolumnie jej połączonych urządzeń', () => {
    const s = on(mk());
    s.dispatch('e', addFromCatalog('camera_sdi', 'Serwer', 'eqi_srv')); s.dispatch('a', assignCmd.assign(['eqi_srv'], 'spc_r'));
    const pos = autoLayout(s.state);
    expect(pos.eqi_srv.x).toBe(pos.eqi_m.x); // a nie w pierwszej kolumnie, przez co ramka Rozdzielni zasłaniała przejście kabli z kamer
    expect(pos.eqi_srv.y).toBeGreaterThan(pos.eqi_m.y);
    const frames = rectsOf(roomFrames(s.state, { nodes: pos }), 'rf:spc_r');
    expect(frames.length).toBe(1);
    const [x0] = box(frames[0]); expect(x0).toBeGreaterThan(pos.eqi_k2.x + nodeSize(s.state, 'eqi_k2')[0]); // ramka zaczyna się za kolumną kamer
  });
});
