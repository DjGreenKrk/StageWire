import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { runCalc, engineVersion, buildCalcInput, projectLoads, powerCmd, circuitsExport, isDistro, CALC_DISCLAIMER } from '../src/powerCalc.ts';
import { cmd } from '../src/commands.ts';
import { ensureRegistries } from '../src/catalog/index.ts';
import { schemaErrors } from '../src/format.ts';
import { Store } from '../src/store.ts';
import type { DefinitionRevision } from '../src/types.ts';
import { fixture } from './helpers.ts';

const vdir = fileURLToPath(new URL('../vendor/greencrew-calc/', import.meta.url));

describe('Silnik greencrew_calc (przypięty)', () => {
  it('osadzony silnik jest bajt w bajt przypiętym plikiem (SHA-256 z greencrew_calc.json)', () => {
    const meta = JSON.parse(readFileSync(vdir + 'greencrew_calc.json', 'utf8'));
    const raw = readFileSync(vdir + 'greencrew_calc.js', 'utf8'), mjs = readFileSync(vdir + 'greencrew_calc.mjs', 'utf8');
    const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
    expect(sha(raw)).toBe(meta.sha256);
    const body = mjs.slice(mjs.indexOf('/* greencrew_calc.js BEGIN */\n') + 30, mjs.indexOf('\n/* greencrew_calc.js END */'));
    expect(sha(body)).toBe(meta.sha256);
    expect(engineVersion()).toBe(meta.engineVersion);
  });
  const files = readdirSync(vdir + 'test-vectors').filter((f) => f.endsWith('.json')).sort();
  it('są wspólne wektory testowe', () => expect(files.length).toBeGreaterThanOrEqual(5));
  for (const f of files) {
    const v = JSON.parse(readFileSync(vdir + 'test-vectors/' + f, 'utf8'));
    it(`wektor ${f}: ${v.description}`, () => { expect(runCalc(v.input)).toEqual(v.expected); });
  }
});

/** Rozdzielnica 32 A 3F (4 wyjścia), podrzędna 16 A, odbiorniki z przelotką zasilania i bez danych o poborze. */
function setup() {
  const s = new Store(fixture('conference-mini.json'), { invariants: 'both' });
  const port = (label: string, order: number, direction: 'in' | 'out', connectorKey = 'std/schuko') => ({ label, order, connectorKey, signalKeys: ['std/power-ac'], direction, side: 'auto' as const, capacity: 1 });
  const distro = (n: number): DefinitionRevision => ({ manufacturer: 'X', model: `Rozdzielnica ${n}`, category: 'zasilanie / rozdzielnice', kind: 'physical', ports: {
    prt_in: port('IN', 1, 'in'), ...Object.fromEntries(Array.from({ length: n }, (_, k) => [`prt_o${k + 1}`, { ...port(`OUT ${k + 1}`, k + 2, 'out'), electrical: { maxW: 3680 } }])) } });
  const lamp: DefinitionRevision = { manufacturer: 'X', model: 'Lampa', category: 'oświetlenie', kind: 'physical', powerW: 460, weightKg: 10, ports: { prt_pin: port('Power In', 1, 'in'), prt_pout: port('Power Thru', 2, 'out') }, internalLinks: [{ kind: 'loopthrough', a: 'prt_pin', b: 'prt_pout' }] };
  const box: DefinitionRevision = { manufacturer: 'X', model: 'Skrzynka', category: 'wideo', kind: 'physical', ports: { prt_pin: port('Power In', 1, 'in') } };
  s.dispatch('reg', (d) => { ensureRegistries(d, ['std/schuko', 'std/power-ac']); });
  s.dispatch('d1', cmd.addDefinition('eqd_r4', distro(4)));
  s.dispatch('d2', cmd.addDefinition('eqd_r2', distro(2)));
  s.dispatch('d3', cmd.addDefinition('eqd_lamp', lamp));
  s.dispatch('d4', cmd.addDefinition('eqd_box', box));
  for (const [id, def, n] of [['eqi_r1', 'eqd_r4', 'R1'], ['eqi_r2', 'eqd_r2', 'R2'], ['eqi_l1', 'eqd_lamp', 'Lampa 1'], ['eqi_l2', 'eqd_lamp', 'Lampa 2'], ['eqi_b', 'eqd_box', 'Skrzynka']] as const) s.dispatch(n, cmd.addInstance(def, n, id));
  const c = (a: string, ap: string, b: string, bp: string) => s.dispatch('c', cmd.connect({ instanceId: a, portId: ap }, { instanceId: b, portId: bp }, 'std/power-ac', { medium: 'physical' }));
  c('eqi_r1', 'prt_o1', 'eqi_l1', 'prt_pin'); // L1: lampa 1 → przelotka → lampa 2
  c('eqi_l1', 'prt_pout', 'eqi_l2', 'prt_pin');
  c('eqi_r1', 'prt_o2', 'eqi_r2', 'prt_in'); // L2: rozdzielnica podrzędna
  c('eqi_r2', 'prt_o1', 'eqi_b', 'prt_pin'); // skrzynka bez danych o poborze
  return s;
}

