// Lokalizacja obiektu (ADR-067): jedna odpowiedź na pytanie „w której sali to stoi”, wspólna dla schematu, planu i PDF.
// Kolejność: obudowa z lokalizacją (szafa, rack; rekurencyjnie) → własne położenie na planie → przypisanie bez planu (`assignedSpaceId`).
// Niezmiennik: `assignedSpaceId` ma tylko obiekt bez własnego położenia na planie i niezamontowany w obudowie.
import type { Project, Id } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { placementKey, rackPlacementKey } from './plan.ts';
import { floorsOf } from './floors.ts';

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
/** Numer piętra na schemacie (1 = pierwsze na liście), undefined = sala bez piętra. */
export const floorNo = (p: Project, floorId: Id | undefined): number | undefined => { if (!floorId) return undefined; const i = floorsOf(p).findIndex(([k]) => k === floorId); return i >= 0 ? i + 1 : undefined; };
/** Podpis lokalizacji, np. „P2 · Rozdzielnia R2 · RG-2” albo „P2 · Rozdzielnia R2 · Rack A, U12”; brak lokalizacji = undefined. */
export function locationLabel(p: Project, id: Id): string | undefined {
  const loc = locationOf(p, id); if (!loc) return undefined;
  const n = floorNo(p, loc.floorId), parts = [...(n ? [`P${n}`] : []), String((p.spaces?.[loc.spaceId] as any)?.name ?? loc.spaceId)];
  if (loc.via?.kind === 'cabinet') parts.push(String((p.cabinets?.[loc.via.id] as any)?.name ?? loc.via.id));
  else if (loc.via?.kind === 'rack') { const m = ((p.equipment[id] ?? p.cabinets?.[id]) as any)?.mount; parts.push(`${(p.racks?.[loc.via.id] as any)?.name ?? loc.via.id}${m?.uStart ? `, U${m.uStart}` : ''}`); }
  return parts.join(' · ');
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
