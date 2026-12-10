import { describe, it, expect } from 'vitest';
import { Store } from '../src/store.ts';
import { plan, hasOutline } from '../src/plan.ts';
import { floorCmd, floorsOf } from '../src/floors.ts';
import { schemaErrors } from '../src/format.ts';
import { syntheticProject } from '../src/synthetic.ts';

const mk = () => {
  const p = syntheticProject(0, 0, 1, true); p.definitions = {}; p.registries = {}; p.spaces = {};
  return new Store(p);
};

describe('piętra', () => {
  it('piętra mają kolejność i unikalne nazwy', () => {
    const s = mk();
    s.dispatch('a', floorCmd.add('flr_a', 'Parter')); s.dispatch('b', floorCmd.add('flr_b', 'Piętro 1'));
    expect(floorsOf(s.state).map(([id]) => id)).toEqual(['flr_a', 'flr_b']);
    s.dispatch('m', floorCmd.move('flr_b', -1));
    expect(floorsOf(s.state).map(([id]) => id)).toEqual(['flr_b', 'flr_a']);
    expect(() => s.dispatch('c', floorCmd.add('flr_c', 'Parter'))).toThrow(/już istnieje/);
    expect(() => s.dispatch('d', floorCmd.add('flr_d', '  '))).toThrow(/Podaj nazwę piętra/);
    s.dispatch('r', floorCmd.rename('flr_a', 'Poziom 0'));
    expect(s.state.floors!.flr_a.name).toBe('Poziom 0');
    expect(schemaErrors(s.state)).toEqual([]);
  });

  it('sala bez obrysu', () => {
    const s = mk();
    s.dispatch('a', floorCmd.add('flr_a', 'Parter'));
    s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia R2', 'flr_a'));
    const sp = s.state.spaces!.spc_r;
    expect(sp.boundary).toBeUndefined();
    expect(sp.floorId).toBe('flr_a');
    expect(hasOutline(s.state, 'spc_r')).toBe(false);
    expect(() => s.dispatch('x', plan.addRoom('spc_x', 'X', 'flr_zz'))).toThrow(/Brak piętra/);
    expect(() => s.dispatch('y', plan.addRoom('spc_y', ' '))).toThrow(/Podaj nazwę sali/);
    s.dispatch('d', plan.addSpace('spc_d', 'Scena', 10000, 8000));
    expect(hasOutline(s.state, 'spc_d')).toBe(true);
    expect(schemaErrors(s.state)).toEqual([]);
  });

  it('usunięcie piętra zostawia sale bez piętra', () => {
    const s = mk();
    s.dispatch('a', floorCmd.add('flr_a', 'Parter'));
    s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia', 'flr_a'));
    s.dispatch('x', floorCmd.remove('flr_a'));
    expect(s.state.spaces!.spc_r).toBeDefined();
    expect(s.state.spaces!.spc_r.floorId).toBeUndefined();
    expect(s.state.floors).toBeUndefined();
  });
  // przypisania obiektów do sal usuniętego piętra: test/location.test.ts

  it('setSpaceFloor ustawia i usuwa piętro sali', () => {
    const s = mk();
    s.dispatch('a', floorCmd.add('flr_a', 'Parter'));
    s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia'));
    s.dispatch('f', plan.setSpaceFloor('spc_r', 'flr_a'));
    expect(s.state.spaces!.spc_r.floorId).toBe('flr_a');
    s.dispatch('n', plan.setSpaceFloor('spc_r', null));
    expect(s.state.spaces!.spc_r.floorId).toBeUndefined();
    expect(() => s.dispatch('z', plan.setSpaceFloor('spc_r', 'flr_zz'))).toThrow(/Brak piętra/);
  });

  it('niezmiennik: sala wskazuje istniejące piętro', () => {
    const s = mk();
    s.dispatch('r', plan.addRoom('spc_r', 'Rozdzielnia'));
    expect(() => s.dispatch('bad', (d) => { (d.spaces as any).spc_r.floorId = 'flr_nope'; })).toThrow();
  });
});
