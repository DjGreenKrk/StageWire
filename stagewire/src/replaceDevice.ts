// Replace Device (#8): zamiana urządzenia na inny model z zachowaniem ID instancji, lokalizacji, nazwy i przypisań.
// Połączenia do portów z odpowiednikiem zostają (to samo ID połączenia, kabel z numerem i długością), porty są tylko przepinane.
import type { Project, Id, DefinitionRevision, PortDefinition, Direction, EquipmentInstance } from './types.ts';
import { CommandError, type Mutator } from './store.ts';
import { baseOf, removeConnections } from './commands.ts';
import { mountProblem, type Mount, type Rack } from './racks.ts';
import { dinProblem, pruneTerminals, type DinMount } from './cabinets.ts';

/** Skąd wzięło się przypisanie portu: ta sama nazwa, kolejność w grupie identycznych portów, jedyny zgodny port, wybór użytkownika. */
export type MapBasis = 'name' | 'order' | 'compatible' | 'manual' | 'none';
export interface PortProposal {
  oldPortId: Id;
  newPortId: Id | null;
  basis: MapBasis;
  /** Zgodne porty nowego modelu, które mogły zostać wybrane; przy niejednoznaczności to lista do wyboru. */
  candidates: Id[];
  /** Kilka równie dobrych kandydatów: propozycja nie została rozstrzygnięta automatycznie. */
  ambiguous: boolean;
  /** Liczba połączeń starego portu. */
  connections: number;
}
/** Stary port → nowy port (null = bez odpowiednika). */
export type PortMap = Record<Id, Id | null>;
export interface ReplaceTarget { defId: Id; revision: number; rev: DefinitionRevision }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');
const sorted = (rev: DefinitionRevision): [Id, PortDefinition][] => Object.entries(rev.ports).sort((a, b) => a[1].order - b[1].order || a[0].localeCompare(b[0]));
const classKey = (p: PortDefinition) => `${p.direction}|${p.connectorKey}|${[...p.signalKeys].sort().join(',')}`;

/** Zgodność kierunku: 2 = ten sam, 1 = jeden z portów dwukierunkowy, 0 = niezgodny. */
function dirScore(a: Direction, b: Direction): number {
  if (a === b) return 2;
  if (a === 'io' || b === 'io') return 1;
  if ((a === 'loop' && b === 'out') || (a === 'out' && b === 'loop')) return 1;
  return 0;
}

function revOf(p: Project, instanceId: Id): DefinitionRevision {
  const inst = p.equipment[instanceId];
  if (!inst) throw new CommandError(`Brak instancji ${instanceId}`);
  const rev = p.definitions[inst.definitionId]?.revisions[String(inst.definitionRevision)];
  if (!rev) throw new CommandError(`Brak rewizji ${inst.definitionId}@${inst.definitionRevision}`);
  return rev;
}

/** Sygnały połączeń na każdym porcie instancji. */
function signalsByPort(p: Project, instanceId: Id): Map<Id, string[]> {
  const out = new Map<Id, string[]>();
  for (const c of Object.values(p.connections)) for (const r of [c.from, c.to]) if (r.instanceId === instanceId) {
    const a = out.get(r.portId) ?? []; a.push(c.signalKey); out.set(r.portId, a);
  }
  return out;
}

/** Czy nowy port może przejąć stary: zgodny kierunek i sygnały (wszystkie sygnały połączeń, a bez połączeń choć jeden wspólny sygnał portu). */
function compatible(oldP: PortDefinition, used: string[] | undefined, n: PortDefinition): boolean {
  if (!dirScore(oldP.direction, n.direction)) return false;
  if (used?.length) return used.every((s) => n.signalKeys.includes(s));
  return oldP.signalKeys.some((s) => n.signalKeys.includes(s));
}

/** Zgodne porty nowego modelu dla starego portu (do ręcznego wyboru), w kolejności portów. */
export function candidatesFor(p: Project, instanceId: Id, oldPortId: Id, target: DefinitionRevision): Id[] {
  const oldP = revOf(p, instanceId).ports[oldPortId];
  if (!oldP) return [];
  const used = signalsByPort(p, instanceId).get(oldPortId);
  return sorted(target).filter(([, n]) => compatible(oldP, used, n)).map(([id]) => id);
}

/**
 * Propozycja mapowania portów starego modelu na nowy:
 * 1) ta sama nazwa portu (bez wielkości liter i znaków), 2) kolejno w grupach identycznych portów (kierunek, złącze, sygnały),
 * 3) jedyny najlepiej pasujący zgodny port. Gdy kilka portów pasuje równie dobrze, port zostaje bez przypisania i oznaczony jako niejednoznaczny.
 */
