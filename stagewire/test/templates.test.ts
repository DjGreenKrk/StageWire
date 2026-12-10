import { describe, it, expect } from 'vitest';
import { makeTemplate, insertTemplate, checkTemplate, templateJson, type InsertResult } from '../src/templates.ts';
import { Store } from '../src/store.ts';
import { checkInvariants } from '../src/invariants.ts';
import { setNodePositions, VIEW_ID } from '../src/layout.ts';
import { fixture, clone } from './helpers.ts';

// conference-mini: CAM1, CAM2 → MIX1 → LED1; MIX1 i LED1 → NET1
const src = () => { const p = fixture('conference-mini.json'); const s = new Store(p); s.dispatch('układ', setNodePositions({ eqi_cam1: { x: 100, y: 100 }, eqi_mix1: { x: 500, y: 140 }, eqi_led1: { x: 900, y: 100 } })); return s.state; };

describe('Szablony systemów', () => {
  it('zapis zaznaczenia: urządzenia, połączenia wewnętrzne z kablami bez numerów, porty graniczne, definicje i układ względny', () => {
    const p = src();
    const t = makeTemplate(p, ['eqi_cam1', 'eqi_mix1', 'eqi_led1'], 'Stanowisko wizji');
    expect(Object.keys(t.equipment).sort()).toEqual(['eqi_cam1', 'eqi_led1', 'eqi_mix1']);
    expect(Object.keys(t.connections).sort()).toEqual(['cnx_1', 'cnx_3']);
    expect(Object.values(t.cables).every((c) => c.number === undefined)).toBe(true);
    expect(t.boundary.map((b) => b.label).sort()).toEqual(['LED1 · LAN', 'MIX1 · LAN', 'MIX1 · SDI IN 2'].sort());
    expect(t.layout.eqi_cam1).toEqual({ x: 0, y: 0 }); expect(t.layout.eqi_mix1).toEqual({ x: 400, y: 40 });
    expect(checkTemplate(JSON.parse(templateJson(t))).errors).toEqual([]);
  });

  it('dwa wstawienia dają dwa niezależne zestawy bez kolizji ID; niezmienniki bez błędów; jeden krok cofania', () => {
    const p = src();
    const t = makeTemplate(p, ['eqi_cam1', 'eqi_mix1', 'eqi_led1'], 'Stanowisko wizji');
    const s = new Store(p, { invariants: 'both' });
    const n0 = { e: Object.keys(p.equipment).length, c: Object.keys(p.connections).length };
    let r1!: InsertResult, r2!: InsertResult;
    s.dispatch('Wstaw szablon', insertTemplate(t, { x: 0, y: 1000 }, (r) => (r1 = r)));
    s.dispatch('Wstaw szablon', insertTemplate(t, { x: 0, y: 2000 }, (r) => (r2 = r)));
    const ids1 = Object.values(r1.ids), ids2 = Object.values(r2.ids);
    expect(new Set([...ids1, ...ids2]).size).toBe(ids1.length + ids2.length);
    expect(Object.keys(s.state.equipment).length).toBe(n0.e + 6);
    expect(Object.keys(s.state.connections).length).toBe(n0.c + 4);
    expect(checkInvariants(s.state)).toEqual([]);
    const c = s.state.connections[r2.ids.cnx_1];
    expect(c.from.instanceId).toBe(r2.ids.eqi_cam1); expect(c.cableId).toBe(r2.ids.cbl_1);
    expect(s.state.equipment[r2.ids.eqi_mix1].name).toBe('MIX1 (3)');
    expect(s.state.views![VIEW_ID].nodes[`nod_${r2.ids.eqi_mix1.slice(4)}`]).toMatchObject({ x: 400, y: 2040 });
    // porty graniczne nie tworzą połączeń
    expect(Object.values(s.state.connections).filter((x) => ids2.includes(x.from.instanceId) || ids2.includes(x.to.instanceId))).toHaveLength(2);
    s.undo();
    expect(Object.keys(s.state.equipment).length).toBe(n0.e + 3);
  });

  it('brakująca definicja jest dołączana z szablonu; inna rewizja o tym samym ID trafia jako nowa rewizja', () => {
    const p = src();
    const t = makeTemplate(p, ['eqi_cam1'], 'Kamera');
    const empty = clone(p); empty.definitions = {}; empty.equipment = {}; empty.connections = {}; empty.cables = {}; empty.registries = {}; delete empty.views; delete empty.placements;
    const s = new Store(empty, { invariants: 'both' });
    let r!: InsertResult; s.dispatch('Wstaw', insertTemplate(t, { x: 0, y: 0 }, (x) => (r = x)));
    const def = p.equipment.eqi_cam1.definitionId;
    expect(r.addedDefinitions).toEqual([def]);
    expect(checkInvariants(s.state)).toEqual([]);
    const changed = clone(p); changed.definitions[def].revisions[String(changed.definitions[def].latestRevision)].model = 'Inny model';
    const s2 = new Store(changed, { invariants: 'both' });
    s2.dispatch('Wstaw', insertTemplate(t, { x: 0, y: 0 }, (x) => (r = x)));
    expect(r.addedRevisions).toHaveLength(1);
    expect(s2.state.equipment[r.ids.eqi_cam1].definitionRevision).toBe(changed.definitions[def].latestRevision + 1);
    expect(s2.state.equipment.eqi_cam1.definitionRevision).toBe(p.equipment.eqi_cam1.definitionRevision); // istniejące zostają
  });

  it('import: błędny plik i wiszące referencje są odrzucane', () => {
    expect(checkTemplate({ format: 'x' }).errors[0]).toMatch(/Nieznany format/);
    const t = makeTemplate(src(), ['eqi_cam1', 'eqi_mix1'], 'X');
    const bad = clone(t); delete bad.equipment.eqi_mix1;
    expect(checkTemplate(bad).errors.join()).toMatch(/port spoza szablonu/);
  });
});
