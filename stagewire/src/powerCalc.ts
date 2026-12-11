// Obciążenia faz (#25, ADR-070): StageWire buduje wejście `greencrew-calc-input/1` ze swojego modelu i niczego nie liczy sam.
// Liczy wspólny silnik greencrew_calc (StageCalc), przypięty w vendor/greencrew-calc (moduł ES, bez eval).
// Mapowanie: rozdzielnica = urządzenie kategorii „zasilanie” (albo oznaczone ręcznie) z wyjściami std/power-ac; gniazdo = takie wyjście
// z fazą i prądem znamionowym; grupa = odbiorniki zasilane z gniazda (z przelotkami zasilania); pozycja = urządzenie z powerW (230 V).
import type { Project, Id, DefinitionRevision } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { greencrewCalc, greencrewCalcVersion } from '../vendor/greencrew-calc/greencrew_calc.mjs';

export const POWER_SIGNAL = 'std/power-ac';
export const CALC_DISCLAIMER = 'Wyniki pomocnicze. Nie zastępują pomiarów, protokołu ani odbioru instalacji przez uprawnioną osobę.';
export type Phase = 'l1' | 'l2' | 'l3' | 'all';
export const PHASES: Phase[] = ['l1', 'l2', 'l3', 'all'];
export const PHASE_LABEL: Record<Phase, string> = { l1: 'L1', l2: 'L2', l3: 'L3', all: '3F' };

/** Ustawienia zasilania instancji (format 1.3, pole opcjonalne `power`). */
export interface InstancePower {
  /** true/false = ręcznie rozdzielnica albo nie; brak = z kategorii „zasilanie”. */
  distro?: boolean;
  /** Limit wejścia rozdzielnicy [A] (ręczny); brak = suma gniazd. */
  inputLimitA?: number;
  /** Gniazda (porty wyjściowe std/power-ac): faza i prąd znamionowy [A]. */
  outlets?: Record<Id, { phase?: Phase; ratedA?: number }>;
}
type WithPower = { power?: InstancePower };

const revOf = (p: Project, id: Id): DefinitionRevision | undefined => { const i = p.equipment[id]; return i && p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)]; };
const powerOf = (p: Project, id: Id) => (p.equipment[id] as WithPower | undefined)?.power;
const powerPorts = (rev: DefinitionRevision | undefined, dirs: string[]) => Object.entries(rev?.ports ?? {}).filter(([, d]) => d.signalKeys.includes(POWER_SIGNAL) && dirs.includes(d.direction)).sort((a, b) => a[1].order - b[1].order);

export function isDistro(p: Project, id: Id): boolean {
  const pw = powerOf(p, id), rev = revOf(p, id);
  if (pw?.distro !== undefined) return pw.distro;
  return /zasilan|power|dystryb|rozdziel/i.test(rev?.category ?? '') && powerPorts(rev, ['out']).length > 0;
}

/** Prąd znamionowy gniazda: ręczny, albo z mocy maksymalnej portu przy 230 V; 0 = brak limitu (stan „no-limit”). */
export function outletRatedA(p: Project, id: Id, portId: Id): number {
  const r = powerOf(p, id)?.outlets?.[portId]?.ratedA;
  if (typeof r === 'number') return r;
  const maxW = (revOf(p, id)?.ports[portId]?.electrical as { maxW?: number } | undefined)?.maxW;
  return typeof maxW === 'number' && maxW > 0 ? Math.round((maxW / 230) * 10) / 10 : 0;
}

export interface CalcBuild {
  input: Record<string, unknown>;
  /** Gniazda bez ustawionej fazy (nie trafiają do obliczeń). */
  unassignedOutlets: { instId: Id; portId: Id; label: string; consumers: Id[] }[];
  /** Odbiorniki zasilane z gniazda: id gniazda → urządzenia. */
  consumers: Record<string, Id[]>;
  /** Urządzenia bez poboru (powerW): „bez danych”, nigdy 0 W. */
  noPower: Id[];
}

export const outletKey = (instId: Id, portId: Id) => `${instId}/${portId}`;

