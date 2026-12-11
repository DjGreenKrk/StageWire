import { describe, it, expect } from 'vitest';
import { Store } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { addFromCatalog } from '../src/catalog/index.ts';
import { plan } from '../src/plan.ts';
import { routeCmd, routesOf, routeKind } from '../src/routes.ts';
import { estimateLengths, applyEstimates } from '../src/lengths.ts';
import { passageCmd, passageLength } from '../src/passage.ts';
import { floorCmd } from '../src/floors.ts';
import { routeFill } from '../src/routeFill.ts';
import { cableList, toCsv } from '../src/reports.ts';
import { validate } from '../src/validation.ts';
import { checkInvariants } from '../src/invariants.ts';
import { schemaErrors } from '../src/format.ts';
import { syntheticProject } from '../src/synthetic.ts';

const mk = () => {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.spaces = {};
  p.settings.stockCableLengthsMm = [5000, 10000, 15000, 20000];
  const s = new Store(p);
  for (const [k, id] of [['camera_sdi', 'eqi_k1'], ['camera_sdi', 'eqi_k2'], ['video_switcher', 'eqi_m']] as const) s.dispatch('a', addFromCatalog(k, id, id));
  s.dispatch('s', plan.addSpace('spc_a', 'A', 20000, 10000));
  s.dispatch('c', cmd.connect({ instanceId: 'eqi_k1', portId: 'prt_sdiout' }, { instanceId: 'eqi_m', portId: 'prt_sdiin1' }, 'std/sdi-3g'));
  s.dispatch('c', cmd.connect({ instanceId: 'eqi_k2', portId: 'prt_sdiout' }, { instanceId: 'eqi_m', portId: 'prt_sdiin2' }, 'std/sdi-3g'));
  s.dispatch('p', plan.place('eqi_m', 'spc_a', 10000, 5000)); s.dispatch('p', plan.place('eqi_k1', 'spc_a', 2000, 1000)); s.dispatch('p', plan.place('eqi_k2', 'spc_a', 3000, 1000));
  s.dispatch('r', routeCmd.addRoute('spc_a', 'rte_1', 'Główna', [[0, 500], [10000, 500], [10000, 5000]]));
  return s;
};
const cab = (s: Store, from: string) => s.state.cables[Object.values(s.state.connections).find((c) => c.from.instanceId === from)!.cableId!];

describe('Trasy kablowe: rodzaje, zapasy, trzy długości', () => {
  it('nowa trasa ma rodzaj „koryto”; zmiana rodzaju i parametrów; złe wartości odrzucone', () => {
    const s = mk();
    expect(routeKind(routesOf(s.state, 'spc_a').rte_1)).toBe('tray');
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { kind: 'conduit', slackMm: 2000, crossSectionMm2: 1000 }));
    expect(routesOf(s.state, 'spc_a').rte_1).toMatchObject({ kind: 'conduit', slackMm: 2000, crossSectionMm2: 1000 });
    expect(() => s.dispatch('x', routeCmd.setRouteProps('spc_a', 'rte_1', { maxFillPct: 150 }))).toThrow();
    expect(() => s.dispatch('x', routeCmd.setRouteProps('spc_a', 'rte_1', { kind: 'xx' as any }))).toThrow();
    expect(schemaErrors(JSON.parse(JSON.stringify(s.state)))).toEqual([]);
  });
  it('zapas montażowy trasy doliczany do wymaganej; geometryczna osobno; dobrana z magazynu', () => {
    const s = mk();
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { slackMm: 1500 }));
    s.dispatch('e', applyEstimates(1000));
    const c = cab(s, 'eqi_k1');
    // geometria: 500 (dojście) + 8000 + 4500 = 13000; zapas 1000 + 1500
    expect(c.estimateBasis).toMatchObject({ method: 'route', geometricMm: 13000, slackMm: 2500 });
    expect(c.lengthMm).toBe(15500);
    const row = cableList(s.state).find((r) => r.cableId === Object.values(s.state.connections)[0].cableId)!;
    expect([row.geometricMm, row.lengthMm, row.selectedMm]).toEqual([13000, 15500, 20000]);
    const csv = toCsv(cableList(s.state)).split('\r\n');
    expect(csv[0].endsWith('Długość geometryczna [mm];Dobrana [mm]')).toBe(true);
    // przydział z magazynu wygrywa z propozycją
    s.dispatch('st', cmd.setCableLengths(Object.values(s.state.connections)[0].cableId!, { stockLengthMm: 15000 }));
    expect(cableList(s.state)[0].selectedMm).toBeDefined();
    expect(checkInvariants(s.state)).toEqual([]);
  });
  it('długość ręczna: geometrycznej brak (nie zgadujemy)', () => {
    const s = mk();
    s.dispatch('m', cmd.setCableLengths(Object.values(s.state.connections)[0].cableId!, { lengthMm: 9000 }));
    const row = cableList(s.state).find((r) => r.lengthMm === 9000)!;
    expect(row.geometricMm).toBeUndefined(); expect(row.selectedMm).toBe(10000);
  });
});