export function proposePortMap(p: Project, instanceId: Id, target: DefinitionRevision): PortProposal[] {
  const olds = sorted(revOf(p, instanceId)), news = sorted(target);
  const sig = signalsByPort(p, instanceId);
  const taken = new Set<Id>();
  const res = new Map<Id, PortProposal>();
  const cands = (oid: Id, op: PortDefinition) => news.filter(([nid, n]) => !taken.has(nid) && compatible(op, sig.get(oid), n));
  const set = (oid: Id, nid: Id | null, basis: MapBasis, candidates: Id[], ambiguous = false) => {
    res.set(oid, { oldPortId: oid, newPortId: nid, basis, candidates, ambiguous, connections: sig.get(oid)?.length ?? 0 });
    if (nid) taken.add(nid);
  };
  for (const [oid, op] of olds) {
    const hit = cands(oid, op).find(([, n]) => norm(n.label) === norm(op.label));
    if (hit) set(oid, hit[0], 'name', [hit[0]]);
  }
  const groups = new Map<string, Id[]>();
  for (const [nid, n] of news) if (!taken.has(nid)) { const k = classKey(n); groups.set(k, [...(groups.get(k) ?? []), nid]); }
  for (const [oid, op] of olds) {
    if (res.has(oid)) continue;
    const g = groups.get(classKey(op));
    const nid = g?.find((x) => !taken.has(x) && compatible(op, sig.get(oid), target.ports[x]));
    if (nid) set(oid, nid, 'order', [nid]);
  }
  for (const [oid, op] of olds) {
    if (res.has(oid)) continue;
    const c = cands(oid, op);
    if (!c.length) { set(oid, null, 'none', []); continue; }
    const score = (n: PortDefinition) => dirScore(op.direction, n.direction) * 2 + (n.connectorKey === op.connectorKey ? 1 : 0);
    const best = Math.max(...c.map(([, n]) => score(n)));
    const top = c.filter(([, n]) => score(n) === best).map(([id]) => id);
    if (top.length === 1) set(oid, top[0], 'compatible', top);
    else set(oid, null, 'none', top, true);
  }
  return olds.map(([oid]) => res.get(oid)!);
}

export const mapOf = (props: PortProposal[]): PortMap => Object.fromEntries(props.map((x) => [x.oldPortId, x.newPortId]));

export interface DroppedConnection { connectionId: Id; oldPortId: Id; reason: 'unmapped' | 'signal' }
export interface ReplacePreview {
  /** Połączenia zachowane (to samo ID, kabel, numer i długość). */
  kept: { connectionId: Id; oldPortId: Id; newPortId: Id }[];
  /** Połączenia do usunięcia (port bez odpowiednika albo nowy port nie przenosi sygnału połączenia). */
  dropped: DroppedConnection[];
  /** Kable, które znikną razem z usuniętymi połączeniami. */
  cablesRemoved: number;
  /** Nowy port dostałby więcej połączeń, niż pozwala jego pojemność (blokada: popraw mapowanie). */
  overCapacity: { newPortId: Id; used: number; capacity: number }[];
  /** Problem z pozycją w racku lub na szynie DIN (blokada: zdejmij urządzenie z miejsca albo anuluj). */
  placement?: { kind: 'rack' | 'din'; problem: string };
  /** Uwagi, które nie blokują zamiany. */
  warnings: string[];
}

/** Projekt „po zamianie” tylko do oceny miejsca w racku i na szynie (bez przepinania połączeń). */
function virtual(p: Project, instanceId: Id, t: ReplaceTarget): Project {
  const def = p.definitions[t.defId];
  const revisions = { ...(def?.revisions ?? {}), [String(t.revision)]: t.rev };
  const inst: EquipmentInstance = { ...p.equipment[instanceId], definitionId: t.defId, definitionRevision: t.revision };
  return { ...p, definitions: { ...p.definitions, [t.defId]: { latestRevision: Math.max(def?.latestRevision ?? 0, t.revision), revisions } }, equipment: { ...p.equipment, [instanceId]: inst } };
}

