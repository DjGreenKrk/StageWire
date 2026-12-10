import { describe, it, expect } from 'vitest';
import { syntheticProject } from '../src/synthetic.ts';
import { Store, CommandError } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { validate } from '../src/validation.ts';
import { planBulkPatch, rowsToApply, orderedPorts, maxCount, firstFreePort, defaultFilter } from '../src/editor/bulkPatch.ts';
import { clone } from './helpers.ts';

// syntetyczny projekt: parzyste urządzenia = SRC (prt_out0..7), nieparzyste = DST (prt_in0..7); pierwsze 4 połączenia: SRC0 out0..3 → DST1 in0..3
const p = syntheticProject(4, 4, 1, true);
const [src, dst, src2, dst2] = Object.keys(p.equipment);

describe('Bulk Patch: podgląd', () => {
  it('porty w kolejności order, z filtrem kierunku', () => {
    expect(orderedPorts(p, src, 'outputs').map((x) => x.portId)).toEqual(Array.from({ length: 8 }, (_, i) => `prt_out${i}`));
    expect(orderedPorts(p, src, 'inputs')).toEqual([]);
    expect(maxCount(p, { from: { instanceId: src, startPortId: 'prt_out4' }, to: { instanceId: dst2, startPortId: 'prt_in0' } })).toBe(4);
    expect(firstFreePort(p, src, 'outputs')).toBe('prt_out4');
  });

  it('porty dwukierunkowe (io) tylko w filtrze „all”; urządzenie bez wyjść/wejść dostaje filtr „all”', () => {
    const q = clone(p);
    for (const pd of Object.values(q.definitions.eqd_src.revisions['1'].ports)) pd.direction = 'io';
    expect(orderedPorts(q, src, 'outputs')).toEqual([]);
    expect(orderedPorts(q, src, 'all')).toHaveLength(8);
    expect(defaultFilter(q, src, 'from')).toBe('all');
    expect(defaultFilter(q, dst, 'to')).toBe('inputs');
  });

  it('mapowanie 1:1 z przesunięciem numeracji', () => {
    const pr = planBulkPatch(p, { from: { instanceId: src2, startPortId: 'prt_out2' }, to: { instanceId: dst2, startPortId: 'prt_in5' }, count: 3 });
    expect(pr.rows.map((r) => [r.from.portId, r.to.portId, r.level])).toEqual([
      ['prt_out2', 'prt_in5', 'ok'], ['prt_out3', 'prt_in6', 'ok'], ['prt_out4', 'prt_in7', 'ok'],
    ]);
    expect(pr.ok).toBe(3);
    // przesunięcie w drugą stronę: OUT 6–8 → IN 1–3
    const back = planBulkPatch(p, { from: { instanceId: src2, startPortId: 'prt_out5' }, to: { instanceId: dst2, startPortId: 'prt_in0' }, count: 3 });
    expect(back.rows.map((r) => [r.from.portId, r.to.portId])).toEqual([['prt_out5', 'prt_in0'], ['prt_out6', 'prt_in1'], ['prt_out7', 'prt_in2']]);
    // zakres dłuższy niż dostępne porty: nadmiarowe wiersze to konflikt z wyraźnym powodem
    const long = planBulkPatch(p, { from: { instanceId: src2, startPortId: 'prt_out5' }, to: { instanceId: dst2, startPortId: 'prt_in0' }, count: 5 });
    expect(long.rows.slice(3).map((r) => [r.level, r.reasons[0]])).toEqual([['no', 'Zakres źródła się skończył'], ['no', 'Zakres źródła się skończył']]);
  });

  it('zajęte porty i koniec zakresu są blokadą, nie nadpisaniem', () => {
    // DST1 in0..3 są zajęte przez istniejące połączenia
    const pr = planBulkPatch(p, { from: { instanceId: src2, startPortId: 'prt_out0' }, to: { instanceId: dst, startPortId: 'prt_in2' }, count: 8 });
    expect(pr.rows.map((r) => r.level)).toEqual(['no', 'no', 'ok', 'ok', 'ok', 'ok', 'no', 'no']);
    expect(pr.rows[0].reasons.join()).toContain('zajęty');
    expect(pr.rows[7].reasons.join()).toContain('Zakres celu');
    expect(rowsToApply(pr, true)).toHaveLength(4);
  });

  it('po zatwierdzeniu ten sam zakres w podglądzie jest zajęty (brak duplikatów)', () => {
    const q = clone(p);
    const pr1 = planBulkPatch(q, { from: { instanceId: src2, startPortId: 'prt_out0' }, to: { instanceId: dst2, startPortId: 'prt_in0' }, count: 2 });
    expect(pr1.ok).toBe(2);
    // drugi podgląd po zatwierdzeniu pierwszego: te same porty są już zajęte
    const s = new Store(q);
    s.dispatch('bulk', cmd.bulkConnect(rowsToApply(pr1, false)));
    const pr2 = planBulkPatch(s.state, { from: { instanceId: src2, startPortId: 'prt_out0' }, to: { instanceId: dst2, startPortId: 'prt_in0' }, count: 2 });
    expect(pr2.no).toBe(2);
  });

  it('niezgodny sygnał = warn (V-010); bez zgody nie wchodzi do transakcji', () => {
    const q = clone(p);
    q.definitions.eqd_dst.revisions['1'].ports['prt_in6'].signalKeys = ['std/other'];
    const pr = planBulkPatch(q, { from: { instanceId: src2, startPortId: 'prt_out5' }, to: { instanceId: dst2, startPortId: 'prt_in5' }, count: 3 });
    expect(pr.rows.map((r) => r.level)).toEqual(['ok', 'warn', 'ok']);
    expect(pr.rows[1].reasons.join()).toContain('V-010');
    expect(rowsToApply(pr, false)).toHaveLength(2);
    expect(rowsToApply(pr, true)).toHaveLength(3);
  });
});

