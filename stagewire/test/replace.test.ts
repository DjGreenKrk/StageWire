import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { installPack, unloadPack, addFromCatalog, installCatalogDefinition, catalogTarget } from '../src/catalog/index.ts';
import { proposePortMap, previewReplace, replaceInstance, candidatesFor, mapOf, type PortMap } from '../src/replaceDevice.ts';
import { rackCmd } from '../src/racks.ts';
import { cabCmd } from '../src/cabinets.ts';
import { validate } from '../src/validation.ts';
import { checkInvariants } from '../src/invariants.ts';
import { Store, CommandError } from '../src/store.ts';
import { cmd } from '../src/commands.ts';
import { syntheticProject } from '../src/synthetic.ts';
import type { Project } from '../src/types.ts';

const port = (key: string, label: string, direction: string, connector = 'std/xlr-3', signals = ['std/audio-analog']) => ({ key, label, connector, signals, direction });
const ins = (n: number, label: (i: number) => string, key = 'in') => Array.from({ length: n }, (_, i) => port(`${key}${i + 1}`, label(i + 1), 'in'));
const dev = (key: string, model: string, ports: object[], extra: object = {}) => ({ key, manufacturer: 'Fikcyjny', model, category: 'audio', ports, source: { kind: 'custom' }, ...extra });
const pack = { format: 'stagewire-pack/1', id: 'repl-test', name: 'Replace test', version: '1.0.0', license: 'własne', devices: [
  dev('m16', 'Mikser 16', [...ins(4, (i) => `IN ${i}`), port('outl', 'OUT L', 'out'), port('outr', 'OUT R', 'out'), port('mon', 'MON', 'out'), port('lan', 'LAN', 'io', 'std/rj45', ['std/ethernet'])],
    { rackUnits: { heightU: 2, widthFraction: 1 }, dimensionsMm: { width: 440, depth: 400, height: 88 } }),
  // inne nazwy wejść (kolejność), te same nazwy wyjść, dwa równorzędne wyjścia na jacku (niejednoznaczne dla MON), port AES (inny sygnał)
  dev('m32', 'Mikser 32', [...ins(8, (i) => `Ch ${i}`, 'ch'), port('outr', 'OUT R', 'out'), port('outl', 'OUT L', 'out'), port('x1', 'AUX 1', 'out', 'std/jack-6-35'), port('x2', 'AUX 2', 'out', 'std/jack-6-35'),
    port('aes', 'AES OUT', 'out', 'std/xlr-3', ['std/aes3']), port('net', 'Network', 'io', 'std/rj45', ['std/ethernet'])],
    { rackUnits: { heightU: 3, widthFraction: 1 }, dimensionsMm: { width: 440, depth: 500, height: 133 } }),
  // bez wysokości w U i bez głębokości; tylko 2 wejścia
  dev('tiny', 'Mały mikser', [...ins(2, (i) => `IN ${i}`), port('outl', 'OUT L', 'out'), port('outr', 'OUT R', 'out')]),
  dev('deep', 'Głęboki mikser', [...ins(4, (i) => `IN ${i}`), port('outl', 'OUT L', 'out'), port('outr', 'OUT R', 'out'), port('lan', 'LAN', 'io', 'std/rj45', ['std/ethernet'])],
    { rackUnits: { heightU: 2, widthFraction: 1 } }),
  dev('mic', 'Mikrofon', [port('out', 'OUT', 'out')]),
  dev('amp', 'Wzmacniacz', [port('inl', 'IN L', 'in'), port('inr', 'IN R', 'in'), port('mon', 'IN MON', 'in')]),
  dev('sw', 'Switch', [port('p1', 'P1', 'io', 'std/rj45', ['std/ethernet'])]),
] };
beforeAll(() => { const r = installPack(pack); expect(r.errors).toEqual([]); });
afterAll(() => unloadPack('repl-test'));

const pid = (p: Project, iid: string, label: string) => Object.entries(p.definitions[p.equipment[iid].definitionId].revisions[String(p.equipment[iid].definitionRevision)].ports).find(([, x]) => x.label === label)![0];
const target = (p: Project, key: string) => catalogTarget(p, 'repl-test/' + key)!;