/** Drugi koniec połączenia zasilania przy porcie (instancja, port). */
function peers(p: Project, instId: Id, portId: Id): { instId: Id; portId: Id }[] {
  const out: { instId: Id; portId: Id }[] = [];
  for (const c of Object.values(p.connections)) {
    if (c.signalKey !== POWER_SIGNAL) continue;
    if (c.from.instanceId === instId && c.from.portId === portId) out.push({ instId: c.to.instanceId, portId: c.to.portId });
    else if (c.to.instanceId === instId && c.to.portId === portId) out.push({ instId: c.from.instanceId, portId: c.from.portId });
  }
  return out;
}

/** Odbiornik i dalsze odbiorniki przez przelotki zasilania (powerCON THRU itp.: połączenie wewnętrzne wejście → wyjście). */
function chain(p: Project, start: Id, seen: Set<Id>): Id[] {
  if (seen.has(start) || isDistro(p, start)) return [];
  seen.add(start);
  const rev = revOf(p, start), out = [start];
  const thru = new Set<Id>();
  for (const l of rev?.internalLinks ?? []) for (const m of [l.a, l.b, ...(l.members ?? [])]) if (m && rev?.ports[m]?.signalKeys.includes(POWER_SIGNAL) && rev.ports[m].direction !== 'in') thru.add(m);
  for (const [pid] of powerPorts(rev, ['out', 'loop', 'io'])) thru.add(pid);
  for (const pid of thru) for (const q of peers(p, start, pid)) if (!isDistro(p, q.instId)) out.push(...chain(p, q.instId, seen));
  return out;
}

export function buildCalcInput(p: Project): CalcBuild {
  const groups: Record<string, unknown>[] = [], distros: Record<string, unknown>[] = [], connections: Record<string, unknown>[] = [];
  const unassignedOutlets: CalcBuild['unassignedOutlets'] = [], consumers: Record<string, Id[]> = {}, noPower = new Set<Id>();
  const ids = Object.keys(p.equipment).sort();
  for (const id of ids) {
    if (!isDistro(p, id)) continue;
    const rev = revOf(p, id), pw = powerOf(p, id), outlets: Record<string, unknown>[] = [];
    for (const [pid, d] of powerPorts(rev, ['out'])) {
      const key = outletKey(id, pid), ph = pw?.outlets?.[pid]?.phase;
      // odbiorniki i rozdzielnice podrzędne na tym gnieździe
      const seen = new Set<Id>(), members: Id[] = [], children: Id[] = [];
      for (const q of peers(p, id, pid)) { if (isDistro(p, q.instId)) children.push(q.instId); else members.push(...chain(p, q.instId, seen)); }
      consumers[key] = members;
      if (!ph) { if (members.length || children.length) unassignedOutlets.push({ instId: id, portId: pid, label: p.equipment[id].portOverrides?.[pid]?.label ?? d.label, consumers: [...members, ...children] }); continue; }
      outlets.push({ id: key, name: p.equipment[id].portOverrides?.[pid]?.label ?? d.label, phase: ph, maxCurrentA: outletRatedA(p, id, pid), connectorTypeId: d.connectorKey });
      if (members.length) {
        const gid = `grp:${key}`;
        groups.push({
          id: gid, name: `${p.equipment[id].name} ${d.label}`, powerProfile: ph === 'all' ? 'threePhaseSymmetric' : 'singlePhase',
          items: members.map((m) => { const r = revOf(p, m); if (typeof r?.powerW !== 'number') noPower.add(m); return { id: m, name: p.equipment[m].name, quantity: 1, ...(typeof r?.powerW === 'number' ? { powerW: r.powerW } : {}), ...(typeof r?.weightKg === 'number' ? { weightKg: r.weightKg } : {}) }; }),
        });
        connections.push({ id: `c:${key}`, sourceOutletId: key, targetGroupId: gid });
      }
      for (const ch of children) connections.push({ id: `d:${key}:${ch}`, sourceOutletId: key, targetDistroId: ch });
    }
    distros.push({ id, name: p.equipment[id].name, ...(typeof pw?.inputLimitA === 'number' ? { manualInputMaxCurrentA: pw.inputLimitA } : {}), outlets });
  }
  return { input: { format: 'greencrew-calc-input/1', groups, distros, connections }, unassignedOutlets, consumers, noPower: [...noPower] };
}

