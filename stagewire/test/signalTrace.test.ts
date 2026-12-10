import { describe, it, expect } from 'vitest';
import type { Project, PortDefinition, InternalLink } from '../src/types.ts';
import { traceSignal, traceText, internalPartners } from '../src/signalTrace.ts';

const port = (label: string, direction: PortDefinition['direction'], order: number, sig = 'std/sdi-3g'): PortDefinition =>
  ({ label, order, direction, connectorKey: 'std/bnc-75', signalKeys: [sig], capacity: 1 });

/** Kamera → patch panel (przód/tył, passthrough) → rozgałęźnik (loop-through monitora + 2 wyjścia) → monitor, mikser (aktywny) → rejestrator. */
function project(): Project {
  const def = (model: string, ports: Record<string, PortDefinition>, internalLinks?: InternalLink[]) =>
    ({ latestRevision: 1, revisions: { '1': { manufacturer: 'X', model, category: 'x', kind: 'physical' as const, ports, ...(internalLinks ? { internalLinks } : {}) } } });
  const p: Project = {
    formatVersion: '1.1.0-draft', id: 'prj_t', name: 'T', settings: {},
    registries: { 'std/sdi-3g': { kind: 'signal', name: 'SDI' }, 'std/hdmi': { kind: 'signal', name: 'HDMI' } },
    definitions: {
      cam: def('Cam', { out: port('SDI OUT', 'out', 0) }),
      pp: def('Patch', { f1: port('F1', 'io', 0), r1: port('R1', 'io', 1) }, [{ kind: 'passthrough', a: 'f1', b: 'r1' }]),
      da: def('DA', { in: port('IN', 'in', 0), o1: port('OUT1', 'out', 1), o2: port('OUT2', 'out', 2) }, [{ kind: 'passthrough', members: ['in', 'o1', 'o2'] }]),
      mon: def('Mon', { in: port('IN', 'in', 0), loop: port('LOOP', 'out', 1) }, [{ kind: 'loopthrough', a: 'in', b: 'loop' }]),
      mix: def('Mix', { in: port('IN1', 'in', 0), pgm: port('PGM', 'out', 1, 'std/hdmi') }),
      rec: def('Rec', { in: port('IN', 'in', 0, 'std/hdmi') }),
      mtx: def('Matrix', { in: port('IN', 'in', 0), out: port('OUT', 'out', 1) }, [{ kind: 'switched', a: 'in', b: 'out' }]),
    },
    equipment: {
      c: { definitionId: 'cam', definitionRevision: 1, name: 'Kamera' },
      p: { definitionId: 'pp', definitionRevision: 1, name: 'Panel' },
      d: { definitionId: 'da', definitionRevision: 1, name: 'DA' },
      m: { definitionId: 'mon', definitionRevision: 1, name: 'Monitor' },
      x: { definitionId: 'mix', definitionRevision: 1, name: 'Mikser' },
      r: { definitionId: 'rec', definitionRevision: 1, name: 'Rejestrator' },
    },
    connections: {
      k1: { from: { instanceId: 'c', portId: 'out' }, to: { instanceId: 'p', portId: 'f1' }, signalKey: 'std/sdi-3g', medium: 'physical', cableId: 'b1' },
      k2: { from: { instanceId: 'p', portId: 'r1' }, to: { instanceId: 'd', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical', cableId: 'b2' },
      k3: { from: { instanceId: 'd', portId: 'o1' }, to: { instanceId: 'm', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical', cableId: 'b3' },
      k4: { from: { instanceId: 'd', portId: 'o2' }, to: { instanceId: 'x', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical', cableId: 'b4' },
      k5: { from: { instanceId: 'x', portId: 'pgm' }, to: { instanceId: 'r', portId: 'in' }, signalKey: 'std/hdmi', medium: 'physical', cableId: 'b5' },
    },
    cables: {
      b1: { cableTypeKey: 'c', lengthMm: 20000, lengthSource: 'manual', number: 'V1' },
      b2: { cableTypeKey: 'c', lengthMm: 5000, lengthSource: 'manual' },
      b3: { cableTypeKey: 'c', lengthMm: 2000, lengthSource: 'estimated' },
      b4: { cableTypeKey: 'c', lengthSource: 'unknown' },
      b5: { cableTypeKey: 'c', lengthMm: 1000, lengthSource: 'manual' },
    },
  };
  return p;
}
const name = (p: Project, t: ReturnType<typeof traceSignal>, i: number) => `${p.equipment[t.hops[t.ends[i].hop].ref.instanceId].name}`;

describe('Signal Trace', () => {
  it('tor prosty przez patch panel i rozgałęzienie: wszystkie końce, suma długości', () => {
    const p = project();
    const t = traceSignal(p, { instanceId: 'c', portId: 'out' });
    const ends = t.ends.map((e, i) => [name(p, t, i), e.kind]);
    expect(ends).toEqual(expect.arrayContaining([['Monitor', 'receiver'], ['Mikser', 'active']]));
    const mon = t.ends.find((_, i) => name(p, t, i) === 'Monitor')!;
    expect(mon.lengthMm).toBe(27000); expect(mon.lengthKnown).toBe(true); expect(mon.segments).toBe(3);
    const mix = t.ends.find((_, i) => name(p, t, i) === 'Mikser')!;
    expect(mix.lengthKnown).toBe(false); expect(mix.missing).toBe(1); expect(mix.lengthMm).toBe(25000);
    expect(t.branches).toBeGreaterThanOrEqual(1);
    expect(t.connections.sort()).toEqual(['k1', 'k2', 'k3', 'k4']);
    expect(t.instances).not.toContain('r'); // mikser aktywny: bez opcji tor się kończy
  });

  it('urządzenie bez powiązań kończy tor stanem „nieznany”; opcja throughActive idzie dalej jako konwersja', () => {
    const p = project();
    const t = traceSignal(p, { instanceId: 'c', portId: 'out' }, { throughActive: true });
    const rec = t.ends.findIndex((_, i) => name(p, t, i) === 'Rejestrator');
    expect(rec).toBeGreaterThanOrEqual(0);
    expect(t.ends[rec].uncertain).toBe(true);
    expect(t.hops.some((h) => h.kind === 'conversion')).toBe(true);
  });

  it('przerwa: wolny tył patch panelu', () => {
    const p = project(); delete p.connections.k2;
    const t = traceSignal(p, { instanceId: 'c', portId: 'out' });
    expect(t.ends.map((e) => e.kind)).toEqual(['open']);
    expect(t.hops[t.ends[0].hop].ref).toEqual({ instanceId: 'p', portId: 'r1' });
  });

  it('cykl jest zgłoszony i nie zawiesza śladu', () => {
    const p = project();
    // pętla: wyjście monitora LOOP wraca na przód patch panelu przez drugi panel z passthrough
    p.equipment.p2 = { definitionId: 'pp', definitionRevision: 1, name: 'Panel 2' };
    p.connections.k6 = { from: { instanceId: 'm', portId: 'loop' }, to: { instanceId: 'p2', portId: 'f1' }, signalKey: 'std/sdi-3g', medium: 'physical' };
    p.connections.k7 = { from: { instanceId: 'p2', portId: 'r1' }, to: { instanceId: 'd', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical' };
    const t = traceSignal(p, { instanceId: 'c', portId: 'out' });
    expect(t.ends.some((e) => e.kind === 'cycle')).toBe(true);
    expect(t.hops.length).toBeLessThan(50);
  });

  it('routing warunkowy (switched) oznacza tor jako niepewny', () => {
    const p = project();
    p.equipment.t = { definitionId: 'mtx', definitionRevision: 1, name: 'Matryca' };
    p.connections.k3 = { from: { instanceId: 'd', portId: 'o1' }, to: { instanceId: 't', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical' };
    p.connections.k8 = { from: { instanceId: 't', portId: 'out' }, to: { instanceId: 'm', portId: 'in' }, signalKey: 'std/sdi-3g', medium: 'physical' };
    const t = traceSignal(p, { instanceId: 'c', portId: 'out' });
    const mon = t.ends.findIndex((_, i) => name(p, t, i) === 'Monitor');
    expect(t.ends[mon].uncertain).toBe(true);
    expect(t.hops.some((h) => h.kind === 'conditional')).toBe(true);
  });

  it('ślad od wejścia w drugą stronę dochodzi do źródła; mostek jumper działa tylko włączony', () => {
    const p = project();
    const t = traceSignal(p, { instanceId: 'm', portId: 'in' });
    expect(t.instances).toContain('c');
    p.definitions.pp.revisions['1'].internalLinks = [{ kind: 'jumper', a: 'f1', b: 'r1' }];
    expect(internalPartners(p, 'p', 'f1')).toEqual([]);
    p.equipment.p.jumpers = [0];
    expect(internalPartners(p, 'p', 'f1')).toEqual([{ portId: 'r1', kind: 'passive' }]);
  });

  it('tekst toru: wcięcia, numer kabla i opis końca', () => {
    const p = project();
    const lines = traceText(p, traceSignal(p, { instanceId: 'c', portId: 'out' }));
    expect(lines[0]).toBe('● Kamera · SDI OUT (start)');
    expect(lines[1]).toContain('Panel · F1 (kabel V1)');
    expect(lines.some((l) => l.includes('Monitor · IN') && l.includes('odbiornik'))).toBe(true);
  });
});
