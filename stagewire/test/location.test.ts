import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Store } from '../src/store.ts';
import { installPack, unloadPack, addFromCatalog } from '../src/catalog/index.ts';
import { cabCmd } from '../src/cabinets.ts';
import { rackCmd } from '../src/racks.ts';
import { plan } from '../src/plan.ts';
import { floorCmd } from '../src/floors.ts';
import { locationOf, assignCmd } from '../src/location.ts';
import { schemaErrors } from '../src/format.ts';
import { validate } from '../src/validation.ts';
import { openProject, packProject } from '../src/format.ts';
import { syntheticProject } from '../src/synthetic.ts';

const T = (key: string, label: string, signal: string, direction: string) => ({ key, label, connector: 'std/din-terminal', signals: [signal], direction });
beforeAll(() => { expect(installPack({ format: 'stagewire-pack/1', id: 'loc', name: 'T', version: '1.0.0', license: 'własne', devices: [
  { key: 'fuse', manufacturer: 'F', model: 'Bezpiecznik', category: 'zasilanie', dinModules: 1, ports: [T('in', 'L', 'std/power-ac', 'in')], source: { kind: 'custom' } },
  { key: 'sw', manufacturer: 'F', model: 'Switch', category: 'sieć', rackUnits: { heightU: 1, widthFraction: 1 }, dimensionsMm: { width: 440, depth: 300, height: 44 }, ports: [{ key: 'lan', label: 'LAN', connector: 'std/rj45', signals: ['std/ethernet'], direction: 'io' }], source: { kind: 'custom' } },
] }).errors).toEqual([]); });
afterAll(() => unloadPack('loc'));

/** Projekt: piętro P2 z salą R2 (bez obrysu), sala Scena z obrysem, rack, szafa DIN 3U (montowalna w racku), bezpiecznik i switch. */
const mk = () => {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.equipment = {}; p.connections = {}; p.cables = {}; p.placements = {}; p.spaces = {};
  const s = new Store(p);
  s.dispatch('f', floorCmd.add('flr_a', 'Parter')); s.dispatch('f', floorCmd.add('flr_b', 'Piętro 2'));
  s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia R2', 'flr_b'));
  s.dispatch('s', plan.addSpace('spc_a', 'Scena', 10000, 8000)); s.dispatch('s', plan.addSpace('spc_b', 'FOH', 6000, 5000));
  s.dispatch('k', rackCmd.addRack('rck_a', { name: 'Rack A', units: 12, depthMm: 600 }));
  s.dispatch('c', cabCmd.addCabinet('cab_m', { name: 'RG-2', widthMm: 483, heightMm: 133, depthMm: 120, rows: 1, modules: 24, rackUnits: { heightU: 3 } }));
  s.dispatch('e', addFromCatalog('loc/fuse', 'F3', 'eqi_f'));
  s.dispatch('e', addFromCatalog('loc/sw', 'Switch', 'eqi_s'));
  return s;
};
const din = (id = 'eqi_f') => cabCmd.mount(id, { cabinetId: 'cab_m', row: 1, at: 1 });
const inRack = (id: string, u: number) => rackCmd.mount(id, { rackId: 'rck_a', uStart: u, face: 'front', slot: 'full' });
const assigned = (s: Store, coll: 'equipment' | 'racks' | 'cabinets', id: string) => (s.state as any)[coll][id].assignedSpaceId;