function setup() {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.equipment = {}; p.connections = {}; p.cables = {};
  const s = new Store(p, { invariants: 'both' });
  const add = (key: string, id: string, name = id) => s.dispatch('a', addFromCatalog('repl-test/' + key, name, id));
  add('m16', 'eqi_mix', 'FOH'); add('mic', 'eqi_mic1'); add('mic', 'eqi_mic2'); add('amp', 'eqi_amp'); add('sw', 'eqi_sw');
  const S = () => s.state;
  const c = (a: string, ap: string, b: string, bp: string, sig: string, id: string) => s.dispatch('c', cmd.connect({ instanceId: a, portId: pid(S(), a, ap) }, { instanceId: b, portId: pid(S(), b, bp) }, sig, { id, cableId: id.replace('cnx', 'cbl') }));
  c('eqi_mic1', 'OUT', 'eqi_mix', 'IN 1', 'std/audio-analog', 'cnx_m1');
  c('eqi_mic2', 'OUT', 'eqi_mix', 'IN 4', 'std/audio-analog', 'cnx_m2');
  c('eqi_mix', 'OUT L', 'eqi_amp', 'IN L', 'std/audio-analog', 'cnx_l');
  c('eqi_mix', 'OUT R', 'eqi_amp', 'IN R', 'std/audio-analog', 'cnx_r');
  c('eqi_mix', 'MON', 'eqi_amp', 'IN MON', 'std/audio-analog', 'cnx_mon');
  c('eqi_mix', 'LAN', 'eqi_sw', 'P1', 'std/ethernet', 'cnx_lan');
  s.dispatch('num', cmd.numberMissingCables());
  s.dispatch('len', cmd.setCableLengths('cbl_l', { lengthMm: 12000 }));
  return s;
}

describe('Replace Device: mapowanie portów', () => {
  it('ta sama nazwa, potem kolejność w grupie identycznych portów; niejednoznaczne nie są rozstrzygane', () => {
    const s = setup(), p = s.state, t = target(p, 'm32');
    const pr = proposePortMap(p, 'eqi_mix', t.rev);
    const by = Object.fromEntries(pr.map((x) => [p.definitions[p.equipment.eqi_mix.definitionId].revisions['1'].ports[x.oldPortId].label, x]));
    expect(by['OUT L']).toMatchObject({ newPortId: 'prt_outl', basis: 'name' });
    expect(by['OUT R']).toMatchObject({ newPortId: 'prt_outr', basis: 'name' }); // mimo odwrotnej kolejności w nowym modelu
    expect(['IN 1', 'IN 2', 'IN 3', 'IN 4'].map((l) => [by[l].newPortId, by[l].basis])).toEqual([['prt_ch1', 'order'], ['prt_ch2', 'order'], ['prt_ch3', 'order'], ['prt_ch4', 'order']]);
    expect(by.LAN).toMatchObject({ newPortId: 'prt_net', basis: 'order' });
    // MON: dwa równorzędne wyjścia jack (AUX 1, AUX 2), AES ma inny sygnał
    expect(by.MON).toMatchObject({ newPortId: null, ambiguous: true, candidates: ['prt_x1', 'prt_x2'], connections: 1 });
    expect(candidatesFor(p, 'eqi_mix', by.MON.oldPortId, t.rev)).not.toContain('prt_aes');
  });

  it('pełne mapowanie: połączenia, kable, numery i długości zostają; ID instancji i nazwa bez zmian', () => {
    const s = setup(), before = s.state, t = target(before, 'm32');
    const map: PortMap = { ...mapOf(proposePortMap(before, 'eqi_mix', t.rev)), [pid(before, 'eqi_mix', 'MON')]: 'prt_x2' };
    const pv = previewReplace(before, 'eqi_mix', t, map);
    expect(pv.dropped).toEqual([]);
    expect(pv.kept).toHaveLength(6);
    expect(pv.warnings.join()).toContain('1 kabel ma typ niepasujący'); // MON: XLR → jack
    expect(pv.placement).toBeUndefined();
    s.dispatch('Zamień', (d) => { const defId = installCatalogDefinition('repl-test/m32')(d); replaceInstance('eqi_mix', defId, map)(d); });
    const p = s.state;
    expect(p.equipment.eqi_mix).toMatchObject({ name: 'FOH', definitionId: t.defId, definitionRevision: 1 });
    expect(Object.keys(p.connections).sort()).toEqual(Object.keys(before.connections).sort());
    expect(p.connections.cnx_m2.to).toEqual({ instanceId: 'eqi_mix', portId: 'prt_ch4' });
    expect(p.connections.cnx_mon.from).toEqual({ instanceId: 'eqi_mix', portId: 'prt_x2' });
    expect(p.cables).toEqual(before.cables); // numery, typy, długości
    expect(p.cables.cbl_l.lengthMm).toBe(12000);
    expect(checkInvariants(p)).toEqual([]);
    const errs = (q: Project) => validate(q).filter((i) => i.level === 'error').map((i) => i.ruleId + i.subject).sort();
    // jedyna nowa uwaga może dotyczyć typu kabla MON (XLR → jack); błędów spójności nie przybywa
    expect(errs(p).filter((e) => !errs(before).includes(e)).filter((e) => !e.includes('cnx_mon'))).toEqual([]);
  });

  it('porty bez odpowiednika: podgląd wymienia połączenia, bez zgody zamiana jest odrzucana; ze zgodą usuwa je z kablami', () => {
    const s = setup(), p = s.state, t = target(p, 'tiny');
    const map = mapOf(proposePortMap(p, 'eqi_mix', t.rev));
    const pv = previewReplace(p, 'eqi_mix', t, map);
    expect(pv.dropped.map((x) => x.connectionId).sort()).toEqual(['cnx_lan', 'cnx_m2', 'cnx_mon']);
    expect(pv.cablesRemoved).toBe(3);
    const v0 = s.version;
    expect(() => s.dispatch('Zamień', (d) => { const id = installCatalogDefinition('repl-test/tiny')(d); replaceInstance('eqi_mix', id, map)(d); })).toThrow(CommandError);
    expect(s.version).toBe(v0);
    s.dispatch('Zamień', (d) => { const id = installCatalogDefinition('repl-test/tiny')(d); replaceInstance('eqi_mix', id, map, { dropConnections: true })(d); });
    expect(Object.keys(s.state.connections).sort()).toEqual(['cnx_l', 'cnx_m1', 'cnx_r']);
    expect(s.state.cables.cbl_m2).toBeUndefined();
    expect(checkInvariants(s.state)).toEqual([]);
  });

  it('nowy port, który nie przenosi sygnału połączenia, nie przejmuje go po cichu', () => {
    const s = setup(), p = s.state, t = target(p, 'm32');
    const map = { ...mapOf(proposePortMap(p, 'eqi_mix', t.rev)), [pid(p, 'eqi_mix', 'MON')]: 'prt_aes' };
    expect(previewReplace(p, 'eqi_mix', t, map).dropped).toEqual([{ connectionId: 'cnx_mon', oldPortId: pid(p, 'eqi_mix', 'MON'), reason: 'signal' }]);
  });

  it('dwa stare porty na jeden nowy ponad pojemność: blokada', () => {
    const s = setup(), p = s.state, t = target(p, 'm32');
    const map = { ...mapOf(proposePortMap(p, 'eqi_mix', t.rev)), [pid(p, 'eqi_mix', 'IN 4')]: 'prt_ch1', [pid(p, 'eqi_mix', 'MON')]: 'prt_x1' };
    expect(previewReplace(p, 'eqi_mix', t, map).overCapacity).toEqual([{ newPortId: 'prt_ch1', used: 2, capacity: 1 }]);
    expect(() => s.dispatch('Zamień', (d) => { const id = installCatalogDefinition('repl-test/m32')(d); replaceInstance('eqi_mix', id, map)(d); })).toThrow(/pojemność/);
  });
});

