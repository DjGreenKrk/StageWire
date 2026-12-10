// Rack Designer (#21): kolizje głębokości przód/tył, zaślepki wolnych U, akcesoria i BOM, bilanse masy/mocy/ciepła, duplikowanie racka.
// Zasada: brak danych ≠ 0. Gdy nie znamy głębokości albo mocy, wynik mówi „nie da się ocenić” i liczy urządzenia bez danych.
import type { Project, Id } from './types.ts';
import type { Cabinet } from './cabinets.ts';
import { CommandError, type Mutator } from './store.ts';
import { newId } from './ids.ts';
import { VIEW_ID, nodeKey, setNodePositions } from './layout.ts';
import { locationOf } from './location.ts';
import { rackContents, rackTotals, itemInfo, slotRange, type Rack, type Face, type RackTotals } from './racks.ts';

/** 1 W mocy elektrycznej zamienionej w ciepło = 3,412 BTU/h. */
export const BTU_PER_W = 3.412;

export type AccessoryKind = 'shelf' | 'rails' | 'guide' | 'cable-mgmt' | 'vent' | 'power' | 'other';
export const ACCESSORY_KINDS: Record<AccessoryKind, string> = { shelf: 'półka', rails: 'szyny / prowadnice', guide: 'organizer kabli', 'cable-mgmt': 'panel szczotkowy / przepust', vent: 'wentylator / panel wentylacyjny', power: 'listwa zasilająca', other: 'inne' };
export interface RackAccessory { kind: AccessoryKind; name: string; qty: number }
export interface RackWithExtras extends Rack { accessories?: RackAccessory[] }

// ---------- głębokość ----------
export interface DepthIssue { kind: 'collision' | 'too-deep'; ids: Id[]; needMm: number; rackMm: number; text: string }
export interface DepthUnknown { ids: Id[]; text: string }
export interface DepthCheck { issues: DepthIssue[]; unknown: DepthUnknown[]; checkedPairs: number }

const eps = 1e-6;
const overlap = (a: [number, number], b: [number, number]) => a[0] < b[1] - eps && b[0] < a[1] - eps;

/**
 * Kolizje głębokości: urządzenie przednie i tylne na tych samych U (i nakładającej się szerokości) muszą zmieścić się
 * razem w głębokości racka; pojedyncze urządzenie nie może być głębsze niż rack. Brak głębokości racka albo urządzenia
 * trafia do `unknown` (nie do „brak kolizji”).
 */
export function depthCheck(p: Project, rackId: Id): DepthCheck {
  const rack = p.racks?.[rackId] as Rack | undefined, items = rackContents(p, rackId), out: DepthCheck = { issues: [], unknown: [], checkedPairs: 0 };
  if (!rack) return out;
  const depth = (id: Id) => itemInfo(p, id).depthMm, name = (id: Id) => itemInfo(p, id).name, R = rack.depthMm;
  for (const it of items) {
    const d = depth(it.id);
    if (d !== undefined && R !== undefined && d > R) out.issues.push({ kind: 'too-deep', ids: [it.id], needMm: d, rackMm: R, text: `„${name(it.id)}” ma ${d} mm głębokości, rack ${rack.name} ${R} mm` });
  }
  const front = items.filter((o) => o.mount.face === 'front'), rear = items.filter((o) => o.mount.face === 'rear');
  for (const f of front) for (const r of rear) {
    const uOver = f.mount.uStart < r.mount.uStart + r.fit.heightU && r.mount.uStart < f.mount.uStart + f.fit.heightU;
    if (!uOver || !overlap(slotRange(f.mount.slot, f.fit.widthFraction), slotRange(r.mount.slot, r.fit.widthFraction))) continue;
    out.checkedPairs++;
    const df = depth(f.id), dr = depth(r.id), miss = [df === undefined ? `brak głębokości „${name(f.id)}”` : '', dr === undefined ? `brak głębokości „${name(r.id)}”` : '', R === undefined ? `brak głębokości racka ${rack.name}` : ''].filter(Boolean);
    if (miss.length) { out.unknown.push({ ids: [f.id, r.id], text: `„${name(f.id)}” (przód) i „${name(r.id)}” (tył) na tych samych U: nie da się ocenić (${miss.join(', ')})` }); continue; }
    if (df! + dr! > R!) out.issues.push({ kind: 'collision', ids: [f.id, r.id], needMm: df! + dr!, rackMm: R!, text: `„${name(f.id)}” (przód, ${df} mm) i „${name(r.id)}” (tył, ${dr} mm) razem ${df! + dr!} mm > ${R} mm głębokości racka ${rack.name}` });
  }
  return out;
}

