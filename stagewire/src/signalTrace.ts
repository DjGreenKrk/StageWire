import type { Project, Id, PortRef, DefinitionRevision, InternalLink } from './types.ts';

/**
 * Signal Trace: śledzenie toru sygnału od wybranego portu przez połączenia i urządzenia (#3 P1).
 *
 * Wyliczane, nie zapisywane. Przejście przez urządzenie wynika wyłącznie z połączeń wewnętrznych definicji:
 * - `passthrough`, `bridge`, włączony `jumper`: połączenie pasywne (patch panel, multicore, stagebox pasywny),
 * - `loopthrough`: urządzenie odbiera sygnał i jednocześnie oddaje go dalej,
 * - `switched`: routing warunkowy (zależy od stanu przełącznika, którego projekt nie zna),
 * - brak połączenia wewnętrznego: urządzenie aktywne (mikser, konwerter) — dalszy tor jest nieznany. Opcja `throughActive`
 *   pozwala go założyć: tor idzie dalej wszystkimi podłączonymi wyjściami, oznaczony jako założenie (albo konwersja, gdy sygnał się zmienia).
 * Ciągłość elektryczna (sieci zasilania, `nets.ts`) to inna rzecz: tutaj nie scalamy portów w węzły, tylko idziemy wzdłuż toru.
 */
export type HopKind = 'start' | 'cable' | 'wireless' | 'virtual' | 'passive' | 'loop' | 'conditional' | 'assumed' | 'conversion';
export type EndKind = 'receiver' | 'active' | 'open' | 'conditional' | 'cycle';

export interface TraceHop {
  ref: PortRef;
  depth: number;
  kind: HopKind;
  /** Indeks kroku nadrzędnego (−1 dla startu). */
  parent: number;
  connectionId?: Id;
  signalKey?: string;
}
export interface TraceEnd {
  hop: number;
  kind: EndKind;
  /** Suma długości kabli fizycznych na drodze od startu (mm). */
  lengthMm: number;
  /** Fałsz, gdy choć jeden odcinek fizyczny nie ma kabla albo jego długość jest nieznana. */
  lengthKnown: boolean;
  /** Liczba odcinków fizycznych bez znanej długości (albo bez kabla). */
  missing: number;
  /** Liczba odcinków fizycznych na drodze. */
  segments: number;
  /** Czy na drodze jest odcinek warunkowy albo założony (przez urządzenie aktywne). */
  uncertain: boolean;
}
export interface Trace {
  hops: TraceHop[];
  ends: TraceEnd[];
  connections: Id[];
  instances: Id[];
  /** Liczba rozgałęzień: miejsc, w których tor rozdziela się na więcej niż jedną drogę. */
  branches: number;
  /** Czy przerwano z powodu limitu kroków. */
  truncated: boolean;
}
export interface TraceOptions { throughActive?: boolean; maxHops?: number }

const k = (r: PortRef) => `${r.instanceId}/${r.portId}`;
const revOf = (p: Project, id: Id): DefinitionRevision | undefined => { const i = p.equipment[id]; return i && p.definitions[i.definitionId]?.revisions[String(i.definitionRevision)]; };

/** Indeks połączeń po porcie (oba końce). */
function connIndex(p: Project): Map<string, Id[]> {
  const m = new Map<string, Id[]>();
  for (const [cid, c] of Object.entries(p.connections)) for (const r of [c.from, c.to]) (m.get(k(r)) ?? m.set(k(r), []).get(k(r))!).push(cid);
  return m;
}

/** Porty, do których sygnał przechodzi wewnątrz urządzenia z portu `portId`, z rodzajem przejścia. */
export function internalPartners(p: Project, instanceId: Id, portId: Id): { portId: Id; kind: 'passive' | 'loop' | 'conditional' }[] {
  const inst = p.equipment[instanceId], rev = revOf(p, instanceId); if (!inst || !rev?.internalLinks) return [];
  const out: { portId: Id; kind: 'passive' | 'loop' | 'conditional' }[] = [];
  rev.internalLinks.forEach((l: InternalLink, idx) => {
    if (l.kind === 'jumper' && !(inst.jumpers ?? []).includes(idx)) return;
    const ids = l.members ?? (l.a && l.b ? [l.a, l.b] : []);
    if (!ids.includes(portId)) return;
    // passthrough i loopthrough są kierunkowe tylko przy bidirectional === false: wtedy z `b` nie wracamy do `a`
    if (l.bidirectional === false && !l.members && l.b === portId) return;
    const kind = l.kind === 'switched' ? 'conditional' : l.kind === 'loopthrough' ? 'loop' : 'passive';
    for (const id of ids) if (id !== portId && rev.ports[id]) out.push({ portId: id, kind });
  });
  return out;
}