describe('Wypełnienie tras', () => {
  it('brak przekroju albo średnicy kabla = „nie da się ocenić”, nigdy 0%', () => {
    const s = mk(); s.dispatch('e', applyEstimates(1000));
    let f = routeFill(s.state, 'spc_a', 'rte_1');
    expect(f.state).toBe('unknown'); expect(f.pct).toBeUndefined();
    expect(f.missing.join()).toMatch(/brak przekroju trasy/); expect(f.missing.join()).toMatch(/2 kabli bez średnicy/);
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { crossSectionMm2: 100 }));
    s.dispatch('d', (d) => { d.cables[Object.values(d.connections)[0].cableId!].diameterMm = 6; });
    f = routeFill(s.state, 'spc_a', 'rte_1');
    expect(f.state).toBe('unknown'); expect(f.missing).toEqual(['1 kabel bez średnicy']);
  });
  it('pełne dane: procent wypełnienia, przekroczenie i ostrzeżenie walidacji', () => {
    const s = mk(); s.dispatch('e', applyEstimates(1000));
    s.dispatch('d', (d) => { for (const c of Object.values(d.cables)) c.diameterMm = 6; });
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { crossSectionMm2: 200 }));
    const f = routeFill(s.state, 'spc_a', 'rte_1');
    expect(f.state).toBe('ok'); expect(f.pct!).toBeCloseTo((2 * Math.PI * 9) / 200 * 100, 6); expect(f.maxPct).toBe(50);
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { kind: 'conduit', crossSectionMm2: 100 }));
    expect(routeFill(s.state, 'spc_a', 'rte_1').state).toBe('over');
    expect(validate(s.state).some((i) => i.ruleId === 'V-060' && i.level === 'warning')).toBe(true);
    s.dispatch('t', routeCmd.setRouteProps('spc_a', 'rte_1', { kind: 'truss' }));
    expect(routeFill(s.state, 'spc_a', 'rte_1').missing.join()).toMatch(/zasady układania/);
  });
});

describe('Przejście między piętrami', () => {
  it('rzędna piętra wchodzi w długość pionową przejścia', () => {
    const s = mk();
    s.dispatch('s', plan.addSpace('spc_b', 'Realizatorka', 6000, 4000));
    s.dispatch('f', floorCmd.add('flr_0', 'Parter')); s.dispatch('f', floorCmd.add('flr_1', 'Piętro 1'));
    s.dispatch('sp', (d) => { (d.spaces!.spc_a as any).floorId = 'flr_0'; (d.spaces!.spc_b as any).floorId = 'flr_1'; });
    s.dispatch('pas', passageCmd.add('pas_1', { name: 'Pion', a: { spaceId: 'spc_a', x: 19000, y: 5000, z: 0 }, b: { spaceId: 'spc_b', x: 0, y: 0, z: 0 } }));
    const before = passageLength(s.state, (s.state as any).passages.pas_1);
    s.dispatch('el', floorCmd.setElevation('flr_1', 4200));
    expect(passageLength(s.state, (s.state as any).passages.pas_1) - before).toBe(4200);
    expect(schemaErrors(JSON.parse(JSON.stringify(s.state)))).toEqual([]);
  });
});
