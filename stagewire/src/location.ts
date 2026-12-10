// Lokalizacja obiektu (ADR-067): jedna odpowiedź na pytanie „w której sali to stoi”, wspólna dla schematu, planu i PDF.
// Kolejność: obudowa z lokalizacją (szafa, rack; rekurencyjnie) → własne położenie na planie → przypisanie bez planu (`assignedSpaceId`).
// Niezmiennik: `assignedSpaceId` ma tylko obiekt bez własnego położenia na planie i niezamontowany w obudowie.
import type { Project, Id } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { placementKey, rackPlacementKey } from './plan.ts';

export interface Location { spaceId: Id; floorId?: Id; via?: { kind: 'cabinet' | 'rack'; id: Id } }
type Kind = 'equipment' | 'racks' | 'cabinets';

/** Obiekt o danym id w jednej z kolekcji, które mają lokalizację. */
export function locatable(p: Project, id: Id): { kind: Kind; obj: any } | undefined {
  if (p.equipment[id]) return { kind: 'equipment', obj: p.equipment[id] };
  if (p.racks?.[id]) return { kind: 'racks', obj: p.racks[id] };
  if (p.cabinets?.[id]) return { kind: 'cabinets', obj: p.cabinets[id] };
  return undefined;
}

/** Bezpośrednia obudowa: szafa (szyna DIN, płyta) albo rack. */
export function enclosureOf(p: Project, id: Id): { kind: 'cabinet' | 'rack'; id: Id } | undefined {
  const e = p.equipment[id] as any;
  if (e?.din?.cabinetId) return { kind: 'cabinet', id: e.din.cabinetId };
  if (e?.plate?.cabinetId) return { kind: 'cabinet', id: e.plate.cabinetId };
  const m = (e ?? p.cabinets?.[id])?.mount;
  return m?.rackId ? { kind: 'rack', id: m.rackId } : undefined;
}

/** Sala własnego położenia na planie (bez obudowy). */
export function ownPlacementSpace(p: Project, id: Id): Id | undefined {
  const pl = p.placements?.[p.equipment[id] ? placementKey(id) : rackPlacementKey(id)] as any;
  return pl && pl.targetId === id ? pl.spaceId : undefined;
}

const withFloor = (p: Project, spaceId: Id, via?: Location['via']): Location | undefined => {
  const sp = p.spaces?.[spaceId] as any; if (!sp) return undefined;
  return { spaceId, ...(sp.floorId ? { floorId: sp.floorId } : {}), ...(via ? { via } : {}) };
};

export function locationOf(p: Project, id: Id, depth = 0): Location | undefined {
  const enc = depth < 4 ? enclosureOf(p, id) : undefined;
  if (enc) { const l = locationOf(p, enc.id, depth + 1); if (l) return withFloor(p, l.spaceId, enc); }
  const own = ownPlacementSpace(p, id); if (own) return withFloor(p, own);
  const a = locatable(p, id)?.obj?.assignedSpaceId as Id | undefined;
  return a ? withFloor(p, a) : undefined;
}

/** Po zdjęciu z planu lub z obudowy: obiekt zostaje w sali, w której był (jeśli nie ma innego położenia). */
export function keepRoom(d: Project, id: Id, spaceId: Id | undefined): void {
  const t = locatable(d, id); if (!t || !spaceId || !d.spaces?.[spaceId]) return;
  if (ownPlacementSpace(d, id) || enclosureOf(d, id)) return;
  t.obj.assignedSpaceId = spaceId;
}
/** Usuwa przypisanie (wołane przy stawianiu na planie i montażu). */
export const clearAssignment = (d: Project, id: Id): void => { const t = locatable(d, id); if (t) delete t.obj.assignedSpaceId; };

export const assignCmd = {
  /** Przypisanie do sali bez stawiania na planie; `null` usuwa przypisanie. */
  assign(ids: Id[], spaceId: Id | null): Mutator {
    return (d) => {
      if (spaceId !== null && !d.spaces?.[spaceId]) throw new CommandError(`Brak sali ${spaceId}`);
      for (const id of ids) {
        const t = locatable(d as Project, id); if (!t) throw new CommandError(`Brak obiektu ${id}`);
        const name = t.obj.name ?? id;
        if (ownPlacementSpace(d as Project, id)) throw new CommandError(`„${name}” stoi na planie: przenieś go na planie`);
        const enc = enclosureOf(d as Project, id);
        if (enc) { const en = (enc.kind === 'cabinet' ? d.cabinets?.[enc.id] : d.racks?.[enc.id])?.name ?? enc.id; throw new CommandError(`„${name}” jest zamontowany w ${en}: ma lokalizację obudowy`); }
        if (spaceId === null) delete t.obj.assignedSpaceId; else t.obj.assignedSpaceId = spaceId;
      }
    };
  },
};

/** Niezmienniki przypisania (wołane z invariants.ts). */
export function checkAssignments(p: Project, v: string[]): void {
  for (const kind of ['equipment', 'racks', 'cabinets'] as const) for (const [id, o] of Object.entries<any>((p as any)[kind] ?? {})) {
    const a = o?.assignedSpaceId; if (a === undefined) continue;
    if (!p.spaces?.[a]) v.push(`${id}: przypisanie do nieistniejącej sali ${a}`);
    if (ownPlacementSpace(p, id)) v.push(`${id}: przypisanie do sali i jednocześnie położenie na planie`);
    if (enclosureOf(p, id)) v.push(`${id}: przypisanie do sali i jednocześnie montaż w obudowie`);
  }
}