/** Skutki zamiany bez zmiany stanu: połączenia zachowane i usuwane, pojemność portów, rack, szyna DIN, kable. */
export function previewReplace(p: Project, instanceId: Id, t: ReplaceTarget, map: PortMap): ReplacePreview {
  const inst = p.equipment[instanceId];
  if (!inst) throw new CommandError(`Brak instancji ${instanceId}`);
  const oldRev = revOf(p, instanceId);
  const kept: ReplacePreview['kept'] = [], dropped: DroppedConnection[] = [], warnings: string[] = [];
  const load = new Map<Id, number>();
  const droppedIds = new Set<Id>();
  for (const [cid, c] of Object.entries(p.connections)) {
    const ends = [c.from, c.to].filter((r) => r.instanceId === instanceId);
    if (!ends.length) continue;
    let bad: DroppedConnection | undefined;
    for (const r of ends) {
      const nid = map[r.portId];
      if (!nid || !t.rev.ports[nid]) { bad = { connectionId: cid, oldPortId: r.portId, reason: 'unmapped' }; break; }
      if (!t.rev.ports[nid].signalKeys.includes(c.signalKey)) { bad = { connectionId: cid, oldPortId: r.portId, reason: 'signal' }; break; }
    }
    if (bad) { dropped.push(bad); droppedIds.add(cid); continue; }
    for (const r of ends) {
      const nid = map[r.portId]!;
      kept.push({ connectionId: cid, oldPortId: r.portId, newPortId: nid });
      load.set(nid, (load.get(nid) ?? 0) + 1);
    }
  }
  const overCapacity = [...load].filter(([nid, n]) => n > t.rev.ports[nid].capacity).map(([nid, used]) => ({ newPortId: nid, used, capacity: t.rev.ports[nid].capacity }));
  // kable usuwanych połączeń, których nie używa żadne inne połączenie
  const cablesGone = new Set<Id>();
  for (const cid of droppedIds) { const k = p.connections[cid].cableId; if (k) cablesGone.add(k); }
  for (const [cid, c] of Object.entries(p.connections)) if (c.cableId && !droppedIds.has(cid)) cablesGone.delete(c.cableId);
  // typy kabli zachowanych połączeń, które nie pasują do nowych złączy
  const keptCnx = new Set(kept.map((k) => k.connectionId));
  let cableMismatch = 0;
  for (const cid of keptCnx) {
    const c = p.connections[cid], ct = c.cableId ? p.registries[p.cables[c.cableId]?.cableTypeKey] : undefined;
    if (!ct?.endPairs?.length) continue;
    const conn = (r: typeof c.from) => r.instanceId === instanceId ? t.rev.ports[map[r.portId]!].connectorKey : revOf(p, r.instanceId).ports[r.portId]?.connectorKey;
    const a = conn(c.from), b = conn(c.to);
    if (!ct.endPairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) cableMismatch++;
  }
  if (cableMismatch) warnings.push(`${cableMismatch} ${cableMismatch === 1 ? 'kabel ma typ' : 'kabli ma typ'} niepasujący do złączy nowego modelu (kabel zostaje, typ można zmienić później)`);
  // porty z nadpisaną nazwą lub notatką, które nie mają odpowiednika
  const lostOverrides = Object.keys(inst.portOverrides ?? {}).filter((pid) => !map[pid]);
  if (lostOverrides.length) warnings.push(`Własne nazwy/notatki ${lostOverrides.length} ${lostOverrides.length === 1 ? 'portu' : 'portów'} bez odpowiednika zostaną usunięte`);
  if (inst.jumpers?.length) warnings.push('Ustawienia mostków wewnętrznych zostaną wyzerowane (nowy model ma własne połączenia wewnętrzne)');
  // miejsce w racku i na szynie DIN
  let placement: ReplacePreview['placement'];
  const v = virtual(p, instanceId, t);
  if (inst.mount) {
    const m = inst.mount as Mount, rack = p.racks?.[m.rackId] as Rack | undefined;
    const prob = mountProblem(v, instanceId, m);
    if (prob) placement = { kind: 'rack', problem: prob };
    const oldU = oldRev.rackUnits?.heightU, newU = t.rev.rackUnits?.heightU;
    if (!prob && oldU !== newU) warnings.push(`Wysokość w racku zmienia się z ${oldU ?? '?'} U na ${newU} U`);
    const depth = t.rev.dimensionsMm?.depth;
    if (rack?.depthMm) {
      if (typeof depth !== 'number') warnings.push(`Brak danych o głębokości nowego modelu: nie wiadomo, czy zmieści się w racku „${rack.name}” (${rack.depthMm} mm)`);
      else if (depth > rack.depthMm) warnings.push(`Nowy model (${depth} mm) jest głębszy niż rack „${rack.name}” (${rack.depthMm} mm)`);
    }
  }
  if (inst.din) {
    const prob = dinProblem(v, instanceId, inst.din as DinMount);
    if (prob) placement = { kind: 'din', problem: prob };
  }
  return { kept, dropped, cablesRemoved: cablesGone.size, overCapacity, placement, warnings };
}