describe('Replace Device: rack', () => {
  const rackSetup = (depthMm = 450) => {
    const s = setup();
    s.dispatch('r', rackCmd.addRack('rck_r1', { name: 'Rack FOH', units: 4, depthMm }));
    s.dispatch('m', rackCmd.mount('eqi_mix', { rackId: 'rck_r1', uStart: 1, face: 'front', slot: 'full' }));
    s.dispatch('a', addFromCatalog('repl-test/deep', 'Nad', 'eqi_top'));
    s.dispatch('m2', rackCmd.mount('eqi_top', { rackId: 'rck_r1', uStart: 3, face: 'front', slot: 'full' }));
    return s;
  };
  it('kolizja w racku (3 U zamiast 2 U) jest blokadą; zgoda zdejmuje urządzenie z racka', () => {
    const s = rackSetup(), p = s.state, t = target(p, 'm32');
    const map = { ...mapOf(proposePortMap(p, 'eqi_mix', t.rev)), [pid(p, 'eqi_mix', 'MON')]: 'prt_x1' };
    const pv = previewReplace(p, 'eqi_mix', t, map);
    expect(pv.placement).toMatchObject({ kind: 'rack' });
    expect(pv.placement!.problem).toContain('Nad');
    expect(pv.warnings.join()).toContain('głębszy'); // 500 mm > 450 mm
    expect(() => s.dispatch('Z', (d) => { const id = installCatalogDefinition('repl-test/m32')(d); replaceInstance('eqi_mix', id, map)(d); })).toThrow(/Rack/);
    s.dispatch('Z', (d) => { const id = installCatalogDefinition('repl-test/m32')(d); replaceInstance('eqi_mix', id, map, { unplace: true })(d); });
    expect(s.state.equipment.eqi_mix.mount).toBeUndefined();
    expect(s.state.equipment.eqi_top.mount).toBeDefined();
  });
  it('brak danych (wysokość w U, głębokość) nie jest traktowany jako „mieści się”', () => {
    const s = rackSetup(), p = s.state;
    const tiny = target(p, 'tiny'), pvT = previewReplace(p, 'eqi_mix', tiny, mapOf(proposePortMap(p, 'eqi_mix', tiny.rev)));
    expect(pvT.placement?.problem).toContain('nie ma wysokości w U');
    const deep = target(p, 'deep'), pvD = previewReplace(p, 'eqi_mix', deep, mapOf(proposePortMap(p, 'eqi_mix', deep.rev)));
    expect(pvD.placement).toBeUndefined();
    expect(pvD.warnings.join()).toContain('Brak danych o głębokości');
  });
});