export function traceSignal(p: Project, start: PortRef, opt: TraceOptions = {}): Trace {
  const maxHops = opt.maxHops ?? 2000;
  const idx = connIndex(p);
  const hops: TraceHop[] = [], ends: TraceEnd[] = [];
  const conns = new Set<Id>(), insts = new Set<Id>([start.instanceId]);
  const seen = new Set<string>(); // porty już rozwinięte (scalenia dróg nie dublują gałęzi)
  let branches = 0, truncated = false;
  if (!p.equipment[start.instanceId] || !revOf(p, start.instanceId)?.ports[start.portId]) return { hops, ends, connections: [], instances: [], branches: 0, truncated: false };

  interface St { len: number; known: boolean; missing: number; segs: number; unsure: boolean; path: Set<string>; sig?: string }
  const push = (h: TraceHop) => { if (hops.length >= maxHops) { truncated = true; return -1; } hops.push(h); return hops.length - 1; };
  const end = (hop: number, kind: EndKind, s: St) => { if (hop >= 0) ends.push({ hop, kind, lengthMm: s.len, lengthKnown: s.known, missing: s.missing, segments: s.segs, uncertain: s.unsure }); };

  /** Wyjście z portu na zewnątrz urządzenia: wszystkie połączenia tego portu poza tym, którym przyszliśmy. */
  function outward(hop: number, ref: PortRef, s: St, cameBy?: Id): boolean {
    const list = (idx.get(k(ref)) ?? []).filter((c) => c !== cameBy);
    if (list.length > 1) branches++;
    for (const cid of list) {
      const c = p.connections[cid], other = k(c.from) === k(ref) ? c.to : c.from;
      const cab = c.cableId ? p.cables[c.cableId] : undefined;
      const kind: HopKind = c.medium === 'wireless' ? 'wireless' : c.medium === 'virtual' ? 'virtual' : 'cable';
      const phys = c.medium === 'physical';
      const ns: St = { ...s, path: new Set(s.path), sig: c.signalKey,
        len: s.len + (phys && cab?.lengthMm !== undefined ? cab.lengthMm : 0),
        known: true, missing: s.missing, segs: s.segs + (phys ? 1 : 0) };
      if (phys && !(cab?.lengthMm !== undefined && cab.lengthSource !== 'unknown')) ns.missing++;
      ns.known = ns.missing === 0;
      conns.add(cid); insts.add(other.instanceId);
      const h = push({ ref: other, depth: hops[hop].depth + 1, kind, parent: hop, connectionId: cid, signalKey: c.signalKey }); if (h < 0) return true;
      if (s.path.has(k(other))) { end(h, 'cycle', ns); continue; }
      ns.path.add(k(other));
      inside(h, other, ns, cid);
    }
    return list.length > 0;
  }

  /** Wejście do urządzenia przez port `ref`: przejścia wewnętrzne albo koniec toru. */
  function inside(hop: number, ref: PortRef, s: St, cameBy: Id) {
    if (seen.has(k(ref))) return; seen.add(k(ref));
    const partners = internalPartners(p, ref.instanceId, ref.portId);
    if (partners.some((x) => x.kind === 'loop')) end(hop, 'receiver', s); // loop-through: urządzenie też odbiera
    if (partners.length > 1) branches++;
    if (partners.length) {
      for (const pt of partners) {
        const r2 = { instanceId: ref.instanceId, portId: pt.portId };
        const ns: St = { ...s, path: new Set(s.path), unsure: s.unsure || pt.kind === 'conditional' };
        const h = push({ ref: r2, depth: hops[hop].depth + 1, kind: pt.kind, parent: hop }); if (h < 0) return;
        if (s.path.has(k(r2))) { end(h, 'cycle', ns); continue; }
        ns.path.add(k(r2));
        if (seen.has(k(r2))) continue;
        seen.add(k(r2));
        const went = outward(h, r2, ns);
        if (!went && pt.kind !== 'loop') end(h, pt.kind === 'conditional' ? 'conditional' : 'open', ns);
      }
      return;
    }
    // brak połączeń wewnętrznych: odbiornik (brak wyjść) albo urządzenie aktywne
    const rev = revOf(p, ref.instanceId)!;
    const outs = Object.entries(rev.ports).filter(([id, pd]) => id !== ref.portId && (pd.direction === 'out' || pd.direction === 'io') && (idx.get(`${ref.instanceId}/${id}`) ?? []).length > 0);
    const hasOuts = Object.entries(rev.ports).some(([id, pd]) => id !== ref.portId && (pd.direction === 'out' || pd.direction === 'io'));
    if (!hasOuts) { end(hop, 'receiver', s); return; }
    if (!opt.throughActive || !outs.length) { end(hop, 'active', s); return; }
    const next = outs.filter(([pid]) => { const kk = `${ref.instanceId}/${pid}`; return !s.path.has(kk) && !seen.has(kk); });
    if (!next.length) { end(hop, outs.some(([pid]) => s.path.has(`${ref.instanceId}/${pid}`)) ? 'cycle' : 'active', s); return; }
    if (next.length > 1) branches++;
    for (const [pid, pd] of next) {
      const r2 = { instanceId: ref.instanceId, portId: pid };
      const conv = !!s.sig && !pd.signalKeys.includes(s.sig);
      const ns: St = { ...s, path: new Set(s.path).add(k(r2)), unsure: true };
      const h = push({ ref: r2, depth: hops[hop].depth + 1, kind: conv ? 'conversion' : 'assumed', parent: hop }); if (h < 0) return;
      seen.add(k(r2));
      outward(h, r2, ns, cameBy);
    }
  }

  const s0: St = { len: 0, known: true, missing: 0, segs: 0, unsure: false, path: new Set([k(start)]) };
  const h0 = push({ ref: start, depth: 0, kind: 'start', parent: -1 });
  seen.add(k(start));
  if (!outward(h0, start, s0)) {
    // start bez połączeń: może to wejście patch panelu — spróbuj przez połączenia wewnętrzne
    const partners = internalPartners(p, start.instanceId, start.portId);
    let any = false;
    for (const pt of partners) {
      const r2 = { instanceId: start.instanceId, portId: pt.portId };
      const ns: St = { ...s0, path: new Set(s0.path).add(k(r2)), unsure: pt.kind === 'conditional' };
      const h = push({ ref: r2, depth: 1, kind: pt.kind, parent: h0 }); if (h < 0) break;
      seen.add(k(r2));
      if (outward(h, r2, ns)) any = true; else end(h, 'open', ns);
    }
    if (!any && !partners.length) end(h0, 'open', s0);
  }
  return { hops, ends, connections: [...conns], instances: [...insts], branches, truncated };
}