describe('Bulk Patch: transakcja', () => {
  it('cała partia to jeden krok cofania; kable tworzone jak przy pojedynczym połączeniu', () => {
    const s = new Store(clone(p));
    const before = { cnx: Object.keys(s.state.connections).length, cbl: Object.keys(s.state.cables).length, issues: validate(s.state).length };
    const pr = planBulkPatch(s.state, { from: { instanceId: src2, startPortId: 'prt_out0' }, to: { instanceId: dst2, startPortId: 'prt_in0' }, count: 8 });
    expect(pr.ok).toBe(8);
    s.dispatch('Bulk Patch', cmd.bulkConnect(rowsToApply(pr, false)));
    expect(Object.keys(s.state.connections).length).toBe(before.cnx + 8);
    expect(Object.keys(s.state.cables).length).toBe(before.cbl + 8);
    expect(validate(s.state).length).toBe(before.issues);
    expect(s.undo()).toBeTruthy();
    expect(Object.keys(s.state.connections).length).toBe(before.cnx);
    expect(Object.keys(s.state.cables).length).toBe(before.cbl);
    expect(s.undo()).toBeFalsy(); // nic więcej w historii: jedna partia = jeden wpis
    expect(s.redo()).toBeTruthy();
    expect(Object.keys(s.state.connections).length).toBe(before.cnx + 8);
  });

  it('zajęty port w partii odrzuca całość bez zmian w modelu', () => {
    const s = new Store(clone(p));
    const snap = JSON.stringify(s.state);
    const rows = [
      { from: { instanceId: src2, portId: 'prt_out0' }, to: { instanceId: dst2, portId: 'prt_in0' }, signalKey: 'std/sdi-3g' },
      { from: { instanceId: src2, portId: 'prt_out1' }, to: { instanceId: dst, portId: 'prt_in0' }, signalKey: 'std/sdi-3g' }, // in0 na DST1 zajęty
    ];
    expect(() => s.dispatch('bulk', cmd.bulkConnect(rows))).toThrow(CommandError);
    expect(JSON.stringify(s.state)).toBe(snap);
  });

  it('ten sam port dwa razy w jednej partii jest odrzucany', () => {
    const s = new Store(clone(p));
    const rows = [
      { from: { instanceId: src2, portId: 'prt_out0' }, to: { instanceId: dst2, portId: 'prt_in0' }, signalKey: 'std/sdi-3g' },
      { from: { instanceId: src2, portId: 'prt_out1' }, to: { instanceId: dst2, portId: 'prt_in0' }, signalKey: 'std/sdi-3g' },
    ];
    expect(() => s.dispatch('bulk', cmd.bulkConnect(rows))).toThrow(/zajęty/);
    expect(() => s.dispatch('bulk', cmd.bulkConnect([]))).toThrow(CommandError);
  });
});
