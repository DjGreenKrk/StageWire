import type { Project, PortRef, Id, Direction } from '../types.ts';
import { pinnedRevision } from '../commands.ts';
import { planConnection, usageOf, portKey, type Plan, type Usage } from './connect.ts';

/**
 * Bulk Patch (roadmapa #3, P0): wiele połączeń port → port w jednym kroku.
 * Zakres portów źródła i celu (kolejność wg `order` portu) mapowany 1:1 z przesunięciem numeracji:
 * wiersz i łączy źródło[startA + i] z celem[startB + i]. Czysta logika: model + zakres → podgląd wierszy.
 *
 * Każdy wiersz ma poziom jak w geście port → port (planConnection): ok / warn (uwaga walidacji) / no (blokada).
 * Obciążenie portów liczone narastająco, więc kolizja wewnątrz partii (ten sam port dwa razy) też jest „no”.
 * Zajęty port nigdy nie jest nadpisywany: wiersz „no” po prostu nie wchodzi do transakcji.
 */

export type PortFilter = 'outputs' | 'inputs' | 'all';
export interface BulkSide { instanceId: Id; startPortId: Id; filter?: PortFilter }
export interface BulkSpec { from: BulkSide; to: BulkSide; count: number }
export interface BulkRow extends Plan { index: number }
export interface BulkPreview { rows: BulkRow[]; ok: number; warn: number; no: number }

// porty dwukierunkowe (io, np. LAN) tylko w filtrze „all”: w zakresie wyjść/wejść psułyby mapowanie 1:1
const OUT: ReadonlySet<Direction> = new Set<Direction>(['out', 'loop']);
const IN: ReadonlySet<Direction> = new Set<Direction>(['in']);

/** Porty urządzenia w kolejności `order`, przefiltrowane wg kierunku. Pusta lista dla nieistniejącej instancji. */
export function orderedPorts(p: Project, instanceId: Id, filter: PortFilter = 'all'): { portId: Id; label: string; direction: Direction }[] {
  if (!p.equipment[instanceId]) return [];
  const ports = Object.entries(pinnedRevision(p, instanceId).ports)
    .filter(([, d]) => filter === 'all' || (filter === 'outputs' ? OUT : IN).has(d.direction))
    .sort((a, b) => a[1].order - b[1].order || (a[0] < b[0] ? -1 : 1));
  return ports.map(([portId, d]) => ({ portId, label: d.label, direction: d.direction }));
}

/** Liczba wierszy możliwa do zmapowania od podanych portów startowych (mniejsza z dwóch długości ogonów). */
export function maxCount(p: Project, spec: Omit<BulkSpec, 'count'>): number {
  const tail = (s: BulkSide) => { const l = orderedPorts(p, s.instanceId, s.filter ?? 'all'); const i = l.findIndex((x) => x.portId === s.startPortId); return i < 0 ? 0 : l.length - i; };
  return Math.min(tail(spec.from), tail(spec.to));
}

/** Domyślny filtr strony: wyjścia (źródło) / wejścia (cel), a gdy urządzenie ich nie ma (np. switch z samymi io) — wszystkie. */
export function defaultFilter(p: Project, instanceId: Id, role: 'from' | 'to'): PortFilter {
  const f: PortFilter = role === 'from' ? 'outputs' : 'inputs';
  return orderedPorts(p, instanceId, f).length ? f : 'all';
}

/** Pierwszy wolny port listy (wg obciążenia); gdy brak, pierwszy port. Do domyślnego wyboru w oknie. */
export function firstFreePort(p: Project, instanceId: Id, filter: PortFilter, use: Usage = usageOf(p)): Id | undefined {
  const l = orderedPorts(p, instanceId, filter);
  return (l.find((x) => !use.load.get(portKey({ instanceId, portId: x.portId }))) ?? l[0])?.portId;
}

/** Podgląd: wiersz na każdą parę zakresu, z poziomem i powodami. Nie zmienia modelu. */
export function planBulkPatch(p: Project, spec: BulkSpec): BulkPreview {
  const base = usageOf(p);
  const use: Usage = { load: new Map(base.load), pairs: new Set(base.pairs) };
  const la = orderedPorts(p, spec.from.instanceId, spec.from.filter ?? 'all');
  const lb = orderedPorts(p, spec.to.instanceId, spec.to.filter ?? 'all');
  const ia = la.findIndex((x) => x.portId === spec.from.startPortId), ib = lb.findIndex((x) => x.portId === spec.to.startPortId);
  const rows: BulkRow[] = [];
  const n = Math.max(0, Math.floor(spec.count));
  for (let i = 0; i < n; i++) {
    const a = ia < 0 ? undefined : la[ia + i], b = ib < 0 ? undefined : lb[ib + i];
    const fa: PortRef = { instanceId: spec.from.instanceId, portId: a?.portId ?? '' }, fb: PortRef = { instanceId: spec.to.instanceId, portId: b?.portId ?? '' };
    if (!a || !b) {
      rows.push({ index: i, from: fa, to: fb, signalKey: '', level: 'no', reasons: [!a ? 'Zakres źródła się skończył' : 'Zakres celu się skończył'] });
      continue;
    }
    const plan = planConnection(p, fa, fb, use);
    rows.push({ index: i, ...plan });
    if (plan.level === 'no') continue;
    // narastająco: kolejne wiersze widzą porty zajęte przez wcześniejsze wiersze tej partii
    const ka = portKey(plan.from), kb = portKey(plan.to);
    use.load.set(ka, (use.load.get(ka) ?? 0) + 1); use.load.set(kb, (use.load.get(kb) ?? 0) + 1);
    use.pairs.add(ka + '|' + kb); use.pairs.add(kb + '|' + ka);
  }
  const count = (l: Plan['level']) => rows.filter((r) => r.level === l).length;
  return { rows, ok: count('ok'), warn: count('warn'), no: count('no') };
}

/** Wiersze do zatwierdzenia: zawsze ok, warn tylko po świadomej zgodzie; no nigdy. */
export function rowsToApply(prev: BulkPreview, includeWarn: boolean): BulkRow[] {
  return prev.rows.filter((r) => r.level === 'ok' || (includeWarn && r.level === 'warn'));
}
