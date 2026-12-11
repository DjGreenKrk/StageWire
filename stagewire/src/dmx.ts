// Adresowanie DMX (#26, ADR-071): universe/adres/tryb przy instancji. Liczba kanałów trybu pochodzi z ext.gdtf
// definicji (import GDTF); bez niej zakres adresów jest nieznany i kolizji nie oceniamy (V-065 info).
import type { Project, Id, DefinitionRevision } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import type { GdtfExt } from './gdtf.ts';

export interface DmxAddress { universe: number; address: number; mode?: string }
type WithDmx = { dmx?: DmxAddress };

export const revisionOf = (p: Project, instId: Id): DefinitionRevision | undefined => {
  const i = p.equipment[instId]; if (!i) return undefined;
  return p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)];
};
export const gdtfOf = (rev: DefinitionRevision | undefined): GdtfExt | undefined => {
  const g = (rev?.ext as { gdtf?: GdtfExt } | undefined)?.gdtf;
  return g && Array.isArray(g.modes) ? g : undefined;
};
export const dmxOf = (p: Project, instId: Id) => (p.equipment[instId] as WithDmx | undefined)?.dmx;

/** Tryb i liczba kanałów instancji: wskazany tryb albo pierwszy z GDTF; undefined = nieznane. */
export function dmxFootprint(p: Project, instId: Id): { mode?: string; channels?: number } {
  const g = gdtfOf(revisionOf(p, instId)), want = dmxOf(p, instId)?.mode;
  const m = g?.modes.find((x) => x.name === want) ?? (want ? undefined : g?.modes[0]);
  return { mode: m?.name ?? want, channels: m && m.channels > 0 ? m.channels : undefined };
}

const check = (a: DmxAddress) => {
  if (!Number.isInteger(a.universe) || a.universe < 1 || a.universe > 32768) throw new CommandError('Universe: liczba całkowita 1–32768');
  if (!Number.isInteger(a.address) || a.address < 1 || a.address > 512) throw new CommandError('Adres DMX: liczba całkowita 1–512');
  if (a.mode !== undefined && !a.mode.trim()) throw new CommandError('Tryb DMX: niepusty tekst');
};

export const dmxCmd = {
  /** Ustaw albo usuń (null) adres DMX instancji. */
  setAddress(instId: Id, a: DmxAddress | null): Mutator {
    return (d) => {
      const i = (d as Project).equipment[instId] as (WithDmx & object) | undefined;
      if (!i) throw new CommandError(`Brak urządzenia ${instId}`);
      if (a === null) { delete i.dmx; return; }
      check(a); i.dmx = { universe: a.universe, address: a.address, ...(a.mode ? { mode: a.mode.trim() } : {}) };
    };
  },
  /** Adresuj po kolei od `start` w universe, według liczby kanałów trybu; przy braku miejsca przechodzi do następnego universe. */
  autoAddress(instIds: Id[], universe: number, start = 1): Mutator {
    return (d) => {
      const p = d as Project; let u = universe, a = start;
      check({ universe: u, address: a });
      for (const id of instIds) {
        const i = p.equipment[id] as (WithDmx & object) | undefined; if (!i) throw new CommandError(`Brak urządzenia ${id}`);
        const { mode, channels } = dmxFootprint(p, id);
        if (!channels) throw new CommandError(`${p.equipment[id].name}: nieznana liczba kanałów (brak trybów GDTF), ustaw adres ręcznie`);
        if (a + channels - 1 > 512) { u++; a = 1; if (u > 32768) throw new CommandError('Brak wolnych universe'); }
        i.dmx = { universe: u, address: a, ...(mode ? { mode } : {}) };
        a += channels;
      }
    };
  },
};

export interface DmxIssue { code: 'V-063' | 'V-064' | 'V-065'; ids: Id[]; text: string }
/** Kolizje adresów w universe (V-063), wyjście poza 512 (V-064), nieznana liczba kanałów (V-065). */
export function dmxIssues(p: Project): DmxIssue[] {
  const out: DmxIssue[] = [], byU = new Map<number, { id: Id; from: number; to: number }[]>();
  for (const id of Object.keys(p.equipment)) {
    const a = dmxOf(p, id); if (!a) continue;
    const { channels } = dmxFootprint(p, id), name = p.equipment[id].name;
    if (!channels) { out.push({ code: 'V-065', ids: [id], text: `${name}: adres DMX ${a.universe}.${a.address}, ale liczba kanałów nieznana (brak trybu GDTF): kolizji nie sprawdzono` }); continue; }
    const to = a.address + channels - 1;
    if (to > 512) out.push({ code: 'V-064', ids: [id], text: `${name}: ${channels} kanałów od adresu ${a.address} wychodzi poza 512 w universe ${a.universe}` });
    (byU.get(a.universe) ?? byU.set(a.universe, []).get(a.universe)!).push({ id, from: a.address, to: Math.min(to, 512) });
  }
  for (const [u, list] of byU) {
    list.sort((x, y) => x.from - y.from);
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].from <= list[i].to; j++) {
      const A = list[i], B = list[j];
      out.push({ code: 'V-063', ids: [A.id, B.id], text: `Kolizja DMX w universe ${u}: ${p.equipment[A.id].name} (${A.from}–${A.to}) i ${p.equipment[B.id].name} (${B.from}–${B.to})` });
    }
  }
  return out;
}

/** Tekst adresu do list i raportów: „1.101 (Standard, 16 kan.)”. */
export function dmxLabel(p: Project, instId: Id): string {
  const a = dmxOf(p, instId); if (!a) return '';
  const { mode, channels } = dmxFootprint(p, instId);
  const extra = [mode, channels ? `${channels} kan.` : ''].filter(Boolean).join(', ');
  return `${a.universe}.${a.address}${extra ? ` (${extra})` : ''}`;
}