describe('Obciążenia faz w StageWire', () => {
  it('rozdzielnice z kategorii; gniazda bez fazy są zgłaszane i nie trafiają do obliczeń', () => {
    const s = setup();
    expect(isDistro(s.state, 'eqi_r1') && isDistro(s.state, 'eqi_r2') && !isDistro(s.state, 'eqi_l1')).toBe(true);
    const b = buildCalcInput(s.state);
    expect(b.unassignedOutlets.map((u) => `${u.instId}/${u.portId}`)).toEqual(['eqi_r1/prt_o1', 'eqi_r1/prt_o2', 'eqi_r2/prt_o1']);
    expect(b.consumers['eqi_r1/prt_o1']).toEqual(['eqi_l1', 'eqi_l2']);
  });
  it('fazy i limity: przelotka, rozdzielnica podrzędna, brak danych, stan blisko limitu; zgodność ze schematem', () => {
    const s = setup();
    s.dispatch('f1', powerCmd.setOutlet('eqi_r1', 'prt_o1', { phase: 'l1' }));
    s.dispatch('f2', powerCmd.setOutlet('eqi_r1', 'prt_o2', { phase: 'l2', ratedA: 16 }));
    s.dispatch('f3', powerCmd.setOutlet('eqi_r2', 'prt_o1', { phase: 'l2' }));
    s.dispatch('lim', powerCmd.setDistro('eqi_r1', { inputLimitA: 4.4 }));
    const { result, noPower } = projectLoads(s.state);
    expect(result.error).toBeUndefined();
    expect(result.outlets!['eqi_r1/prt_o1']).toMatchObject({ l1A: 4, maxCurrentA: 16, state: 'ok' }); // 2 × 460 W / 230 V; 3680 W → 16 A
    expect(result.distros!.eqi_r1).toMatchObject({ l1A: 4, l2A: 0, inputMaxCurrentA: 4.4, state: 'near-limit' });
    expect(result.unknown!.currentItemIds).toEqual(['eqi_b']);
    expect(noPower).toEqual(['eqi_b']);
    expect(result.disclaimer).toBe(CALC_DISCLAIMER);
    expect(schemaErrors(s.state)).toEqual([]);
    s.dispatch('x', powerCmd.setOutlet('eqi_r1', 'prt_o1', { phase: null }));
    expect((s.state.equipment.eqi_r1 as any).power.outlets.prt_o1).toBeUndefined();
    expect(() => s.dispatch('bad', powerCmd.setOutlet('eqi_r1', 'prt_o1', { ratedA: -1 }))).toThrow(/0–10000/);
  });
  it('eksport obwodów greencrew-circuits/1: stałe ID gniazd, faza, zabezpieczenie, przewidywany prąd', () => {
    const s = setup();
    s.dispatch('f1', powerCmd.setOutlet('eqi_r1', 'prt_o1', { phase: 'l1' }));
    const e = circuitsExport(s.state, '2026-12-11T00:00:00Z');
    expect(e).toMatchObject({ format: 'greencrew-circuits/1', projectId: s.state.id, disclaimer: CALC_DISCLAIMER });
    expect(e.circuits.map((c) => c.id)).toEqual(['eqi_r1/prt_o1', 'eqi_r1/prt_o2', 'eqi_r1/prt_o3', 'eqi_r1/prt_o4', 'eqi_r2/prt_o1', 'eqi_r2/prt_o2']);
    expect(e.circuits[0]).toMatchObject({ name: 'R1 OUT 1', phase: 'L1', protection: { ratedA: 16 }, predictedA: { l1: 4, l2: 0, l3: 0 } });
    expect(e.circuits[1]).toMatchObject({ phase: null, predictedA: null });
  });
});