// ---------- bilanse ----------
export interface RackBalance extends RackTotals { heatBtuH: number; heatMaxBtuH: number; heatUnknown: number; depth: DepthCheck }
/** Bilans racka: masa, pobór i ciepło (BTU/h = W × 3,412) z wartości znanych + liczba elementów bez danych. */
export function rackBalance(p: Project, rackId: Id): RackBalance {
  const t = rackTotals(p, rackId);
  return { ...t, heatBtuH: Math.round(t.powerW * BTU_PER_W), heatMaxBtuH: Math.round(t.powerMaxW * BTU_PER_W), heatUnknown: t.powerUnknown, depth: depthCheck(p, rackId) };
}
/** „123 kg (+2 bez danych)” — wartość ze znanych i liczba braków; sam brak danych to „brak danych”, nigdy 0. */
export function fmtKnown(value: number, unknown: number, total: number, unit: string): string {
  const v = String(Math.round(value * 10) / 10).replace('.', ',');
  if (total > 0 && unknown >= total) return 'brak danych';
  return `${v} ${unit}${unknown ? ` (+${unknown} bez danych)` : ''}`;
}

// ---------- zaślepki ----------
export interface BlankPanel { uStart: number; heightU: number }
const BLANK_SIZES = [4, 3, 2, 1];
/**
 * Zaślepki wolnych U na danej stronie: wiersz U jest wolny, gdy nic na tej stronie go nie zajmuje (na całej szerokości).
 * Ciągłe wolne odcinki dzielone na zaślepki 4/3/2/1 U od dołu.
 */
export function blankPanels(p: Project, rackId: Id, face: Face = 'front'): BlankPanel[] {
  const rack = p.racks?.[rackId] as Rack | undefined; if (!rack) return [];
  const used = new Set<number>();
  for (const o of rackContents(p, rackId)) if (o.mount.face === face) for (let u = o.mount.uStart; u < o.mount.uStart + o.fit.heightU; u++) used.add(u);
  const out: BlankPanel[] = [];
  let u = 1;
  while (u <= rack.units) {
    if (used.has(u)) { u++; continue; }
    let run = 0; while (u + run <= rack.units && !used.has(u + run)) run++;
    let s = u; for (const size of BLANK_SIZES) while (run >= size) { out.push({ uStart: s, heightU: size }); s += size; run -= size; }
    u = s;
  }
  return out;
}

// ---------- BOM ----------
export interface BomRow { group: 'urządzenie' | 'zaślepka' | 'akcesorium' | 'montaż'; name: string; qty: number; note?: string }
/**
 * Zestawienie racka: urządzenia (zgrupowane po modelu), zaślepki wolnych U na przodzie, akcesoria wpisane przy racku
 * i komplety montażowe (4 nakrętki koszyczkowe ze śrubą M6 na każdy zamontowany element i zaślepkę; szacunek).
 */
export function rackBom(p: Project, rackId: Id): BomRow[] {
  const rack = p.racks?.[rackId] as RackWithExtras | undefined; if (!rack) return [];
  const rows: BomRow[] = [], items = rackContents(p, rackId), byModel = new Map<string, number>();
  for (const o of items) { const k = itemInfo(p, o.id).device; byModel.set(k, (byModel.get(k) ?? 0) + 1); }
  for (const [k, n] of [...byModel].sort((a, b) => a[0].localeCompare(b[0], 'pl'))) rows.push({ group: 'urządzenie', name: k, qty: n });
  const blanks = rack.blanks === false ? [] : blankPanels(p, rackId, 'front'), bySize = new Map<number, number>();
  for (const b of blanks) bySize.set(b.heightU, (bySize.get(b.heightU) ?? 0) + 1);
  for (const [s, n] of [...bySize].sort((a, b) => a[0] - b[0])) rows.push({ group: 'zaślepka', name: `Zaślepka 19″ ${s} U`, qty: n, note: 'przód, wolne U' });
  for (const a of rack.accessories ?? []) rows.push({ group: 'akcesorium', name: a.name, qty: a.qty, note: ACCESSORY_KINDS[a.kind] });
  const fixings = items.filter((o) => o.fit.widthFraction >= 1 || o.mount.slot === 'left').length + blanks.length;
  if (fixings) rows.push({ group: 'montaż', name: 'Nakrętka koszyczkowa M6 ze śrubą', qty: fixings * 4, note: 'szacunek: 4 na element i zaślepkę' });
  return rows;
}
export function bomCsv(rows: BomRow[]): string {
  const cell = (v: unknown) => { const s = v === undefined ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + ['Grupa;Nazwa;Ilość;Uwagi', ...rows.map((r) => [r.group, r.name, r.qty, r.note].map(cell).join(';'))].join('\r\n') + '\r\n';
}

// ---------- komendy ----------
export const rackDesignCmd = {
  setAccessories(rackId: Id, list: RackAccessory[]): Mutator {
    return (d) => {
      const r = d.racks?.[rackId] as RackWithExtras | undefined; if (!r) throw new CommandError(`Brak racka ${rackId}`);
      const clean: RackAccessory[] = [];
      for (const a of list) {
        if (!(a.kind in ACCESSORY_KINDS)) throw new CommandError(`Nieznany rodzaj akcesorium ${a.kind}`);
        if (!a.name.trim()) throw new CommandError('Akcesorium bez nazwy');
        if (!Number.isInteger(a.qty) || a.qty < 1 || a.qty > 999) throw new CommandError('Ilość akcesorium: całkowita 1–999');
        clean.push({ kind: a.kind, name: a.name.trim(), qty: a.qty });
      }
      if (clean.length) r.accessories = clean; else delete r.accessories;
    };
  },
  setBlanks(rackId: Id, on: boolean): Mutator {
    return (d) => { const r = d.racks?.[rackId] as RackWithExtras | undefined; if (!r) throw new CommandError(`Brak racka ${rackId}`); if (on) delete r.blanks; else r.blanks = false; };
  },
};

export interface DuplicatePlan { devices: number; cabinetsSkipped: number; internal: number; external: number }
/** Co zrobi duplikowanie: ile urządzeń, ile połączeń wewnętrznych (kopiowane) i zewnętrznych (nie kopiowane). */
export function duplicatePlan(p: Project, rackId: Id): DuplicatePlan {
  const items = rackContents(p, rackId), devs = new Set(items.filter((o) => p.equipment[o.id]).map((o) => o.id));
  let internal = 0, external = 0;
  for (const c of Object.values(p.connections)) {
    const a = devs.has(c.from.instanceId), b = devs.has(c.to.instanceId);
    if (a && b) internal++; else if (a || b) external++;
  }
  return { devices: devs.size, cabinetsSkipped: items.length - devs.size, internal, external };
}

function freeName(name: string, used: Set<string>): string {
  if (!used.has(name)) { used.add(name); return name; }
  const base = name.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) { const c = `${base} (${n})`; if (!used.has(c)) { used.add(c); return c; } }
}

