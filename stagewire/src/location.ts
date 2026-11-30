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