export const HOP_LABEL: Record<HopKind, string> = {
  start: 'start', cable: 'kabel', wireless: 'bezprzewodowo', virtual: 'połączenie wirtualne', passive: 'przejście pasywne',
  loop: 'loop-through', conditional: 'routing warunkowy', assumed: 'założenie: przez urządzenie aktywne', conversion: 'konwersja (założenie)',
};
export const END_LABEL: Record<EndKind, string> = {
  receiver: 'odbiornik', active: 'urządzenie aktywne: dalszy tor nieznany', open: 'przerwa: port bez połączenia',
  conditional: 'routing warunkowy bez połączenia', cycle: 'cykl: tor wraca do portu już na drodze',
};

/** Opis kroku dla listy i CLI: „Urządzenie · port”. */
export function hopName(p: Project, r: PortRef): string {
  const inst = p.equipment[r.instanceId]; const lbl = revOf(p, r.instanceId)?.ports[r.portId]?.label ?? r.portId;
  return `${inst?.name ?? r.instanceId} · ${lbl}`;
}

/** Tekstowy zapis toru (wcięcia = głębokość). */
export function traceText(p: Project, t: Trace): string[] {
  const endOf = new Map(t.ends.map((e) => [e.hop, e] as const));
  const lines = t.hops.map((h, i) => {
    const e = endOf.get(i), sig = h.signalKey ? ` [${p.registries[h.signalKey]?.name ?? h.signalKey}]` : '';
    const num = h.connectionId ? p.cables[p.connections[h.connectionId]?.cableId ?? '']?.number : undefined;
    return `${'  '.repeat(h.depth)}${h.kind === 'start' ? '●' : '→'} ${hopName(p, h.ref)} (${HOP_LABEL[h.kind]}${num ? ` ${num}` : ''})${sig}${e ? ` ⇒ ${END_LABEL[e.kind]}` : ''}`;
  });
  return lines;
}

export function fmtLen(e: TraceEnd): string {
  const m = (e.lengthMm / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 1 });
  if (e.lengthKnown) return `${m} m`;
  const miss = `bez długości ${e.missing} z ${e.segments} odc.`;
  return e.missing === e.segments ? `nieznana (${miss})` : `≥ ${m} m (${miss})`;
}