describe('lokalizacja efektywna i przypisanie do sali', () => {
  it('przypisanie bez planu', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s'], 'spc_r'));
    expect(locationOf(s.state, 'eqi_s')).toEqual({ spaceId: 'spc_r', floorId: 'flr_b' });
    s.dispatch('n', assignCmd.assign(['eqi_s'], null));
    expect(locationOf(s.state, 'eqi_s')).toBeUndefined();
    expect(() => s.dispatch('x', assignCmd.assign(['eqi_s'], 'spc_zz'))).toThrow(/Brak sali/);
    expect(schemaErrors(s.state)).toEqual([]);
  });

  it('postawienie na planie usuwa przypisanie (urządzenie, rack, szafa)', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s', 'rck_a', 'cab_m'], 'spc_r'));
    s.dispatch('p', plan.place('eqi_s', 'spc_a', 1000, 1000));
    s.dispatch('p', plan.placeRack('rck_a', 'spc_a', 3000, 1000));
    s.dispatch('p', plan.placeRack('cab_m', 'spc_b', 1000, 1000));
    for (const [c, id] of [['equipment', 'eqi_s'], ['racks', 'rck_a'], ['cabinets', 'cab_m']] as const) expect(assigned(s, c, id)).toBeUndefined();
    expect(locationOf(s.state, 'eqi_s')?.spaceId).toBe('spc_a');
    expect(locationOf(s.state, 'rck_a')?.spaceId).toBe('spc_a');
    expect(locationOf(s.state, 'cab_m')?.spaceId).toBe('spc_b');
    expect(schemaErrors(s.state)).toEqual([]);
  });

  it('zdjęcie z planu zostawia salę', () => {
    const s = mk();
    s.dispatch('p', plan.place('eqi_s', 'spc_a', 1000, 1000)); s.dispatch('u', plan.unplace('eqi_s'));
    expect(assigned(s, 'equipment', 'eqi_s')).toBe('spc_a');
    s.dispatch('p', plan.placeRack('rck_a', 'spc_b', 1000, 1000)); s.dispatch('u', plan.unplaceRack('rck_a'));
    expect(assigned(s, 'racks', 'rck_a')).toBe('spc_b');
    s.dispatch('p', plan.placeRack('cab_m', 'spc_b', 1000, 1000)); s.dispatch('u', plan.unplaceRack('cab_m'));
    expect(assigned(s, 'cabinets', 'cab_m')).toBe('spc_b');
  });

  it('montaż w szafie usuwa przypisanie, demontaż przypisuje salę szafy', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['cab_m'], 'spc_r'));
    s.dispatch('a', assignCmd.assign(['eqi_f'], 'spc_a'));
    s.dispatch('m', din());
    expect(assigned(s, 'equipment', 'eqi_f')).toBeUndefined();
    expect(locationOf(s.state, 'eqi_f')).toEqual({ spaceId: 'spc_r', floorId: 'flr_b', via: { kind: 'cabinet', id: 'cab_m' } });
    s.dispatch('u', cabCmd.unmount('eqi_f'));
    expect(assigned(s, 'equipment', 'eqi_f')).toBe('spc_r');
    s.dispatch('m', cabCmd.mountPlate('eqi_f', { cabinetId: 'cab_m', x: 10, y: 10 }));
    expect(assigned(s, 'equipment', 'eqi_f')).toBeUndefined();
    expect(locationOf(s.state, 'eqi_f')?.via).toEqual({ kind: 'cabinet', id: 'cab_m' });
  });

  it('montaż w racku usuwa przypisanie, demontaż przypisuje salę racka', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['rck_a'], 'spc_r'));
    s.dispatch('a', assignCmd.assign(['eqi_s'], 'spc_a'));
    s.dispatch('m', inRack('eqi_s', 1));
    expect(assigned(s, 'equipment', 'eqi_s')).toBeUndefined();
    expect(locationOf(s.state, 'eqi_s')).toEqual({ spaceId: 'spc_r', floorId: 'flr_b', via: { kind: 'rack', id: 'rck_a' } });
    s.dispatch('u', rackCmd.unmount('eqi_s'));
    expect(assigned(s, 'equipment', 'eqi_s')).toBe('spc_r');
  });

  it('usunięcie racka lub szafy zostawia zawartość w ich sali', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['rck_a', 'cab_m'], 'spc_r'));
    s.dispatch('m', inRack('eqi_s', 1)); s.dispatch('m', din());
    s.dispatch('x', rackCmd.removeRack('rck_a')); s.dispatch('x', cabCmd.removeCabinet('cab_m'));
    expect(assigned(s, 'equipment', 'eqi_s')).toBe('spc_r');
    expect(assigned(s, 'equipment', 'eqi_f')).toBe('spc_r');
  });

  it('aparat w szafie w racku na planie dostaje salę racka', () => {
    const s = mk();
    s.dispatch('p', plan.placeRack('rck_a', 'spc_b', 1000, 1000));
    s.dispatch('m', inRack('cab_m', 1)); s.dispatch('m', din());
    expect(locationOf(s.state, 'eqi_f')).toEqual({ spaceId: 'spc_b', via: { kind: 'cabinet', id: 'cab_m' } });
    expect(locationOf(s.state, 'cab_m')).toEqual({ spaceId: 'spc_b', via: { kind: 'rack', id: 'rck_a' } });
  });

  it('obudowa bez lokalizacji: urządzenie z własnym położeniem ma salę z planu', () => {
    const s = mk();
    s.dispatch('p', plan.place('eqi_f', 'spc_b', 500, 500)); s.dispatch('m', din());
    expect(locationOf(s.state, 'eqi_f')).toEqual({ spaceId: 'spc_b' });
  });

  it('przypisanie obiektu na planie lub w obudowie rzuca błąd', () => {
    const s = mk();
    s.dispatch('p', plan.place('eqi_s', 'spc_a', 1000, 1000));
    expect(() => s.dispatch('x', assignCmd.assign(['eqi_s'], 'spc_r'))).toThrow(/stoi na planie/);
    s.dispatch('m', din());
    expect(() => s.dispatch('x', assignCmd.assign(['eqi_f'], 'spc_r'))).toThrow(/zamontowany w RG-2/);
  });

  it('usunięcie sali kasuje przypisania do niej', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s', 'cab_m'], 'spc_r'));
    s.dispatch('x', plan.removeSpace('spc_r'));
    expect(locationOf(s.state, 'eqi_s')).toBeUndefined();
    expect(assigned(s, 'cabinets', 'cab_m')).toBeUndefined();
    expect(schemaErrors(s.state)).toEqual([]);
  });

  it('usunięcie piętra zostawia przypisania obiektów do jego sal', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s'], 'spc_r'));
    s.dispatch('x', floorCmd.remove('flr_b'));
    expect(locationOf(s.state, 'eqi_s')).toEqual({ spaceId: 'spc_r' });
  });

  it('niezmiennik: przypisanie nie współistnieje z położeniem ani montażem', () => {
    const s = mk();
    s.dispatch('p', plan.place('eqi_s', 'spc_a', 1000, 1000));
    expect(() => s.dispatch('bad', (d) => { (d.equipment.eqi_s as any).assignedSpaceId = 'spc_r'; })).toThrow();
    s.dispatch('m', din());
    expect(() => s.dispatch('bad', (d) => { (d.equipment.eqi_f as any).assignedSpaceId = 'spc_r'; })).toThrow();
    expect(() => s.dispatch('bad', (d) => { (d.cabinets as any).cab_m.assignedSpaceId = 'spc_zz'; })).toThrow();
  });
});