export interface PhaseLoads { l1A: number; l2A: number; l3A: number }
export type LoadState = 'ok' | 'near-limit' | 'overloaded' | 'no-limit';
export interface CalcResult {
  format: string; engineVersion: string; error?: string; voltageV?: number;
  totals?: { powerW: number; currentA: number; weightKg: number };
  outlets?: Record<string, PhaseLoads & { maxCurrentA: number; state: LoadState }>;
  distros?: Record<string, PhaseLoads & { inputMaxCurrentA: number; state: LoadState; phaseStates: Record<'l1' | 'l2' | 'l3', LoadState> }>;
  unknown?: { currentItemIds: string[]; powerItemIds: string[]; weightItemIds: string[] };
  disclaimer?: string;
}

/** Wywołanie silnika na gotowym wejściu kontraktu. */
export function runCalc(input: unknown): CalcResult { return JSON.parse(greencrewCalc(JSON.stringify(input))) as CalcResult; }
export const engineVersion = () => greencrewCalcVersion;

export function projectLoads(p: Project): CalcBuild & { result: CalcResult } {
  const b = buildCalcInput(p);
  return { ...b, result: runCalc(b.input) };
}

// ---------- polecenia ----------
const check = (v: number | undefined, what: string) => { if (v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= 10000)) throw new CommandError(`${what}: liczba 0–10000 A`); };
export const powerCmd = {
  setOutlet(instId: Id, portId: Id, v: { phase?: Phase | null; ratedA?: number | null }): Mutator {
    return (d) => {
      const i = (d as Project).equipment[instId] as (WithPower & object) | undefined; if (!i) throw new CommandError(`Brak urządzenia ${instId}`);
      const rev = revOf(d as Project, instId); if (!rev?.ports[portId]?.signalKeys.includes(POWER_SIGNAL)) throw new CommandError('To nie jest port zasilania');
      if (v.phase && !PHASES.includes(v.phase)) throw new CommandError('Faza: L1, L2, L3 albo 3F');
      check(v.ratedA ?? undefined, 'Prąd znamionowy');
      const pw = (i.power ??= {}), o = ((pw.outlets ??= {})[portId] ??= {});
      if (v.phase === null) delete o.phase; else if (v.phase) o.phase = v.phase;
      if (v.ratedA === null) delete o.ratedA; else if (v.ratedA !== undefined) o.ratedA = v.ratedA;
      if (!Object.keys(o).length) delete pw.outlets![portId];
      if (pw.outlets && !Object.keys(pw.outlets).length) delete pw.outlets;
      if (!Object.keys(pw).length) delete i.power;
    };
  },
  setDistro(instId: Id, v: { distro?: boolean | null; inputLimitA?: number | null }): Mutator {
    return (d) => {
      const i = (d as Project).equipment[instId] as (WithPower & object) | undefined; if (!i) throw new CommandError(`Brak urządzenia ${instId}`);
      check(v.inputLimitA ?? undefined, 'Limit wejścia');
      const pw = (i.power ??= {});
      if (v.distro === null) delete pw.distro; else if (v.distro !== undefined) pw.distro = v.distro;
      if (v.inputLimitA === null) delete pw.inputLimitA; else if (v.inputLimitA !== undefined) pw.inputLimitA = v.inputLimitA;
      if (!Object.keys(pw).length) delete i.power;
    };
  },
};

// ---------- eksport obwodów dla GC Measurements (ADR-070 pkt 6) ----------
export const CIRCUITS_FORMAT = 'greencrew-circuits/1';
export function circuitsExport(p: Project, now = new Date().toISOString()) {
  const { result } = projectLoads(p);
  const circuits = [];
  for (const id of Object.keys(p.equipment).sort()) {
    if (!isDistro(p, id)) continue;
    const pw = powerOf(p, id);
    for (const [pid, d] of powerPorts(revOf(p, id), ['out'])) {
      const key = outletKey(id, pid), r = result.outlets?.[key], ph = pw?.outlets?.[pid]?.phase;
      circuits.push({
        id: key, name: `${p.equipment[id].name} ${p.equipment[id].portOverrides?.[pid]?.label ?? d.label}`,
        distroId: id, distroName: p.equipment[id].name, phase: ph ? PHASE_LABEL[ph] : null,
        protection: outletRatedA(p, id, pid) ? { ratedA: outletRatedA(p, id, pid) } : null,
        predictedA: r ? { l1: r.l1A, l2: r.l2A, l3: r.l3A } : null,
      });
    }
  }
  return { format: CIRCUITS_FORMAT, projectId: p.id, projectName: p.name, generatedAt: now, engineVersion: result.engineVersion, disclaimer: CALC_DISCLAIMER, circuits };
}