/** Ramki sal i pięter oraz podpis lokalizacji na schemacie (ustawienie projektu `roomFrames`, ADR-067). */
export const roomFramesOn = (p: Project): boolean => (p.settings as { roomFrames?: boolean } | undefined)?.roomFrames === true;
export const setRoomFrames = (on: boolean): Mutator => (d) => { d.settings ??= {} as Project['settings']; if (on) (d.settings as { roomFrames?: boolean }).roomFrames = true; else delete (d.settings as { roomFrames?: boolean }).roomFrames; };
/**
 * Skrót piętra na schemacie z jego nazwy (polska numeracja): „Parter” = P0, „Piętro 1” / „1 piętro” = P1, „Poziom -1” = P-1.
 * Nazwa bez numeru i bez „parter” nie ma skrótu (undefined): podpis używa wtedy samej nazwy piętra. Sala bez piętra: undefined.
 */
export function floorTag(p: Project, floorId: Id | undefined): string | undefined {
  const name = floorId ? (p.floors?.[floorId] as { name?: string } | undefined)?.name : undefined; if (name === undefined) return undefined;
  if (/\bparter\b/i.test(name)) return 'P0';
  const m = /(^|[^\p{L}\d])([-−–]?\s?\d+)(?!\d)/u.exec(name);
  return m ? `P${m[2].replace(/[−–]/, '-').replace(/\s/g, '')}` : undefined;
}
/** Oznaczenie piętra w podpisie: skrót z nazwy albo, gdy nazwa nie ma numeru, cała nazwa piętra. */
const floorPart = (p: Project, floorId: Id | undefined): string | undefined => floorTag(p, floorId) ?? (floorId ? (p.floors?.[floorId] as { name?: string } | undefined)?.name : undefined);
/** Części podpisu lokalizacji: piętro, sala, obudowa (z pozycją U w racku). */
export function locationParts(p: Project, id: Id): { floor?: string; room: string; enclosure?: string; u?: string } | undefined {
  const loc = locationOf(p, id); if (!loc) return undefined;
  const floor = floorPart(p, loc.floorId), room = String((p.spaces?.[loc.spaceId] as any)?.name ?? loc.spaceId);
  if (loc.via?.kind === 'cabinet') return { floor, room, enclosure: String((p.cabinets?.[loc.via.id] as any)?.name ?? loc.via.id) };
  if (loc.via?.kind === 'rack') { const m = ((p.equipment[id] ?? p.cabinets?.[id]) as any)?.mount; return { floor, room, enclosure: String((p.racks?.[loc.via.id] as any)?.name ?? loc.via.id), ...(m?.uStart ? { u: `U${m.uStart}` } : {}) }; }
  return { floor, room };
}
const joinParts = (x: { floor?: string; room: string; enclosure?: string; u?: string }): string =>
  [...(x.floor ? [x.floor] : []), x.room, ...(x.enclosure ? [`${x.enclosure}${x.u ? `, ${x.u}` : ''}`] : [])].join(' · ');
/** Podpis lokalizacji, np. „P2 · Rozdzielnia R2 · RG-2” albo „P2 · Rozdzielnia R2 · Rack A, U12”; brak lokalizacji = undefined. */
export function locationLabel(p: Project, id: Id): string | undefined { const x = locationParts(p, id); return x ? joinParts(x) : undefined; }
/**
 * Podpis lokalizacji skrócony do `max` znaków tak, by zostało to, czego szuka technik: najpierw skracana jest nazwa sali, potem piętra,
 * na końcu obudowy; pozycja U w racku zostaje zawsze.
 */
export function locationLabelFit(p: Project, id: Id, max: number): string | undefined {
  const x = locationParts(p, id); if (!x) return undefined;
  let s = joinParts(x); if (s.length <= max) return s;
  const cut = (t: string, by: number) => (by <= 0 ? t : t.length - by >= 2 ? t.slice(0, t.length - by - 1).trimEnd() + '…' : t.slice(0, 1) + '…');
  for (const k of ['room', 'floor', 'enclosure'] as const) {
    const v = x[k]; if (!v) continue;
    x[k] = cut(v, s.length - max); s = joinParts(x); if (s.length <= max) return s;
  }
  return s;
}

/**
 * Naprawa przy otwarciu pliku (ADR-067): starsza wersja programu zachowuje nieznane pola, ale ich nie pilnuje, więc plik 1.1 po edycji w 1.0
 * może mieć przypisanie obok położenia na planie lub montażu, przypisanie do usuniętej sali albo salę na usuniętym piętrze.
 * Takie wpisy są usuwane (wygrywa położenie / obudowa), żeby projekt dało się otworzyć. Zwraca opisy napraw (puste = plik był spójny).
 */
export function repairLocations(p: Project): string[] {
  const out: string[] = [];
  for (const kind of ['equipment', 'racks', 'cabinets'] as const) for (const [id, o] of Object.entries<any>((p as any)[kind] ?? {})) {
    const a = o?.assignedSpaceId; if (a === undefined) continue;
    const why = !p.spaces?.[a] ? 'nieistniejąca sala' : ownPlacementSpace(p, id) ? 'obiekt stoi na planie' : enclosureOf(p, id) ? 'obiekt jest zamontowany w obudowie' : undefined;
    if (why) { delete o.assignedSpaceId; out.push(`${o.name ?? id}: usunięto przypisanie do sali (${why})`); }
  }
  for (const [sid, sp] of Object.entries<any>(p.spaces ?? {})) if (sp?.floorId !== undefined && !p.floors?.[sp.floorId]) { delete sp.floorId; out.push(`${sp.name ?? sid}: sala bez piętra (piętro nie istnieje)`); }
  return out;
}