/**
 * Duplikat racka z zawartością: nowy rack i nowe instancje (nowe ID, nazwy „X (2)”), te same pozycje U, połączenia
 * między urządzeniami w racku skopiowane z nowymi kablami bez numerów. Połączenia zewnętrzne nie są kopiowane
 * (port po drugiej stronie jest zajęty), a szafy DIN zamontowane w racku są pomijane — `duplicatePlan` pokazuje to przed wykonaniem.
 * Kopia trafia do tej samej sali co oryginał (bez położenia na planie).
 */
export function duplicateRack(rackId: Id, newRackId: Id, report?: (ids: Record<Id, Id>) => void): Mutator {
  return (d) => {
    const src = d.racks?.[rackId] as RackWithExtras | undefined; if (!src) throw new CommandError(`Brak racka ${rackId}`);
    const p = d as Project, rackNames = new Set(Object.values(d.racks!).map((r: any) => r.name as string));
    const copy: RackWithExtras = JSON.parse(JSON.stringify(src)); delete copy.assignedSpaceId; copy.name = freeName(src.name, rackNames);
    d.racks![newRackId] = copy;
    const sid = locationOf(p, rackId)?.spaceId; if (sid) (d.racks![newRackId] as any).assignedSpaceId = sid;
    const ids: Record<Id, Id> = { [rackId]: newRackId }, names = new Set(Object.values(d.equipment).map((e) => e.name));
    const nodes = (d.views?.[VIEW_ID]?.nodes ?? {}) as Record<string, { x: number; y: number }>, moves: Record<Id, { x: number; y: number }> = {};
    const items = rackContents(p, rackId).filter((o) => d.equipment[o.id]);
    const ys = items.map((o) => nodes[nodeKey(o.id)]?.y).filter((y): y is number => typeof y === 'number');
    const all = Object.values(nodes).map((n) => n.y), dy = ys.length ? Math.max(...all) - Math.min(...ys) + 260 : 0;
    for (const o of items) {
      const nid = newId('eqi'); ids[o.id] = nid;
      const inst = JSON.parse(JSON.stringify(d.equipment[o.id]));
      delete inst.assignedSpaceId; delete inst.din; delete inst.plate;
      inst.name = freeName(inst.name, names); inst.mount = { ...inst.mount, rackId: newRackId };
      d.equipment[nid] = inst;
      const n = nodes[nodeKey(o.id)]; if (n) moves[nid] = { x: n.x, y: n.y + dy };
    }
    for (const c of Object.values({ ...d.connections })) {
      const a = ids[c.from.instanceId], b = ids[c.to.instanceId]; if (!a || !b) continue;
      let cableId: Id | null | undefined = c.cableId;
      if (c.cableId && d.cables[c.cableId]) { const cab = JSON.parse(JSON.stringify(d.cables[c.cableId])); delete cab.number; cableId = newId('cbl'); d.cables[cableId] = cab; ids[c.cableId] = cableId; }
      const cid = newId('cnx'); d.connections[cid] = { ...JSON.parse(JSON.stringify(c)), from: { ...c.from, instanceId: a }, to: { ...c.to, instanceId: b }, cableId };
    }
    if (Object.keys(moves).length) setNodePositions(moves)(d);
    report?.(ids);
  };
}

/** Szafy DIN w racku nie są kopiowane — pomocniczo do komunikatu. */
export const cabinetsIn = (p: Project, rackId: Id): Cabinet[] => rackContents(p, rackId).map((o) => p.cabinets?.[o.id] as Cabinet | undefined).filter((c): c is Cabinet => !!c);
