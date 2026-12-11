// Piętra budynku (ADR-067): nazwa i kolejność na schemacie. Sala wskazuje piętro polem `spaces[id].floorId`.
// Piętro nie ma nic wspólnego z `floorLevelMm` sali (fizyczna wysokość podłogi, np. realizatorka nad widownią).
import type { Project, Id, Floor } from './types.ts';
import { CommandError, type Mutator } from './store.ts';

export type { Floor };
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const all = (d: Project): Record<Id, Floor> => (d.floors ??= {});

/** Piętra w kolejności na schemacie (niższe `order` wyżej), przy równym `order` wg nazwy. */
export const floorsOf = (p: Project): [Id, Floor][] =>
  Object.entries(p.floors ?? {}).sort(([, a], [, b]) => a.order - b.order || a.name.localeCompare(b.name, 'pl', { numeric: true }));

const checkName = (d: Project, name: string, self?: Id) => {
  if (!clean(name)) throw new CommandError('Podaj nazwę piętra');
  if (Object.entries(d.floors ?? {}).some(([k, f]) => k !== self && f.name === clean(name))) throw new CommandError(`Piętro „${clean(name)}” już istnieje`);
};
const pruneEmpty = (d: Project) => { if (d.floors && !Object.keys(d.floors).length) delete d.floors; };

export const floorCmd = {
  /** Nowe piętro na końcu listy. */
  add(id: Id, name: string): Mutator {
    return (d) => {
      checkName(d as Project, name);
      const f = all(d as Project), order = Math.max(-1, ...Object.values(f).map((x) => x.order)) + 1;
      f[id] = { name: clean(name), order };
    };
  },
  rename(id: Id, name: string): Mutator {
    return (d) => { const f = d.floors?.[id]; if (!f) throw new CommandError(`Brak piętra ${id}`); checkName(d as Project, name, id); f.name = clean(name); };
  },
  /** Zamiana miejscami z sąsiednim piętrem (−1 = wyżej na schemacie, 1 = niżej). */
  move(id: Id, delta: -1 | 1): Mutator {
    return (d) => {
      if (!d.floors?.[id]) throw new CommandError(`Brak piętra ${id}`);
      const list = floorsOf(d as Project); list.forEach(([, f], i) => { f.order = i; });
      const i = list.findIndex(([k]) => k === id), j = i + delta; if (j < 0 || j >= list.length) return;
      list[i][1].order = j; list[j][1].order = i;
    };
  },
  /** Rzędna piętra względem parteru [mm] (do długości pionowej przejść między piętrami); null usuwa. */
  setElevation(id: Id, mm: number | null): Mutator {
    return (d) => {
      const f = d.floors?.[id]; if (!f) throw new CommandError(`Brak piętra ${id}`);
      if (mm === null || mm === 0) { delete f.elevationMm; return; }
      if (!(Math.abs(mm) <= 500_000)) throw new CommandError('Rzędna piętra poza zakresem ±500 m');
      f.elevationMm = Math.round(mm);
    };
  },
  /** Usuwa piętro; jego sale zostają, bez piętra. */
  remove(id: Id): Mutator {
    return (d) => {
      if (!d.floors?.[id]) throw new CommandError(`Brak piętra ${id}`);
      for (const sp of Object.values<any>(d.spaces ?? {})) if (sp.floorId === id) delete sp.floorId;
      delete d.floors[id]; pruneEmpty(d as Project);
    };
  },
};