describe('Replace Device: cofanie i inne powiązania', () => {
  it('jedno Cofnij przywraca stan sprzed zamiany, Ponów ją powtarza', () => {
    const s = setup(), before = s.state, t = target(before, 'm32');
    const map = { ...mapOf(proposePortMap(before, 'eqi_mix', t.rev)), [pid(before, 'eqi_mix', 'MON')]: 'prt_x1' };
    s.dispatch('Zamień', (d) => { const id = installCatalogDefinition('repl-test/m32')(d); replaceInstance('eqi_mix', id, map)(d); });
    const after = s.state;
    expect(s.undo()).toBe(true);
    expect(s.state).toEqual(before);
    expect(s.redo()).toBe(true);
    expect(s.state).toEqual(after);
  });

  it('nadpisane nazwy portów idą za mapowaniem; bez odpowiednika znikają z ostrzeżeniem', () => {
    const s = setup();
    const inL = pid(s.state, 'eqi_mix', 'IN 1'), lan = pid(s.state, 'eqi_mix', 'LAN');
    s.dispatch('o', (d) => { d.equipment.eqi_mix.portOverrides = { [inL]: { label: 'Wokal' }, [lan]: { label: 'Dante' } }; });
    const t = target(s.state, 'tiny'), map = mapOf(proposePortMap(s.state, 'eqi_mix', t.rev));
    expect(previewReplace(s.state, 'eqi_mix', t, map).warnings.join()).toContain('Własne nazwy');
    s.dispatch('Z', (d) => { const id = installCatalogDefinition('repl-test/tiny')(d); replaceInstance('eqi_mix', id, map, { dropConnections: true })(d); });
    expect(s.state.equipment.eqi_mix.portOverrides).toEqual({ prt_in1: { label: 'Wokal' } });
  });

  it('nowa rewizja tej samej definicji z mapowaniem (np. zmieniona nazwa portu)', () => {
    const s = setup(), defId = s.state.equipment.eqi_mix.definitionId;
    s.dispatch('e', cmd.editDefinition(defId, (r) => { const old = r.ports.prt_mon; delete r.ports.prt_mon; r.ports.prt_monitor = { ...old, label: 'MONITOR' }; }));
    const def = s.state.definitions[defId], t = { defId, revision: 2, rev: def.revisions['2'] };
    const pr = proposePortMap(s.state, 'eqi_mix', t.rev);
    expect(pr.find((x) => x.oldPortId === 'prt_mon')).toMatchObject({ newPortId: 'prt_monitor', basis: 'order' });
    s.dispatch('Z', replaceInstance('eqi_mix', defId, mapOf(pr)));
    expect(s.state.connections.cnx_mon.from.portId).toBe('prt_monitor');
    expect(() => s.dispatch('Z', replaceInstance('eqi_mix', defId, {}))).toThrow(/ten sam model/);
  });

  it('terminale szafy są przepinane, a bez odpowiednika usuwane', () => {
    const s = setup();
    s.dispatch('cab', cabCmd.addCabinet('cab_1', { name: 'RG', widthMm: 400, heightMm: 500, rows: 2, modules: 24 }));
    s.dispatch('t', (d) => { d.cabinets!.cab_1.terminals = [{ instanceId: 'eqi_mix', portId: pid(s.state, 'eqi_mix', 'OUT L') }, { instanceId: 'eqi_mix', portId: pid(s.state, 'eqi_mix', 'LAN') }]; });
    const t = target(s.state, 'tiny'), map = mapOf(proposePortMap(s.state, 'eqi_mix', t.rev));
    s.dispatch('Z', (d) => { const id = installCatalogDefinition('repl-test/tiny')(d); replaceInstance('eqi_mix', id, map, { dropConnections: true })(d); });
    expect(s.state.cabinets!.cab_1.terminals).toEqual([{ instanceId: 'eqi_mix', portId: 'prt_outl' }]);
  });
});