export interface ReplaceOptions {
  /** Zgoda na usunięcie połączeń bez odpowiednika (bez niej zamiana z takimi połączeniami jest odrzucana). */
  dropConnections?: boolean;
  /** Zgoda na zdjęcie urządzenia z racka/szyny, gdy nowy model tam się nie mieści (bez niej zamiana jest odrzucana). */
  unplace?: boolean;
  /** Rewizja definicji docelowej; domyślnie najnowsza. */
  revision?: number;
}

/**
 * Zamiana urządzenia na inny model w jednej transakcji (jeden krok cofania). ID instancji, nazwa, lokalizacja,
 * węzeł schematu i miejsce na planie zostają. Zmapowane połączenia zachowują ID, kabel, numer i długość.
 */
export function replaceInstance(instanceId: Id, defId: Id, map: PortMap, opts: ReplaceOptions = {}): Mutator {
  return (d) => {
    const inst = d.equipment[instanceId];
    if (!inst) throw new CommandError(`Brak instancji ${instanceId}`);
    const def = d.definitions[defId];
    if (!def) throw new CommandError(`Brak definicji ${defId}`);
    const revision = opts.revision ?? def.latestRevision;
    const rev = def.revisions[String(revision)];
    if (!rev) throw new CommandError(`Brak rewizji ${defId}@${revision}`);
    if (inst.definitionId === defId && inst.definitionRevision === revision) throw new CommandError('To jest ten sam model i rewizja');
    const base = baseOf(d);
    const oldRev = revOf(base, instanceId);
    for (const [o, n] of Object.entries(map)) {
      if (!oldRev.ports[o]) throw new CommandError(`Port ${o} nie należy do urządzenia`);
      if (n && !rev.ports[n]) throw new CommandError(`Port ${n} nie istnieje w nowym modelu`);
    }
    const pv = previewReplace(base, instanceId, { defId, revision, rev }, map);
    if (pv.overCapacity.length) throw new CommandError(`Port „${rev.ports[pv.overCapacity[0].newPortId].label}” dostałby ${pv.overCapacity[0].used} połączeń (pojemność ${pv.overCapacity[0].capacity}); popraw mapowanie`);
    if (pv.dropped.length && !opts.dropConnections) throw new CommandError(`Zamiana usunęłaby ${pv.dropped.length} połączeń; anulowano`);
    if (pv.placement && !opts.unplace) throw new CommandError(`${pv.placement.kind === 'rack' ? 'Rack' : 'Szyna DIN'}: ${pv.placement.problem}`);

    removeConnections(d as Project, pv.dropped.map((x) => x.connectionId));
    for (const cid of new Set(pv.kept.map((k) => k.connectionId))) {
      const bc = base.connections[cid], c = d.connections[cid];
      for (const end of ['from', 'to'] as const) if (bc[end].instanceId === instanceId) c[end].portId = map[bc[end].portId]!;
    }
    if (inst.portOverrides) {
      const next: NonNullable<EquipmentInstance['portOverrides']> = {};
      for (const [o, v] of Object.entries(base.equipment[instanceId].portOverrides ?? {})) { const n = map[o]; if (n) next[n] = JSON.parse(JSON.stringify(v)); }
      inst.portOverrides = next;
    }
    for (const c of Object.values<any>(d.cabinets ?? {})) if (c.terminals) {
      c.terminals = c.terminals.flatMap((t: { instanceId: Id; portId: Id; group?: string }) => t.instanceId !== instanceId ? [t] : map[t.portId] ? [{ ...t, portId: map[t.portId] }] : []);
      if (!c.terminals.length) delete c.terminals;
    }
    delete inst.jumpers;
    if (pv.placement?.kind === 'rack') delete inst.mount;
    if (pv.placement?.kind === 'din') { delete inst.din; pruneTerminals(d, instanceId); }
    inst.definitionId = defId;
    inst.definitionRevision = revision;
    if (inst.din) { const layer = rev.placementLayer === 'busbar' ? 'busbar' : undefined; if (layer) (inst.din as DinMount).layer = layer; else delete (inst.din as DinMount).layer; }
  };
}