describe('V-053: urządzenie w obudowie z własnym położeniem w innej sali', () => {
  const build = (room: string) => {
    const s = mk();
    s.dispatch('p', plan.placeRack('cab_m', 'spc_a', 1000, 1000));
    s.dispatch('m', din());
    s.dispatch('raw', (d) => { (d.placements as any).plc_f = { spaceId: room, targetKind: 'equipment', targetId: 'eqi_f', position: { x: 500, y: 500, z: 0 }, rotationDeg: 0 }; });
    return s;
  };
  it('inna sala: jedno ostrzeżenie dla urządzenia', () => {
    const is = validate(build('spc_b').state).filter((i) => i.ruleId === 'V-053');
    expect(is).toHaveLength(1);
    expect(is[0]).toMatchObject({ level: 'warning', subject: 'eqi_f' });
    expect(is[0].message).toBe('„F3” jest zamontowany w RG-2 (sala Scena), ale ma też własne położenie na planie w sali FOH. Zdejmij je z planu.');
  });
  it('ta sama sala: bez ostrzeżenia', () => {
    expect(validate(build('spc_a').state).filter((i) => i.ruleId === 'V-053')).toEqual([]);
  });
});

describe('Rozmieść brakujące przy przypisaniach (przegląd końcowy)', () => {
  it('przypisane urządzenie da się rozmieścić: przypisanie znika, reszta też trafia na plan', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s'], 'spc_r'));
    s.dispatch('m', plan.placeMissing('spc_a'));
    expect((s.state.equipment.eqi_s as any).assignedSpaceId).toBeUndefined();
    expect(locationOf(s.state, 'eqi_s')?.spaceId).toBe('spc_a');
    expect(locationOf(s.state, 'eqi_f')?.spaceId).toBe('spc_a');
  });
  it('osprzęt w szafie przypisanej do sali nie jest rozmieszczany osobno (bez V-053)', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['cab_m'], 'spc_r')); s.dispatch('m', din());
    s.dispatch('m', plan.placeMissing('spc_a'));
    expect(s.state.placements?.plc_f).toBeUndefined();
    expect(locationOf(s.state, 'eqi_f')?.spaceId).toBe('spc_r');
    expect(validate(s.state).filter((i) => i.ruleId === 'V-053')).toEqual([]);
  });
});

describe('plik 1.1 zapisany przez starszą wersję programu (przegląd końcowy)', () => {
  it('sprzeczne lub osierocone przypisania są naprawiane przy otwarciu, a projekt się otwiera', () => {
    const s = mk();
    s.dispatch('a', assignCmd.assign(['eqi_s', 'cab_m'], 'spc_r'));
    const json: any = JSON.parse(JSON.stringify(s.state));
    // starsza wersja: postawiła urządzenie na planie i zamontowała szafę w racku, nie znając assignedSpaceId; usunęła piętro sali
    json.placements.plc_s = { spaceId: 'spc_a', targetKind: 'equipment', targetId: 'eqi_s', position: { x: 100, y: 100, z: 0 }, rotationDeg: 0 };
    json.cabinets.cab_m.mount = { rackId: 'rck_a', uStart: 1, face: 'front', slot: 'full' };
    json.equipment.eqi_f.assignedSpaceId = 'spc_gone';
    delete json.floors.flr_b;
    const r = openProject(packProject(json));
    expect(r.status).toBe('ok'); if (r.status !== 'ok') return;
    expect(r.repairs?.length).toBe(4);
    expect(() => new Store(r.project)).not.toThrow();
    expect((r.project.equipment.eqi_s as any).assignedSpaceId).toBeUndefined();
    expect((r.project.cabinets!.cab_m as any).assignedSpaceId).toBeUndefined();
    expect((r.project.equipment.eqi_f as any).assignedSpaceId).toBeUndefined();
    expect(r.project.spaces!.spc_r.floorId).toBeUndefined();
    expect(locationOf(r.project, 'eqi_s')?.spaceId).toBe('spc_a');
  });
  it('poprawny plik nie zgłasza napraw', () => {
    const s = mk(); s.dispatch('a', assignCmd.assign(['eqi_s'], 'spc_r'));
    const r = openProject(packProject(s.state));
    expect(r.status).toBe('ok'); if (r.status === 'ok') expect(r.repairs).toBeUndefined();
  });
});
